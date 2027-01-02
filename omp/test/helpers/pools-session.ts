import { afterEach, beforeAll, expect, setSystemTime } from "bun:test";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	type AssistantMessage,
	completeSimple,
	type Context,
	type Model,
	type StreamOptions,
	type UsageLimit,
	type UsageReport,
} from "@oh-my-pi/pi-ai";
import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai/utils/event-stream";
import {
	AgentRegistry,
	type AgentSession,
	AuthStorage,
	createAgentSession,
	type ExtensionAPI,
	type ExtensionUIContext,
	initTheme,
	ModelRegistry,
	SessionManager,
	Settings,
} from "@oh-my-pi/pi-coding-agent";
import { initializeExtensions } from "@oh-my-pi/pi-coding-agent/modes/runtime-init";
import { getAgentDir } from "@oh-my-pi/pi-utils";
import { codexToken } from "../support";

export const OPUS = "anthropic/claude-opus-5-6";
export const ASTRA = "openai-codex/gpt-6.3-astra";
export const SPARE = "google/gemini-3-pro-preview";
export const STRONG = `strong: [${OPUS}:high, ${ASTRA}:medium]\n`;

const HOUR = 3_600_000;
const EXTENSION = path.resolve(import.meta.dir, "../../extensions/pools.ts");

export type Account = "claude" | "claude-2" | "codex";

export interface PlanUsage {
	week: number;
	hours: number;
	short?: number;
}

export interface PoolRequest {
	model: string;
	account: Account | "unknown";
	effort: string | undefined;
	session: string | undefined;
	cacheKey: string | undefined;
	text: string;
	advisor: boolean;
}

export type Reply = string | { limit: true; resetMinutes?: number; after?: string } | { contextTokens: number } | { tool: string; args: Record<string, unknown> };

const providerOf = (account: Account) => (account === "codex" ? "openai-codex" : "anthropic");

function report(account: Account, usage: PlanUsage): UsageReport {
	const provider = providerOf(account);
	const now = Date.now();
	const limit = (id: string, windowId: string, durationMs: number, left: number, resetsAt?: number): UsageLimit => ({
		id,
		label: id,
		window: { id: windowId, label: windowId, durationMs, resetsAt },
		scope: { provider, windowId, shared: true },
		amount: { usedFraction: 1 - left, remainingFraction: left, unit: "percent" },
		status: left <= 0 ? "exhausted" : "ok",
	});
	const week = (id: string) => limit(id, "7d", 168 * HOUR, usage.week, now + usage.hours * HOUR);
	return {
		provider,
		fetchedAt: now,
		limits: account === "codex"
			? [week("openai-codex:primary")]
			: [limit("anthropic:5h", "5h", 5 * HOUR, usage.short ?? 1, now + 2 * HOUR), week("anthropic:7d")],
		metadata: { email: `${account}@example.com` },
	};
}

export async function until(what: string, predicate: () => boolean): Promise<void> {
	const end = performance.now() + 5000;
	while (!predicate()) {
		if (performance.now() > end) throw new Error(`Timed out waiting for ${what}`);
		await Bun.sleep(5);
	}
}

