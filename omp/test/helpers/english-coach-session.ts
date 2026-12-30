import { spyOn } from "bun:test";
import { resolveModelOverride } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { type ExtensionAPI, type ExtensionCommandContext, type ExtensionContext, type ExtensionUIContext, type ExtensionUiFactory, type ExtensionUiHost, getKeybindings, type InputEvent } from "@oh-my-pi/pi-coding-agent";
import { createRoot, effect, type KeyEvent, nativeRendering, setNativeRenderingForTest, signal, type UiNode } from "@oh-my-pi/pi-tui";
import manifest from "../../package.json";
import { type CoachMemory, openCoachMemory } from "../../extensions/coach-memory";
import type { CoachRuleId } from "../../extensions/coach-rules";
import { placedFixes } from "../../extensions/english-coach-diff";
import { keptSentences, suggestedPhrase } from "../../extensions/english-coach-keep";
import { prepareCoachPrompt } from "../../extensions/english-coach-prompt";
import { readCoachReply } from "../../extensions/english-coach-reply";
import { allNodes, nodeTree, type PlainNode, plainNodes, writePluginSettings } from "../support";
import { sideQuestionFixture } from "./side-question-session";

type Handler = (event: any, ctx: ExtensionContext) => unknown;

/** Each text node's spans (a plain text as one unstyled span), in tree order; a wrapping row is one line, like spans are. */
function nodeSpans(node: PlainNode): { t: string; s?: string }[][] {
	if (node.k === "text") return [node.p.spans ?? [{ t: node.p.text ?? "" }]];
	const children = node.c.flatMap(nodeSpans);
	if (node.k !== "row" || node.p.wrap !== true) return children;
	// Pieces keep their edge spaces as no-break spaces; they read as spaces.
	const line: { t: string; s?: string }[] = [];
	for (const span of children.flat()) {
		const t = span.t.replaceAll("\u00a0", " ");
		const last = line.at(-1);
		if (last && last.s === span.s) last.t += t;
		else line.push({ ...span, t });
	}
	return [line];
}

function nodeHovers(node: PlainNode): { text: string; title: string }[] {
	const own = node.k === "text" && node.p.hovercard !== undefined
		? [{ text: (node.p.spans ?? []).map((span: { t: string }) => span.t).join("").replaceAll("\u00a0", " ").trim(), title: node.p.title ?? "" }]
		: [];
	return [...own, ...node.c.flatMap(nodeHovers)];
}

/** Each text node's visible text, spans joined, in tree order. */
function nodeTexts(node: PlainNode): string[] {
	return nodeSpans(node).map(spans => spans.map(span => span.t).join(""));
}

export function panelTree(panel: UiNode, native = false, sheets: string[] = []): PlainNode[] {
	const write = spyOn(process.stdout, "write").mockImplementation(data => {
		sheets.push(String(data));
		return true;
	});
	setNativeRenderingForTest(native);
	try {
		return nodeTree(panel);
	} finally {
		setNativeRenderingForTest(false);
		write.mockRestore();
	}
}

/** Clicks the innermost clickable node that shows `text`, as Tern reports it. */
export function clickNode(panel: UiNode, text: string): void {
	const native = nativeRendering();
	setNativeRenderingForTest(true);
	try {
		const shows = (node: UiNode): string => {
			const { spans, text: own } = node.props() as { spans?: { t: string }[]; text?: string };
			return `${spans?.map(span => span.t).join("") ?? own ?? ""}${node.children().map(shows).join("")}`;
		};
		const find = (node: UiNode, path: UiNode[]): UiNode[] | undefined => {
			const here = [...path, node];
			for (const child of node.children()) {
				const found = find(child, here);
				if (found) return found;
			}
			return node.props().actions?.click && shows(node).replaceAll("\u00a0", " ").trim() === text ? here : undefined;
		};
		const path = find(panel, []);
		if (!path) throw new Error(`Nothing to click shows ${JSON.stringify(text)}`);
		const act = path.at(-1)!.props().actions!.click!;
		path.findLast(node => node.handlers.onAction)?.handlers.onAction!(act, { type: "action", key: "test", act, mods: [] });
	} finally {
		setNativeRenderingForTest(native);
	}
}

