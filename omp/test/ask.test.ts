import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type } from "@oh-my-pi/omptype";
import {
	type ExtensionAPI,
	type ExtensionContext,
	type ExtensionCustomFactory,
	type ExtensionCustomOptions,
	type ExtensionUIContext,
	getKeybindings,
	initTheme,
	Settings,
	settings,
	type ToolDefinition,
} from "@oh-my-pi/pi-coding-agent";
import { cfgAskNotify, cfgAskTimeout } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { InteractiveMode } from "@oh-my-pi/pi-coding-agent/modes/interactive-mode";
import type { InteractiveModeContext } from "@oh-my-pi/pi-coding-agent/modes/types";
import * as clipboard from "@oh-my-pi/pi-coding-agent/utils/clipboard";
import { resolveChildren, type UiNode } from "@oh-my-pi/pi-tui";
import { decodeInput } from "@oh-my-pi/pi-tui/driver/input/decoder";
import { Reconciler } from "@oh-my-pi/pi-tui/native/reconcile";
import { createSurface } from "@oh-my-pi/pi-tui/surface";
import { DEFAULT_SPINNER_INTERVAL_MS, paintNode } from "@oh-my-pi/pi-tui/term/paint";
import { stripEscapes } from "@oh-my-pi/pi-tui/text/ansi";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import manifest from "../package.json" with { type: "json" };
import { sideQuestionFixture } from "./helpers/side-question-session";
import { allNodes, encodePng, fakeContext, imagesOf, plainNodes, resultCard, rgbaPixels, textOf } from "./support";

beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
	settings.writeValue(cfgAskNotify, "off", "override");
});

afterAll(() => settings.clearOverrideValue(cfgAskNotify));
afterEach(() => settings.clearOverrideValue(cfgAskTimeout));

async function loadTool(): Promise<ToolDefinition> {
	const tools: ToolDefinition[] = [];
	const start: Array<(event: { type: "session_start" }, ctx: ExtensionContext) => unknown> = [];
	const api = {
		arktype: type,
		registerTool: (tool: ToolDefinition) => tools.push(tool),
		registerFlag() {},
		registerCommand() {},
		getFlag: () => undefined,
		getAllTools: () => [{ name: "ask", sourceInfo: { source: "builtin" } }],
		on(event: string, handler: (typeof start)[number]) {
			if (event === "session_start") start.push(handler);
		},
	} as unknown as ExtensionAPI;
	const entry = manifest.omp.extensions.find(path => path === "./extensions/ask.ts");
	if (!entry) throw new Error("The plugin manifest does not load Ask");
	const { default: initialize } = await import(new URL(entry, new URL("../package.json", import.meta.url)).href);
	await initialize(api);
	const ctx = { mode: "tui", hasUI: true } as ExtensionContext;
	for (const handler of start) await handler({ type: "session_start" }, ctx);
	const ask = tools.find(tool => tool.name === "ask");
	if (!ask) throw new Error("The plugin did not register the Ask card");
	return ask;
}

const FLOW = Symbol.for("vstack.flow-page.ask-dialog");
const SINGLE = '<form><label><input type="radio" name="choice" value="a" checked> Option A</label></form>';
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

function customSession(overrides: Partial<ExtensionContext> = {}) {
	let aborts = 0;
	const mounted = Promise.withResolvers<UiNode>();
	const custom = async <T>(factory: ExtensionCustomFactory<T>, options?: ExtensionCustomOptions): Promise<T> => {
		expect(options?.overlay).not.toBe(true);
		const result = Promise.withResolvers<T>();
		const fail = () => result.reject(options?.signal?.reason);
		options?.signal?.addEventListener("abort", fail, { once: true });
		try {
			const view = await factory({
				requestRender() {},
				size: () => ({ columns: 100, rows: 40 }),
				suspend: run => run(),
			}, undefined as never, getKeybindings(), result.resolve);
			const [root] = resolveChildren(view)();
			if (!root) throw new Error("The Ask card did not mount");
			mounted.resolve(root);
			return await result.promise;
		} finally {
			options?.signal?.removeEventListener("abort", fail);
		}
	};
	const ctx = Object.assign(fakeContext(), {
		mode: "tui",
		hasUI: true,
		cwd: process.cwd(),
		abort: () => { aborts++; },
		...overrides,
		ui: {
			custom: custom satisfies ExtensionUIContext["custom"],
			notify() {},
			onTerminalInput: () => () => {},
			setWidget() {},
		},
	}) as ExtensionContext;
	return {
		ctx,
		aborts: () => aborts,
		root: mounted.promise,
		async action(act: string) {
			(await mounted.promise).handlers.onAction?.(act, { type: "action", key: `actions/${act}`, act, mods: [] });
		},
		async waitFor(predicate: (nodes: ReturnType<typeof allNodes>) => boolean) {
			const root = await mounted.promise;
			const deadline = Date.now() + 1000;
			while (!predicate(allNodes(plainNodes(root)))) {
				if (Date.now() > deadline) throw new Error("Ask card did not show the expected state");
				await Bun.sleep(1);
			}
		},
		async input(data: string) {
			const root = await mounted.promise;
			for (const event of decodeInput(data, { kitty: true })) {
				if (event.type === "key") root.handlers.onKey?.(event.key);
				else if (event.type === "paste") root.handlers.onPaste?.(event.paste);
			}
		},
	};
}

test("the Ask card returns a multiline General note on a single-field form", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-1", { html: SINGLE }, undefined, undefined, session.ctx);
	await session.input("N");
	const root = await session.root;
	const painted = paintNode({
		theme: currentTheme,
		clock: Date.now,
		focus: () => root,
		reduceMotion: () => true,
		spinnerInterval: () => DEFAULT_SPINNER_INTERVAL_MS,
		hyperlinks: () => false,
	}, root, 100);
	expect(painted.rows.map(stripEscapes).join("\n")).toContain("Option A");
	expect(painted.rows.map(stripEscapes).join("\n")).toContain("General note");
	await session.input(paste("First line\r\nSecond line"));
	await session.input("\r");
	await session.input("\r");
	expect(textOf(await result)).toContain("General note:\nFirst line\nSecond line");
	const displayed = allNodes(resultCard(ask, await result, { html: SINGLE }));
	expect(displayed.some(node => node.p.text === "General note")).toBe(true);
	expect(displayed.filter(node => node.p.role === "omp.tool.answer.note").map(node => node.p.spans)).toEqual([
		[{ t: "First line", s: "em" }], [{ t: "Second line", s: "em" }],
	]);
});

