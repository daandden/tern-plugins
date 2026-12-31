import type { AssistantMessage, Model, Usage } from "@oh-my-pi/pi-ai";
import { canReplayRemoteCompaction } from "@oh-my-pi/pi-agent-core";
import { isPromptCachePersistent } from "@oh-my-pi/pi-catalog/compat/prompt-cache-persistent";
import { AgentRegistry, type AgentSession, type ExtensionContext, type ModelRegistry, type SessionEntry } from "@oh-my-pi/pi-coding-agent";
import { observedPromptCacheTier, promptCacheTtlMs, resolvePromptCacheTier } from "@oh-my-pi/pi-coding-agent/session/cache-warmer";

export const POOL_ENTRY = "omp-tools.pool";

export interface PoolEntryData {
	readonly pool: string;
	readonly model: string;
}

export const nameOf = (model: Pick<Model, "provider" | "id">) => `${model.provider}/${model.id}`;

export const selectsModel = (selector: string, model: string) => selector === model || selector.startsWith(`${model}:`);

/** The registry types a session as one that may run elsewhere, which the one that runs this load of the plugin never does. */
export const sessionOf = (ctx: ExtensionContext) =>
	(AgentRegistry.global().get(ctx.agent.id)?.session as AgentSession | null | undefined) ?? undefined;

/** omp's own switches, which it undoes itself: a retry fallback, its return, and prewalk. */
const OMP_SWITCHES = new Set(["fallback", "prewalk"]);

export function membership(branch: readonly SessionEntry[]): PoolEntryData | undefined {
	for (let index = branch.length - 1; index >= 0; index--) {
		const entry = branch[index]!;
		if (entry.type === "custom" && entry.customType === POOL_ENTRY) return entry.data as PoolEntryData;
		if (entry.type === "model_change" && !entry.resolvedModelIsFallback && !OMP_SWITCHES.has(entry.role ?? "default")) return undefined;
	}
	return undefined;
}

export function cacheLifetimeMs(model: Model, registry: ModelRegistry, usage?: Usage): number {
	if (isPromptCachePersistent(model)) return Number.POSITIVE_INFINITY;
	const tier = (usage && observedPromptCacheTier(usage)) ?? resolvePromptCacheTier(model, undefined, registry.isUsingOAuth(model));
	return promptCacheTtlMs(model, tier ?? "short");
}

/** omp's `SHAKE_DELTA_TYPE`, which it does not export to plugins: old tool output was cut from the history. */
const SHAKE_ENTRY = "shake-delta-v1";

/** omp's rule: a side request extends the cache's life only if it read all that the reply left there. */
function readsCacheOf(reply: AssistantMessage, side: Extract<SessionEntry, { type: "model_usage" }>): boolean {
	return side.provider === reply.provider && side.model === reply.model
		&& side.usage.cacheRead >= reply.usage.cacheRead + reply.usage.cacheWrite;
}

export interface ChatState {
	readonly lastModel: string | undefined;
	readonly cached: boolean;
	readonly reads: (model: Model) => boolean;
}

export function chatState(branch: readonly SessionEntry[], registry: ModelRegistry): ChatState {
	let reply: AssistantMessage | undefined;
	let touchedAt = 0;
	let rewritten = false;
	let switched = false;
	let compacted: Record<string, unknown> | undefined;
	for (const entry of branch) {
		if (entry.type === "reset_boundary") {
			reply = undefined;
			compacted = undefined;
		} else if (entry.type === "compaction") {
			rewritten = true;
			compacted = entry.preserveData;
		} else if (entry.type === "custom" && entry.customType === SHAKE_ENTRY) {
			rewritten = true;
		} else if (entry.type === "model_change" || entry.type === "thinking_level_change" || entry.type === "service_tier_change") {
			switched = true;
		} else if (entry.type === "model_usage") {
			// A refresh that missed left no cache behind unless it wrote one.
			if (entry.cacheRefresh) touchedAt = entry.cacheRefresh.hit || entry.usage.cacheWrite > 0 ? entry.cacheRefresh.sentAt : 0;
			else if (entry.conversationReadAt && reply && !switched && readsCacheOf(reply, entry)) touchedAt = Math.max(touchedAt, entry.conversationReadAt);
		} else if (entry.type === "message" && entry.message.role === "assistant" && entry.message.stopReason !== "error") {
			reply = entry.message;
			touchedAt = reply.timestamp;
			rewritten = switched = false;
		}
	}
	const reads = (model: Model) => canReplayRemoteCompaction(compacted, model);
	const model = reply && registry.find(reply.provider, reply.model);
	if (!reply || !model) return { lastModel: undefined, cached: false, reads };
	const expires = touchedAt + cacheLifetimeMs(model, registry, reply.usage);
	return { lastModel: nameOf(model), cached: !rewritten && Date.now() < expires, reads };
}
