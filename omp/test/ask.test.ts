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
	KeybindingsManager,
	setKeybindings,
	Settings,
	settings,
	type ToolDefinition,
} from "@oh-my-pi/pi-coding-agent";
import { cfgAskNotify, cfgAskTimeout } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { trackUserWaits } from "@oh-my-pi/pi-coding-agent/extensibility/extensions/user-wait";
import type { MessageRenderer, TranscriptPresenter } from "@oh-my-pi/pi-coding-agent/extensibility/extensions";
import type { CustomMessage } from "@oh-my-pi/pi-coding-agent/session/messages";
import { InteractiveMode } from "@oh-my-pi/pi-coding-agent/modes/interactive-mode";
import type { InteractiveModeContext } from "@oh-my-pi/pi-coding-agent/modes/types";
import { formatYieldAskAnswer } from "@oh-my-pi/pi-coding-agent/session/yield-to-ask";
import { parseHtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import * as clipboard from "@oh-my-pi/pi-coding-agent/utils/clipboard";
import * as title from "@oh-my-pi/pi-coding-agent/utils/title-generator";
import { resolveChildren, type UiNode } from "@oh-my-pi/pi-tui";
import { decodeInput } from "@oh-my-pi/pi-tui/driver/input/decoder";
import * as terminal from "@oh-my-pi/pi-tui/driver/session";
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

/** Loads the Ask extension into a session whose `ask`, as omp's `getAllTools` reports it, is native, a card kept from before `/reload`, or absent. */
async function loadAsk(ctx: ExtensionContext, held: "builtin" | "reloaded" | false = "builtin") {
	const tools: ToolDefinition[] = [];
	const sent: { content: unknown; details?: unknown; attribution?: string }[] = [];
	const renderers = new Map<string, MessageRenderer>();
	const presenters: TranscriptPresenter[] = [];
	let suspended = false;
	const handlers = new Map<string, ((event: { type: string }, ctx: ExtensionContext) => unknown)[]>();
	const emit = async (event: string, data: object = {}) => {
		let result: unknown;
		for (const handler of handlers.get(event) ?? []) result = await handler({ type: event, systemPrompt: [], ...data } as { type: string }, ctx) ?? result;
		return result;
	};
	const api = {
		arktype: type,
		registerTool: (tool: ToolDefinition) => tools.push(tool),
		registerFlag() {},
		registerCommand() {},
		getFlag: () => undefined,
		getActiveTools: () => ["ask"],
		registerMessageRenderer: (customType: string, renderer: MessageRenderer) => { renderers.set(customType, renderer); },
		registerTranscriptPresenter: (presenter: TranscriptPresenter) => { presenters.push(presenter); },
		sendMessage: (message: typeof sent[number]) => { sent.push(message); },
		// omp 19.9.0 puts native `ask` back in the registry while the extension is suspended.
		getAllTools: () => {
			const card = suspended ? undefined : tools.findLast(tool => tool.name === "ask");
			if (card) return [{ name: "ask", parameters: card.parameters, sourceInfo: { source: "extension", path: "/omp-tools/extensions/ask.ts" } }];
			if (!held) return [];
			const source = held === "reloaded" && !suspended ? "extension" : "builtin";
			return [{ name: "ask", parameters: {}, sourceInfo: { source, path: `<${source}:ask>` } }];
		},
		on(event: string, handler: (event: { type: string }, ctx: ExtensionContext) => unknown) {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	} as unknown as ExtensionAPI;
	const entry = manifest.omp.extensions.find(path => path === "./extensions/ask.ts");
	if (!entry) throw new Error("The plugin manifest does not load Ask");
	const { default: initialize } = await import(new URL(entry, new URL("../package.json", import.meta.url)).href);
	await initialize(api);
	await emit("session_start");
	return { ask: tools.find(tool => tool.name === "ask"), emit, sent, renderers, presenters, suspend(on: boolean) { suspended = on; } };
}

async function loadTool(): Promise<ToolDefinition> {
	const { ask } = await loadAsk({ mode: "tui", hasUI: true } as ExtensionContext);
	if (!ask) throw new Error("The plugin did not register the Ask card");
	return ask;
}

const FLOW = Symbol.for("vstack.flow-page.ask-dialog");
const SINGLE = '<form><label><input type="radio" name="choice" value="a" checked> Option A</label></form>';
const paste = (text: string) => `\x1b[200~${text}\x1b[201~`;

const STORE = `<form>
	<fieldset><legend>Which store?</legend><label><input type="radio" name="store" value="redis">Redis</label><label><input type="radio" name="store" value="sqlite">SQLite</label></fieldset>
	<fieldset><legend>Which extras?</legend><label><input type="checkbox" name="extras" value="logs">Logs</label><label><input type="checkbox" name="extras" value="metrics">Metrics</label></fieldset>
</form>`;
const DOWN = "\x1b[B";
const TO_OTHER = DOWN + DOWN;
const SHIFT_ENTER = "\x1b[13;2u";
const ESCAPE = "\x1b[27u";

function textArea(root: UiNode): { label: string; text: string } | undefined {
	const nodes = allNodes(plainNodes(root));
	const area = nodes.find(node => node.p.role === "omp-tools.ask.edit");
	if (!area) return;
	const inside = allNodes([area]);
	return {
		label: String(inside.find(node => node.p.role === "omp.ask.note")?.p.text),
		text: String(inside.find(node => node.k === "editor")?.p.text),
	};
}

function otherRow(root: UiNode): string | undefined {
	const list = findNode(root, node => node.kind === "list" && /^f\d+$/.test(String(node.key())));
	const row = list && findNode(list, node => node.kind === "item" && node.key() === "other");
	return row && (row.props() as { label: { t: string }[] }).label.map(span => span.t).join("");
}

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

type PasteHost = Pick<InteractiveModeContext, "promptPasteTarget">;
const picture = (color: [number, number, number, number]) => ({ type: "image" as const, mimeType: "image/png", data: encodePng(2, 2, () => color).toBase64() });
const RED = picture([255, 0, 0, 255]);
const BLUE = picture([0, 0, 255, 255]);

/** One paste as omp 19.9.0 routes it: the target is taken once, and a picture or the text after them is dropped when the host serves another by then. */
function beginPaste(host: PasteHost) {
	const target = host.promptPasteTarget;
	const deliver = (send: (target: NonNullable<PasteHost["promptPasteTarget"]>) => void): boolean => {
		if (!target || host.promptPasteTarget !== target) return false;
		send(target);
		return true;
	};
	return {
		attach: (image: typeof RED) => deliver(target => target.attachImage(image)),
		finish: (text: string) => deliver(target => target.insertText(text)),
	};
}

test("an image paste omp routes to prompts opens the Other answer's text area with every picture and the text after them, and a deleted marker drops its picture", async () => {
	const ask = await loadTool();
	const host = Object.create(InteractiveMode.prototype) as PasteHost;
	const session = customSession();
	const html = '<form><label><input type="radio" name="choice" value="a">A</label><label><input type="radio" name="choice" value="b">B</label></form>';
	const result = ask.execute("ask-other-image", { html }, undefined, undefined, session.ctx);
	const root = await session.root;
	expect(host.promptPasteTarget).toBeUndefined();
	await session.input("\x1b[B\x1b[B");
	expect(host.promptPasteTarget?.node).toBe(root);
	expect(textArea(root)).toBeUndefined();
	const pasted = beginPaste(host);
	expect(pasted.attach(RED)).toBe(true);
	expect(pasted.attach(BLUE)).toBe(true);
	// A path omp could not attach comes after the pictures. It is typed, never loaded as a picture.
	expect(pasted.finish(" /tmp/omp-tools-missing.png")).toBe(true);
	await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1][Image #2] /tmp/omp-tools-missing.png"));
	expect(textArea(root)?.label).toBe("Other answer");
	await session.input("\x01" + "\x1b[3~".repeat("[Image #1]".length) + "\x05");
	await session.input(paste(" proof"));
	await session.input("\r");
	expect(textArea(root)).toBeUndefined();
	await session.input("\x1b[A");
	expect(host.promptPasteTarget).toBeUndefined();
	await session.input("\x1b[B");
	await session.input("\r");
	const answer = await result;
	expect(textOf(answer)).toContain('"choice": "[Image #1] /tmp/omp-tools-missing.png proof"');
	const pictures = await Promise.all(imagesOf(answer).map(block => rgbaPixels(block.bytes)));
	expect(pictures.map(({ rgba }) => rgba[0] > rgba[2] ? "red" : "blue")).toEqual(["blue"]);
});

test("the rest of an image paste is dropped once the text area it began in closes", async () => {
	const ask = await loadTool();
	const host = Object.create(InteractiveMode.prototype) as PasteHost;
	const session = customSession();
	const result = ask.execute("ask-other-late-image", { html: STORE }, undefined, undefined, session.ctx);
	const root = await session.root;
	await session.input(TO_OTHER);
	for (const open of ["\x1bu", " "]) {
		await session.input(open);
		const pasted = beginPaste(host);
		expect(pasted.attach(RED)).toBe(true);
		await session.input(ESCAPE);
		expect(textArea(root)).toBeUndefined();
		expect(pasted.attach(BLUE)).toBe(false);
		expect(pasted.finish("late")).toBe(false);
		expect(textArea(root)).toBeUndefined();
	}
	expect(otherRow(root)).toBe("Other…");
	await session.action("submit");
	expect(answerData(await result)).toEqual({ extras: [] });
});

test("a picture path pasted on the Other row lands in its text area, and an Enter pressed while it loads saves it", async () => {
	const ask = await loadTool();
	const dir = await mkdtemp(join(tmpdir(), "ask-card-"));
	try {
		const file = join(dir, "picture.png");
		await Bun.write(file, encodePng(2, 2, () => [255, 0, 0, 255]));
		const session = customSession({ cwd: dir });
		const result = ask.execute("ask-other-path", { html: STORE }, undefined, undefined, session.ctx);
		const root = await session.root;
		await session.input("\x1b[B\x1b[B");
		await session.input(paste(file));
		await session.input("\r");
		await session.waitFor(nodes => nodes.some(node => node.p.role === "omp-tools.ask.key"));
		expect(otherRow(root)).toBe("Other: [Image #1]");
		await session.action("submit");
		const answer = await result;
		expect(answerData(answer)).toEqual({ store: "[Image #1]", extras: [] });
		expect(imagesOf(answer)).toHaveLength(1);
	} finally {
		await rm(dir, { force: true, recursive: true });
	}
});

test("the clipboard image key on the Other row opens its text area with the picture", async () => {
	const local = spyOn(clipboard, "isClipboardTerminalLocal").mockReturnValue(true);
	const paths = spyOn(clipboard, "readMacFileUrlsFromClipboard").mockResolvedValue([]);
	const bitmap = spyOn(clipboard, "readImageFromClipboard").mockResolvedValue({
		mimeType: "image/png",
		data: Buffer.from(encodePng(2, 2, () => [255, 0, 0, 255])),
	});
	try {
		const ask = await loadTool();
		// The key, then the empty paste a terminal sends for a clipboard that holds only a picture.
		for (const input of ["\x16", paste("")]) {
			const session = customSession();
			const result = ask.execute("ask-other-clipboard", { html: STORE }, undefined, undefined, session.ctx);
			const root = await session.root;
			await session.input("\x1b[B\x1b[B");
			await session.input(input);
			await session.waitFor(nodes => nodes.some(node => node.k === "editor" && node.p.text === "[Image #1]"));
			expect(textArea(root)?.label).toBe("Other answer");
			await session.input("\r");
			await session.action("submit");
			const answer = await result;
			expect(answerData(answer)).toEqual({ store: "[Image #1]", extras: [] });
			expect(imagesOf(answer)).toHaveLength(1);
		}
	} finally {
		bitmap.mockRestore();
		paths.mockRestore();
		local.mockRestore();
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

const FLOW_MOVE = Symbol.for("vstack.flow-page.ask-move");
const TWO_QUESTIONS = '<form><label><input type="radio" name="first" value="a"> A</label><label><input type="radio" name="second" value="b"> B</label></form>';

test.each(["present", "missing", "throws"])("a %s Flow move hook does not change the submitted answers", async mode => {
	const ask = await loadTool();
	const session = customSession();
	const moves: unknown[] = [];
	if (mode !== "missing") Object.defineProperty(session.ctx.ui, FLOW_MOVE, {
		value(move: unknown) {
			moves.push(move);
			if (mode === "throws") throw new Error("Flow unavailable");
		},
	});
	const result = ask.execute("ask-round", { html: TWO_QUESTIONS }, undefined, undefined, session.ctx);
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

test("a picture in a Side question reaches its request under its own marker, beside a Note's picture, and stays out of the answer", async () => {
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

type FormDialog = NonNullable<ExtensionUIContext["formDialog"]>;

const AUTOMATIC = `<form><fieldset><legend>Which fix should I apply?</legend>
	<label><input type="radio" name="fix" value="login" checked> Repair login</label>
	<label><input type="radio" name="fix" value="logout"> Repair logout</label></fieldset></form>`;
const DECK = `<form><booldeck><card name="ship"><p>Ship it?</p></card><card name="notes"><p>Publish the notes?</p></card></booldeck></form>`;

/**
 * A session in which omp opens forms of its own. As in omp 19.9.0, the extension sees the host's UI through a view of
 * its own, and omp calls the shared host's `formDialog` while the session reports a pending form.
 */
async function automaticForms(options: Parameters<typeof sideQuestionFixture>[0] = {}) {
	const fixture = await sideQuestionFixture(options);
	const session = customSession(fixture.ctx);
	const native: Parameters<FormDialog>[] = [];
	const nativeAnswer = { data: { native: true } };
	const declinable = async () => "cancel" as const;
	const host = Object.assign(session.ctx.ui, {
		async formDialog(...args: Parameters<FormDialog>) {
			native.push(args);
			return nativeAnswer;
		},
		declinableFormDialog: declinable,
	}) as ExtensionUIContext;
	const shared = trackUserWaits(host, dialog => dialog());
	const ctx = Object.assign(session.ctx, { ui: new Proxy(Object.create(shared, { setWidget: { value() {} } }), {}) }) as ExtensionContext;
	const state: { pending: unknown } = { pending: true };
	Object.defineProperty(fixture.main, "hasPendingYieldAsk", { get: () => state.pending });
	return {
		...session,
		ctx, host, shared, state, native, nativeAnswer, declinable,
		load: (held?: Parameters<typeof loadAsk>[1]) => loadAsk(ctx, held),
		open: (html = AUTOMATIC, signal = new AbortController().signal, options: Parameters<FormDialog>[1] = {}) =>
			shared.formDialog!.call(shared, html, { timeout: undefined, signal, acceptImages: true, ...options }),
		async [Symbol.asyncDispose]() { await fixture.dispose(); },
	};
}

function wrapForms(host: ExtensionUIContext): { calls: number } {
	const seen = { calls: 0 };
	const original = host.formDialog!;
	host.formDialog = function (html, dialog) {
		seen.calls++;
		return original.call(this, html, dialog);
	};
	return seen;
}

test("omp's automatic form opens in the Ask card, and the agent gets the pick, the Note, the General note and their pictures", async () => {
	await using omp = await automaticForms();
	const dir = omp.ctx.sessionManager.getCwd();
	const blue = join(dir, "blue.png");
	await Promise.all([Bun.write(join(dir, "red.png"), encodePng(2, 2, () => [255, 0, 0, 255])), Bun.write(blue, encodePng(2, 2, () => [0, 0, 255, 255]))]);
	settings.writeValue(cfgAskTimeout, 1, "override");
	// The context the card gets was made at session start, and `/move` leaves its `cwd` behind.
	Object.assign(omp.ctx, { cwd: "/omp-tools-left-behind" });
	await omp.load();
	const answered = omp.open();
	const shown = allNodes(plainNodes(await omp.root));
	expect(JSON.stringify(shown)).toContain("Recommended");
	await omp.input("\x1b[B");
	await omp.input(" ");
	await omp.input("n");
	await omp.input(paste("Logout first\nsee "));
	await omp.input(paste("./red.png"));
	await omp.waitFor(nodes => nodes.some(node => node.k === "editor" && String(node.p.text).includes("[Image #1]")));
	await omp.input("\r");
	await omp.input("N");
	await omp.input(paste("For the whole reply\nand "));
	await omp.input(paste(blue));
	await omp.waitFor(nodes => nodes.some(node => node.k === "editor" && String(node.p.text).includes("and [Image #1]")));
	await omp.input("\r");
	await omp.input("\r");
	const result = await answered;
	const message = formatYieldAskAnswer(parseHtmlForm(AUTOMATIC), result!);
	expect(message?.text).toBe([
		"- Which fix should I apply? → Repair logout",
		"- Note on Which fix should I apply? [Repair logout]: Logout first\n  see [Image #1]",
		"- Note on the whole form [General note]: For the whole reply\n  and [Image #2]",
	].join("\n"));
	const pictures = await Promise.all(message!.images.map(image => rgbaPixels(Buffer.from(image.data, "base64"))));
	expect(pictures.map(({ rgba }) => rgba[0] > rgba[2] ? "red" : "blue")).toEqual(["red", "blue"]);
	expect(omp.native).toEqual([]);
});

test("an automatic form starts with nothing picked and has no countdown, and a General note alone reaches the agent", async () => {
	await using omp = await automaticForms();
	settings.writeValue(cfgAskTimeout, 1, "override");
	await omp.load();
	const answered = omp.open();
	await omp.input("N");
	await omp.input(paste("Do neither"));
	await omp.input("\r");
	await Bun.sleep(1100);
	await omp.action("submit");
	const result = await answered;
	expect(result).not.toHaveProperty("timedOut");
	expect(formatYieldAskAnswer(parseHtmlForm(AUTOMATIC), result!)?.text).toBe("- Note on the whole form [General note]: Do neither");
});

test("a multiline text field keeps its line breaks through the host's form function", async () => {
	await using omp = await automaticForms();
	await omp.load();
	const answered = omp.open('<form><label>Why <textarea name="why"></textarea></label></form>');
	await omp.input(paste("one\ntwo\n\nthree"));
	await omp.action("submit");
	expect((await answered)?.data).toEqual({ why: "one\ntwo\n\nthree" });
});

test("a Side question from an automatic form stays out of the submitted answer and the main conversation", async () => {
	const request = Promise.withResolvers<unknown>();
	await using omp = await automaticForms({ reply: body => {
		request.resolve(body);
		return "Side answer";
	} });
	await omp.load();
	const answered = omp.open();
	await omp.input("?");
	await omp.input(paste("Is login the safe pick?"));
	await omp.input("\r");
	expect(JSON.stringify(await request.promise)).toContain("Is login the safe pick?");
	await omp.input("\r");
	const result = await answered;
	expect(result).toEqual({ data: { fix: "login" }, notes: [], images: new Map() });
	expect(JSON.stringify(omp.ctx.sessionManager.getBranch())).not.toContain("Is login the safe pick?");
});

test("moving between named questions in an automatic form sends no Flow moves", async () => {
	await using omp = await automaticForms();
	const moves: unknown[] = [];
	Object.defineProperty(omp.host, FLOW_MOVE, { value: (move: unknown) => moves.push(move) });
	await omp.load();
	const answered = omp.open(TWO_QUESTIONS);
	await omp.input(" ");
	await omp.action("open:1");
	await omp.input(" ");
	await omp.action("submit");
	expect((await answered)?.data).toEqual({ first: "a", second: "b" });
	expect(moves).toEqual([]);
});

test("an automatic form reports the pane as waiting until it is submitted, cancelled or withdrawn, and calls no Flow hook", async () => {
	const states = spyOn(title, "setTerminalTitleState");
	try {
		for (const [end, finish] of [
			["submit", (omp: { input(data: string): Promise<void> }) => omp.input("\r")],
			["cancel", (omp: { input(data: string): Promise<void> }) => omp.input("\x1b")],
			["withdraw", (_omp: unknown, abort: AbortController) => abort.abort("superseded")],
		] as const) {
			await using omp = await automaticForms();
			let flow = 0;
			Object.defineProperty(omp.host, FLOW, { value: () => { flow++; } });
			await omp.load();
			const abort = new AbortController();
			const answered = omp.open(AUTOMATIC, abort.signal);
			await omp.root;
			expect(states.mock.lastCall?.[0]).toBe("attention");
			await finish(omp, abort);
			const result = await answered;
			expect(result?.data).toEqual(end === "submit" ? { fix: "login" } : undefined);
			expect(states.mock.lastCall?.[0]).not.toBe("attention");
			expect(omp.native).toEqual([]);
			expect(flow).toBe(0);
		}
	} finally {
		states.mockRestore();
	}
});

test("decks and forms opened while omp has none pending keep omp's own form, with the same arguments and answer", async () => {
	await using omp = await automaticForms();
	await omp.load();
	const signal = new AbortController().signal;
	expect(await omp.open(DECK, signal)).toBe(omp.nativeAnswer);
	for (const pending of [false, undefined]) {
		omp.state.pending = pending;
		expect(await omp.open(AUTOMATIC, signal)).toBe(omp.nativeAnswer);
	}
	const options = { timeout: undefined, signal, acceptImages: true };
	expect(omp.native).toEqual([[DECK, options], [AUTOMATIC, options], [AUTOMATIC, options]]);
	expect(omp.host.declinableFormDialog).toBe(omp.declinable);
});

test("omp's own form appears when the card cannot open", async () => {
	await using omp = await automaticForms();
	omp.host.custom = async () => { throw new Error("no room"); };
	await omp.load();
	expect(await omp.open()).toBe(omp.nativeAnswer);
	expect(omp.native).toHaveLength(1);
});

test("omp-tools leaves the host's form function alone without the Ask card, and starts on a host that has none", async () => {
	await using omp = await automaticForms();
	const original = omp.host.formDialog;
	await omp.load(false);
	expect(omp.host.formDialog).toBe(original);
	delete omp.host.formDialog;
	expect((await omp.load()).ask).toBeDefined();
	expect("formDialog" in omp.host).toBe(false);
});

test("a reload hands automatic forms to the new load without a second wrapper, and a shutdown hands them back to omp", async () => {
	await using omp = await automaticForms();
	const old = await omp.load();
	const wrapped = omp.host.formDialog;
	await old.emit("session_shutdown");
	expect(await omp.open()).toBe(omp.nativeAnswer);
	const next = await omp.load();
	for (const event of ["before_agent_start", "session_switch", "before_agent_start"]) await next.emit(event);
	await old.emit("session_shutdown");
	expect(omp.host.formDialog).toBe(wrapped);
	const answered = omp.open();
	await omp.input("\r");
	expect((await answered)?.data).toEqual({ fix: "login" });
	await next.emit("session_shutdown");
	expect(await omp.open()).toBe(omp.nativeAnswer);
	expect(omp.native).toHaveLength(2);
});

test("a form without the options of omp's own call keeps omp's own form while omp checks a reply", async () => {
	await using omp = await automaticForms();
	await omp.load();
	for (const options of [{ timeout: 300 }, { acceptImages: false }, { acceptImages: undefined }, { onAbandon() {} }]) {
		expect(await omp.open(AUTOMATIC, undefined, options)).toBe(omp.nativeAnswer);
	}
	expect(await omp.shared.formDialog!(AUTOMATIC)).toBe(omp.nativeAnswer);
	expect(omp.native).toHaveLength(5);
});

test.each(["builtin", "reloaded"] as const)("automatic forms go to omp's own form while the extension is suspended, and return to the card when it resumes (%s)", async held => {
	await using omp = await automaticForms();
	const load = await omp.load(held);
	load.suspend(true);
	expect(await omp.open()).toBe(omp.nativeAnswer);
	load.suspend(false);
	const answered = omp.open();
	await omp.input("\r");
	expect((await answered)?.data).toEqual({ fix: "login" });
	expect(omp.native).toHaveLength(1);
});

test.each(["before", "after"] as const)("with another plugin's wrapper installed %s omp-tools, the card opens once and other calls reach omp once", async order => {
	await using omp = await automaticForms();
	let other = order === "before" ? wrapForms(omp.host) : undefined;
	const load = await omp.load();
	other ??= wrapForms(omp.host);
	const chain = omp.host.formDialog;
	for (let prompt = 0; prompt < 3; prompt++) await load.emit("before_agent_start");
	expect(omp.host.formDialog).toBe(chain);
	const answered = omp.open();
	await omp.input("\r");
	expect((await answered)?.data).toEqual({ fix: "login" });
	expect(omp.native).toEqual([]);
	omp.state.pending = false;
	other.calls = 0;
	expect(await omp.open()).toBe(omp.nativeAnswer);
	expect(other.calls).toBe(1);
	expect(omp.native).toHaveLength(1);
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

function classicText(root: UiNode, width = 100): string {
	return paintNode({
		theme: currentTheme,
		clock: Date.now,
		focus: () => root,
		reduceMotion: () => true,
		spinnerInterval: () => DEFAULT_SPINNER_INTERVAL_MS,
		hyperlinks: () => false,
	}, root, width).rows.map(stripEscapes).join("\n");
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

test("Space, Enter, a click, a typed character and a paste open the Other answer's text area", async () => {
	const ask = await loadTool();
	const openings: [open: string, text: string][] = [
		[" ", ""], ["\r", ""], ["x", "x"], ["n", "n"], ["N", "N"], ["?", "?"], [paste("one\r\ntwo"), "one\ntwo"],
	];
	for (const [open, text] of openings) {
		const session = customSession();
		const result = ask.execute("ask-other-open", { html: STORE }, undefined, undefined, session.ctx).catch(() => undefined);
		const root = await session.root;
		await session.input(TO_OTHER);
		expect(textArea(root)).toBeUndefined();
		await session.input(open);
		expect(textArea(root)).toEqual({ label: "Other answer", text });
		await session.input(ESCAPE);
		await session.input(ESCAPE);
		await result;
	}
	const session = customSession();
	const result = ask.execute("ask-other-click", { html: STORE }, undefined, undefined, session.ctx).catch(() => undefined);
	const root = await session.root;
	const list = findNode(root, node => node.kind === "list" && node.key() === "f0")!;
	list.handlers.onSelect?.("other", { type: "select", key: "f0", item: "other" });
	list.handlers.onActivate?.("other", { type: "activate", key: "f0", item: "other" });
	expect(textArea(root)).toEqual({ label: "Other answer", text: "" });
	await session.input(ESCAPE);
	await session.input(ESCAPE);
	await result;
});

test("the arrow keys pass over the Other row without opening its text area", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-other-arrows", { html: STORE }, undefined, undefined, session.ctx);
	const root = await session.root;
	const question = () => JSON.stringify(allNodes(plainNodes(root)).find(node => node.p.role === "omp.ask.fold.question")?.p.spans);
	await session.input(TO_OTHER);
	await session.input("\x1b[C");
	expect(textArea(root)).toBeUndefined();
	expect(question()).toContain("Which store?");
	await session.input("\x1b[D");
	expect(question()).toContain("Which extras?");
	await session.input(TO_OTHER + DOWN);
	expect(textArea(root)).toBeUndefined();
	expect(question()).toContain("Which store?");
	await session.action("submit");
	expect(answerData(await result)).toEqual({ extras: [] });
});

test("an Other answer keeps its lines: Enter saves it, previews it, and the next Enter goes on", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-other-lines", { html: STORE }, undefined, undefined, session.ctx);
	const root = await session.root;
	await session.input(" ");
	await session.input(TO_OTHER);
	await session.input("Redis now.");
	await session.input(SHIFT_ENTER);
	await session.input(paste("Move to SQLite\r\nafter the beta."));
	const text = "Redis now.\nMove to SQLite\nafter the beta.";
	expect(textArea(root)).toEqual({ label: "Other answer", text });
	const editing = classicText(root).split("\n");
	for (const line of text.split("\n")) expect(editing.filter(row => row.includes(line))).toHaveLength(1);
	expect(new Set(text.split("\n").map(line => editing.findIndex(row => row.includes(line)))).size).toBe(3);
	await session.input("\r");
	expect(textArea(root)).toBeUndefined();
	expect(otherRow(root)).toBe("Other: Redis now. …");
	expect(classicText(root)).toContain("◉ Other: Redis now. …");
	expect(classicText(root)).not.toContain("Move to SQLite");

	await session.input(" ");
	expect(textArea(root)?.text).toBe(text);
	await session.input(" Not this.");
	await session.input(ESCAPE);
	expect(otherRow(root)).toBe("Other: Redis now. …");

	await session.input("\r");
	expect(textArea(root)).toBeUndefined();
	const pill = allNodes(plainNodes(root)).find(node => node.p.role === "omp.ask.pill" && node.p.on);
	expect(pill?.p.text).toBe("Other: Redis now. …");
	// omp's painter cuts each folded label at 20 cells and drops the space before an ellipsis.
	expect(classicText(root)).toContain("✓ Other: Redis now.…");
	expect(classicText(root)).not.toContain("Move to SQLite");
	await session.action("submit");
	expect(answerData(await result)).toEqual({ store: text, extras: [] });
});

const CHECKS = `<form>
	<fieldset><legend>Which checks?</legend>${["Unit tests", "Type check", "Live run in Tern", "Live run in a terminal"].map((label, i) => `<label><input type="checkbox" name="checks" value="c${i}">${label}</label>`).join("")}</fieldset>
	<fieldset><legend>Ship when?</legend><label><input type="radio" name="when" value="now">Now</label></fieldset>
</form>`;

test.each([
	{ ticked: 4, width: 100, order: ["Other: Load test …", "Unit tests", "Type check", "Live run in Tern"], classic: "✓ Other: Load test…   ✓ Unit tests   ✓ Type check   ✓ Live run in Tern   +1" },
	{ ticked: 3, width: 100, order: ["Unit tests", "Type check", "Live run in Tern", "Other: Load test …"], classic: "✓ Unit tests   ✓ Type check   ✓ Live run in Tern   ✓ Other: Load test…   +1" },
	{ ticked: 3, width: 60, order: ["Other: Load test …", "Unit tests", "Type check", "Live run in Tern"], classic: "✓ Other: Load test…   ✓ Unit tests   ✓ Type check   " },
])("a folded question with $ticked ticked options shows its Other answer at $width columns", async ({ ticked, width, order, classic }) => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-folded-other", { html: CHECKS }, undefined, undefined, session.ctx);
	const root = await session.root;
	for (let i = 0; i < 4; i++) await session.input((i < ticked ? " " : "") + DOWN);
	await session.input("Load test");
	await session.input(SHIFT_ENTER);
	await session.input("on staging");
	await session.input("\r");
	await session.input("\r");
	const painted = classicText(root, width);
	const pills = allNodes(plainNodes(root)).filter(node => ["omp.ask.pill", "omp.ask.pill.more"].includes(String(node.p.role))).map(node => node.p.text);
	expect(painted).toContain(classic);
	expect(pills.slice(0, 5)).toEqual([...order, "+1"]);
	await session.action("submit");
	expect(answerData(await result)).toEqual({ checks: [...["c0", "c1", "c2", "c3"].slice(0, ticked), "Load test\non staging"] });
});

test("in a form with one question, Enter opens, saves and then submits the Other answer", async () => {
	const ask = await loadTool();
	const session = customSession();
	const html = '<form><p>Which store?</p><label><input type="radio" name="store" value="redis">Redis</label><label><input type="radio" name="store" value="sqlite">SQLite</label></form>';
	const result = ask.execute("ask-other-sole", { html }, undefined, undefined, session.ctx);
	const root = await session.root;
	const submitKeys = () => findNode(root, node => (node.props() as { actions?: { click?: string } }).actions?.click === "submit");
	const showsEnter = () => JSON.stringify(plainNodes(submitKeys())).includes("enter");
	expect(showsEnter()).toBe(true);
	await session.input(TO_OTHER);
	expect(showsEnter()).toBe(false);
	await session.input("\r");
	await session.input("a");
	await session.input(SHIFT_ENTER);
	await session.input("b");
	await session.input("\r");
	expect(textArea(root)).toBeUndefined();
	expect(showsEnter()).toBe(true);
	await session.input("\r");
	expect(answerData(await result)).toEqual({ store: "a\nb" });
});

test("the user's own newline key adds a line to an Other answer", async () => {
	const previous = getKeybindings();
	setKeybindings(KeybindingsManager.inMemory({ "tui.input.newLine": "ctrl+n" }));
	try {
		const ask = await loadTool();
		const session = customSession();
		const result = ask.execute("ask-other-newline", { html: STORE }, undefined, undefined, session.ctx);
		await session.input(TO_OTHER);
		await session.input("one");
		await session.input("\x0e");
		await session.input("two");
		await session.input("\r");
		await session.action("submit");
		expect(answerData(await result)).toEqual({ store: "one\ntwo", extras: [] });
	} finally {
		setKeybindings(previous);
	}
});

test("a saved Other answer replaces a radio pick, joins checkbox picks, and goes when saved empty", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-other-picks", { html: STORE }, undefined, undefined, session.ctx);
	const root = await session.root;
	await session.input(" ");
	await session.input(TO_OTHER);
	await session.input("Postgres");
	await session.input(ESCAPE);
	const picked = () => allNodes(plainNodes(root)).filter(node => node.k === "item" && node.p.tone === "accent").map(node => (node.p.label as { t: string }[]).map(span => span.t).join(""));
	expect(picked()).toEqual(["Redis"]);
	await session.input("Postgres\r");
	expect(picked()).toEqual(["Other: Postgres"]);
	await session.input("\r");
	await session.input(" ");
	await session.input(TO_OTHER);
	await session.input("traces\r");
	expect(picked()).toEqual(["Logs", "Other: traces"]);
	await session.action("open:0");
	await session.input(" ");
	await session.input("\x7f".repeat("Postgres".length));
	await session.input("\r");
	expect(otherRow(root)).toBe("Other…");
	expect(picked()).toEqual([]);
	await session.action("submit");
	expect(answerData(await result)).toEqual({ extras: ["logs", "traces"] });
});

test("unsaved Other text counts at a timeout, but a saved one that is only open does not replace a later pick", async () => {
	const ask = await loadTool();
	settings.writeValue(cfgAskTimeout, 0.3, "override");
	const unsaved = customSession();
	const unsavedResult = ask.execute("ask-other-timeout", { html: RECOMMENDED }, undefined, undefined, unsaved.ctx);
	await unsaved.root;
	await unsaved.input(DOWN);
	await unsaved.input(paste("green\nor teal"));
	const timedOut = await unsavedResult;
	expect(timedOut.details).toMatchObject({ timedOut: true });
	expect(textOf(timedOut)).toContain("not a user choice");
	expect(answerData(timedOut)).toEqual({ color: "green\nor teal", top: ["ham"], size: "l" });

	const open = customSession();
	const openResult = ask.execute("ask-other-timeout-open", { html: STORE }, undefined, undefined, open.ctx);
	const root = await open.root;
	await open.input(TO_OTHER);
	await open.input("Postgres\r");
	await open.action("pick:0:0");
	await open.input(" ");
	expect(textArea(root)?.text).toBe("Postgres");
	expect(answerData(await openResult)).toEqual({ store: "redis", extras: [] });
});

test("a Side question sees the unsaved Other answer, which comes back when the Side question closes", async () => {
	const ask = await loadTool();
	const request = Promise.withResolvers<unknown>();
	const fixture = await sideQuestionFixture({ reply: body => {
		request.resolve(body);
		return "Side answer";
	} });
	try {
		const session = customSession(fixture.ctx);
		const result = ask.execute("ask-other-btw", { html: STORE }, undefined, undefined, session.ctx);
		const root = await session.root;
		await session.input(TO_OTHER);
		await session.input(paste("Postgres draft\nsecond line"));
		await session.input("\x1b/");
		expect(textArea(root)?.label).toBe("Side question");
		await session.input(paste("Is Postgres fine?"));
		await session.input("\r");
		const payload = JSON.stringify(await request.promise);
		expect(payload).toContain("Postgres draft");
		expect(payload).toContain("second line");
		expect(textArea(root)).toEqual({ label: "Other answer", text: "Postgres draft\nsecond line" });
		await session.input("\r");
		await session.action("submit");
		expect(answerData(await result)).toEqual({ store: "Postgres draft\nsecond line", extras: [] });
	} finally {
		await fixture.dispose();
	}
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
		<fieldset><legend>Pick</legend><label><input type="radio" name="pick" value="a"> A</label><label><input type="radio" name="pick" value="b"> B</label></fieldset>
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
	await session.input(TO_OTHER);
	expect(focus()).toBeUndefined();
	await session.input("typed");
	expect(focus()).toBe("typed");
	await session.input("\x1b[27u");
	expect(focus()).toBeUndefined();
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

test("a form table wraps its cells and keeps every column and header row", async () => {
	const ask = await loadTool();
	const session = customSession();
	const long = "Returns only the lines that answer your question, so the agent spends less context on a long file.";
	const rows = [
		["Tool", "Use", "Scope"],
		["Name", "What it does", "Where it is on"],
		["Spotlight", long, `Every session. ${long}`],
		["/live", "Talks by voice", "Off"],
	];
	const cells = (row: string[], tag: string) => `<tr>${row.map(text => `<${tag}>${text}</${tag}>`).join("")}</tr>`;
	const html = `<form><table><thead>${rows.slice(0, 2).map(row => cells(row, "th")).join("")}</thead>
		<tbody>${rows.slice(2).map(row => cells(row, "td")).join("")}</tbody></table>
		<label><input type="radio" name="keep" value="yes">Keep</label></form>`;
	const result = ask.execute("ask-table", { html }, undefined, undefined, session.ctx);
	const table = allNodes(plainNodes(await session.root)).find(node => node.p.role === "omp.ask.table")!;
	// Tern's own `table` node hides columns that do not fit and never wraps a cell.
	expect([table.k, table.p.tag]).toEqual(["el", "table"]);
	const drawn = allNodes([table]).filter(node => node.p.tag === "tr").map(row => ({
		tags: row.c.map(cell => cell.p.tag),
		texts: row.c.map(cell => cell.c[0]!.p.spans.map((span: { t: string }) => span.t).join("")),
		wraps: row.c.map(cell => cell.c[0]!.p.wrap),
	}));
	expect(drawn).toEqual(rows.map((texts, r) => ({
		tags: texts.map(() => r < 2 ? "th" : "td"), texts, wraps: texts.map(() => "word"),
	})));
	await session.action("submit");
	await result;
});

const reply = (stopReason = "stop") => ({ messages: [{ role: "assistant", stopReason, content: [] }] });

test("a form for after the reply opens when the reply ends, and its answer goes back as a message", async () => {
	await using omp = await automaticForms();
	const { ask, emit, sent } = await omp.load();
	let mounted = false;
	void omp.root.then(() => { mounted = true; });
	const kept = await ask!.execute("ask-after", { html: AUTOMATIC, after_reply: true }, undefined, undefined, omp.ctx);
	expect(kept.details).toEqual({ answers: [], afterReply: true });
	await emit("agent_end", { ...reply("toolUse"), willContinue: true });
	await Bun.sleep(5);
	expect(mounted).toBe(false);
	// omp's own form from the end of the same reply would ask the question twice.
	expect(await omp.open()).toBeUndefined();
	await emit("agent_end", reply());
	await omp.root;
	expect(sent).toEqual([]);
	await omp.input("\r");
	await Bun.sleep(5);
	expect(sent.map(message => message.content)).toEqual([[{ type: "text", text: "Which fix should I apply? → Repair login" }]]);
	expect(omp.aborts()).toBe(0);
	expect(omp.native).toEqual([]);
});

test("the answers of a form for after the reply show as an open ask row, reach the agent as the user's message, and hide the empty call", async () => {
	const html = `<form><fieldset><legend>Ship when?</legend><label><input type="radio" name="when" value="now">Now</label></fieldset>
		<fieldset><legend>Which extras?</legend><label><input type="checkbox" name="extras" value="logs">Logs</label></fieldset></form>`;
	await using omp = await automaticForms();
	const { ask, emit, sent, renderers, presenters } = await omp.load();
	const kept = await ask!.execute("ask-row", { html, after_reply: true }, undefined, undefined, omp.ctx);
	await emit("agent_end", reply());
	await omp.input(" ");
	await omp.input("n");
	await omp.input(paste("Before noon\nplease"));
	await omp.input("\r");
	await omp.input("N");
	await omp.input(paste("Thanks, see "));
	const picture = join(omp.ctx.sessionManager.getCwd(), "plan.png");
	await Bun.write(picture, encodePng(2, 2, () => [255, 0, 0, 255]));
	await omp.input(paste(picture));
	await omp.waitFor(nodes => nodes.some(node => node.k === "editor" && String(node.p.text).includes("[Image #1]")));
	await omp.input("\r");
	await omp.action("submit");
	await Bun.sleep(5);
	const [message] = sent as CustomMessage[];
	const text = [
		"- Ship when? → Now",
		"- Note on Ship when? [Now]: Before noon\n  please",
		"- General note: Thanks, see [Image #1]",
		"Not answered: Which extras?",
	].join("\n");
	expect(message!.content).toEqual([{ type: "text", text }, expect.objectContaining({ type: "image" })]);

	const row = JSON.stringify(plainNodes(renderers.get(message!.customType)!(message!, { expanded: false }, undefined as never) as UiNode));
	for (const shown of ["2 questions", "Ship when?", "Now", "Before noon", "please", "Which extras?", "No answer", "Thanks"]) expect(row).toContain(shown);

	const other = { role: "custom", customType: "other", content: "x", display: true, timestamp: 1 };
	expect(await emit("context", { messages: [other] })).toBeUndefined();
	expect(await emit("context", { messages: [other, { ...message, role: "custom", timestamp: 2 }] })).toEqual({
		messages: [other, { role: "user", content: message!.content, attribution: "user", timestamp: 2 }],
	});

	const call = { type: "toolCall", id: "ask-row", toolName: "ask", isError: false, isPartial: false } as const;
	const present = (block: Parameters<TranscriptPresenter>[0]) => presenters.map(presenter => presenter(block));
	expect(present({ ...call, args: { html, after_reply: true }, result: kept })).toEqual(["hidden"]);
	expect(present({ ...call, args: { html }, result: { content: [], details: { answers: [] } } })).toEqual([undefined]);
	expect(present({ ...call, args: { html, after_reply: true }, result: { content: [{ type: "text", text: "Name every field" }] } })).toEqual([undefined]);
});

test("only a form that omp made says auto, in Tern and in the classic card", async () => {
	const tag = (root: UiNode) => JSON.stringify(allNodes(plainNodes(root)).find(node => node.p.role === "omp.ask.card.tag")?.p.spans);
	await using automatic = await automaticForms();
	await automatic.load();
	void automatic.open();
	const automaticRoot = await automatic.root;
	expect(tag(automaticRoot)).toContain("auto");
	expect(classicText(automaticRoot)).toContain("Ask auto");

	await using agent = await automaticForms();
	const { ask, emit } = await agent.load();
	await ask!.execute("ask-agent", { html: AUTOMATIC, after_reply: true }, undefined, undefined, agent.ctx);
	await emit("agent_end", reply());
	const agentRoot = await agent.root;
	expect(tag(agentRoot)).not.toContain("auto");
	expect(classicText(agentRoot)).not.toContain("Ask auto");
});

test("a click on an option, a folded question or its pill while a Note is open saves the Note and takes the click", async () => {
	const ask = await loadTool();
	const session = customSession();
	const result = ask.execute("ask-click-note", { html: RECOMMENDED }, undefined, undefined, session.ctx);
	const root = await session.root;
	const clickRow = (item: string) => {
		const list = () => findNode(root, node => node.kind === "list" && node.key() === "f0")!;
		list().handlers.onSelect?.(item, { type: "select", key: "f0", item });
		list().handlers.onActivate?.(item, { type: "activate", key: "f0", item });
	};
	clickRow("o1");
	await session.input("n");
	await session.input(paste("Matches the logo"));
	// The row the Note is for keeps its pick and the open text area.
	clickRow("o1");
	expect(textArea(root)?.text).toBe("Matches the logo");
	expect(progressText(root)).toBe("2 of 3");
	clickRow("o0");
	expect(textArea(root)).toBeUndefined();
	await session.input("n");
	await session.input(paste("Easy to see"));
	await session.action("pick:1:1");
	expect(textArea(root)).toBeUndefined();
	clickRow("o1");
	await session.input("N");
	await session.input(paste("No rush"));
	await session.action("open:1");
	expect(textArea(root)).toBeUndefined();
	// The Other row opens its own text area; a click on an option then leaves it.
	await session.action("open:0");
	clickRow("other");
	await session.input(paste("Green"));
	clickRow("o1");
	expect(textArea(root)).toBeUndefined();
	await session.action("submit");
	const answered = await result;
	expect(answerData(answered)).toMatchObject({ color: "blue", top: ["egg"] });
	expect(textOf(answered)).toContain("Matches the logo");
	expect(textOf(answered)).not.toContain("Easy to see");
	expect(textOf(answered)).toContain("General note:\nNo rush");
});

test("a form for after the reply sends nothing when it is cancelled, the reply is stopped, or the session changes", async () => {
	for (const end of ["cancel", "aborted", "session_switch"]) {
		await using omp = await automaticForms();
		const { ask, emit, sent } = await omp.load();
		let mounted = false;
		void omp.root.then(() => { mounted = true; });
		await ask!.execute("ask-after", { html: AUTOMATIC, after_reply: true }, undefined, undefined, omp.ctx);
		if (end === "session_switch") await emit(end);
		await emit("agent_end", reply(end === "aborted" ? "aborted" : "stop"));
		if (end === "cancel") {
			await omp.root;
			await omp.input(ESCAPE);
		}
		await Bun.sleep(5);
		expect(mounted).toBe(end === "cancel");
		expect(sent).toEqual([]);
		expect(omp.aborts()).toBe(0);
	}
});

test("a form for after the reply is checked at once, so the agent can fix it before it replies", async () => {
	await using omp = await automaticForms();
	const { ask, emit } = await omp.load();
	const unnamed = '<form><label><input type="radio" value="a">A</label></form>';
	const refused = await ask!.execute("ask-bad", { html: unnamed, after_reply: true }, undefined, undefined, omp.ctx);
	expect(textOf(refused)).toContain("name");
	let mounted = false;
	void omp.root.then(() => { mounted = true; });
	await emit("agent_end", reply());
	await Bun.sleep(5);
	expect(mounted).toBe(false);
});

test("the ask description sends long context to the chat instead of the form", async () => {
	const { description } = await loadTool();
	expect(description).toContain("after_reply: true");
	expect(description).not.toContain("goes inside the form: <p>, <ul>, <table>, <pre>");
});

test("submitting a form for after the reply with blank answers tells the agent what was left blank", async () => {
	const extras = '<fieldset><legend>Which extras?</legend><label><input type="checkbox" name="extras" value="logs">Logs</label><label><input type="checkbox" name="extras" value="metrics">Metrics</label></fieldset>';
	const when = '<fieldset><legend>Ship when?</legend><label><input type="radio" name="when" value="now">Now</label><label><input type="radio" name="when" value="later">Later</label></fieldset>';
	for (const [html, keys, text] of [
		[`<form>${extras}</form>`, "", "I submitted the form without an answer.\nNot answered: Which extras?"],
		[`<form>${when}${extras}</form>`, " ", "Ship when? → Now\nNot answered: Which extras?"],
	] as const) {
		await using omp = await automaticForms();
		const { ask, emit, sent } = await omp.load();
		await ask!.execute("ask-blank", { html, after_reply: true }, undefined, undefined, omp.ctx);
		await emit("agent_end", reply());
		await omp.root;
		if (keys) await omp.input(keys);
		await omp.action("submit");
		await Bun.sleep(5);
		expect(sent.map(message => message.content)).toEqual([[{ type: "text", text }]]);
	}
});

test("a form for after the reply sends omp's ask notification when it opens, not when it is kept", async () => {
	const notify = spyOn(terminal, "notifyTerminal").mockImplementation(() => {});
	try {
		for (const setting of ["on", "off"] as const) {
			settings.writeValue(cfgAskNotify, setting, "override");
			notify.mockClear();
			await using omp = await automaticForms();
			const { ask, emit } = await omp.load();
			await ask!.execute("ask-notify", { html: AUTOMATIC, after_reply: true }, undefined, undefined, omp.ctx);
			expect(notify).not.toHaveBeenCalled();
			await emit("agent_end", reply());
			await omp.root;
			expect(notify).toHaveBeenCalledTimes(setting === "on" ? 1 : 0);
			await omp.input(ESCAPE);
		}
	} finally {
		notify.mockRestore();
		settings.writeValue(cfgAskNotify, "off", "override");
	}
});