test("the Ask card leaves unbound global keys to the host in the form and its Note editor", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-shortcuts", { html: SINGLE }, undefined, undefined, session.ctx);
	const root = await session.root;
	const handled = () => root.handlers.onKey?.({ id: "alt+l", kind: "press", raw: "\x1bl" });
	const formHandled = handled();
	await session.input("n");
	const noteHandled = handled();
	await session.input("\x1b");
	await session.input("\r");
	await result;
	expect(formHandled).toBe(false);
	expect(noteHandled).toBe(false);
});

test("Down moves within a textarea's wrapped classic rows before leaving the field", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><label>Text <textarea name="text">aaaaaaaaaaaa bbbbbbbbbbbb cccccccccccc</textarea></label></form>';
	const result = ask.execute("ask-wrap", { html }, undefined, undefined, session.ctx);
	const root = await session.root;
	const painted = paintNode({
		theme: currentTheme,
		clock: Date.now,
		focus: () => root,
		reduceMotion: () => true,
		spinnerInterval: () => DEFAULT_SPINNER_INTERVAL_MS,
		hyperlinks: () => false,
	}, root, 32);
	expect(painted.rows.map(stripEscapes).some(line => line.includes("bbbbbbbbbbbb") && !line.includes("aaaaaaaaaaaa"))).toBe(true);
	await session.input("\x1b[B");
	await session.input("X");
	await session.action("submit");
	expect(textOf(await result)).toContain('"text": "aaaaaaaaaaaa Xbbbbbbbbbbbb cccccccccccc"');
});

test("saving and reopening an option Note preserves lines; Escape keeps the saved Note", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-2", { html: SINGLE }, undefined, undefined, session.ctx);
	await session.input("n");
	await session.input("a");
	await session.input("\n");
	await session.input("b");
	await session.input("\r");
	await session.input("n");
	await session.input(paste("\nDiscard this edit"));
	await session.input("\x1b");
	await session.input("\r");
	const answered = await result;
	expect(textOf(answered)).toContain('Option A [choice="a"] — a\nb');
	expect(textOf(answered)).not.toContain("Discard this edit");
});

test("the clipboard image key attaches an image to the focused Note", async () => {
	const local = spyOn(clipboard, "isClipboardTerminalLocal").mockReturnValue(true);
	const paths = spyOn(clipboard, "readMacFileUrlsFromClipboard").mockResolvedValue([]);
	const bitmap = spyOn(clipboard, "readImageFromClipboard").mockResolvedValue({
		mimeType: "image/png",
		data: Buffer.from(encodePng(2, 2, () => [255, 0, 0, 255])),
	});
	try {
		const ask = await loadTool();
		const session = customSession();
		const result = ask.execute("ask-clipboard", { html: SINGLE }, undefined, undefined, session.ctx);
		await session.input("n");
		await session.input("\x16");
		await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1]"));
		await session.input("\r");
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).toContain('Option A [choice="a"] — [Image #1]');
		expect(imagesOf(answer)).toHaveLength(1);
	} finally {
		bitmap.mockRestore();
		paths.mockRestore();
		local.mockRestore();
	}
});

test("picture paths return image blocks in marker order across picked Notes and the General note", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	const red = encodePng(2, 2, () => [255, 0, 0, 255]);
	const blue = encodePng(2, 2, () => [0, 0, 255, 255]);
	const a = join(dir, "red test.png");
	const b = join(dir, "blue.png");
	try {
		await Promise.all([Bun.write(a, red), Bun.write(b, blue)]);
		const session = customSession({ cwd: dir });
		const html = `<form><label><input type="checkbox" name="pick" value="a" checked>Alpha</label>
			<label><input type="checkbox" name="pick" value="b">Beta</label></form>`;
		const result = ask.execute("ask-3", { html }, undefined, undefined, session.ctx);
		const waitForSaved = () => session.waitFor(nodes => nodes.some(node => (node.p.actions as { click?: string } | undefined)?.click === "general-note"));
		await session.input(" ");
		await session.input("n");
		await session.input(paste("Alpha proof:\n"));
		await session.input(paste(a));
		await session.input("\r");
		await waitForSaved();
		await session.input("\x1b[B");
		await session.input("n");
		await session.input(paste("Unpicked proof:\n"));
		await session.input(paste(b));
		await session.input("\r");
		await waitForSaved();
		await session.action("general-note");
		await session.input(paste("General proof:\n"));
		await session.input(paste(b));
		await session.input("\r");
		await waitForSaved();
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).toContain('Alpha [pick="a"] — Alpha proof:\n[Image #1]');
		expect(textOf(answer)).toContain("General note:\nGeneral proof:\n[Image #2]");
		expect(textOf(answer)).not.toContain("Unpicked proof");
		const pictures = await Promise.all(imagesOf(answer).map(block => rgbaPixels(block.bytes)));
		const [first, second] = pictures.map(({ rgba }) => rgba);
		expect(pictures).toHaveLength(2);
		expect(Math.max(255 - first[0], first[1], first[2], 255 - first[3])).toBeLessThanOrEqual(4);
		expect(Math.max(second[0], second[1], 255 - second[2], 255 - second[3])).toBeLessThanOrEqual(4);
		expect(first[3]).toBe(255);
		expect(second[3]).toBe(255);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("Shift+N types into a text field, where Alt+U opens the General note", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><label>Name <input type="text" name="name"></label></form>';
	const result = ask.execute("ask-typed-n", { html }, undefined, undefined, session.ctx);
	await session.input("N");
	await session.input("\x1bu");
	await session.input(paste("About the name"));
	await session.input("\r");
	await session.input("\r");
	const answer = textOf(await result);
	expect(answer).toContain('"name": "N"');
	expect(answer).toContain("About the name");
});