export async function poolsFixture(options: {
	pools?: string;
	usage?: Partial<Record<Account, PlanUsage | null>>;
	model?: string;
	roles?: Record<string, string>;
	settings?: Record<string, unknown>;
	tools?: string[];
	reply?: (request: PoolRequest) => Reply;
	spare?: boolean;
	ownSettings?: boolean;
	/** How long each usage report takes, in milliseconds. */
	usageDelay?: { current: number };
	resume?: string;
	dir?: string;
}) {
	const dir = options.dir ?? await fs.mkdtemp(path.join(os.tmpdir(), "pools-test-"));
	const id = `PoolsMain-${crypto.randomUUID()}`;
	const file = path.join(getAgentDir(), "pools.yml");
	const writePools = async (text: string | undefined) => {
		if (text === undefined) await fs.rm(file, { force: true });
		else await Bun.write(file, text);
	};
	await writePools(options.pools);
	const usage: Partial<Record<Account, PlanUsage | null>> = options.usage ?? {};
	const requests: PoolRequest[] = [];
	const notices: string[] = [];
	const errors: string[] = [];
	const accounts = Object.keys(usage) as Account[];
	const tokens = new Map(accounts.map(account => [
		account === "codex" ? codexToken({ chatgpt_account_id: account }) : `sk-ant-oat01-${account}`,
		account,
	]));

	const authStorage = await AuthStorage.create(":memory:");
	for (const provider of ["anthropic", "openai-codex"]) {
		const own = [...tokens].filter(([, account]) => providerOf(account) === provider);
		if (own.length > 0) {
			await authStorage.credentials.set(provider, own.map(([access, account]) => ({
				type: "oauth" as const,
				access,
				refresh: `refresh-${account}`,
				expires: Date.now() + 1000 * HOUR,
				email: `${account}@example.com`,
				accountId: account,
				orgId: `org-${account}`,
			})));
		}
		authStorage.usage.setProvider(provider, {
			id: provider,
			retainLastGoodOnFailure: false,
			async fetchUsage({ credential }) {
				if (options.usageDelay?.current) await Bun.sleep(options.usageDelay.current);
				const account = accounts.find(name => credential.email === `${name}@example.com`);
				const plan = account && usage[account];
				return plan ? report(account, plan) : null;
			},
		});
	}
	if (options.spare) await authStorage.credentials.set("google", { type: "api_key", key: "spare" });
	const settings = Settings.isolated({
		"compaction.enabled": false,
		"retry.enabled": true,
		"retry.maxRetries": 1,
		"retry.baseDelayMs": 1,
		"retry.maxDelayMs": 50,
		"marketplace.autoUpdate": "off",
		"advisor.enabled": false,
		"task.isolation.enabled": false,
		...options.settings,
	});
	for (const [role, model] of Object.entries(options.roles ?? {})) settings.setModelRole(role, model);
	const modelRegistry = new ModelRegistry(authStorage, path.join(dir, "models.yml"), options.ownSettings ? {} : { settings });

	const answer = (model: Model, context: Context, stream: StreamOptions & { reasoning?: string; effort?: string; thinking?: { level?: string } }) => {
		const request: PoolRequest = {
			model: `${model.provider}/${model.id}`,
			account: tokens.get(String(stream.apiKey)) ?? "unknown",
			effort: stream.effort ?? stream.reasoning ?? stream.thinking?.level?.toLowerCase(),
			session: stream.sessionId,
			cacheKey: stream.promptCacheKey ?? stream.sessionId,
			text: JSON.stringify(context.messages),
			advisor: context.tools?.some(tool => tool.name === "advise") ?? false,
		};
		requests.push(request);
		const reply = options.reply?.(request) ?? "ok";
		const call = typeof reply === "object" && "tool" in reply ? reply : undefined;
		const cacheRead = typeof reply === "object" && "contextTokens" in reply ? reply.contextTokens : 100;
		const limited = typeof reply === "object" && "limit" in reply ? reply : undefined;
		const toolCall = call && { type: "toolCall" as const, id: `call-${crypto.randomUUID()}`, name: call.tool, arguments: call.args };
		const message: AssistantMessage = {
			role: "assistant",
			content: toolCall ? [toolCall] : limited ? (limited.after ? [{ type: "text", text: limited.after }] : []) : [{ type: "text", text: typeof reply === "string" ? reply : "ok" }],
			api: model.api,
			provider: model.provider,
			model: model.id,
			usage: {
				input: 10, output: 1, cacheRead, cacheWrite: 10, totalTokens: 21 + cacheRead,
				cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
				...(model.provider === "anthropic" && { cttl: { ephemeral1h: 10 } }),
			},
			stopReason: limited ? "error" : toolCall ? "toolUse" : "stop",
			...(limited && { errorStatus: 429, errorMessage: `usage_limit_reached: You have hit your usage limit.${limited.resetMinutes ? ` retry-after-ms=${limited.resetMinutes * 60_000}` : ""}` }),
			timestamp: Date.now(),
		};
		const events = new AssistantMessageEventStream();
		queueMicrotask(() => {
			events.push({ type: "start", partial: message });
			if (toolCall) {
				events.push({ type: "toolcall_start", contentIndex: 0, partial: message });
				events.push({ type: "toolcall_end", contentIndex: 0, toolCall, partial: message });
			}
			if (limited?.after) {
				events.push({ type: "text_start", contentIndex: 0, partial: message });
				events.push({ type: "text_delta", contentIndex: 0, delta: limited.after, partial: message });
			}
			if (limited) events.push({ type: "error", reason: "error", error: message });
			else events.push({ type: "done", reason: toolCall ? "toolUse" : "stop", message });
		});
		return events;
	};
	const fakeProviders = (pi: ExtensionAPI) => {
		pi.registerProvider("anthropic", { stream: answer });
		pi.registerProvider("openai-codex", { stream: answer });
		if (options.spare) pi.registerProvider("google", { stream: answer });
	};
	const created = await createAgentSession({
		cwd: dir,
		agentDir: dir,
		sessionManager: options.resume
			? await SessionManager.open(options.resume, path.join(dir, "sessions"))
			: SessionManager.create(dir, path.join(dir, "sessions")),
		authStorage,
		modelRegistry,
		settings,
		modelPattern: options.resume ? undefined : options.model ?? "pool/strong",
		agentId: id,
		bindProcessState: false,
		hasUI: false,
		toolNames: options.tools ?? ["read"],
		enableMCP: false,
		enableLsp: false,
		disableExtensionDiscovery: true,
		extensions: [fakeProviders],
		additionalExtensionPaths: [EXTENSION],
		skills: [],
		promptTemplates: [],
	});
	const session: AgentSession = created.session;
	const loadErrors = created.extensionsResult?.errors ?? [];
	if (loadErrors.length > 0) throw new Error(`Extensions failed to load: ${JSON.stringify(loadErrors)}`);
	const ui = new Proxy({ notify: (message: string) => notices.push(message) } as Record<string, unknown>, {
		get: (target, key) => target[key as string] ?? (() => undefined),
	}) as unknown as ExtensionUIContext;
	await initializeExtensions(session, {
		mode: "rpc",
		uiContext: ui,
		reportSendError: (action, error) => errors.push(`${action}: ${error.message}`),
		reportRuntimeError: error => errors.push(`${error.event}: ${error.error}`),
	});

	const moves: string[] = [];
	session.subscribe(event => {
		if (event.type === "retry_fallback_applied") moves.push(`${event.from} > ${event.to}`);
	});
	const mainId = () => session.sessionManager.getSessionId();
	const starting: AgentSession[] = [];
	return {
		dir, session, settings, requests, notices, moves, errors, usage, authStorage, modelRegistry, writePools,
		chat: () => requests.filter(request => request.session === mainId()),
		async ask(text = "hello") {
			await session.prompt(text);
			await session.agent.waitForIdle();
		},
		served() {
			const last = requests.filter(request => request.session === mainId()).at(-1);
			return last && { model: last.model, account: last.account, effort: last.effort };
		},
		async setUsage(next: Partial<Record<Account, PlanUsage | null>>) {
			Object.assign(usage, next);
			await authStorage.usage.invalidate();
		},
		/** Loads the plugin again on the same model registry and stops before `session_start`, as in a subagent that is still starting. */
		async loadAgain() {
			const { session: next } = await createAgentSession({
				cwd: dir,
				agentDir: dir,
				sessionManager: SessionManager.inMemory(dir),
				authStorage,
				modelRegistry,
				settings,
				modelPattern: OPUS,
				agentId: `PoolsSub-${crypto.randomUUID()}`,
				bindProcessState: false,
				hasUI: false,
				toolNames: ["read"],
				enableMCP: false,
				enableLsp: false,
				disableExtensionDiscovery: true,
				extensions: [fakeProviders],
				additionalExtensionPaths: [EXTENSION],
				skills: [],
				promptTemplates: [],
			});
			starting.push(next);
		},
		async dispose(keep = false) {
			for (const next of starting.splice(0)) await next.dispose();
			await session.dispose();
			authStorage.close();
			AgentRegistry.global().unregister(id);
			await writePools(undefined);
			// Recent picks cover the process, and a test that moves the clock would leave some in the future.
			Reflect.deleteProperty(globalThis, Symbol.for("omp-tools.pool-ledger"));
			Reflect.deleteProperty(globalThis, Symbol.for("omp-tools.pool-held"));
			Reflect.deleteProperty(globalThis, Symbol.for("omp-tools.pool-sender"));
			if (!keep) await fs.rm(dir, { recursive: true, force: true });
		},
	};
}