export async function until(predicate: () => boolean, timeout = 2000): Promise<void> {
	const end = Date.now() + timeout;
	while (!predicate()) {
		if (Date.now() > end) throw new Error("Timed out waiting for English coach");
		await Bun.sleep(5);
	}
}

/** Uses the Coach memory that the coach under test writes to. */
export function withCoachMemory<T>(use: (memory: CoachMemory) => T): T {
	const memory = openCoachMemory();
	try {
		return use(memory);
	} finally {
		memory.close();
	}
}

/** Records `prompt` with the model's `reply` to it, as a check `ago` ms before now does, and keeps the phrase that the reply suggests. */
export function recordReply(memory: CoachMemory, prompt: string, reply: string, ago = 0): void {
	const prepared = prepareCoachPrompt(prompt, new Set())!;
	const read = readCoachReply(reply, prepared);
	if (read.kind !== "correction") throw new Error("Expected a correction");
	const placed = placedFixes(read.correction);
	const id = crypto.randomUUID();
	memory.recordCheck({
		id, generation: memory.beginCheck(), at: Date.now() - ago,
		fixes: placed.map(({ fix, sentence }) => ({ rule: fix.rule, sentence })),
		sentences: keptSentences(read.correction, placed, prepared),
	});
	if (read.suggestion) memory.keepPhrase(id, suggestedPhrase(read.suggestion, placed, prepared), memory.beginCheck());
}

/** Makes `rule` the current habit, so only its slips ask a question. */
export function pinHabit(rule: CoachRuleId): void {
	withCoachMemory(memory => memory.stayOnHabit(rule, memory.beginCheck()));
}

