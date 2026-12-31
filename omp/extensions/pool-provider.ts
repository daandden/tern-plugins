import { type Api, type AssistantMessage, type AssistantMessageEvent, type Context, createAssistantMessageEventStream, isUsageLimitOutcome, type Model, type SimpleStreamOptions, streamSimple } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI, ModelRegistry } from "@oh-my-pi/pi-coding-agent";
import { getBundledModels } from "@oh-my-pi/pi-catalog";
import { pinAccount, type PoolBalancer } from "./pool-balancer";
import { nameOf } from "./pool-chat";
import { type Pool, POOL_PROVIDER } from "./pool-file";

type EventStream = ReturnType<typeof createAssistantMessageEventStream>;

const API = "omp-tools-pool";

/**
 * The registry of the session that started last. omp keeps one handler per API for the process, so a starting
 * subagent's load replaces its parent's handler before the subagent's own `session_start`.
 */
const REGISTRY = Symbol.for("omp-tools.pool-registry");
const shared = globalThis as { [REGISTRY]?: ModelRegistry };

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
	const dearest = (rate: "input" | "output" | "cacheRead" | "cacheWrite") => Math.max(0, ...members.map(model => model.cost[rate]));
	return {
		id: pool.name,
		name: `Pool ${pool.name}`,
		reasoning: false,
		input: members.every(model => model.input.includes("image")) ? ["text" as const, "image" as const] : ["text" as const],
		cost: { input: dearest("input"), output: dearest("output"), cacheRead: dearest("cacheRead"), cacheWrite: dearest("cacheWrite") },
		contextWindow: Number.isFinite(contextWindow) ? contextWindow : 200_000,
		maxTokens: Number.isFinite(maxTokens) ? maxTokens : 32_000,
	};
}

function textTokens(context: Context): number {
	let characters = 0;
	for (const message of context.messages) {
		if (typeof message.content === "string") characters += message.content.length;
		else for (const part of message.content) if ("text" in part && typeof part.text === "string") characters += part.text.length;
	}
	return Math.ceil(characters / 4);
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

export function registerPools(pi: ExtensionAPI, balancer: PoolBalancer): void {
	pi.on("session_start", (_event, ctx) => {
		shared[REGISTRY] = ctx.modelRegistry;
	});

	const forward = async (pooled: Model<Api>, context: Context, options: SimpleStreamOptions | undefined, out: EventStream) => {
		const models = shared[REGISTRY];
		if (!models) throw new Error(`Pool ${pooled.id} is not ready: no session has started`);
		// A session id of its own: pinning an account to the chat's id would move the chat and lose its cache.
		const session = `${options?.sessionId}:${POOL_PROVIDER}/${pooled.id}`;
		const need = { session, contextTokens: textTokens(context), signal: options?.signal };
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
			const events = streamSimple(model, context, { ...options, ...effort, sessionId: session, apiKey: models.resolver(model, session) });
			refusal = await relay(events, out, () => balancer.refuse(session));
			if (!refusal) return;
		}
	};

	pi.registerProvider(POOL_PROVIDER, {
		baseUrl: "https://pool.invalid/",
		apiKey: "a Pool has no key of its own",
		api: API,
		models: balancer.pools.map(modelOf),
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