test("deleting a picture marker drops the picture", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	try {
		const file = join(dir, "picture.png");
		await Bun.write(file, encodePng(2, 2, () => [255, 0, 0, 255]));
		const session = customSession({ cwd: dir });
		const result = ask.execute("ask-4", { html: SINGLE }, undefined, undefined, session.ctx);
		await session.input("N");
		await session.input(paste(file));
		await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1]"));
		await session.input("\x7f".repeat("[Image #1]".length));
		await session.input(paste("Text alone"));
		await session.input("\r");
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).toContain("General note:\nText alone");
		expect(imagesOf(answer)).toEqual([]);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("a picture path pasted into a text field is sent with the answer, numbered before a Note's picture", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	const a = join(dir, "red.png");
	const b = join(dir, "blue.png");
	try {
		await Promise.all([Bun.write(a, encodePng(2, 2, () => [255, 0, 0, 255])), Bun.write(b, encodePng(2, 2, () => [0, 0, 255, 255]))]);
		const session = customSession({ cwd: dir });
		const html = `<form><label>Details <textarea name="details"></textarea></label>
			<label><input type="checkbox" name="pick" value="a">Alpha</label></form>`;
		const result = ask.execute("ask-field-image", { html }, undefined, undefined, session.ctx);
		await session.input(paste("See "));
		await session.input(paste(a));
		await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "See [Image #1]"));
		await session.input("\t");
		await session.input(" ");
		await session.input("n");
		await session.input(paste(b));
		await session.input("\r");
		await session.waitFor(nodes => nodes.some(node => (node.p.actions as { click?: string } | undefined)?.click === "general-note"));
		await session.input("\r");
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).toContain('"details": "See [Image #1]"');
		expect(textOf(answer)).toContain('Alpha [pick="a"] — [Image #2]');
		const pictures = await Promise.all(imagesOf(answer).map(block => rgbaPixels(block.bytes)));
		expect(pictures.map(({ rgba }) => rgba[0] > rgba[2] ? "red" : "blue")).toEqual(["red", "blue"]);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("an image paste omp routes to prompts lands in the highlighted Other answer, and a deleted marker drops its picture", async () => {
	const ask = await loadTool();
	const host = Object.create(InteractiveMode.prototype) as Pick<InteractiveModeContext, "promptPasteTarget">;
	const session = customSession();
	const html = '<form><label><input type="radio" name="choice" value="a">A</label><label><input type="radio" name="choice" value="b">B</label></form>';
	const result = ask.execute("ask-other-image", { html }, undefined, undefined, session.ctx);
	const root = await session.root;
	expect(host.promptPasteTarget).toBeUndefined();
	await session.input("\x1b[B\x1b[B");
	const target = host.promptPasteTarget;
	expect(target?.node).toBe(root);
	const picture = (color: [number, number, number, number]) => ({ type: "image" as const, mimeType: "image/png", data: encodePng(2, 2, () => color).toBase64() });
	target?.attachImage(picture([255, 0, 0, 255]));
	await session.waitFor(nodes => nodes.some(node => node.k === "input" && node.p.text === "[Image #1]"));
	await session.input("\x7f".repeat("[Image #1]".length));
	target?.attachImage(picture([0, 0, 255, 255]));
	await session.input(paste(" proof"));
	// A path omp could not attach comes back through insertText and is typed, never loaded as a picture.
	target?.insertText(" /tmp/omp-tools-missing.png");
	await session.input("\x1b[A");
	expect(host.promptPasteTarget).toBeUndefined();
	await session.input("\x1b[B");
	await session.input("\r");
	const answer = await result;
	expect(textOf(answer)).toContain('"choice": "[Image #1] proof /tmp/omp-tools-missing.png"');
	const pictures = await Promise.all(imagesOf(answer).map(block => rgbaPixels(block.bytes)));
	expect(pictures.map(({ rgba }) => rgba[0] > rgba[2] ? "red" : "blue")).toEqual(["blue"]);
});

