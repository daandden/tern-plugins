import { type ExtensionAPI, type ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { getAgentDir, postmortem } from "@oh-my-pi/pi-utils";
import * as path from "node:path";
import { balanceAdvisor } from "./pool-advisor";
import { pinAccount, PoolBalancer, selectorOf } from "./pool-balancer";
import { chatState, membership, nameOf, POOL_ENTRY, type PoolEntryData, sessionOf } from "./pool-chat";
import { ownList, poolThenOwn, sharedFallbackLists } from "./pool-fallback";
import { poolName, POOL_PROVIDER, readPools } from "./pool-file";
import { moveRefusedWork } from "./pool-move";
import { registerPools } from "./pool-provider";

/** Account stores span threads and memory does not, so a subagent's account waits for it there, under this session id. */
const parkedFor = (agentId: string) => `omp-tools.pool:${agentId}`;

export default function pools(pi: ExtensionAPI) {
	const balancer = new PoolBalancer(readPools(path.join(getAgentDir(), "pools.yml")));
	if (balancer.pools.length === 0) return;
	pi.on("session_start", (_event, ctx) => {
		balancer.settings = sessionOf(ctx)?.settings;
	});
	registerPools(pi, balancer.pools);
	const fallbackLists = sharedFallbackLists();
	// The advisor part reads the chat's last model change after a move, so it comes second.
	const moves = moveRefusedWork(pi, balancer, fallbackLists);
	balanceAdvisor(pi, balancer, fallbackLists);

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
		const session = sessionOf(ctx);
		const show = () => setTimeout(() => report(ctx, message, "error"), 0);
		void Promise.resolve(session?.waitForIdle()).then(show, show);
	};

	pi.on("session_start", (_event, ctx) => {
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
		const settings = sessionOf(ctx)?.settings;
		// omp uses an id again in a new chat, so a spawn on a real model drops what an earlier one left.
		if (settings && event.spawnKey) fallbackLists(settings).setSpawn(event.spawnKey, undefined);
		if (name === undefined) return;
		const choice = await balancer.choose(ctx.modelRegistry, name, {});
		if ("refused" in choice) return choice.refused === "mistake" ? { block: true, reason: choice.message } : undefined;
		if (choice.plan && event.spawnKey) pinAccount(ctx.modelRegistry, parkedFor(event.spawnKey), choice.plan);
		// omp makes these the subagent's own fallback list, and with more than one it no longer adds the user's.
		const own = settings ? ownList({ settings, registry: ctx.modelRegistry, model: choice.model, level: choice.level, role: event.modelRole }) : { forModel: false, selectors: [] };
		const order = await balancer.rankAll(ctx.modelRegistry, name, {});
		const selectors = poolThenOwn(order, { ...own, selectors: [...rest, ...own.selectors] });
		if (settings && event.spawnKey) fallbackLists(settings).setSpawn(event.spawnKey, { pool: name, selectors });
		return { model: [selectorOf(choice), ...selectors.filter(entry => entry !== selectorOf(choice))], note: `Pool ${name}: ${choice.reason}` };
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

	const resolve = async (ctx: ExtensionContext, signal?: AbortSignal): Promise<void> => {
		if (!ctx.model) return;
		const sub = ctx.agent.kind === "sub";
		if (sub && ctx.model.provider !== POOL_PROVIDER) return moves.begin(ctx, member(ctx)?.pool);
		const before = ctx.model;
		const pooled = before.provider === POOL_PROVIDER;
		const name = pooled ? before.id : member(ctx)?.pool;
		if (name === undefined || (!pooled && !balancer.has(name))) return moves.begin(ctx, membership(ctx.sessionManager.getBranch())?.pool);
		const mistake = balancer.mistake(ctx.modelRegistry, name);
		if (mistake !== undefined) {
			if (!sub) return stop(ctx, mistake);
			// Only a running model call ends with the reason, which the parent reads. Waiting here would wait for that call itself.
			if (signal) void sessionOf(ctx)!.abort({ reason: mistake });
			return;
		}
		const chat = chatState(ctx.sessionManager.getBranch(), ctx.modelRegistry);
		const session = ctx.sessionManager.getSessionId();
		const need = { contextTokens: ctx.getContextUsage()?.tokens ?? 0, reads: chat.reads };
		const settle = (model: string) => {
			const last = membership(ctx.sessionManager.getBranch());
			if (last?.pool !== name || last.model !== model) pi.appendEntry<PoolEntryData>(POOL_ENTRY, { pool: name, model });
			return moves.begin(ctx, name, need);
		};
		if (chat.cached && chat.lastModel === nameOf(before) && balancer.serves(before)) return settle(chat.lastModel);

		balancer.release(session);
		const kept = chat.cached ? balancer.entry(ctx.modelRegistry, name, chat.lastModel) : undefined;
		const choice = kept ?? await balancer.choose(ctx.modelRegistry, name, { session, ...need, signal });
		signal?.throwIfAborted();
		if (!ctx.model || nameOf(ctx.model) !== nameOf(before)) return resolve(ctx, signal);
		// With every Plan empty, a chat on a real model goes on there, and a Pool name reaches the Pool provider's 429.
		if ("refused" in choice) return moves.begin(ctx, pooled ? undefined : name, need);
		const model = nameOf(choice.model);
		if (sub) {
			// omp 19.9.1 applies the spawn's model grants and effort ceiling to an agent change, not to pi.setModel.
			await sessionOf(ctx)!.applyAgentModelChange({ kind: ctx.agent.id, patterns: [selectorOf(choice)] });
		} else if (model !== nameOf(before)) {
			if (!await pi.setModel(choice.model)) return;
			if (choice.level) pi.setThinkingLevel(choice.level as Parameters<ExtensionAPI["setThinkingLevel"]>[0]);
			const from = chat.lastModel === undefined || chat.lastModel === model ? undefined : modelLabel(ctx, chat.lastModel);
			if (from) ctx.ui.notify(`Pool ${name}: moved this chat from ${from} to ${choice.model.name} (${choice.reason})`, "info");
		}
		if (choice.plan) pinAccount(ctx.modelRegistry, session, choice.plan);
		return settle(model);
	};

	let unhook: (() => void) | undefined;
	pi.on("session_start", (_event, ctx) => {
		const agent = ctx.agent.kind === "main" || ctx.agent.kind === "sub" ? sessionOf(ctx)?.agent : undefined;
		unhook?.();
		// Role changes, prewalk and turns that omp starts itself reach a model call without `before_agent_start`.
		unhook = agent?.addBeforeModelCallHook((signal, context) => {
			if (ctx.model?.provider !== POOL_PROVIDER) return;
			const before = agent.state.messages;
			return resolve(ctx, signal).then(() => {
				const { messages } = agent.state;
				if (messages === before) return;
				// The new model reads another compaction or another view of it. omp 19.9.1 changes the session's messages, not the running turn's.
				const known = new Set(before);
				context.messages = [...messages, ...context.messages.slice(context.messages.findLastIndex(message => known.has(message)) + 1)];
			});
		});
	});
	pi.on("session_shutdown", () => {
		unhook?.();
		unhook = undefined;
	});

	pi.on("before_agent_start", (event, ctx) => {
		if (ctx.agent.kind === "sub") {
			if (event.reason === "revive") started = true;
			else startSubagent(ctx);
		} else if (ctx.agent.kind !== "main") return;
		return resolve(ctx);
	});
}

function modelLabel(ctx: ExtensionContext, model: string): string {
	const slash = model.indexOf("/");
	return ctx.modelRegistry.find(model.slice(0, slash), model.slice(slash + 1))?.name ?? model;
}
