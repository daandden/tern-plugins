import { beforeAll, expect, test } from "bun:test";
import { type } from "@oh-my-pi/omptype";
import { type ExtensionAPI, type ExtensionContext, type ExtensionUIContext, initTheme, Settings, type ToolDefinition } from "@oh-my-pi/pi-coding-agent";
import manifest from "../package.json" with { type: "json" };

beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});

test.each([
	["tui", true, "builtin", ["generate_image", "ask"]],
	["tui", true, "reloaded", ["generate_image", "ask"]],
	["tui", true, false, ["generate_image"]],
	["rpc", true, "builtin", ["generate_image"]],
	["print", false, false, ["generate_image"]],
] as const)("starts omp-tools in %s without adding Ask where the host did not enable it (%s, %s)", async (mode, hasUI, nativeAsk, expectedTools) => {
	const tools: string[] = [];
	type LifecycleEvent = "session_start" | "session_shutdown";
	const handlers: Record<LifecycleEvent, ((event: { type: LifecycleEvent }, ctx: ExtensionContext) => unknown)[]> = {
		session_start: [],
		session_shutdown: [],
	};
	const api = {
		arktype: type,
		registerTool: (tool: ToolDefinition) => tools.push(tool.name),
		registerFlag() {},
		registerCommand() {},
		registerMessageRenderer() {},
		registerTranscriptPresenter() {},
		registerShortcut() {},
		getFlag: () => undefined,
		getAllTools: () => nativeAsk === "builtin" ? [{ name: "ask", sourceInfo: { source: "builtin", path: "<builtin:ask>" } }]
			: nativeAsk === "reloaded" ? [{ name: "ask", sourceInfo: { source: "extension", path: "<extension:ask>" } }] : [],
		on: (event: string, handler: (typeof handlers.session_start)[number]) => {
			if (event === "session_start" || event === "session_shutdown") handlers[event].push(handler);
		},
	} as unknown as ExtensionAPI;
	const hostAskDialog: NonNullable<ExtensionUIContext["askDialog"]> = async () => undefined;
	const formCalls: unknown[][] = [];
	const hostAnswer = { data: {} };
	const hostFormDialog: NonNullable<ExtensionUIContext["formDialog"]> = async (...args) => {
		formCalls.push(args);
		return hostAnswer;
	};
	const ctx = {
		cwd: process.cwd(),
		mode,
		hasUI,
		agent: { kind: "main", id: "plugin-registration-test" },
		sessionManager: { getSessionFile: () => undefined },
		isIdle: () => true,
		hasPendingMessages: () => false,
		getAsyncJobSnapshot: () => null,
		setInterval: (callback: () => void, ms: number) => setInterval(callback, ms),
		clearTimer: (timer: ReturnType<typeof setInterval>) => clearInterval(timer),
		ui: {
			askDialog: hostAskDialog,
			formDialog: hostFormDialog,
			custom: async () => undefined,
			notify() {},
			addAutocompleteProvider() {},
			onTerminalInput: () => () => {},
		},
	} as unknown as ExtensionContext;

	for (const entry of manifest.omp.extensions) {
		const { default: initialize } = await import(new URL(entry, new URL("../package.json", import.meta.url)).href);
		await initialize(api);
	}
	try {
		for (const start of handlers.session_start) await start({ type: "session_start" }, ctx);
		expect({ tools, usesHostAskDialog: ctx.ui.askDialog === hostAskDialog, usesHostFormDialog: ctx.ui.formDialog === hostFormDialog }).toEqual({
			tools: [...expectedTools],
			usesHostAskDialog: true,
			usesHostFormDialog: !(expectedTools as readonly string[]).includes("ask"),
		});
		const call = ["<form></form>", { timeout: 5 }] as const;
		expect(await ctx.ui.formDialog?.(...call)).toBe(hostAnswer);
		expect(formCalls).toEqual([[...call]]);
	} finally {
		for (const shutdown of handlers.session_shutdown) await shutdown({ type: "session_shutdown" }, ctx);
	}
});