test("a picture that loads into Other after the highlight moved on keeps the option picked since", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	try {
		const file = join(dir, "picture.png");
		await Bun.write(file, encodePng(2, 2, () => [255, 0, 0, 255]));
		const session = customSession({ cwd: dir });
		const html = '<form><label><input type="radio" name="choice" value="a">A</label><label><input type="radio" name="choice" value="b">B</label></form>';
		const result = ask.execute("ask-late-other", { html }, undefined, undefined, session.ctx);
		// Down to Other, paste, then Up and Enter pick B before the file is read.
		await session.input(`\x1b[B\x1b[B${paste(file)}\x1b[A\r`);
		const answer = await result;
		expect(textOf(answer)).toContain('"choice": "b"');
		expect(imagesOf(answer)).toEqual([]);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("a picture that loads into Other after moving on without a pick is still sent as the Other answer", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	try {
		const file = join(dir, "picture.png");
		await Bun.write(file, encodePng(2, 2, () => [255, 0, 0, 255]));
		const session = customSession({ cwd: dir });
		const html = `<form><label><input type="radio" name="choice" value="a">A</label><label><input type="radio" name="choice" value="b">B</label>
			<label>Why <input type="text" name="why"></label></form>`;
		const result = ask.execute("ask-late-other-advance", { html }, undefined, undefined, session.ctx);
		// Down to Other, paste, then Tab to the text field and to Submit before the file is read.
		await session.input(`\x1b[B\x1b[B${paste(file)}\t\t\r`);
		const answer = await result;
		expect(textOf(answer)).toContain('"choice": "[Image #1]"');
		expect(imagesOf(answer)).toHaveLength(1);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("a password field takes a pasted picture path as text", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	try {
		const file = join(dir, "picture.png");
		await Bun.write(file, encodePng(2, 2, () => [255, 0, 0, 255]));
		const session = customSession({ cwd: dir });
		const html = '<form><label>Key <input type="password" name="key"></label></form>';
		const result = ask.execute("ask-password-path", { html }, undefined, undefined, session.ctx);
		await session.input(paste(file));
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).toContain(JSON.stringify(file));
		expect(imagesOf(answer)).toEqual([]);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("an image paste omp routes to prompts lands in the open text area, Note or Side question, and omp's own dialogs keep theirs", async () => {
	const ask = await loadTool();
	const host = Object.create(InteractiveMode.prototype) as Pick<InteractiveModeContext, "promptPasteTarget">;
	const current = () => host.promptPasteTarget;
	const session = customSession();
	const result = ask.execute("ask-host-paste", { html: SINGLE }, undefined, undefined, session.ctx);
	const root = await session.root;
	expect(current()).toBeUndefined();
	await session.input("N");
	const target = current();
	expect(target?.node).toBe(root);
	const dialog = { node: root, attachImage() {}, setText() {}, insertText() {} };
	host.promptPasteTarget = dialog;
	expect(current()).toBe(dialog);
	host.promptPasteTarget = undefined;
	expect(current()).toBe(target);
	await session.input("\x1b/");
	const side = current();
	expect(side?.node).toBe(root);
	side?.attachImage({ type: "image", mimeType: "image/png", data: encodePng(2, 2, () => [255, 0, 0, 255]).toBase64() });
	await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1]"));
	await session.input("\x1b");
	const restored = current();
	expect(restored?.node).toBe(root);
	restored?.attachImage({ type: "image", mimeType: "image/png", data: encodePng(2, 2, () => [0, 0, 255, 255]).toBase64() });
	await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1]"));
	await session.input("\r");
	expect(current()).toBeUndefined();
	await session.input("\r");
	const answer = await result;
	expect(textOf(answer)).toContain("General note:\n[Image #1]");
	const [picture] = await Promise.all(imagesOf(answer).map(block => rgbaPixels(block.bytes)));
	expect(imagesOf(answer)).toHaveLength(1);
	expect(Array.from(picture!.rgba.slice(0, 4))).toEqual([0, 0, 255, 255]);
});

test("expiry marks valid current values as automatic and gives no invalid answer", async () => {
	const ask = await loadTool();
	settings.writeValue(cfgAskTimeout, 0.02, "override");
	const valid = await ask.execute("ask-valid-timeout", { html: SINGLE }, undefined, undefined, customSession().ctx);
	expect(textOf(valid)).toContain('"choice": "a"');
	expect(textOf(valid)).toContain("not a user choice");
	expect(valid.details).toMatchObject({ timedOut: true });
	const html = '<form><label>Name <input name="name" required></label></form>';
	const invalid = await ask.execute("ask-invalid-timeout", { html }, undefined, undefined, customSession().ctx);
	expect(textOf(invalid)).toContain("no answer was given");
	expect(invalid.details).toEqual({ answers: [], timedOut: true });
});

test("plan mode waits for explicit submission instead of expiring", async () => {
	const ask = await loadTool();
	settings.writeValue(cfgAskTimeout, 0.02, "override");
	const session = customSession({
		sessionModes: {
			getState: () => ({ plan: { status: "active" }, vibe: { status: "inactive" }, goal: { status: "inactive" }, loop: { status: "inactive" }, precise: { status: "inactive" } }),
			async set() { throw new Error("Plan mode must not change"); },
		},
	});
	const result = ask.execute("ask-plan", { html: SINGLE }, undefined, undefined, session.ctx);
	await session.root;
	await Bun.sleep(40);
	await session.input("\r");
	expect(textOf(await result)).toMatch(/^User answers:/);
});

test("optional Flow hook sees exact HTML, id and signal and is released on cancellation", async () => {
	const ask = await loadTool();
	const session = customSession();
	const signal = new AbortController().signal;
	const opens: unknown[] = [];
	let released = 0;
	Object.defineProperty(session.ctx.ui, FLOW, {
		value(open: unknown) {
			opens.push(open);
			return () => { released++; };
		},
	});
	const result = ask.execute("ask-flow", { html: SINGLE }, signal, undefined, session.ctx);
	void result.catch(() => {});
	await session.root;
	expect(opens).toEqual([{ html: SINGLE, toolCallId: "ask-flow", signal }]);
	expect(released).toBe(0);
	await session.input("\x1b");
	await expect(result).rejects.toThrow("Ask tool was cancelled by the user");
	expect(released).toBe(1);
	expect(session.aborts()).toBe(1);
});

test.each(["present", "missing", "throws"])("a %s Flow move hook does not change the submitted answers", async mode => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><label><input type="radio" name="first" value="a"> A</label><label><input type="radio" name="second" value="b"> B</label></form>';
	const moves: unknown[] = [];
	if (mode !== "missing") Object.defineProperty(session.ctx.ui, Symbol.for("vstack.flow-page.ask-move"), {
		value(move: unknown) {
			moves.push(move);
			if (mode === "throws") throw new Error("Flow unavailable");
		},
	});
	const result = ask.execute("ask-round", { html }, undefined, undefined, session.ctx);
	await session.input(" ");
	await session.action("open:1");
	await session.input(" ");
	await session.action("open:0");
	await session.action("submit");
	const text = textOf(await result);
	expect(text).toContain('"first": "a"');
	expect(text).toContain('"second": "b"');
	if (mode !== "missing") expect(moves).toEqual([
		{ toolCallId: "ask-round", question: "first", sequence: 1 },
		{ toolCallId: "ask-round", question: "second", sequence: 2 },
		{ toolCallId: "ask-round", question: "first", sequence: 3 },
	]);
});

test("bare HTML and legacy questions still open the card", async () => {
	const ask = await loadTool();
	for (const [args, value] of [
		[SINGLE, '"choice": "a"'],
		[{ questions: [{ id: "choice", question: "Choose a letter", options: ["option"], recommended: 0 }] }, '"choice": "option"'],
	] as const) {
		const session = customSession();
		const result = ask.execute("ask-legacy", args as never, undefined, undefined, session.ctx);
		await session.input("\r");
		expect(textOf(await result)).toContain(value);
	}
});

test("headless Ask delegates to the native tool without mounting an extension view", async () => {
	const ask = await loadTool();
	const received: unknown[] = [];
	const ctx = {
		...fakeContext(),
		mode: "print",
		hasUI: false,
		ui: {},
		async invokeTool(args: unknown) {
			received.push(args);
			return { content: [{ type: "text", text: "Native Ask" }] };
		},
	} as unknown as ExtensionContext;
	const result = await ask.execute("ask-headless", { html: SINGLE }, undefined, undefined, ctx);
	expect(received).toEqual([{ html: SINGLE }]);
	expect(textOf(result)).toBe("Native Ask");
});

test("Alt+/ in a Note asks a Side question with the unsaved draft without submitting it to the main agent", async () => {
	const ask = await loadTool();
	const request = Promise.withResolvers<unknown>();
	const fixture = await sideQuestionFixture({ reply: body => {
		request.resolve(body);
		return "Side answer";
	} });
	try {
		const session = customSession(fixture.ctx);
		const result = ask.execute("ask-btw", { html: SINGLE }, undefined, undefined, session.ctx);
		await session.input("\x1bu");
		await session.input(paste("Current draft only\nNot submitted"));
		await session.input("\x1b/");
		await session.input(paste("Why choose A?"));
		await session.input("\r");
		const payload = JSON.stringify(await request.promise);
		expect(payload).toContain("Why choose A?");
		expect(payload).toContain("Current draft only");
		expect(payload).toContain("Not submitted");
		expect(payload).toContain("Option A");
		await session.input("\x1b");
		await session.input("\r");
		const answer = textOf(await result);
		expect(answer).not.toContain("Current draft only");
		expect(answer).not.toContain("Why choose A?");
	} finally {
		await fixture.dispose();
	}
});

test("? on an option opens the Side question, and the question stays out of the answer", async () => {
	const ask = await loadTool();
	const request = Promise.withResolvers<unknown>();
	const fixture = await sideQuestionFixture({ reply: body => {
		request.resolve(body);
		return "Side answer";
	} });
	try {
		const session = customSession(fixture.ctx);
		const result = ask.execute("ask-btw-question-mark", { html: SINGLE }, undefined, undefined, session.ctx);
		await session.input("?");
		await session.input(paste("Is A the safe pick?"));
		await session.input("\r");
		const payload = JSON.stringify(await request.promise);
		expect(payload).toContain("Is A the safe pick?");
		expect(payload).toContain("Option A");
		await session.input("\r");
		const answer = textOf(await result);
		expect(answer).toContain('"choice": "a"');
		expect(answer).not.toContain("Is A the safe pick?");
	} finally {
		await fixture.dispose();
	}
});

test("a picture in a Side question reaches the side model under its own marker, beside a Note's picture, and stays out of the answer", async () => {
	const ask = await loadTool();
	const request = Promise.withResolvers<Record<string, any>>();
	const fixture = await sideQuestionFixture({ reply: body => {
		request.resolve(body);
		return "Side answer";
	} });
	const dir = await mkdtemp(join(tmpdir(), "ask-side-"));
	const red = join(dir, "red.png");
	const blue = join(dir, "blue.png");
	try {
		await Promise.all([
			Bun.write(red, encodePng(2, 2, () => [255, 0, 0, 255])),
			Bun.write(blue, encodePng(2, 2, () => [0, 0, 255, 255])),
		]);
		const session = customSession(fixture.ctx);
		const result = ask.execute("ask-btw-picture", { html: SINGLE }, undefined, undefined, session.ctx);
		await session.input("N");
		await session.input(paste("Note proof: "));
		await session.input(paste(blue));
		await session.waitFor(nodes => nodes.some(node => node.k === "editor" && String(node.p.text).includes("[Image #1]")));
		await session.input("\r");
		await session.input("?");
		await session.input(paste("Side proof: "));
		await session.input(paste(red));
		await session.waitFor(nodes => nodes.some(node => node.k === "editor" && /Side proof: .*\[Image #/.test(String(node.p.text))));
		await session.input("\r");
		const { messages } = await request.promise as { messages: { content: any }[] };
		const parts = messages.flatMap(message => Array.isArray(message.content) ? message.content : [{ type: "text", text: message.content }]);
		const text = parts.map(part => part.text ?? "").join("\n");
		const pictures = await Promise.all(parts.filter(part => part.type === "image_url")
			.map(part => rgbaPixels(Buffer.from(part.image_url.url.split(",")[1], "base64"))));
		// The request may re-encode a picture, so compare its dominant color.
		const marked = (label: string) => {
			const marker = Number(new RegExp(`${label} proof: \\[Image #(\\d)\\]`).exec(text)?.[1]);
			const [r = 0, , b = 0] = pictures[marker - 1]?.rgba ?? [];
			return r > 200 && b < 50 ? "red" : b > 200 && r < 50 ? "blue" : `${r}, ${b}`;
		};
		expect(pictures).toHaveLength(2);
		expect(marked("Side")).toBe("red");
		expect(marked("Note")).toBe("blue");
		await session.input("\r");
		const answer = await result;
		expect(textOf(answer)).not.toContain("Side proof");
		expect(imagesOf(answer)).toHaveLength(1);
	} finally {
		await fixture.dispose();
		await rm(dir, { recursive: true, force: true });
	}
});

test("explicit Submit keeps native advisory validation", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><label>Quantity <input type="number" name="quantity" value="2" min="5" required></label></form>';
	const result = ask.execute("ask-invalid-explicit", { html }, undefined, undefined, session.ctx);
	await session.waitFor(nodes => nodes.some(node => node.p.role === "omp.ask.error" && JSON.stringify(node.p.spans).includes("Must be at least 5")));
	await session.action("submit");
	expect(textOf(await result)).toContain('"quantity": 2');
});

test("an empty required radio shows its error, and explicit Submit sends the answer without it", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><fieldset><legend>Pick a color</legend><label><input type="radio" name="color" value="red" required>Red</label><label><input type="radio" name="color" value="blue" checked>Blue</label></fieldset><label>Label <input type="text" name="label" value="x"></label></form>';
	const result = ask.execute("ask-required-radio", { html }, undefined, undefined, session.ctx);
	await session.root;
	await session.input("\x1b[B");
	await session.input("\x1b[B");
	await session.input("\x1b[B");
	await session.waitFor(nodes => nodes.some(node => node.p.role === "omp.ask.error"));
	await session.action("submit");
	expect(answerData(await result)).toEqual({ label: "x" });
});
test("a booldeck form is answered by omp's swipe deck, not the card", async () => {
	const ask = await loadTool();
	const session = customSession();
	const asked: string[] = [];
	Object.assign(session.ctx.ui, {
		formDialog: async (html: string) => {
			asked.push(html);
			return { data: { ship: true } };
		},
	});
	const html = '<form><p>Ship it?</p><booldeck><card name="ship"><p>Ship the release today?</p></card></booldeck></form>';
	const result = await ask.execute("ask-deck", { html }, undefined, undefined, session.ctx);
	expect(asked).toEqual([html]);
	expect(result.details).toMatchObject({ answers: [{ name: "ship", question: "Ship the release today?" }] });
	expect(textOf(result)).toContain('"ship": true');
});

test("a fitted Ask card stays within its height with a tall Note open, caret row shown", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-fit", { html: SINGLE }, undefined, undefined, session.ctx);
	await session.input("n");
	await session.input(paste(Array.from({ length: 12 }, (_, i) => `line ${i + 1}`).join("\r\n")));
	const root = await session.root;
	const env = {
		theme: currentTheme,
		clock: Date.now,
		focus: () => root,
		reduceMotion: () => true,
		spinnerInterval: () => DEFAULT_SPINNER_INTERVAL_MS,
		hyperlinks: () => false,
	};
	for (const height of [10, 6]) {
		const rows = paintNode(env, root, 80, height).rows.map(stripEscapes);
		expect(rows.length).toBeLessThanOrEqual(height);
		expect(rows.some(row => row.includes("line 12"))).toBe(true);
	}
	await session.input("\x1b");
	await session.input("\x1b");
	await result.catch(() => undefined);
});

const RECOMMENDED = `<form>
	<fieldset><legend>Pick a color</legend><label><input type="radio" name="color" value="red">Red</label><label><input type="radio" name="color" value="blue" checked>Blue</label></fieldset>
	<fieldset><legend>Pick toppings</legend><label><input type="checkbox" name="top" value="ham" checked>Ham</label><label><input type="checkbox" name="top" value="egg">Egg</label></fieldset>
	<label>Size <select name="size"><option value="s">S</option><option value="l" selected>L</option></select></label>
</form>`;

function progressText(root: UiNode): string | undefined {
	const progress = allNodes(plainNodes(root)).find(node => node.p.role === "omp.ask.card.progress");
	return progress?.p.spans?.map((span: { t: string }) => span.t).join("");
}

test("recommended radios and checkboxes start unpicked, while a dropdown keeps its selected value", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-empty", { html: RECOMMENDED }, undefined, undefined, session.ctx);
	const root = await session.root;
	expect(progressText(root)).toBe("1 of 3");
	await session.action("submit");
	const answer = textOf(await result);
	expect(answer).toContain('"size": "l"');
	expect(answer).not.toContain('"color"');
	expect(answer).not.toContain('"ham"');
});

test("a multiple select keeps its selected values and carries no Recommended tag", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = `<form><label>Sizes <select name="sizes" multiple><option value="s" selected>S</option><option value="m">M</option><option value="l" selected>L</option></select></label></form>`;
	const result = ask.execute("ask-multi-select", { html }, undefined, undefined, session.ctx);
	const root = await session.root;
	expect(JSON.stringify(plainNodes(root))).not.toContain("Recommended");
	await session.action("submit");
	expect(answerData(await result)).toEqual({ sizes: ["s", "l"] });
});

