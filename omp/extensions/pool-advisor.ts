import { AgentRegistry, type AgentSession, type ExtensionAPI, type ExtensionContext, type SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { cfgModelRoles } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { isEnoent, logger } from "@oh-my-pi/pi-utils";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { type Choice, pinAccount, type PoolBalancer, selectorOf } from "./pool-balancer";
import { cacheLifetimeMs, nameOf, type PoolEntryData } from "./pool-chat";
import { poolName } from "./pool-file";

const SESSION = "advisor";
const ADVISOR_ENTRY = "omp-tools.pool-advisor";

async function lastReview(ctx: ExtensionContext): Promise<number | undefined> {
	const dir = ctx.sessionManager.getArtifactsDir();
	if (!dir) return undefined;
	try {
		const files = (await fs.readdir(dir)).filter(name => name.startsWith("__advisor") && name.endsWith(".jsonl"));
		const stats = await Promise.all(files.map(name => fs.stat(path.join(dir, name))));
		return stats.length > 0 ? Math.max(...stats.map(stat => stat.mtimeMs)) : undefined;
	} catch (error) {
		if (isEnoent(error)) return undefined;
		throw error;
	}
}

/** What the advisor last ran on, for a resumed chat. */
function lastEntry(branch: readonly SessionEntry[]): PoolEntryData | undefined {
	const entry = branch.findLast(({ type, ...rest }) => type === "custom" && (rest as { customType?: string }).customType === ADVISOR_ENTRY);
	return (entry as { data?: PoolEntryData } | undefined)?.data;
}

/**
 * omp has no hook for the advisor, so this overrides the `advisor` role in memory, and again when a
 * preset switch or a role edit drops the override.
 */
export function balanceAdvisor(pi: ExtensionAPI, balancer: PoolBalancer): void {
	let session: AgentSession | undefined;
	let balancedRole: string | undefined;
	let current: { pool: string; choice: Choice; pinned: Set<string> } | undefined;
	let unlisten: (() => void) | undefined;

	/** The Pool that the user's own settings give the advisor, whatever the override hides. */
	const wantedPool = ({ settings }: AgentSession): string | undefined => {
		const live = settings.getModelRole("advisor");
		const own = live !== undefined && live === balancedRole
			? settings.previewSessionModelPreset(settings.sessionModelPreset).getModelRole("advisor")
			: live;
		// Without an advisor role, omp uses the slow role.
		return poolName(own ?? settings.getModelRole("slow"));
	};
	const dropOverride = ({ settings }: AgentSession) => {
		if (balancedRole !== undefined && settings.getModelRole("advisor") === balancedRole) settings.clearModelRoleOverride("advisor");
		balancedRole = undefined;
	};
	const apply = async (ctx: ExtensionContext): Promise<void> => {
		const owner = session;
		if (!owner?.isAdvisorEnabled()) return;
		const pool = wantedPool(owner);
		if (pool === undefined) {
			current = undefined;
			return dropOverride(owner);
		}
		if (current?.pool !== pool) {
			balancer.release(SESSION);
			const last = lastEntry(ctx.sessionManager.getBranch());
			const choice = (last?.pool === pool && await cached(ctx, last.model) ? balancer.entry(ctx.modelRegistry, pool, last.model) : undefined)
				?? await balancer.choose(ctx.modelRegistry, pool, { session: SESSION });
			if (session !== owner || wantedPool(owner) !== pool || "refused" in choice) return;
			current = { pool, choice, pinned: new Set() };
		}
		const role = selectorOf(current.choice);
		balancedRole = role;
		if (owner.settings.getModelRole("advisor") !== role) owner.settings.overrideModelRoles({ advisor: role });
	};
	let running = Promise.resolve();
	const run = (ctx: ExtensionContext) => (running = running.then(() => apply(ctx)).catch((error: unknown) => {
		logger.warn("omp-tools pools: could not choose the advisor's model", { error: String(error) });
	}));
	const cached = async (ctx: ExtensionContext, name: string): Promise<boolean> => {
		const slash = name.indexOf("/");
		const model = ctx.modelRegistry.find(name.slice(0, slash), name.slice(slash + 1));
		const reviewedAt = await lastReview(ctx);
		return model !== undefined && reviewedAt !== undefined && Date.now() - reviewedAt <= cacheLifetimeMs(model, ctx.modelRegistry);
	};

	/** The live advisors that run on the choice get its account, and the transcript its model. */
	const settle = (ctx: ExtensionContext) => {
		if (!session || !current) return;
		const { pool, choice, pinned } = current;
		const model = nameOf(choice.model);
		for (const advisor of session.getAdvisorStats().advisors) {
			if (!choice.plan || !advisor.sessionId || !advisor.model || nameOf(advisor.model) !== model) continue;
			// Only once: omp may since have left an account that reached its limit.
			if (!pinned.has(advisor.sessionId)) pinAccount(ctx.modelRegistry, advisor.sessionId, choice.plan);
			pinned.add(advisor.sessionId);
		}
		const last = lastEntry(ctx.sessionManager.getBranch());
		if (last?.pool !== pool || last.model !== model) pi.appendEntry<PoolEntryData>(ADVISOR_ENTRY, { pool, model });
	};

	pi.on("session_start", (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		// The registry types a session as one that may run on a worker; the main session never does.
		session = (AgentRegistry.global().get(ctx.agent.id)?.session as AgentSession | null | undefined) ?? undefined;
		if (!session) return;
		unlisten = cfgModelRoles.listen(session, () => void run(ctx));
		void run(ctx);
	});
	pi.on("session_switch", (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		current = undefined;
		void run(ctx);
	});
	pi.on("before_agent_start", async (_event, ctx) => {
		if (ctx.agent.kind !== "main" || !session?.isAdvisorEnabled()) return;
		const reviewed = current && await lastReview(ctx) !== undefined;
		if (current && reviewed && !await cached(ctx, nameOf(current.choice.model))) current = undefined;
		// `/advisor` can turn it on in a running chat.
		await run(ctx);
		settle(ctx);
	});
	pi.on("session_shutdown", (event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		unlisten?.();
		if (event.reason === "reload" && session) dropOverride(session);
		session = undefined;
	});
}
