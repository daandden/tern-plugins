import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import {
	AgentRegistry,
	AuthStorage,
	createAgentSession,
	ModelRegistry,
	SessionManager,
	Settings,
	type AgentSession,
	type ExtensionContext,
} from "@oh-my-pi/pi-coding-agent";
import { MCPManager, type MCPServerConfig } from "@oh-my-pi/pi-coding-agent/mcp";
import { parseConfiguredThinkingLevel } from "@oh-my-pi/pi-coding-agent/thinking/levels";
import { SideQuestionThread, type SideQuestionCallbacks } from "../../extensions/side-question";
import { writePluginSettings } from "../support";

export async function sideQuestionFixture(options: {
	missingNoticeHook?: boolean;
	fail?: string[];
	fallback?: Record<string, string[]>;
	maxCost?: number;
	reply?: (body: Record<string, any>) => string | Promise<string>;
	finishReason?: (body: Record<string, any>) => string;
	/** Tool calls the provider answers a request with, instead of text. */
	toolCalls?: (body: Record<string, any>) => [id: string, name: string, args: Record<string, unknown>][] | undefined;
	/** Main-session tools by name: the text each returns, or null to run until `release`. */
	tools?: Record<string, string | null>;
	find?: "on" | "off";
	/** Give the main session its `lsp` tool. */
	lsp?: boolean;
	approval?: Record<string, "allow" | "deny" | "prompt">;
	mcp?: Record<string, MCPServerConfig>;
} = {}) {
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "side-question-test-"));
	const id = `SideMain-${crypto.randomUUID()}`;
	const requests: Record<string, any>[] = [];
	const abortedRequests: Record<string, any>[] = [];
	const warnings: string[] = [];
	const trace: unknown[] = [];
	const threads: SideQuestionThread[] = [];
	let server: Bun.Server<undefined> | undefined;
	// The provider extension runs in this process; held tools wait on this promise.
	const holdKey = `__sideQuestionHold_${crypto.randomUUID()}`;
	const hold = Promise.withResolvers<void>();
	(globalThis as Record<string, unknown>)[holdKey] = hold.promise;
	const release = () => hold.resolve();
	let authStorage: AuthStorage | undefined;
	let main: AgentSession | undefined;
	const previousMcp = options.mcp && MCPManager.instance();
	if (previousMcp && !(previousMcp instanceof MCPManager)) throw new Error("Cannot replace a remote MCP manager in the fixture.");
	const dispose = async () => {
		release();
		try {
			await Promise.all(threads.map(thread => thread.dispose()));
		} finally {
			try { await main?.dispose(); }
			finally {
				if (options.mcp) MCPManager.setInstance(previousMcp || undefined);
				server?.stop(true);
				authStorage?.close();
				AgentRegistry.global().unregister(id);
				await fs.rm(dir, { recursive: true, force: true });
				delete (globalThis as Record<string, unknown>)[holdKey];
			}
		}
	};
	try {
		server = Bun.serve({
			port: 0,
			hostname: "127.0.0.1",
			async fetch(request) {
				// omp 19.4.2 and later detect a custom endpoint's serving engine with GET requests first.
				if (request.method === "GET") return new Response(null, { status: 404 });
				const body = await request.json() as Record<string, any>;
				if (new URL(request.url).pathname === "/events") {
					trace.push(body);
					return Response.json({});
				}
				trace.push({ type: "request", model: body.model, at: Date.now() });
				requests.push(body);
				request.signal.addEventListener("abort", () => abortedRequests.push(body), { once: true });
				if (options.fail?.includes(body.model)) {
					return Response.json({ error: { message: "fixture provider unavailable", type: "server_error" } }, {
						status: 503,
						headers: { "retry-after-ms": "1" },
					});
				}
				const chunk = (delta: Record<string, unknown>, finish_reason: string | null = null) =>
					`data: ${JSON.stringify({ id: "fixture", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
				const calls = options.toolCalls?.(body);
				const message = calls
					? chunk({
							role: "assistant",
							tool_calls: calls.map(([callId, name, args], index) => ({ index, id: callId, type: "function", function: { name, arguments: JSON.stringify(args) } })),
						}) + chunk({}, "tool_calls")
					: chunk({ role: "assistant", content: await options.reply?.(body) ?? `answered by ${body.model}` }) + chunk({}, options.finishReason?.(body) ?? "stop");
				return new Response(
					message +
					`data: ${JSON.stringify({ id: "fixture", choices: [], usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } })}\n\ndata: [DONE]\n\n`,
					{ headers: { "content-type": "text/event-stream" } },
				);
			},
		});
		const provider = `side-fixture-${crypto.randomUUID()}`;
		const route = (model: string) => `${provider}/${model}`;
		writePluginSettings(dir, {});
		const extension = path.join(dir, "provider.ts");
		const models = ["main", "small", "backup", "wrong"].map(model => ({
			id: model,
			name: model,
			reasoning: true,
			thinking: model === "small" ? { mode: "effort", efforts: ["low", "high"], defaultLevel: "low" } : undefined,
			input: ["text", "image"],
			cost: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
			contextWindow: 1000000,
			maxTokens: 4096,
			// A known dialect: since omp 19.4.2, an unknown one makes the first request probe five thinking-off encodings.
			compat: { supportsDeveloperRole: true, supportsReasoningEffort: true, reasoningDisableMode: "lowest-effort" },
		}));
		await Bun.write(extension, `import { registerSideNotice } from ${JSON.stringify(path.resolve(import.meta.dir, "../../extensions/side-question-notice.ts"))};
		export default function(pi) {
			if (!${!!options.missingNoticeHook}) registerSideNotice(pi);
			for (const type of ["auto_retry_start", "auto_retry_end", "retry_fallback_applied", "before_provider_request", "agent_start", "agent_end"]) pi.on(type, async (event, ctx) => {
				await fetch(${JSON.stringify(`http://127.0.0.1:${server.port}/events`)}, { method: "POST", body: JSON.stringify({ type, event: type === "before_provider_request" ? undefined : event, agent: ctx.agent.id, at: Date.now() }) });
			});
			pi.registerProvider(${JSON.stringify(provider)}, { baseUrl: ${JSON.stringify(`http://127.0.0.1:${server.port}/v1`)}, apiKey: "fixture-key", api: "openai-completions", models: ${JSON.stringify(models)} });
			for (const [name, result] of Object.entries(${JSON.stringify(options.tools ?? {})})) pi.registerTool({
				name,
				label: name,
				description: name,
				parameters: pi.arktype({ "+": "ignore" }),
				async execute() {
					if (result === null) await globalThis[${JSON.stringify(holdKey)}];
					return { content: [{ type: "text", text: result ?? "released" }] };
				},
			});
		}`);
		authStorage = await AuthStorage.create(":memory:");
		const modelRegistry = new ModelRegistry(authStorage, path.join(dir, "models.yml"));
		const settings = Settings.isolated({
			"compaction.enabled": false,
			"retry.enabled": true,
			"retry.maxRetries": 1,
			"retry.baseDelayMs": 1,
			"retry.maxDelayMs": 50,
			"retry.modelFallback": true,
			"retry.fallbackOn": "any",
			"retry.fallbackChains": Object.fromEntries(Object.entries(options.fallback ?? { default: ["backup"] }).map(([role, names]) => [role, names.map(route)])),
			"session.maxCost": options.maxCost,
			"marketplace.autoUpdate": "off",
			"find.enabled": options.find ?? "off",
			...(options.mcp && { "tools.approvalMode": "always-ask" as const }),
			"tools.approval": options.approval,
		});
		settings.setModelRole("default", route("main"));
		settings.setModelRole("smol", route("small"));
		const created = await createAgentSession({
			cwd: dir,
			agentDir: dir,
			sessionManager: SessionManager.create(dir, path.join(dir, "sessions")),
			authStorage,
			modelRegistry,
			settings,
			modelPattern: route("main"),
			thinkingLevel: parseConfiguredThinkingLevel("high"),
			agentId: id,
			parentTaskPrefix: options.mcp ? undefined : id,
			bindProcessState: false,
			hasUI: false,
			toolNames: ["read", "grep", "glob", "find", ...(options.lsp ? ["lsp"] : [])].filter(name => !options.tools?.[name]),
			enableMCP: !!options.mcp,
			enableLsp: !!options.lsp,
			disableExtensionDiscovery: true,
			preloadedExtensionPaths: [extension],
			skills: [],
			promptTemplates: [],
		});
		main = created.session;
		const mcp = created.mcpManager;
		if (options.mcp) {
			if (!mcp || MCPManager.instance() !== mcp) throw new Error("The main SDK session did not install its MCP manager.");
			const { errors } = await mcp.connectServers(options.mcp, {});
			if (errors.size) throw new Error(`MCP fixture could not connect: ${JSON.stringify([...errors])}`);
			await mcp.waitForPendingConnections();
			for (const name of Object.keys(options.mcp)) {
				if (!mcp.getConnectedServers().includes(name)) throw new Error(`MCP fixture server ${name} did not connect.`);
			}
		}
		const session = main;
		if (!session.model) throw new Error(`Fixture model unavailable: ${created.modelFallbackMessage}`);
		const ctx = {
			cwd: dir,
			agent: { id, kind: "main" },
			sessionManager: session.sessionManager,
			ui: { notify(message: string) { warnings.push(message); } },
		} as unknown as ExtensionContext;
		const open = async () => {
			const thread = await SideQuestionThread.open(ctx, new AbortController().signal);
			threads.push(thread);
			return thread;
		};
		return { main: session, ctx, requests, abortedRequests, warnings, trace, settings, route, open, release, dispose, mcp };
	} catch (error) {
		await dispose();
		throw error;
	}
}

export function callbacks(recovery: unknown[] = []): SideQuestionCallbacks {
	return {
		onMessageStart() {},
		onText() {},
		onToolCall() {},
		onCacheMiss() {},
		onRecovery(event) { recovery.push(event); },
	};
}
