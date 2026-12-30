import { AgentRegistry, type AgentSession, type ExtensionAPI, type ExtensionContext, type ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { getAgentDir, postmortem } from "@oh-my-pi/pi-utils";
import * as path from "node:path";
import { balanceAdvisor } from "./pool-advisor";
import { pinAccount, PoolBalancer, selectorOf } from "./pool-balancer";
import { chatState, membership, nameOf, POOL_ENTRY, type PoolEntryData } from "./pool-chat";
import { poolName, POOL_PROVIDER, readPools } from "./pool-file";
import { registerPools } from "./pool-provider";

/** Account stores span threads and memory does not, so a subagent's account waits for it there, under this session id. */
const parkedFor = (agentId: string) => `omp-tools.pool:${agentId}`;

export default function pools(pi: ExtensionAPI) {
	const balancer = new PoolBalancer(readPools(path.join(getAgentDir(), "pools.yml")));
	if (balancer.pools.length === 0) return;
	let registry: ModelRegistry | undefined;
	registerPools(pi, balancer, () => registry);
	balanceAdvisor(pi, balancer);

	/** Carried over `/new`, whose transcript starts empty on the same model. */
	let leaving: PoolEntryData | undefined;

	const report = (ctx: ExtensionContext, message: string, level: "warning" | "error") => {
		if (ctx.hasUI) ctx.ui.notify(message, level);
		else process.stderr.write(`${message}\n`);
	};

	/** The Pool of a chat on a real model. On another model, omp's fallback is serving the chat until it returns by itself. */
	const member = (ctx: ExtensionContext): PoolEntryData | undefined => {
		const entry = membership(ctx.sessionManager.getBranch());
		return ctx.model && entry?.model === nameOf(ctx.model) ? entry : undefined;
	};

	/** Ends the turn before a request. */
	const stop = async (ctx: ExtensionContext, message: string) => {
		ctx.abort();
		if (!ctx.hasUI) {
			report(ctx, message, "error");
			// omp ends a print run with its own exit code, 0 for a dropped prompt.
			if (ctx.mode === "print" || ctx.mode === "json") await postmortem.quit(1);
			return;
		}
		// omp hands the prompt back to the composer and redraws the chat, which drops earlier notices.
		const session = AgentRegistry.global().get(ctx.agent.id)?.session as AgentSession | null | undefined;
		const show = () => setTimeout(() => report(ctx, message, "error"), 0);
		void Promise.resolve(session?.waitForIdle()).then(show, show);
	};

	pi.on("session_start", (_event, ctx) => {
		registry = ctx.modelRegistry;
		if (ctx.agent.kind !== "main") return;
		for (const pool of balancer.pools) {
			if ("mistake" in pool) report(ctx, `Pool ${pool.name}: ${pool.mistake}`, "warning");
		}
	});

	pi.on("session_before_switch", (event, ctx) => {
		leaving = ctx.agent.kind === "main" && event.reason === "new" ? member(ctx) : undefined;
	});

	pi.on("session_switch", (_event, ctx) => {
		if (leaving && ctx.model && nameOf(ctx.model) === leaving.model) pi.appendEntry<PoolEntryData>(POOL_ENTRY, leaving);
		leaving = undefined;
	});

	pi.on("before_subagent_spawn", async (event, ctx) => {
		const [first, ...rest] = event.patterns;
		const name = poolName(first);
		if (name === undefined) return;
		const choice = await balancer.choose(ctx.modelRegistry, name, {});
		if ("refused" in choice) return choice.refused === "mistake" ? { block: true, reason: choice.message } : undefined;
		if (choice.plan && event.spawnKey) pinAccount(ctx.modelRegistry, parkedFor(event.spawnKey), choice.plan);
		return { model: [selectorOf(choice), ...rest], note: `Pool ${name}: ${choice.reason}` };
	});

	/** A new subagent starts on its parent's account. */
	let started = false;
	const startSubagent = (ctx: ExtensionContext) => {
		if (started) return;
		started = true;
		const { sessions } = ctx.modelRegistry.authStorage;
		const parked = parkedFor(ctx.agent.id);
		if (ctx.model && sessions.inherit(parked, ctx.sessionManager.getSessionId()) > 0) sessions.release(ctx.model.provider, parked);
	};

	pi.on("before_agent_start", async (event, ctx) => {
		if (ctx.agent.kind === "sub" && event.reason === "prompt") return startSubagent(ctx);
		if (ctx.agent.kind !== "main" || !ctx.model) return;
		const before = ctx.model;
		const pooled = before.provider === POOL_PROVIDER;
		const name = pooled ? before.id : member(ctx)?.pool;
		if (name === undefined || (!pooled && !balancer.has(name))) return;
		const mistake = balancer.mistake(ctx.modelRegistry, name);
		if (mistake !== undefined) return stop(ctx, mistake);
		const chat = chatState(ctx.sessionManager.getBranch(), ctx.modelRegistry);
		const session = ctx.sessionManager.getSessionId();
		const settle = (model: string) => {
			const last = membership(ctx.sessionManager.getBranch());
			if (last?.pool !== name || last.model !== model) pi.appendEntry<PoolEntryData>(POOL_ENTRY, { pool: name, model });
		};
		if (chat.cached && chat.lastModel === nameOf(before)) return settle(chat.lastModel);

		balancer.release(session);
		const kept = chat.cached ? balancer.entry(ctx.modelRegistry, name, chat.lastModel) : undefined;
		const choice = kept ?? await balancer.choose(ctx.modelRegistry, name, {
			session,
			contextTokens: ctx.getContextUsage()?.tokens ?? 0,
			reads: chat.reads,
		});
		// With every Plan empty, a chat on a real model goes on there, and a Pool name reaches the Pool provider's 429.
		if ("refused" in choice) return;
		const model = nameOf(choice.model);
		if (model !== nameOf(before)) {
			if (!await pi.setModel(choice.model)) return;
			if (choice.level) pi.setThinkingLevel(choice.level as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			const from = chat.lastModel === undefined || chat.lastModel === model ? undefined : modelLabel(ctx, chat.lastModel);
			if (from) ctx.ui.notify(`Pool ${name}: moved this chat from ${from} to ${choice.model.name} (${choice.reason})`, "info");
		}
		if (choice.plan) pinAccount(ctx.modelRegistry, session, choice.plan);
		settle(model);
	});
}

function modelLabel(ctx: ExtensionContext, model: string): string {
	const slash = model.indexOf("/");
	return ctx.modelRegistry.find(model.slice(0, slash), model.slice(slash + 1))?.name ?? model;
}