test("the cursor starts on the recommended radio, so Enter accepts it", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-enter", { html: RECOMMENDED }, undefined, undefined, session.ctx);
	await session.input("\r");
	await session.action("submit");
	const answer = textOf(await result);
	expect(answer).toContain('"color": "blue"');
	expect(answer).not.toContain('"ham"');
});

function answerData(result: Parameters<typeof textOf>[0]): unknown {
	return JSON.parse(textOf(result).split("\n").slice(1).join("\n").split("\n\n")[0]!);
}

test("on timeout an unpicked radio takes its recommendation, while picks and an Other answer stay", async () => {
	const ask = await loadTool();
	settings.writeValue(cfgAskTimeout, 0.3, "override");
	const session = customSession();
	const result = ask.execute("ask-fill", { html: RECOMMENDED }, undefined, undefined, session.ctx);
	await session.root;
	for (let i = 0; i < 4; i++) await session.input("\x1b[B");
	await session.input("olive");
	const timedOut = await result;
	expect(timedOut.details).toMatchObject({ timedOut: true });
	expect(answerData(timedOut)).toEqual({ color: "blue", top: ["olive"], size: "l" });
	const picked = customSession();
	const pickedResult = ask.execute("ask-fill-picked", { html: RECOMMENDED }, undefined, undefined, picked.ctx);
	await picked.root;
	await picked.action("pick:0:0");
	expect(answerData(await pickedResult)).toEqual({ color: "red", top: ["ham"], size: "l" });
});

