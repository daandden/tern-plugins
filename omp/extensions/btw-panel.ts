import { type ExtensionUiHost, formatKeyHint } from "@oh-my-pi/pi-coding-agent";
import { type KeyEvent, nativeRendering, signal, UiNode } from "@oh-my-pi/pi-tui";
import { defineRolePainter, painterFor } from "@oh-my-pi/pi-tui/term/paint";
import { replaceTabs } from "@oh-my-pi/pi-tui/text/width";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { el, hintsRow, interruptKeys, type KeyHint, scrollBox } from "./panel-layout";
import { hasTurnDetails, latestAnswer, type SideQuestionTurn, turnElapsed, turnNode } from "./side-question-view";
import { installSheet, SIDE_PANEL_ROLE } from "./tern-theme";

const PANEL_HEIGHT_RATIO = 0.4;
/** Above an Ask card with focus, the answer leaves room for the card. */
const NATIVE_ASK_HEIGHT_RATIO = 0.24;
const READER_HEIGHT_RATIO = 0.7;
/** How many earlier questions the panel lists above the latest one; the reader has them all. */
const EARLIER_SHOWN = 3;
const CLASSIC_ROLE = "omp.overlay.btw";
const CLASSIC_RUNNING_ROLE = "omp-tools.btw-running";
const composerKeys = { copy: "c", fold: "f", details: "t", read: "e" } as const;
const askKeys = { copy: "f7", fold: "f8", details: "f9", read: "f5" } as const;

export function btwPanelKeys(askFocused: boolean | undefined) {
	return askFocused ? askKeys : composerKeys;
}

// omp's own sheet draws the `omp.btw.aside` roles: the accent rail, the muted question, the tools that
// show on hover. Text takes the terminal's font size and row height (--sf-fs, --sf-lh), as the Ask card
// does under reader-terminal-text, so the two read alike.
const PANEL = `[data-role='${SIDE_PANEL_ROLE}']`;
const READER = "[data-role='omp-tools.btw.reader']";
const TERM_TEXT = "font-family: var(--sans); font-size: var(--sf-fs); line-height: var(--sf-lh);";
const SHEET_CSS = `
${PANEL} { gap: 10px; }
/* The composer's context gauge draws in the 14px above it. */
${PANEL} > [data-role='omp.btw.aside']:last-child { margin-bottom: 16px; }
${READER} { gap: 18px; }
:is(${PANEL}, ${READER}) .sf-text[data-role='omp.btw.aside.question'] { min-width: 0; ${TERM_TEXT} }
:is(${PANEL}, ${READER}) .sf-md[data-role='omp.btw.aside.answer'] .md { font-weight: var(--tv-weight, 400); ${TERM_TEXT} color: var(--t1); }
[data-role='omp-tools.btw.hint'] { flex: none; ${TERM_TEXT} color: var(--t4); }`;
installSheet("omp-tools-btw", SHEET_CSS);

interface BoxTerm {
	readonly title: string;
	readonly copied?: boolean;
}

const classicSheet = new UiNode("col", { role: CLASSIC_ROLE });
defineRolePainter("col", CLASSIC_RUNNING_ROLE, (node, cx) => {
	const paint = painterFor(classicSheet)!;
	// omp 19.4.0 skips the first child of the boxed sheet. Paint that spinner
	// first and pass its glyph in the terminal title that the host does use.
	const spinner = node.children()[0]!;
	const frame = cx.paint(spinner, cx.width).rows[0];
	if (!frame) return paint(node, cx);
	const props = node.props();
	const { term } = props as { term: BoxTerm };
	const title = `${Bun.stripANSI(frame)} ${term.title}`;
	const sheet = new UiNode(node.kind, {}, undefined, {
		...node,
		props: () => ({ ...props, term: { ...term, title } }),
	});
	return paint(sheet, cx);
});

export interface BtwPanelState {
	readonly turns: readonly SideQuestionTurn[];
	readonly toolsOpen: boolean;
	readonly folded?: boolean;
	readonly copied?: boolean;
	readonly fromAsk?: boolean;
	readonly askFocused?: boolean;
	/** Changes on every thread update, so Tern scrolls to the end again. */
	readonly revision: number;
}

export type BtwPanelAction = "btw-copy" | "btw-fold" | "btw-expand" | "btw-stop" | "btw-read" | "btw-close";