export async function englishCoachFixture(options: {
	reply?: (body: Record<string, any>) => string | Promise<string>;
	fail?: string[];
	finishReason?: (body: Record<string, any>) => string;
	settings?: Record<string, unknown>;
	promptCommands?: string[];
	entryPoints?: ("english-coach" | "btw")[];
	/** What omp says already holds a shortcut, by key. */
	conflicts?: Record<string, ReturnType<ExtensionAPI["getShortcutConflict"]>>;
} = {}) {
	const base = await sideQuestionFixture({ reply: options.reply ?? (() => "No mistakes"), fail: options.fail, finishReason: options.finishReason });
	const handlers = new Map<string, Handler[]>();
	const widgets = new Map<string, UiNode>();
	const watchers = new Map<string, () => void>();
	const placements = new Map<string, unknown>();
	const sheets: string[] = [];
	const notices: { message: string; level?: string }[] = [];
	let editorText = "";
	let renders = 0;
	const rows = signal(40);
	const ui: ExtensionUiHost = {
		requestRender() {},
		size: () => ({ rows: rows(), columns: 100 }),
		suspend: run => run(),
	};
	/** The timers the coach set through its context, on a clock that only `pass` moves. */
	const timers = new Set<{ run: () => void; every: number; due: number }>();
	let now = 0;
	const terminalInput: ((data: string) => { consume?: boolean } | undefined)[] = [];
	const composerKeys: ((key: KeyEvent) => boolean)[] = [];
	const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	const shortcuts = new Map<string, Parameters<ExtensionAPI["registerShortcut"]>[1]>();
	/** The view in the composer's place. */
	let dialog: { node: UiNode; close(): void } | undefined;
	/** As omp 19.9.0 does: a second dialog closes the first without settling it. */
	const custom: ExtensionUIContext["custom"] = (factory, options) => {
		const { promise, resolve, reject } = Promise.withResolvers<Awaited<ReturnType<typeof factory>> & any>();
		let own: typeof dialog;
		let settled = false;
		const finish = (settle: () => void) => {
			if (settled) return;
			settled = true;
			options?.signal?.removeEventListener("abort", abort);
			own?.close();
			settle();
		};
		const abort = () => finish(() => reject(options?.signal?.reason));
		options?.signal?.addEventListener("abort", abort, { once: true });
		void Promise.try(() => factory(ui, {} as never, getKeybindings(), value => finish(() => resolve(value)))).then(view => {
			if (settled) return;
			dialog?.close();
			const node = view as UiNode;
			own = createRoot(dispose => {
				node.ownsKeys = true;
				let open = true;
				return { node, close() {
					if (!open) return;
					open = false;
					if (dialog === own) dialog = undefined;
					dispose();
				} };
			});
			dialog = own;
		}).catch(error => finish(() => reject(error)));
		return promise;
	};
	const unwatch = (key: string) => {
		watchers.get(key)?.();
		watchers.delete(key);
	};
	const ctx = {
		...base.ctx,
		mode: "tui",
		hasUI: true,
		model: base.main.model,
		modelRegistry: base.main.modelRegistry,
		setInterval(run: () => void, every = 0) {
			const timer = { run, every, due: now + every };
			timers.add(timer);
			return timer;
		},
		clearTimer(timer: never) { timers.delete(timer); },
		models: {
			resolve: (spec: string) => resolveModelOverride([spec], base.main.modelRegistry, base.settings).model,
		},
		ui: {
			...base.ctx.ui,
			notify(message: string, level?: string) { notices.push({ message, level }); },
			onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined) {
				terminalInput.push(handler);
				return () => {
					const index = terminalInput.indexOf(handler);
					if (index >= 0) terminalInput.splice(index, 1);
				};
			},
			composer: {
				addKeyHandler(handler: (key: KeyEvent) => boolean) {
					composerKeys.push(handler);
					return () => composerKeys.splice(composerKeys.indexOf(handler), 1);
				},
			},
			getEditorText: () => editorText,
			setEditorText(text: string) { editorText = text; },
			custom,
			setWidget(key: string, factory: ExtensionUiFactory | undefined, placement?: unknown) {
				unwatch(key);
				if (!factory) {
					widgets.delete(key);
					return;
				}
				const panel = factory(ui, {} as never) as UiNode;
				widgets.set(key, panel);
				placements.set(key, placement);
				createRoot(dispose => {
					watchers.set(key, dispose);
					effect(() => {
						plainNodes(panel);
						renders++;
					});
				});
			},
		},
	} as unknown as ExtensionContext;
	const emit = async (name: string, event: Record<string, unknown> = {}, context = ctx) => {
		const results: unknown[] = [];
		const dispatch = Object.create(context) as ExtensionContext;
		Object.defineProperty(dispatch, "models", { value: { ...context.models } });
		for (const handler of handlers.get(name) ?? []) {
			const result = await handler({ type: name, ...event }, Object.create(dispatch));
			results.push(result);
			if ((result as { handled?: boolean } | undefined)?.handled) break;
		}
		return results;
	};
	try {
		writePluginSettings(base.ctx.cwd, options.settings ?? {});
		for (const name of options.promptCommands ?? []) {
			await Bun.write(`${base.ctx.cwd}/.omp/commands/${name}.md`, "Expanded template must never reach the coach.\n$ARGUMENTS");
		}
		for (const name of options.entryPoints ?? ["english-coach"]) {
			const entry = manifest.omp.extensions.find(file => file.endsWith(`/${name}.ts`));
			if (!entry) throw new Error(`${name} entry point is not registered in omp.extensions`);
			const initialize = (await import(new URL(`../../${entry}`, import.meta.url).href)).default;
			await initialize({
				registerCommand(name: string, command: Parameters<ExtensionAPI["registerCommand"]>[1]) { commands.set(name, command); },
				registerShortcut(key: string, shortcut: Parameters<ExtensionAPI["registerShortcut"]>[1]) { shortcuts.set(key, shortcut); },
				getShortcutConflict: (key: string) => options.conflicts?.[key],
				on(name: string, handler: Handler) {
					handlers.set(name, [...(handlers.get(name) ?? []), handler]);
				},
			} as unknown as ExtensionAPI);
		}
		await emit("session_start");
	} catch (error) {
		await base.dispose();
		throw error;
	}
	const COACH = "omp-tools.english-coach";
	/** The panel's body, without its head and key hint. */
	const coachBody = (native: boolean) => {
		const panel = widgets.get(COACH);
		return panel ? allNodes(panelTree(panel, native, sheets)).filter(node => node.p.role === `${COACH}.body`) : [];
	};
	const field = () => {
		if (!dialog) throw new Error("Nothing is open in the composer's place");
		return dialog.node;
	};
	const fieldEditor = (node = field()): UiNode<"editor"> => {
		const found = (item: UiNode): UiNode | undefined => item.kind === "editor" ? item : item.children().map(found).find(Boolean);
		return found(node) as UiNode<"editor">;
	};
	const settled = () => Bun.sleep(0);
	return {
		...base,
		ctx, emit, widgets, placements, sheets,
		notices,
		checked: async (count = 1) => {
			await until(() => base.main.sessionManager.getEntries().filter(entry =>
				entry.type === "model_usage" && entry.purpose === "english-coach" && entry.stopReason === "stop"
			).length >= count);
		},
		input: (text: string, event: Partial<InputEvent> = {}, context = ctx) => emit("input", { source: "interactive", text, ...event }, context),
		/** Drops every terminal input listener, as omp 19.4.10 does when the session moves to another conversation. */
		dropTerminalInput: () => terminalInput.splice(0),
		lines: () => coachBody(false).flatMap(nodeTexts),
		widgetText: (key: string) => {
			const panel = widgets.get(key);
			return panel ? JSON.stringify(nodeTree(panel)) : "";
		},
		/** Moves the coach's clock on, and runs each timer that comes due. */
		pass: (ms: number) => {
			const end = now + ms;
			while (true) {
				const next = [...timers].sort((a, b) => a.due - b.due)[0];
				if (!next || next.due > end) break;
				now = next.due;
				next.due += next.every;
				next.run();
			}
			now = end;
		},
		timers: () => timers.size,
		/** Every text of the coach panel in a plain terminal, its title and key line included. */
		panel: () => {
			const panel = widgets.get(COACH);
			return panel ? panelTree(panel).flatMap(nodeTexts) : [];
		},
		/** Every text of the coach panel in Tern, its head included. */
		nativePanel: () => {
			const panel = widgets.get(COACH);
			return panel ? panelTree(panel, true, sheets).flatMap(nodeTexts) : [];
		},
		/** Clicks what shows `text` in the coach panel in Tern. */
		click: (text: string) => clickNode(widgets.get(COACH)!, text),
		nativeSpans: () => coachBody(true).flatMap(nodeSpans),
		nativeText: () => coachBody(true).flatMap(nodeTexts),
		nativeHovers: () => coachBody(true).flatMap(nodeHovers),
		key: (data: string) => terminalInput.toReversed().some(handler => handler(data)?.consume === true),
		composerKey: (id: string) => composerKeys.some(handler => handler({ id, kind: "press", raw: id, text: id })),
		/** Presses a shortcut in the composer. */
		shortcut: async (key: string) => {
			void shortcuts.get(key)?.handler(ctx);
			await settled();
		},
		/** Submits an extension command. omp sends its text to the input handlers first. */
		command: async (text: string) => {
			await emit("input", { source: "interactive", text });
			const [name = "", ...args] = text.slice(1).split(" ");
			void commands.get(name)?.handler(args.join(" "), ctx as ExtensionCommandContext);
			await settled();
		},
		composer: () => editorText,
		/** Every text of the view in the composer's place, without what its editor holds; undefined while the composer is there. */
		field: (native = false) => dialog && panelTree(dialog.node, native, sheets).flatMap(nodeTexts),
		fieldText: () => fieldEditor().props().text,
		/** Replaces the field's text, as an edit in Tern does. */
		write: (text: string) => {
			const editor = fieldEditor();
			const { length } = editor.props().text ?? "";
			editor.handlers.onEdit!({ from: 0, to: length, len: length, text, cursor: text.length } as never);
		},
		fieldPaste: (text: string) => field().handlers.onPaste!({ text }),
		fieldKey: async (id: string, event: Partial<KeyEvent> = {}) => {
			field().handlers.onKey!({ id, kind: "press", raw: id, text: "", ...event } as KeyEvent);
			await settled();
		},
		fieldClick: async (text: string) => {
			clickNode(field(), text);
			await settled();
		},
		/** Another view takes the composer's place, as an Ask card does. */
		displace: async (view: UiNode) => {
			void custom(() => view);
			await settled();
		},
		/** Puts text in the main editor, as typing would. */
		type: (text: string) => { editorText = text; },
		ask: (event: "tool_execution_start" | "tool_execution_end", toolCallId = "ask-1") =>
			emit(event, { toolCallId, toolName: "ask", args: {}, result: undefined, isError: false }),
		resize: (count: number) => rows.set(count),
		renders: () => renders,
		dispose: async () => {
			for (const key of [...watchers.keys()]) unwatch(key);
			await emit("session_shutdown");
			await base.dispose();
		},
	};
}