function findNode(root: UiNode, match: (node: UiNode) => boolean): UiNode | undefined {
	if (match(root)) return root;
	for (const child of root.children()) {
		const found = findNode(child, match);
		if (found) return found;
	}
}

test("Space, a click and a folded pill clear a picked radio; Enter keeps it", async () => {
	const ask = await loadTool();
	const keys = customSession();
	const keysResult = ask.execute("ask-clear-keys", { html: RECOMMENDED }, undefined, undefined, keys.ctx);
	const keysRoot = await keys.root;
	await keys.input(" ");
	expect(progressText(keysRoot)).toBe("2 of 3");
	await keys.input(" ");
	expect(progressText(keysRoot)).toBe("1 of 3");
	await keys.action("submit");
	expect(answerData(await keysResult)).toEqual({ top: [], size: "l" });

	const click = customSession();
	const clickResult = ask.execute("ask-clear-click", { html: RECOMMENDED }, undefined, undefined, click.ctx);
	const root = await click.root;
	const list = () => findNode(root, node => node.kind === "list" && node.key() === "f0")!;
	const clickRow = (item: string) => {
		list().handlers.onSelect?.(item, { type: "select", key: "f0", item });
		list().handlers.onActivate?.(item, { type: "activate", key: "f0", item });
	};
	clickRow("o0");
	expect(progressText(root)).toBe("2 of 3");
	clickRow("o0");
	expect(progressText(root)).toBe("1 of 3");
	await click.action("pick:0:1");
	expect(progressText(root)).toBe("2 of 3");
	await click.action("pick:0:1");
	expect(progressText(root)).toBe("1 of 3");
	await click.action("submit");
	expect(answerData(await clickResult)).toEqual({ top: [], size: "l" });

	const enter = customSession();
	const enterResult = ask.execute("ask-clear-enter", { html: RECOMMENDED }, undefined, undefined, enter.ctx);
	await enter.input(" ");
	await enter.input("\x1b[Z");
	await enter.input("\r");
	await enter.action("submit");
	expect(answerData(await enterResult)).toMatchObject({ color: "blue" });
});

