import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import type { ImageContent } from "@oh-my-pi/pi-ai";
import type { CreateAgentSessionOptions, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import {
	AgentRegistry,
	AgentSession,
	createAgentSession,
	createSubagentSettings,
	SessionManager,
} from "@oh-my-pi/pi-coding-agent";
import { MCPManager, type MCPManagerApi } from "@oh-my-pi/pi-coding-agent/mcp";
import { cfgDisplayCacheMissMarker } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { prompt } from "@oh-my-pi/pi-utils";
import btwPrompt from "./btw.md" with { type: "text" };
import type { SideQuestionRecovery } from "./side-question-recovery";
import { DENIED, SideTopic } from "./side-question-topic";
import { commandInstructions } from "./side-question-command";

/** Native tools a Side question may use while the main session has them on. */
const READ_TOOLS = ["read", "grep", "glob", "find", "lsp"];
const KEENABLE_SEARCH = "mcp__keenable_search_web_pages";
const KEENABLE_FETCH = "mcp__keenable_fetch_page_content";
const KEENABLE_SIDE_SCOPE = "omp-tools:side-question";

function keenableTools() {
	const manager = MCPManager.instance();
	if (!manager) return [];
	const search = keenableTool(manager, KEENABLE_SEARCH);
	const fetch = keenableTool(manager, KEENABLE_FETCH);
	if (!search || !fetch) return [];
	return [search, fetch].map(tool => ({
		name: tool.name,
		label: tool.label,
		description: tool.description,
		parameters: tool.parameters,
		strict: tool.strict,
		approval: tool.approval,
		mcpServerName: tool.mcpServerName,
		mcpToolName: tool.mcpToolName,
		mcpReadOnlyHint: tool.mcpReadOnlyHint,
		async execute(...[toolCallId, params, onUpdate, ctx, signal]: Parameters<typeof tool.execute>) {
			const source = keenableTool(manager, tool.name);
			if (!source) throw new Error(`Keenable is unavailable. Reconnect the keenable MCP server to use ${tool.name}.`);
			const invocationId = `${toolCallId}:${crypto.randomUUID()}`;
			const release = manager.trackToolCall(KEENABLE_SIDE_SCOPE, invocationId);
			try {
				return await source.execute(invocationId, params, onUpdate, ctx, signal);
			} finally {
				release();
			}
		},
	}));
}

function keenableTool(manager: MCPManagerApi, name: string) {
	if (!manager.getConnectedServers().includes("keenable")) return undefined;
	return manager.getTools().find(tool => tool.name === name && tool.mcpServerName === "keenable");
}

const CANCELLED_NOTE = "The user cancelled the previous side question. Do not answer it.";

type AgentRef = NonNullable<ReturnType<AgentRegistry["get"]>>;

/**
 * The mirror's own registry, out of the Agent Hub, so nothing can message or
 * list the mirror. Lookups of ids it does not hold fall back to the global
 * registry, so `read agent://<id>` also finds a main-session agent that has
 * not published output yet.
 */
class SideQuestionRegistry extends AgentRegistry {
	override get(id: string): AgentRef | undefined {
		return super.get(id) ?? AgentRegistry.global().get(id);
	}

	override list(): AgentRef[] {
		const own = super.list();
		const ids = new Set(own.map(ref => ref.id));
		return [...own, ...AgentRegistry.global().list().filter(ref => !ids.has(ref.id))];
	}
}

/** The shortfall OMP's cache-miss marker ignores, as noise or below the cacheable floor. */
const MIN_CACHE_FOOTPRINT = 2048;

interface PromptUsage {
	input: number;
	cacheRead: number;
	cacheWrite: number;
}

/**
 * Tokens a request wrote to the cache again instead of reading them, when
 * that is more than OMP's 2048-token floor. `expectedPrompt` is the prompt the
 * request should find cached. Providers that write no cache (implicit
 * caching, Codex) never count, as in OMP's marker.
 */
export function cacheMissTokens(expectedPrompt: number | undefined, usage: PromptUsage): number | undefined {
	if (expectedPrompt === undefined || expectedPrompt < MIN_CACHE_FOOTPRINT || usage.cacheWrite <= 0) return undefined;
	const missing = expectedPrompt - usage.cacheRead;
	return missing > MIN_CACHE_FOOTPRINT ? missing : undefined;
}

function promptTokens(usage: PromptUsage): number {
	return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** The prompt size of a finished request, from an assistant message's usage; undefined for none or a cut-off one. */
function requestPrompt(message: unknown): number | undefined {
	const { role, usage, stopReason } = message as { role?: string; usage?: PromptUsage; stopReason?: string };
	if (role !== "assistant" || !usage || stopReason === "aborted" || stopReason === "error") return undefined;
	const tokens = promptTokens(usage);
	return tokens > 0 ? tokens : undefined;
}

/** A Side question thread's first request, which the next thread's first one should find cached. */
interface ThreadStart {
	/** Ids of the selected entries the thread's history started from. */
	entryIds: readonly string[];
	prompt: number;
}

export function sharedPrefixPrompt(earlier: ThreadStart | undefined, entryIds: readonly string[]): number | undefined {
	if (!earlier || earlier.entryIds.length > entryIds.length) return undefined;
	return earlier.entryIds.every((id, i) => id === entryIds[i]) ? earlier.prompt : undefined;
}

class CacheMissTracker {
	readonly #expected: Map<string, number | undefined>;
	readonly #observed = new Set<string>();
	readonly #onFirstPrompt: (route: string, prompt: number) => void;

	constructor(expected: Map<string, number | undefined>, onFirstPrompt: (route: string, prompt: number) => void) {
		this.#expected = expected;
		this.#onFirstPrompt = onFirstPrompt;
	}

	observe(message: unknown): number | undefined {
		const prompt = requestPrompt(message);
		if (prompt === undefined) return undefined;
		const { provider, model, usage } = message as { provider?: string; model?: string; usage: PromptUsage };
		if (!provider || !model) return undefined;
		const route = `${provider}\0${model}`;
		const missed = cacheMissTokens(this.#expected.get(route), usage);
		this.#expected.set(route, prompt);
		if (!this.#observed.has(route)) {
			this.#observed.add(route);
			this.#onFirstPrompt(route, prompt);
		}
		return missed;
	}
}

export class SideQuestionCache {
	readonly #latest = new Map<string, ThreadStart>();

	thread(entryIds: readonly string[]): CacheMissTracker {
		const snapshotAtOpen = new Map(
			Array.from(this.#latest, ([route, earlier]) => [route, sharedPrefixPrompt(earlier, entryIds)]),
		);
		return new CacheMissTracker(snapshotAtOpen, (route, prompt) => {
			this.#latest.set(route, { entryIds, prompt });
		});
	}
}

const caches = new WeakMap<AgentSession, SideQuestionCache>();

function cacheOf(main: AgentSession): SideQuestionCache {
	let cache = caches.get(main);
	if (!cache) caches.set(main, (cache = new SideQuestionCache()));
	return cache;
}

type ModelUsage = Parameters<SessionManager["appendModelUsage"]>[0];
type UsageMessage = { role?: string } & Partial<Omit<ModelUsage, "purpose" | "role">>;

/**
 * Records a mirror request's usage in the main session's ledger, as OMP does
 * for cache warms and judge calls, so Side question cost is counted and
 * outlives the deleted fork. A ledger entry is not a message; the main agent
 * never sees it. Dropped once the main session manager is on another transcript.
 * `readsConversation` marks a request that replayed the main conversation, so
 * omp counts its cache read as a use of the main prompt cache.
 */
export function recordSideQuestionUsage(ledger: SessionManager, sessionId: string, message: unknown, readsConversation = false): void {
	const { role, api, provider, model, usage, stopReason, errorMessage, timestamp } = message as UsageMessage & { timestamp?: number };
	if (role !== "assistant" || !usage || !api || !provider || !model || !stopReason) return;
	ledger.appendModelUsage(
		{
			purpose: "side-question", api, provider, model, usage, stopReason, errorMessage,
			...(readsConversation ? { conversationReadAt: timestamp } : {}),
		},
		{ sessionId, parentId: ledger.getLeafId() },
	);
}

/**
 * Copies each usage entry the mirror records off its own transcript (cache
 * warms, judge calls) to the main ledger as `side-question:<purpose>`; the
 * fork that holds the original is deleted on dispose.
 */
export function forwardSideQuestionUsage(fork: SessionManager, ledger: SessionManager, sessionId: string): void {
	const append = fork.appendModelUsage.bind(fork);
	fork.appendModelUsage = (usage, owner) => {
		ledger.appendModelUsage(
			{ ...usage, purpose: `side-question:${usage.purpose}` },
			{ sessionId, parentId: ledger.getLeafId() },
		);
		return append(usage, owner);
	};
}

type ForkEntry = ReturnType<SessionManager["getBranch"]>[number];

const PENDING_ASK =
	"The user is answering this question now. The answer is not known here. Do not call ask again.";
const PENDING_CALL =
	"This call is still running in the main conversation. Its result is not known here. Do not call it again.";

// The fork opens on the file's last entry, which after a `/tree` jump with no new prompt is on an abandoned branch.
function selectMainBranch(fork: SessionManager, leafId: string | null): void {
	if (leafId === null) return fork.resetLeaf();
	if (!fork.getEntry(leafId)) {
		throw new Error(`The main session's selected entry ${leafId} is not in its saved transcript.`);
	}
	fork.branch(leafId);
}

function historyEntryIds(branch: readonly ForkEntry[]): string[] {
	const compaction = branch.findLastIndex(entry => entry.type === "compaction");
	return branch.slice(Math.max(compaction, 0)).map(entry => entry.id);
}

// Only calls the main turn is still running get a result; the mirror's context
// drops the others as the host drops interrupted calls. An "aborted" result made
// the model ask the user again.
function closePendingCalls(fork: SessionManager, running: ReadonlySet<string>): void {
	const answered = new Set<string>();
	let last: ForkEntry | undefined;
	for (const entry of fork.getBranch()) {
		if (entry.type !== "message") continue;
		if (entry.message.role === "toolResult") answered.add(entry.message.toolCallId);
		if (entry.message.role === "assistant") last = entry;
	}
	if (last?.type !== "message" || last.message.role !== "assistant") return;
	for (const block of last.message.content) {
		if (block.type !== "toolCall" || answered.has(block.id) || !running.has(block.id)) continue;
		fork.appendMessage({
			role: "toolResult",
			toolCallId: block.id,
			toolName: block.name,
			content: [{ type: "text", text: block.name === "ask" ? PENDING_ASK : PENDING_CALL }],
			details: { __synthetic: true, source: "side_question_pending", executed: false },
			isError: false,
			timestamp: Date.now(),
		});
	}
}

export interface SideQuestionToolCall {
	id: string;
	name: string;
	/** The call's main argument (path, pattern, or query), for one line in the view. */
	target: string;
	status: "running" | "done" | "error";
}

export interface SideQuestionCallbacks {
	/** A new assistant message starts; its text follows through `onText`. */
	onMessageStart(): void;
	/** Text so far of the assistant message being streamed. */
	onText(text: string): void;
	onToolCall(call: SideQuestionToolCall): void;
	onRecovery(event: SideQuestionRecovery): void;
	/** A request missed the cache by this many tokens; only while OMP's Cache Miss Marker setting is on. */
	onCacheMiss(tokens: number): void;
}

function toolCallTarget(args: unknown): string {
	if (!args || typeof args !== "object") return "";
	const record = args as Record<string, unknown>;
	for (const key of ["path", "pattern", "query", "url", "command", "paths", "symbol", "file", "action"]) {
		const value = record[key];
		if (typeof value === "string" && value.trim()) return value.trim().replace(/\s+/g, " ");
		if (Array.isArray(value) && value.length > 0) return value.map(String).join(" ");
	}
	return "";
}

function assistantText(message: { content?: unknown } | undefined): string {
	if (!message || !Array.isArray(message.content)) return "";
	return message.content
		.filter((part): part is { type: "text"; text: string } => part?.type === "text" && typeof part.text === "string")
		.map(part => part.text)
		.join("")
		.trim();
}

/**
 * The registry can hold a remote handle (a worker-homed or peer session)
 * without the local transcript and services a mirror forks, so only the
 * host's own class counts.
 */
function liveSession(ctx: ExtensionContext): AgentSession | undefined {
	const session = AgentRegistry.global().get(ctx.agent.id)?.session;
	return session instanceof AgentSession ? session : undefined;
}

/** Whether a Side question can run here: a live main session with a saved transcript. */
export function sideQuestionsAvailable(ctx: ExtensionContext): boolean {
	return ctx.agent.kind === "main" && !!ctx.sessionManager.getSessionFile() && !!liveSession(ctx)?.model;
}

declare const sideQuestionKey: unique symbol;
/** The prompt cache key every Side question thread of one main session shares. */
export type SideQuestionCacheKey = string & { readonly [sideQuestionKey]: true };

export function sideQuestionCacheKey(mainSessionId: string): SideQuestionCacheKey {
	return `${mainSessionId}:side-question:v1` as SideQuestionCacheKey;
}

type StreamOptions = Parameters<AgentSession["agent"]["streamFn"]>[2];

/**
 * Options for every mirror request. Codex routes on `parentSessionId`, and a
 * later thread read the earlier one's cached prefix only over SSE: 10 of 10
 * runs, against 0 of 5 on a new websocket with the same key.
 */
export function sideQuestionStreamOptions(
	key: SideQuestionCacheKey,
	options: StreamOptions,
): NonNullable<StreamOptions> & { preferWebsockets: false; parentSessionId: SideQuestionCacheKey } {
	return { ...options, preferWebsockets: false, parentSessionId: key };
}

/** No system prompt or tool list: copying the main ones let a Side question call `ask`, `bash`, and `write`. */
type MirrorSessionInput = Pick<
	CreateAgentSessionOptions,
	| "cwd"
	| "costGate"
	| "sessionManager"
	| "model"
	| "thinkingLevel"
	| "providerSessionId"
	| "modelRegistry"
	| "authStorage"
	| "settings"
	| "agentId"
	| "parentAgentId"
	| "localProtocolOptions"
	| "preloadedPreparedExtensions"
	| "preloadedExtensionPaths"
	| "extensionRoots"
> & { agentId: string; cacheKey: SideQuestionCacheKey; main: AgentSession };

/** The tools of `mirror` that a Side question may call now. */
function allowedReads(mirror: AgentSession, main: AgentSession): string[] {
	const enabled = main.getEnabledToolNames();
	return mirror.agent.state.tools.map(tool => tool.name).filter(name =>
		name === KEENABLE_SEARCH || name === KEENABLE_FETCH || (READ_TOOLS.includes(name) && enabled.includes(name)),
	);
}

async function createMirrorSession({ cacheKey, main, ...input }: MirrorSessionInput): Promise<AgentSession> {
	// `SideTopic` renames a blocked call to this tool. It must be in the session's registry: omp
	// rebuilds the active tools from there, for example when a backup model takes over.
	const denied: NonNullable<CreateAgentSessionOptions["customTools"]>[number] = {
		name: DENIED,
		label: "Blocked Side question tool",
		description: "Unavailable operation.",
		parameters: { type: "object", properties: {} },
		approval: "read",
		execute: async () => {
			throw new Error(`Only these reads are allowed: ${allowedReads(session, main).join(", ") || "none"}.`);
		},
	};
	const customTools = [...keenableTools(), denied];
	const { session } = await createAgentSession({
		...input,
		// `restrictToolNames` turns LSP off by default, and keeps it read-only when it is on.
		enableLsp: true,
		toolNames: [...READ_TOOLS, ...customTools.map(tool => tool.name)],
		customTools,
		allowRestrictedCustomTools: true,
		restrictToolNames: true,
		providerPromptCacheKey: cacheKey,
		hasUI: false,
		agentDisplayName: "side question",
		// A child session: binds no process-wide state and keeps the shared
		// `local://` mapping to itself instead of installing a global override.
		parentTaskPrefix: input.agentId,
		agentRegistry: new SideQuestionRegistry(),
		disableExtensionDiscovery: true,
	});
	const stream = session.agent.streamFn;
	session.agent.streamFn = (model, context, options) =>
		stream(model, context, sideQuestionStreamOptions(cacheKey, options));
	return session;
}

/** One thread of Side questions: a mirror session that keeps its own history until disposed. */
export class SideQuestionThread {
	readonly #session: AgentSession;
	readonly #file: string;
	readonly #main: AgentSession;
	/** The main transcript whose ledger gets this thread's usage. */
	readonly #ledgerSessionId: string;
	readonly #cache: CacheMissTracker;
	readonly #topic: SideTopic;
	#running = false;
	#disposed = false;
	/** The last question was cancelled; its prompt stays in the history, so the next one says so. */
	#lastCancelled = false;

	private constructor(
		session: AgentSession,
		file: string,
		main: AgentSession,
		ledgerSessionId: string,
		selectedEntries: readonly string[],
	) {
		this.#session = session;
		this.#file = file;
		this.#main = main;
		this.#ledgerSessionId = ledgerSessionId;
		this.#cache = cacheOf(main).thread(selectedEntries);
		this.#topic = new SideTopic(main);
	}

	static async open(ctx: ExtensionContext, signal: AbortSignal): Promise<SideQuestionThread> {
		const main = liveSession(ctx);
		const parentFile = ctx.sessionManager.getSessionFile();
		const model = main?.model;
		if (!main || !parentFile || !model) throw new Error("Side questions need a saved main session.");
		if (signal.aborted) throw new DOMException("Side question cancelled", "AbortError");
		const selectedLeaf = main.sessionManager.getLeafId();
		const runningCalls = new Set(main.isStreaming ? main.runToolCallIds : []);
		await main.sessionManager.ensureOnDisk();
		await main.sessionManager.flush();

		const id = `SideQuestion-${crypto.randomUUID()}`;
		// Outside the sessions tree: omp-stats and the Agent Hub scan it, and
		// would count the mirror's usage again on top of the main ledger copy.
		const sessionDir = await fs.mkdtemp(path.join(os.tmpdir(), "omp-side-question-"));
		const file = path.join(sessionDir, `${id}.jsonl`);
		// The mirror reads the main session's `local://` files (pasted images,
		// large pastes) in place, as OMP's `/tan` does: a snapshot of the main
		// mapping, since the main session manager can switch transcripts.
		const parentArtifactsDir = main.sessionManager.getArtifactsDir();
		const parentLocalSessionId = main.sessionManager.getSessionId();
		let fork: SessionManager;
		try {
			fork = await SessionManager.forkFrom(parentFile, ctx.cwd, sessionDir, undefined, {
				copyArtifacts: false,
				suppressBreadcrumb: true,
				sessionFile: file,
				resetInheritedCost: true,
			});
		} catch (error) {
			await removeFork(file);
			throw error;
		}
		forwardSideQuestionUsage(fork, main.sessionManager, parentLocalSessionId);

		let mirror: AgentSession | undefined;
		const parentPreparedExtensions = main.preparedExtensions;
		const parentExtensionPaths = main.extensionPaths;
		const parentExtensionRoots = main.effectiveExtensionRoots;
		let selectedEntries: string[];
		try {
			selectMainBranch(fork, selectedLeaf);
			selectedEntries = historyEntryIds(fork.getBranch());
			closePendingCalls(fork, runningCalls);
			mirror = await createMirrorSession({
				main,
				cwd: ctx.cwd,
				costGate: main.costGate,
				sessionManager: fork,
				model,
				thinkingLevel: main.configuredThinkingLevel(),
				providerSessionId: `${main.sessionId}:side-question:${id}`,
				cacheKey: sideQuestionCacheKey(main.sessionId),
				modelRegistry: main.modelRegistry,
				authStorage: main.modelRegistry.authStorage,
				settings: createSubagentSettings(main.settings),
				agentId: id,
				parentAgentId: ctx.agent.id,
				localProtocolOptions: {
					getArtifactsDir: () => parentArtifactsDir,
					getSessionId: () => parentLocalSessionId,
				},
				// The parent's extensions re-register its providers on the shared model registry.
				preloadedPreparedExtensions: parentPreparedExtensions?.length ? parentPreparedExtensions : undefined,
				preloadedExtensionPaths: parentExtensionPaths?.length ? [...parentExtensionPaths] : undefined,
				extensionRoots: () => parentExtensionRoots,
			});
		} catch (error) {
			try {
				await mirror?.dispose();
			} finally {
				await removeFork(file);
			}
			throw error;
		}
		return new SideQuestionThread(mirror, file, main, parentLocalSessionId, selectedEntries);
	}

	/** Run one question to its answer; follow-ups see the earlier questions, answers, and tool results. */
	async ask(
		question: string,
		callbacks: SideQuestionCallbacks,
		signal: AbortSignal,
		images?: ImageContent[],
		draftContext?: string,
	): Promise<string> {
		if (this.#disposed) throw new Error("This side question thread is closed.");
		if (signal.aborted) throw new DOMException("Side question cancelled", "AbortError");
		if (this.#running) throw new Error("A side question is already running.");
		this.#running = true;
		const calls = new Map<string, SideQuestionToolCall>();
		let text = "";
		const unsubscribe = this.#session.subscribe(event => {
			switch (event.type) {
				case "auto_retry_start":
				case "auto_retry_end":
				case "retry_fallback_applied":
					callbacks.onRecovery(event);
					break;
				case "message_start":
					if (event.message.role === "assistant") {
						text = "";
						callbacks.onMessageStart();
					}
					break;
				case "message_end": {
					recordSideQuestionUsage(this.#main.sessionManager, this.#ledgerSessionId, event.message, this.#topic.readsConversation);
					const missed = this.#cache.observe(event.message);
					if (missed !== undefined && cfgDisplayCacheMissMarker.get(this.#main.settings)) callbacks.onCacheMiss(missed);
					break;
				}
				case "message_update":
					if (event.assistantMessageEvent.type === "text_delta") {
						text += event.assistantMessageEvent.delta;
						callbacks.onText(text);
					}
					break;
				case "tool_execution_start": {
					const call: SideQuestionToolCall = {
						id: event.toolCallId,
						name: event.toolName,
						target: toolCallTarget(event.args),
						status: "running",
					};
					calls.set(call.id, call);
					callbacks.onToolCall(call);
					break;
				}
				case "tool_execution_end": {
					const call = calls.get(event.toolCallId);
					if (!call) break;
					call.status = event.isError ? "error" : "done";
					callbacks.onToolCall(call);
					break;
				}
			}
		});
		const abort = () => void this.#session.abort();
		signal.addEventListener("abort", abort, { once: true });
		const agent = this.#session.agent;
		const stream = agent.streamFn;
		try {
			if (!agent.normalizedTools().length) throw new Error("Side questions require a model with structured tool calls.");
			const tools = this.toolNames;
			const roster = tools.length ? `Read-only tools: ${tools.join(", ")}.` : "No tools are available.";
			const toolInstructions = [
				roster,
				commandInstructions(tools),
				tools.includes(KEENABLE_SEARCH) ? "" : "Web search and page fetch are unavailable.",
			].filter(Boolean).join("\n");
			const promptText = prompt.render(btwPrompt, { question, toolInstructions });
			const message = this.#lastCancelled ? `${CANCELLED_NOTE}\n${promptText}` : promptText;
			const submittedAt = Date.now();
			const draft = draftContext === undefined ? undefined : {
				type: "text" as const,
				text: `\n\nUnsaved Ask card answers for this Side question:\n${draftContext}`,
			};
			const notice = this.#main.runToolCallIds.size
				? `${toolInstructions}\nFor pending ask: ${PENDING_ASK} For other pending calls: ${PENDING_CALL}`
				: toolInstructions;
			const request = this.#topic.request(stream, submittedAt, notice, tools, signal);
			agent.streamFn = request;
			if (draft) {
				agent.streamFn = (model, context, options) => {
					const index = context.messages.findLastIndex(item => item.role === "user" && item.timestamp === submittedAt);
					const user = context.messages[index];
					if (user?.role !== "user") return request(model, context, options);
					const messages = context.messages.slice();
					const content = typeof user.content === "string"
						? [{ type: "text" as const, text: user.content }]
						: user.content;
					messages[index] = {
						...user,
						content: [...content, draft, ...(model.input.includes("image") ? images ?? [] : [])],
					};
					return request(model, { ...context, messages }, options);
				};
			}
			if (signal.aborted) throw new DOMException("Side question cancelled", "AbortError");
			await this.#session.prompt(message, { attribution: "user", images: draft ? undefined : images, submittedAt });
			await this.#session.waitForIdle();
			const last = this.#session.getLastAssistantMessage();
			if (signal.aborted) throw new DOMException("Side question cancelled", "AbortError");
			if (this.#session.costCapRefusal) throw new Error(this.#session.costCapRefusal.message);
			if (last?.stopReason === "error") throw new Error(last.errorMessage || "The side question failed.");
			return assistantText(last);
		} catch (error) {
			this.#topic.release();
			throw error;
		} finally {
			agent.streamFn = stream;
			signal.removeEventListener("abort", abort);
			unsubscribe();
			this.#running = false;
			this.#lastCancelled = signal.aborted;
		}
	}

	get toolNames(): string[] {
		return allowedReads(this.#session, this.#main);
	}

	async dispose(): Promise<void> {
		if (this.#disposed) return;
		this.#disposed = true;
		try {
			await this.#session.abort();
			await this.#session.dispose();
		} finally {
			this.#topic.release();
			await removeFork(this.#file);
		}
	}
}

/** A thread opened on first use. A failed open is retried by the next `get`. */
export class LazySideQuestionThread {
	readonly #ctx: ExtensionContext;
	#thread: Promise<SideQuestionThread> | undefined;

	constructor(ctx: ExtensionContext) {
		this.#ctx = ctx;
	}

	/** The first caller's `signal` cancels the open; a cancelled open is retried by the next `get`. */
	get(signal: AbortSignal): Promise<SideQuestionThread> {
		if (!this.#thread) {
			const opening = SideQuestionThread.open(this.#ctx, signal);
			this.#thread = opening;
			opening.catch(() => {
				if (this.#thread === opening) this.#thread = undefined;
			});
		}
		return this.#thread;
	}

	/** Disposes the thread once it has opened, and settles when its files are removed; the next `get` opens a new one. */
	async dispose(): Promise<void> {
		const thread = this.#thread;
		this.#thread = undefined;
		await thread?.then(
			open => open.dispose(),
			() => {},
		);
	}
}

/** Removes the fork's temporary directory: the thread file and its artifacts. */
async function removeFork(file: string): Promise<void> {
	await fs.rm(path.dirname(file), { recursive: true, force: true });
}