function cancelKey(state: BtwPanelState, running: boolean): KeyHint | undefined {
	if (running && (state.askFocused || state.fromAsk)) return { key: "ctrl+escape", label: "to cancel side question" };
	const esc = state.askFocused ? undefined : interruptKeys()[0];
	return esc ? { key: esc, label: running ? "to cancel" : "to close" } : undefined;
}

function panelHints(state: BtwPanelState, canCopy: boolean): KeyHint[] {
	const keys = btwPanelKeys(state.askFocused);
	const running = state.turns.at(-1)?.status === "running";
	const hints: KeyHint[] = [{ key: keys.read, label: "to read all" }];
	if (!running && canCopy) hints.push({ key: keys.copy, label: state.copied ? "to copy again" : "to copy" });
	if (state.turns.some(hasTurnDetails)) {
		hints.push({ key: keys.details, label: state.toolsOpen ? "to fold details" : "to show details" });
	}
	hints.push({ key: keys.fold, label: "to fold" });
	const cancel = cancelKey(state, running);
	if (cancel) hints.push(cancel);
	return hints;
}

/** What the end of the Tern head says: the key that ends or folds the answer, or that it was copied. */
function ternHint(state: BtwPanelState): TspSpan | undefined {
	const running = state.turns.at(-1)?.status === "running";
	if (state.copied && !running) return { s: "success", t: "Copied" };
	const cancel = cancelKey(state, running);
	if (cancel) return { s: "dim", t: `${formatKeyHint(cancel.key)} ${running ? "cancel" : "close"}` };
	return state.askFocused ? { s: "dim", t: `${formatKeyHint(askKeys.fold)} fold` } : undefined;
}

type RunAction = ((action: BtwPanelAction) => void) | undefined;

function control(action: BtwPanelAction, run: RunAction) {
	return {
		actions: { click: action },
		onAction: (clicked: string) => { if (clicked === action) run?.(action); },
	};
}

function toolIcon(name: string, title: string, action: BtwPanelAction, run: RunAction): UiNode {
	return el("icon", { key: action, role: "omp.btw.aside.tool", name, aria: title, title, ...control(action, run) });
}

function oneLine(text: string): string {
	return replaceTabs(text).replace(/\s+/g, " ").trim();
}

/** The badge and question of a Side question, as omp's own aside writes them. */
function questionSpans(question: string): TspSpan[] {
	return [
		{ s: "accent", t: `${currentTheme().symbols.symbol("btw.aside")} btw`.trimStart() },
		{ s: "muted", t: `  ${oneLine(question)}` },
	];
}

function hintNode(hint: TspSpan | undefined): UiNode | undefined {
	return hint && el("text", { key: "hint", role: "omp-tools.btw.hint", spans: [hint] });
}

/** A Side question folded to one line. */
function foldedAside(key: string, turn: SideQuestionTurn, title: string, action: BtwPanelAction, run: RunAction, hint?: TspSpan): UiNode {
	return el("col", {
		key,
		role: "omp.btw.aside",
		children: el("row", {
			role: "omp.btw.aside.folded",
			align: "center",
			gap: "sm",
			title,
			...control(action, run),
			children: [
				el("text", { role: "omp.btw.aside.question", lines: 1, truncate: "end", spans: questionSpans(turn.question) }),
				el("icon", { name: "chev-r" }),
				turn.status === "running" && el("spinner", {}),
				hint && el("spacer", { grow: 1 }),
				hintNode(hint),
			],
		}),
	});
}