test("a recommended option is tagged in Tern and in the classic card, and the answer keeps plain labels", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-tag", { html: RECOMMENDED }, undefined, undefined, session.ctx);
	const root = await session.root;
	const options = allNodes(plainNodes(root)).filter(node => node.k === "item" && node.p.role === "omp.ask.option");
	const tagged = options.map(node => (node.p.label as { t: string; s?: string }[]).some(span => span.t.includes("Recommended") && span.s === "success"));
	expect(tagged).toEqual([false, true, false]);
	const painted = classicText(root);
	expect(painted).toContain("Blue (Recommended)");
	expect(painted).not.toContain("Red (Recommended)");
	await session.input("\r");
	await session.action("submit");
	const answer = await result;
	expect((answer.details as { answers: unknown[] }).answers[0]).toMatchObject({ name: "color", answer: "Blue" });
	expect(JSON.stringify(resultCard(ask, answer, { html: RECOMMENDED }))).not.toContain("Recommended");
});

test("the General note button is marked while a General note is saved", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-general-pressed", { html: SINGLE }, undefined, undefined, session.ctx);
	const root = await session.root;
	const pressed = () => {
		const button = allNodes(plainNodes(root)).find(node => (node.p.actions as { click?: string } | undefined)?.click === "general-note");
		return button?.p.tone === "accent";
	};
	expect(pressed()).toBe(false);
	await session.input("N");
	await session.input(paste("Keep it short"));
	await session.input("\r");
	expect(pressed()).toBe(true);
	await session.input("N");
	await session.input("\x7f".repeat("Keep it short".length));
	await session.input("\r");
	expect(pressed()).toBe(false);
	await session.action("cancel");
	await result.catch(() => undefined);
});

const RELEASE = `<form>
	<fieldset><legend>Where should the release notes live?</legend><label><input type="radio" name="where" value="changelog">In the changelog</label><label><input type="radio" name="where" value="docs">On the docs site</label></fieldset>
	<fieldset><legend>Ship when?</legend><label><input type="radio" name="when" value="now">Now</label><label><input type="radio" name="when" value="later">Later</label></fieldset>
</form>`;
const DOCS_NOTE = "Link it from the README too.\nKeep the changelog entry to one line.";

function classicText(root: UiNode): string {
	return paintNode({
		theme: currentTheme,
		clock: Date.now,
		focus: () => root,
		reduceMotion: () => true,
		spinnerInterval: () => DEFAULT_SPINNER_INTERVAL_MS,
		hyperlinks: () => false,
	}, root, 100).rows.map(stripEscapes).join("\n");
}

async function saveDraftThenPickedNote(session: ReturnType<typeof customSession>) {
	await session.input("n");
	await session.input(paste("\n  \nFine for small releases\n\n"));
	await session.input("\r");
	await session.input("\x1b[B");
	await session.input(" ");
	await session.input("n");
	await session.input(paste(DOCS_NOTE));
	await session.input("\r");
}

test("a saved Note previews its first line with text in Tern, with an ellipsis only when more text follows", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-note-preview", { html: RELEASE }, undefined, undefined, session.ctx);
	const root = await session.root;
	await saveDraftThenPickedNote(session);
	const details = () => allNodes(plainNodes(root))
		.filter(node => node.k === "item" && node.p.role === "omp.ask.option")
		.map(node => node.p.detail);
	expect(details().slice(0, 2)).toEqual([
		[{ s: "dim", t: "draft · " }, { s: "muted", t: "Fine for small releases" }],
		[{ s: "muted", t: "Link it from the README too. …" }],
	]);
	await session.input("n");
	await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === DOCS_NOTE));
	await session.input("\x1b");
	await session.input("\r");
	await session.waitFor(nodes => nodes.some(node => node.p.role === "omp.ask.fold.note"));
	const folded = allNodes(plainNodes(root)).find(node => node.p.role === "omp.ask.fold.note");
	expect(folded?.p.spans).toEqual([{ s: "dim", t: "✎ " }, { s: "muted", t: "Link it from the README too. …" }]);
	await session.action("submit");
	const answer = textOf(await result);
	expect(answer).toContain(`On the docs site [where="docs"] — ${DOCS_NOTE}`);
	expect(answer).not.toContain("Fine for small releases");
});

