import { type Api, type AssistantMessage, type AssistantMessageEvent, type Context, createAssistantMessageEventStream, isUsageLimitOutcome, type Model, reachesBudgetedHost, type SimpleStreamOptions, streamSimple } from "@oh-my-pi/pi-ai";
import { Tokenizer } from "@oh-my-pi/pi-agent-core";
import { AgentRegistry, type AgentSession, type ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { clampProviderContextImageBytes, clampProviderContextImages } from "@oh-my-pi/pi-coding-agent/session/provider-image-budget";
import { getBundledModels } from "@oh-my-pi/pi-catalog";
import { resolveImageCountBudget } from "@oh-my-pi/pi-catalog/compat/request-size";
import { pinAccount, PoolBalancer } from "./pool-balancer";
import { nameOf, sessionOf } from "./pool-chat";
import { type Pool, POOL_PROVIDER } from "./pool-file";

type EventStream = ReturnType<typeof createAssistantMessageEventStream>;

const API = "omp-tools-pool";

/** Who sent a helper whose session id names no live session, such as some title requests: the chat that started last. */
const SENDER = Symbol.for("omp-tools.pool-sender");
const shared = globalThis as { [SENDER]?: Sender };

const NO_USAGE: AssistantMessage["usage"] = {
	input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
};

function bundled(selector: string): Model | undefined {
	const slash = selector.indexOf("/");
	const id = selector.slice(slash + 1);
	const models = getBundledModels(selector.slice(0, slash) as Parameters<typeof getBundledModels>[0]) ?? [];
	return models.find(model => model.id === id) ?? models.find(model => model.id === id.slice(0, id.lastIndexOf(":")));
}

function modelOf(pool: Pool) {
	const members = "selectors" in pool ? pool.selectors.map(bundled).filter(model => model !== undefined) : [];
	const smallest = (values: (number | null | undefined)[], fallback: number) =>
		values.reduce<number>((least, value) => Math.min(least, value ?? least), members.length > 0 ? Number.POSITIVE_INFINITY : fallback);
	const contextWindow = smallest(members.map(model => model.contextWindow), 200_000);
	const maxTokens = smallest(members.map(model => model.maxTokens), 32_000);
	const limits = members.map(model => resolveImageCountBudget(model, reachesBudgetedHost(model)));
	const dearest = (rate: "input" | "output" | "cacheRead" | "cacheWrite") => Math.max(0, ...members.map(model => model.cost[rate]));
	return {
		id: pool.name,
		name: `Pool ${pool.name}`,
		reasoning: false,
		input: members.every(model => model.input.includes("image")) ? ["text" as const, "image" as const] : ["text" as const],
		imageCountBudget: limits.length && limits.every(limit => limit !== undefined) ? Math.min(...limits) : undefined,
		cost: { input: dearest("input"), output: dearest("output"), cacheRead: dearest("cacheRead"), cacheWrite: dearest("cacheWrite") },
		contextWindow: Number.isFinite(contextWindow) ? contextWindow : 200_000,
		maxTokens: Number.isFinite(maxTokens) ? maxTokens : 32_000,
	};
}

type Sender = Pick<AgentSession, "modelRegistry" | "sessionId" | "settings">;

/** A subagent can have accounts and settings of its own, so a helper gets those of the session that sent it. omp 19.9.1 adds to a session's id for some helpers. */
function senderOf(sessionId: string | undefined): Sender | undefined {
	const owners = AgentRegistry.global().list().flatMap(({ session }) => {
		const owner = session as AgentSession | null;
		return owner && sessionId?.startsWith(owner.sessionId) ? [owner] : [];
	});
	// One id can begin with another, and the longest match is the sender.
	return owners.toSorted((a, b) => b.sessionId.length - a.sessionId.length)[0] ?? shared[SENDER];
}

function contextTokens({ systemPrompt = [], messages, tools = [] }: Context): number {
	const tokenizer = new Tokenizer();
	return tokenizer.countMessages(messages)
		+ tokenizer.countTokens([...systemPrompt, ...tools.map(({ name, description, parameters }) => JSON.stringify([name, description, parameters]))]);
}

async function relay(events: AsyncIterable<AssistantMessageEvent>, out: EventStream, onRefusal: () => void): Promise<AssistantMessageEvent | undefined> {
	let start: AssistantMessageEvent | undefined;
	let answered = false;
	for await (const event of events) {
		if (event.type === "error" && isUsageLimitOutcome(event.error.errorStatus, event.error.errorMessage)) {
			onRefusal();
			if (!answered) return event;
		}
		if (event.type === "start") {
			start = event;
			continue;
		}
		if (start) out.push(start);
		start = undefined;
		answered = true;
		out.push(event);
	}
	return undefined;
}

export function registerPools(pi: ExtensionAPI, pools: readonly Pool[]): void {
	pi.on("session_start", (_event, ctx) => {
		const session = sessionOf(ctx);
		if (session && (ctx.agent.kind === "main" || !shared[SENDER])) shared[SENDER] = session;
	});

	const forward = async (pooled: Model<Api>, context: Context, options: SimpleStreamOptions | undefined, out: EventStream) => {
		const sender = senderOf(options?.sessionId);
		if (!sender) throw new Error(`Pool ${pooled.id} is not ready: no session has started`);
		const models = sender.modelRegistry;
		const balancer = new PoolBalancer(pools, sender.settings);
		// A session id of its own: pinning an account to the chat's id would move the chat and lose its cache.
		// A subagent's name can be the id of its label request, and a new chat uses the names again.
		const id = options?.sessionId?.startsWith(sender.sessionId) ? options.sessionId : `${sender.sessionId}:${options?.sessionId}`;
		const session = `${id}:${POOL_PROVIDER}/${pooled.id}`;
		const need = { session, contextTokens: contextTokens(context), signal: options?.signal };
		const tried = new Set<string>();
		let refusal: AssistantMessageEvent | undefined;
		while (true) {
			const choice = await balancer.choose(models, pooled.id, { ...need, tried });
			if ("refused" in choice) {
				if (refusal) return void out.push(refusal);
				throw Object.assign(new Error(choice.message), choice.refused === "empty" && { status: 429 });
			}
			const { model, level, plan } = choice;
			tried.add(nameOf(model));
			if (plan) pinAccount(models, session, plan);
			const effort = level === undefined || level === "auto" ? {}
				: level === "off" ? { disableReasoning: true }
				: { reasoning: level as SimpleStreamOptions["reasoning"], disableReasoning: false };
			const limited = clampProviderContextImageBytes(clampProviderContextImages(context, model), model);
			const events = streamSimple(model, limited, { ...options, ...effort, sessionId: session, apiKey: models.resolver(model, session) });
			refusal = await relay(events, out, () => balancer.refuse(models, session));
			if (!refusal) return;
		}
	};

	pi.registerProvider(POOL_PROVIDER, {
		baseUrl: "https://pool.invalid/",
		apiKey: "a Pool has no key of its own",
		api: API,
		models: pools.map(modelOf),
		streamSimple(model, context, options) {
			const out = createAssistantMessageEventStream();
			forward(model, context, options, out).catch((error: unknown) => {
				const aborted = options?.signal?.aborted === true;
				const failed: AssistantMessage = {
					role: "assistant", content: [], api: model.api, provider: model.provider, model: model.id,
					usage: NO_USAGE, stopReason: aborted ? "aborted" : "error",
					errorMessage: error instanceof Error ? error.message : String(error),
					errorStatus: (error as { status?: number } | undefined)?.status,
					timestamp: Date.now(),
				};
				out.push({ type: "error", reason: aborted ? "aborted" : "error", error: failed });
			});
			return out;
		},
	});
}