function openAside(state: BtwPanelState, turn: SideQuestionTurn, body: UiNode, run: RunAction): UiNode {
	const keys = btwPanelKeys(state.askFocused);
	const running = turn.status === "running";
	const tools = [toolIcon("expand", `Read the whole thread (${formatKeyHint(keys.read)})`, "btw-read", run)];
	if (latestAnswer(state.turns) !== undefined) {
		tools.unshift(toolIcon(state.copied ? "check" : "copy", `Copy answer (${formatKeyHint(keys.copy)})`, "btw-copy", run));
	}
	if (running && (state.fromAsk || state.askFocused)) tools.push(toolIcon("stop", "Cancel side question (Ctrl+Esc)", "btw-stop", run));
	else if (!state.askFocused) tools.push(toolIcon("x", running ? "Cancel" : "Close", "btw-close", run));
	return el("col", {
		key: "latest",
		role: "omp.btw.aside",
		gap: "sm",
		children: [
			el("row", {
				key: "head",
				role: "omp.btw.aside.head",
				align: "center",
				gap: "sm",
				children: [
					el("text", { role: "omp.btw.aside.question", wrap: "word", spans: questionSpans(turn.question) }),
					el("icon", { key: "chev", name: "chev", title: `Fold (${formatKeyHint(keys.fold)})`, ...control("btw-fold", run) }),
					running && el("spinner", { key: "spinner" }),
					turn.status === "cancelled" && el("text", { key: "note", role: "omp.btw.aside.note", spans: [{ s: "warning", t: "Cancelled" }] }),
					el("row", { key: "tools", role: "omp.btw.aside.tools", align: "center", gap: "xs", children: tools }),
					hintNode(ternHint(state)),
				],
			}),
			// The head says all there is until the first text, tool call or error.
			(turn.parts.length > 0 || turn.status === "complete" || turn.status === "error") && body,
		],
	});
}

/** The `/btw` thread panel; `state` must read a signal that changes on every thread update. */
export function btwPanel(ui: ExtensionUiHost, state: () => BtwPanelState, run?: (action: BtwPanelAction) => void): UiNode {
	const title = () => state().turns[0]?.question.replace(/\s+/g, " ").trim() ?? "";
	const latest = () => state().turns.at(-1);
	const running = () => latest()?.status === "running";
	const canCopy = () => latestAnswer(state().turns) !== undefined;
	const rows = () => {
		const ratio = state().askFocused && nativeRendering() ? NATIVE_ASK_HEIGHT_RATIO : PANEL_HEIGHT_RATIO;
		return Math.max(3, Math.floor(ui.size().rows * ratio) - 2);
	};
	const thread = el("col", {
		gap: "sm",
		reveal: () => ({ at: "end", n: state().revision }),
		children: () => {
			const current = state();
			if (!nativeRendering()) return current.turns.map((turn, index) => turnNode(turn, index, current.toolsOpen));
			const turn = latest();
			return turn && turnNode(turn, 0, current.toolsOpen, true);
		},
	});
	const body = scrollBox(thread, rows, "btw-thread", () => (state().toolsOpen ? "lastItem" : "end"));
	return el("col", {
		role: () => nativeRendering() ? SIDE_PANEL_ROLE : state().folded ? undefined : running() ? CLASSIC_RUNNING_ROLE : CLASSIC_ROLE,
		gap: "sm",
		term: () => ({ title: `/btw ${title()}`, copied: state().copied }),
		tone: () => !nativeRendering() && !state().folded
			? latest()?.status === "error" ? "error" : latest()?.status === "cancelled" ? "warning" : undefined
			: undefined,
		children: () => {
			const current = state();
			if (nativeRendering()) {
				const turn = latest();
				if (!turn) return [];
				if (current.folded) {
					const key = formatKeyHint(btwPanelKeys(current.askFocused).fold);
					return foldedAside("folded", turn, "Show this side answer", "btw-expand", run, { s: "dim", t: `${key} expand` });
				}
				const earlier = current.turns.slice(0, -1);
				const hidden = Math.max(0, earlier.length - EARLIER_SHOWN);
				return [
					...earlier.slice(hidden).map((past, index) => foldedAside(
						`earlier-${hidden + index}`, past, "Read the whole thread", "btw-read", run,
						index === 0 && hidden > 0 ? { s: "dim", t: `+${hidden} earlier` } : undefined,
					)),
					openAside(current, turn, body, run),
				];
			}
			if (current.folded) {
				const foldKey = current.askFocused ? formatKeyHint(askKeys.fold) : composerKeys.fold;
				return el("row", {
					gap: "sm",
					align: "center",
					children: [
						running() && el("spinner", {}),
						el("text", {
							lines: 1, truncate: "end",
							spans: [{ s: "accent", t: "/btw" }, { s: "muted", t: ` · ${foldKey} to unfold · ` }, { t: title() }],
						}),
					],
				});
			}
			const status = latest()?.status;
			const hints = hintsRow(panelHints(current, canCopy()));
			const badge = status === "error" ? { s: "error", t: "Error" }
				: status === "cancelled" ? { s: "warning", t: "Cancelled" }
					: current.copied ? { s: "success", t: "✓ Copied to clipboard" } : undefined;
			return [
				running() ? el("spinner", {}) : el("row", { role: "omp.sheet.head" }),
				body,
				badge ? el("row", { align: "center", gap: "md", wrap: true, children: [el("text", { spans: [badge] }), hints] }) : hints,
			];
		},
	});
}