test("the plain view previews a folded answer's Note and the General note as their first line and an ellipsis", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-note-preview-plain", { html: RELEASE }, undefined, undefined, session.ctx);
	const root = await session.root;
	await saveDraftThenPickedNote(session);
	await session.input("\r");
	await session.input("N");
	await session.input(paste("First general line\nSecond general line"));
	await session.input("\r");
	const painted = classicText(root);
	expect(painted).toContain("Link it from the README too. …");
	expect(painted).not.toContain("Keep the changelog entry");
	expect(painted).toContain("✎ General note: First general line …");
	expect(painted).not.toContain("Second general line");
	await session.action("submit");
	expect(textOf(await result)).toContain("General note:\nFirst general line\nSecond general line");
});

const CONTEXT = `<form>
	<fieldset><legend>Compare how?</legend><p>Pictures exist from earlier runs.</p><label><input type="radio" name="check" value="saved" checked> Use the pictures (recommended). Nothing is redrawn.</label><label><input type="radio" name="check" value="drop"> Drop it</label></fieldset>
	<fieldset><legend>What should happen to the tickets?</legend><p>They all build the removed skill.</p><label><input type="radio" name="tickets" value="close" checked> Close them (recommended). You can reopen them.</label><label><input type="radio" name="tickets" value="leave"> Leave them</label></fieldset>
	<fieldset><legend>Storage</legend><p>Which database?</p><label><input type="radio" name="db" value="sqlite"> SQLite</label><label><input type="radio" name="db" value="redis"> Redis</label></fieldset>
</form>`;

test("a folded question shows its legend, not the context under it, and the result carries the same question and its Note", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-context", { html: CONTEXT }, undefined, undefined, session.ctx);
	const root = await session.root;
	const folded = () => allNodes(plainNodes(root)).filter(node => node.p.role === "omp.ask.fold.question")
		.map(node => (node.p.spans as { t: string }[]).map(span => span.t).join(""));
	expect(folded()).toEqual(["What should happen to the tickets?", "Which database?"]);
	expect(classicText(root)).toContain("What should happen to the tickets?");
	await session.input("\r");
	await session.input(" ");
	await session.input("n");
	await session.input(paste("After the release"));
	await session.input("\r");
	await session.action("submit");
	const answer = await result;
	expect((answer.details as { answers: { question: string }[] }).answers.map(({ question }) => question))
		.toEqual(["Compare how?", "What should happen to the tickets?", "Which database?"]);
	expect(JSON.stringify(resultCard(ask, answer, { html: CONTEXT }))).toContain("After the release");
});

test("an option the agent also labels (recommended) says it once, and the answer keeps the agent's label", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-tag-once", { html: CONTEXT }, undefined, undefined, session.ctx);
	const root = await session.root;
	const nodes = allNodes(plainNodes(root));
	const option = nodes.find(node => node.k === "item" && node.p.role === "omp.ask.option");
	expect((option?.p.label as { t: string }[]).map(span => span.t).join("")).toBe("Use the pictures. Nothing is redrawn.  Recommended");
	expect(nodes.find(node => node.p.role === "omp.ask.pill")?.p.text).toBe("Close them. You can reopen them.");
	expect(classicText(root)).toContain("Use the pictures. Nothing is redrawn. (Recommended)");
	await session.input("\r");
	await session.action("submit");
	expect((await result).details).toMatchObject({ answers: [{ name: "check", answer: "Use the pictures (recommended). Nothing is redrawn." }, {}, {}] });
});

/** The text of the field omp tells Tern to focus, where Tern draws typed letters without waiting for omp. */
function ternFocus(root: UiNode): () => string | undefined {
	// omp does this to every custom view.
	root.ownsKeys = true;
	const surface = createSurface(() => ({ dock: root }));
	surface.focus(root);
	const reconciler = new Reconciler(surface, "root", { cols: () => 100, rows: () => 40, hasFeature: () => true }, () => {});
	let id: string | null = null;
	return () => {
		for (const op of reconciler.reconcile().ops) if (op[0] === "focus") id = op[1] as string | null;
		const node = findField(root, candidate => id !== null && reconciler.idOf(candidate) === id);
		return node && String((node.props() as { text?: string }).text ?? "");
	};
}

function findField(node: UiNode, match: (node: UiNode) => boolean): UiNode | undefined {
	if (match(node)) return node;
	for (const child of node.children()) {
		const found = findField(child, match);
		if (found) return found;
	}
}

test("Tern focuses the text field being typed in, so its letters do not wait for omp, but never a password", async () => {
	const ask = await loadTool();
	const session = customSession();
	const controller = new AbortController();
	const result = ask.execute("ask-focus", { html: `<form>
		<fieldset><legend>Pick</legend><label><input type="radio" name="pick" value="a"> A</label></fieldset>
		<label>Name <input type="text" name="name"></label>
		<label>Token <input type="password" name="token"></label>
	</form>` }, controller.signal, undefined, session.ctx).catch(() => undefined);
	const focus = ternFocus(await session.root);
	expect(focus()).toBeUndefined();
	for (const open of ["n", "N", "?"]) {
		await session.input(open);
		await session.input("typed");
		expect(focus()).toBe("typed");
		await session.input("\x1b[27u");
		expect(focus()).toBeUndefined();
	}
	await session.action("open:1");
	await session.input("Ada");
	expect(focus()).toBe("Ada");
	// The form's own field comes first in the card, so Tern would type a Note into it.
	await session.input("\x1b[117;3u");
	await session.input("note");
	expect(focus()).toBeUndefined();
	await session.input("\x1b[27u");
	await session.action("open:2");
	await session.input("secret");
	expect(focus()).toBeUndefined();
	controller.abort();
	await result;
});
