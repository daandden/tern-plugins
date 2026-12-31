import { type AgentSession, type ExtensionAPI, type ExtensionContext, type SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { cfgModelRoles } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { isEnoent, logger } from "@oh-my-pi/pi-utils";
import * as fs from "node:fs/promises";
import * as path from "node:path";
import { type Choice, pinAccount, type PoolBalancer, selectorOf } from "./pool-balancer";
import { cacheLifetimeMs, nameOf, type PoolEntryData, selectsModel, sessionOf } from "./pool-chat";
import { type OwnList, ownList, poolThenOwn, type SharedFallbackLists } from "./pool-fallback";
import { poolName, POOL_PROVIDER } from "./pool-file";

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
export function balanceAdvisor(pi: ExtensionAPI, balancer: PoolBalancer, fallbackLists: SharedFallbackLists): void {
	let session: AgentSession | undefined;
	let balancedRole: string | undefined;
	/** `role` is what the `advisor` role says. After a refusal the advisor runs on another choice, but a new role would restart it. */
	let current: { pool: string; choice: Choice; role: string; own: OwnList; pinned: Set<string> } | undefined;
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
	/** omp reads the list from the advisor's present model on. It puts the role's model first, and starts there when the present one is missing. */
	const setAdvisorLists = async (ctx: ExtensionContext, owner: AgentSession, chosen: NonNullable<typeof current>) => {
		const order = await balancer.rankAll(ctx.modelRegistry, chosen.pool, {});
		if (session !== owner || current !== chosen) return;
		const others = poolThenOwn(order, chosen.own).filter(entry => entry !== chosen.role && entry !== selectorOf(chosen.choice));
		fallbackLists(owner.settings).setAdvisor(chosen.role, others, chosen.own);
	};
	/** omp would take the advisor back to its first model when the limit resets, and lose the new cache. */
	const keepMoved = (ctx: ExtensionContext, { settings }: AgentSession) => {
		const moved = current !== undefined && selectorOf(current.choice) !== current.role;
		// The setting covers the chat too, which must return from the user's own list as before. A move inside its Pool ends in another role.
		const chatReturns = ctx.sessionManager.getBranch().findLast(entry => entry.type === "model_change")?.role === "fallback";
		fallbackLists(settings).blockReturn(moved && !chatReturns);
	};
	const apply = async (ctx: ExtensionContext): Promise<void> => {
		const owner = session;
		if (!owner?.isAdvisorEnabled()) return;
		const pool = wantedPool(owner);
		if (pool === undefined) {
			current = undefined;
			fallbackLists(owner.settings).setAdvisor(undefined);
			return dropOverride(owner);
		}
		if (current?.pool !== pool) {
			balancer.release(SESSION);
			const last = lastEntry(ctx.sessionManager.getBranch());
			const choice = (last?.pool === pool && await cached(ctx, last.model) ? balancer.entry(ctx.modelRegistry, pool, last.model) : undefined)
				?? await balancer.choose(ctx.modelRegistry, pool, { session: SESSION });
			if (session !== owner || wantedPool(owner) !== pool) return;
			if ("refused" in choice) {
				// The Pool provider answers a mistake with an error, which must not start a fallback.
				if (choice.refused === "mistake") fallbackLists(owner.settings).setAdvisor(`${POOL_PROVIDER}/${pool}`);
				return;
			}
			const own = ownList({ settings: owner.settings, registry: ctx.modelRegistry, model: choice.model, level: choice.level, role: "advisor" });
			current = { pool, choice, role: selectorOf(choice), own, pinned: new Set() };
			await setAdvisorLists(ctx, owner, current);
			if (session !== owner || !current) return;
		}
		const { role } = current;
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
		session = sessionOf(ctx);
		if (!session) return;
		unlisten = cfgModelRoles.listen(session, () => void run(ctx));
		void run(ctx);
	});
	const reset = (_event: unknown, ctx: ExtensionContext) => {
		if (ctx.agent.kind !== "main") return;
		current = undefined;
		void run(ctx);
	};
	pi.on("session_switch", reset);
	pi.on("session_branch", reset);
	pi.on("session_tree", reset);
	pi.on("before_agent_start", async (_event, ctx) => {
		if (ctx.agent.kind !== "main" || !session) return;
		if (!session.isAdvisorEnabled()) return fallbackLists(session.settings).blockReturn(false);
		const reviewed = current && await lastReview(ctx) !== undefined;
		if (current && reviewed && !await cached(ctx, nameOf(current.choice.model))) current = undefined;
		// `/advisor` can turn it on in a running chat.
		await run(ctx);
		if (!session) return;
		keepMoved(ctx, session);
		settle(ctx);
	});
	pi.on("retry_fallback_applied", async (event, ctx) => {
		if (ctx.agent.kind !== "main" || !session) return;
		const moved = current && session.getAdvisorStats().advisors.find(({ model }) => model && selectsModel(event.to, nameOf(model)))?.model;
		const choice = current && moved && selectsModel(event.from, nameOf(current.choice.model)) && (event.role === "advisor" || event.role === current.role)
			? balancer.entry(ctx.modelRegistry, current.pool, nameOf(moved)) : undefined;
		if (current && choice) {
			current.choice = choice;
			settle(ctx);
			await setAdvisorLists(ctx, session, current);
			if (!session) return;
		}
		keepMoved(ctx, session);
	});
	pi.on("session_shutdown", (event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		unlisten?.();
		const owner = session;
		session = current = undefined;
		if (!owner) return;
		fallbackLists(owner.settings).setAdvisor(undefined);
		fallbackLists(owner.settings).blockReturn(false);
		if (event.reason === "reload") dropOverride(owner);
	});
}