function readerTurn(turn: SideQuestionTurn, index: number, native: boolean): UiNode {
	const age = turnElapsed(turn);
	if (native) {
		return el("col", {
			key: `reader-${index}`,
			role: "omp.btw.aside",
			gap: "sm",
			children: [
				el("row", {
					role: "omp.btw.aside.head",
					align: "center",
					gap: "sm",
					children: [
						el("text", { role: "omp.btw.aside.question", wrap: "word", spans: questionSpans(turn.question) }),
						el("spacer", { grow: 1 }),
						el("elapsed", { role: "omp-tools.btw.hint", age, ...(turn.status === "running" ? {} : { stopped: age }), format: "short" }),
					],
				}),
				turnNode(turn, 0, true, true),
			],
		});
	}
	return el("col", {
		key: `reader-${index}`,
		gap: "xs",
		children: [
			el("row", {
				align: "start",
				gap: "sm",
				children: [
					el("text", { spans: [{ s: "accent", t: "›" }] }),
					el("text", { wrap: "word", grow: 1, spans: [{ t: oneLine(turn.question), s: "strong" }] }),
				],
			}),
			turnNode(turn, 0, true),
		],
	});
}

/**
 * The whole thread in a popup, for answers too long for the panel. It reads the
 * same `state` as the panel, so a running answer keeps streaming into it.
 */
export function btwReader(ui: ExtensionUiHost, state: () => BtwPanelState, run: (action: BtwPanelAction) => void, close: () => void): UiNode {
	const offset = signal(0);
	const rows = () => Math.max(4, Math.floor(ui.size().rows * READER_HEIGHT_RATIO) - 4);
	const canCopy = () => latestAnswer(state().turns) !== undefined;
	const onKey = (key: KeyEvent): boolean => {
		if (key.kind === "release") return true;
		const step = key.id === "up" || key.id === "down" ? 1 : key.id === "pageUp" || key.id === "pageDown" ? Math.max(1, rows() - 1) : 0;
		if (step) offset.set(Math.max(0, offset.peek() + (key.id === "up" || key.id === "pageUp" ? -step : step)));
		else if (key.id === "home") offset.set(0);
		else if (key.id === "end") offset.set(Number.MAX_SAFE_INTEGER);
		else if (key.id === "c") run("btw-copy");
		else if (key.id === "escape" || key.id === "q" || key.id === "e") close();
		return true;
	};
	const thread = el("col", {
		gap: "md",
		children: () => {
			const current = state();
			return current.turns.map((turn, index) => readerTurn(turn, index, nativeRendering()));
		},
	});
	const body = scrollBox(thread, rows, "btw-reader", () => ({ offset: offset() }));
	const hints = () => {
		const list: KeyHint[] = [];
		if (!nativeRendering()) list.push({ key: "↑↓", label: "scroll" });
		if (canCopy()) list.push({ key: "c", label: state().copied ? "copied" : "copy" });
		list.push({ key: "escape", label: "close" });
		return hintsRow(list);
	};
	if (!nativeRendering()) {
		return el("col", {
			role: CLASSIC_ROLE,
			gap: "sm",
			term: () => ({ title: `/btw · ${state().turns.length} ${state().turns.length === 1 ? "turn" : "turns"}`, copied: state().copied }),
			onKey,
			children: () => [el("row", { role: "omp.sheet.head" }), body, hints()],
		});
	}
	const turns = () => `${state().turns.length} ${state().turns.length === 1 ? "turn" : "turns"} · private`;
	return el("overlay", {
		anchor: "center",
		size: "lg",
		modal: true,
		head: "Side question",
		meta: turns,
		children: [
			el("col", { key: "reader", role: "omp-tools.btw.reader", onKey, children: body }),
			// Tern draws the child keyed `end` at the end of the title row.
			el("row", { key: "end", children: hints }),
		],
	});
}