export type PoolsFixture = Awaited<ReturnType<typeof poolsFixture>>;

type PoolsOptions = Parameters<typeof poolsFixture>[0];

export function usePools() {
	const open: PoolsFixture[] = [];
	const start = async (options: PoolsOptions): Promise<PoolsFixture> => {
		const fixture = await poolsFixture(options);
		open.push(fixture);
		return fixture;
	};
	beforeAll(async () => {
		await Settings.init({ inMemory: true });
		initTheme();
	});
	afterEach(async () => {
		setSystemTime();
		const errors = open.flatMap(fixture => fixture.errors);
		for (const fixture of open.splice(0)) await fixture.dispose();
		expect(errors).toEqual([]);
	});
	return { open, start };
}

export const later = (hours: number) => setSystemTime(new Date(Date.now() + hours * HOUR));

/** A request without a conversation, as omp sends for a title. */
export async function help(fixture: PoolsFixture, role = "pool/strong", sessionId = "helper", options: { disableReasoning?: boolean } = {}) {
	const model = fixture.modelRegistry.getAvailable().find(entry => `${entry.provider}/${entry.id}` === role);
	if (!model) throw new Error(`${role} is not in the model list`);
	return completeSimple(model, { messages: [{ role: "user", content: "title?", timestamp: Date.now() }] }, {
		apiKey: fixture.modelRegistry.resolver(model, sessionId),
		sessionId,
		...options,
	});
}
