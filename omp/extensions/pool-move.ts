import type { AgentSession, ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { getRetryFallbackRole } from "@oh-my-pi/pi-coding-agent/session/retry-fallback-chains";
import { type PoolBalancer, selectorOf } from "./pool-balancer";
import { membership, nameOf, POOL_ENTRY, type PoolEntryData, selectsModel, sessionOf } from "./pool-chat";
import { keepOwnReturn, ownList, pickedList, poolThenOwn, type SharedFallbackLists } from "./pool-fallback";
import { poolName } from "./pool-file";

interface Work {
	readonly pool: string;
	readonly selectors: readonly string[];
}

export function moveRefusedWork(pi: ExtensionAPI, balancer: PoolBalancer, fallbackLists: SharedFallbackLists) {
	let session: AgentSession | undefined;
	let unsubscribe: (() => void) | undefined;
	let agent: { id: string; main: boolean } | undefined;
	let work: Work | undefined;
	let refused: string | undefined;

	/** omp gives a subagent its spawn's models as a list of its own. The spawn ends that list with the Pool's name. */
	const role = () => (agent?.main ? "default" : `subagent:${agent?.id}`);
	const currentWork = (owner: AgentSession): Work | undefined => {
		if (agent?.main) return work && membership(owner.sessionManager.getBranch())?.pool === work.pool ? work : undefined;
		const list = getRetryFallbackRole(owner.settings, role());
		const pool = poolName(list?.chain.at(-1));
		return list && pool !== undefined ? { pool, selectors: [list.primary, ...list.chain.slice(0, -1)] } : undefined;
	};

	const offer = (owner: AgentSession) => {
		const { model, settings, modelRegistry, thinkingLevel } = owner;
		if (!model) return;
		const name = refused = nameOf(model);
		const current = currentWork(owner);
		const others = current?.selectors.filter(entry => !selectsModel(entry, name))
			?? pickedList({ settings, registry: modelRegistry, model, level: thinkingLevel, role: agent?.main ? undefined : role() });
		if (others) fallbackLists(settings).setRefused(model, others);
	};

	pi.on("retry_fallback_applied", async (event, ctx) => {
		const { model } = ctx;
		// The same event tells of the advisor, which moves on its own.
		if (!session || !model || refused === undefined || nameOf(model) === refused || !selectsModel(event.to, nameOf(model))) return;
		const pool = currentWork(session)?.pool;
		if (pool === undefined || !balancer.entry(session.modelRegistry, pool, nameOf(model))) return;
		// omp waits for this before it retries. A model that is set for good is one that omp does not undo when the limit resets.
		const level = pi.getThinkingLevel();
		if (!await pi.setModel(model)) return;
		if (level) pi.setThinkingLevel(level);
		if (agent?.main) pi.appendEntry<PoolEntryData>(POOL_ENTRY, { pool, model: nameOf(model) });
	});

	const reset = () => {
		unsubscribe?.();
		if (session) fallbackLists(session.settings).clearRefused();
		session = unsubscribe = work = refused = undefined;
	};
	pi.on("session_switch", reset);
	pi.on("session_branch", reset);
	pi.on("session_tree", reset);
	pi.on("session_shutdown", reset);

	return {
		async begin(ctx: ExtensionContext, pool?: string, need: { contextTokens?: number; reads?: Parameters<PoolBalancer["rankAll"]>[2]["reads"] } = {}): Promise<void> {
			const owner = sessionOf(ctx);
			if (!owner) return;
			if (owner !== session) {
				unsubscribe?.();
				session = owner;
				agent = { id: ctx.agent.id, main: ctx.agent.kind === "main" };
				if (!agent.main) keepOwnReturn(owner.settings);
				// A session tells its subscribers at once, before omp looks for a fallback. Extension handlers can run later.
				unsubscribe = owner.subscribe(event => {
					if (event.type === "message_end" && event.message.role === "assistant") {
						if (event.message.stopReason === "error") return offer(owner);
						refused = undefined;
					} else if (event.type !== "auto_retry_start" && event.type !== "auto_retry_end" && event.type !== "agent_end") return;
					fallbackLists(owner.settings).clearRefused();
				});
			}
			refused = work = undefined;
			if (pool === undefined || !ctx.model) return;
			const registry = ctx.modelRegistry;
			const own = ownList({ settings: owner.settings, registry, model: ctx.model, level: owner.thinkingLevel, role: role() });
			const order = await balancer.rankAll(registry, pool, need);
			if (session === owner) work = { pool, selectors: poolThenOwn(order, own) };
		},
	};
}
