/* Native form and box structure adapted from oh-my-pi v19.2.1. MIT notice in ask-form.ts. */
import { formatKeyHint, type KeybindingsManager } from "@oh-my-pi/pi-coding-agent";
import { computed, effect, nativeRendering, nativeSupports, onCleanup, signal, UiNode, untrack, type KeyEvent, type PasteEvent } from "@oh-my-pi/pi-tui";
import { defineRolePainter, type PaintContext } from "@oh-my-pi/pi-tui/term/paint";
import { padTo, truncate, wrap } from "@oh-my-pi/pi-tui/text/width";
import { type AskCard, GENERAL_NOTE_KEY, SIDE_QUESTION_KEY, TYPING_GENERAL_NOTE_KEY } from "./ask-card";
import { notePreview } from "./ask-editor";
import type { FormField } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { isDropdown, optionLabel } from "./ask-form";
import { formBody, formMedia } from "./ask-form-view";
import { installSheet } from "./tern-theme";

const ACTION_ROW = "actions";
const LOOK = "omp-tools.ask-card";
const KEY_ROLE = "omp-tools.ask.key";
const BODY_ROLE = "omp-tools.ask.body";

const NATIVE_FORM_ROWS = 0.25;
const NATIVE_EDIT_FORM_ROWS = 0.15;

// Tern draws the surface of the dialog the card stands in and leaves the padding to its parts, by `--aq-x` at the
// sides. The card adds no panel around the open question: one neutral surface, like the composer and Go to. The rules
// start at the card's own roles, which omp's forms lack. Repeated attributes outrank Tern's rules for `omp.ask.*`.
const BODY = `[data-role='${BODY_ROLE}'][data-role='${BODY_ROLE}']`;
const OPEN = `${BODY} [data-role='omp.ask.open'][data-role='omp.ask.open']`;
const FOLD = `${BODY} [data-role='omp.ask.fold'][data-role='omp.ask.fold']`;
const KEY = `[data-role='${KEY_ROLE}'][data-role='${KEY_ROLE}'][data-role='${KEY_ROLE}']`;
installSheet("omp-tools-ask", `
[data-role='omp.ask.card.head'] { padding: 12px var(--aq-x) 0; }
${BODY} { margin: 8px calc(var(--aq-x) - 11px) 12px; }
${BODY} > .sf-list-scroll { padding: 0 11px; }
${OPEN} { margin: 0 !important; padding: 0 !important; border: 0; background: none; box-shadow: none; }
${FOLD} > * { margin-left: 0 !important; }
${FOLD} > :not([data-role='omp.ask.fold.well']) { padding-left: 0; }
${OPEN} [data-role='omp.ask.options'] { margin-left: -11px !important; margin-right: -11px !important; }
${OPEN} .sf-item.sel { background: rgb(from var(--t1) r g b/12%); }
${FOLD} { margin: 0 -11px; padding: 4px 11px; }
${OPEN} [data-role='omp.ask.text'] + [data-role='omp.ask.field'] { margin-top: 0; }
${FOLD} [data-role='omp.ask.pill'] { flex: 0 1 auto; min-width: 0; }
${FOLD} [data-role='omp.ask.fold.note'][data-role='omp.ask.fold.note'] { flex: none; }
${FOLD} [data-role='omp.ask.pill'] .sf-btn-label { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
${KEY} { cursor: pointer; }
${KEY}:hover .kbd { color: var(--t1); background: var(--fill-2); }
${KEY}[data-tone='accent'] .kbd { color: var(--accent); }
${BODY} [data-role='omp.ask.table'] { max-width: 100%; -stencil-table-shrink: widest; -stencil-table-break: 16em; }
${BODY} [data-role='omp.ask.table'] :is(th, td) { padding: 6px 24px 6px 0; vertical-align: top; overflow-wrap: break-word; }
${BODY} [data-role='omp.ask.table'] :is(th, td):last-child { padding-right: 0; }
${BODY} [data-role='omp.ask.table'] th [data-role='omp.ask.text'] { color: var(--t3); }
`);

function button(id: string, text: string, keys?: string[], accent = false): UiNode {
	return nativeSupports("button")
		? new UiNode("button", { key: id, role: "omp.btn", text, keys, actions: { click: id }, tone: accent ? "accent" : undefined, variant: accent ? "primary" : undefined })
		: new UiNode("row", { key: id, role: "omp.btn", gap: "xs", actions: { click: id }, tone: accent ? "accent" : undefined, children: [
			new UiNode("text", { text }), keys && new UiNode("kbd", { keys }),
		] });
}

/** A button that is only its keycap; the tooltip names what it opens. `on` marks a saved General note. */
function keyButton(id: string, title: string, keys: string[], on = false): UiNode {
	return new UiNode("row", { key: id, role: KEY_ROLE, title, aria: title, actions: { click: id }, tone: on ? "accent" : undefined, children: new UiNode("kbd", { keys }) });
}

function taggedForm(card: AskCard) {
	const copies = new Map<FormField, FormField>();
	const fields = card.fields.map((field, index) => {
		const recommended = card.recommended(index);
		const copy: FormField = field.kind === "choice" && recommended.size
			? { ...field, options: field.options.map((option, i) => recommended.has(i) ? { ...option, label: [...optionLabel(option, true), { text: " (Recommended)" }] } : option) }
			: field;
		copies.set(field, copy);
		return copy;
	});
	const sections = card.form.sections.map(section => ({
		...section, blocks: section.blocks.map(block => block.kind === "field" ? { ...block, field: copies.get(block.field)! } : block),
	}));
	const questions = new Map([...card.questions].map(([field, question]) => [copies.get(field) ?? field, question]));
	return { form: { ...card.form, fields, sections }, fields, questions, field: (index: number) => fields[index]! };
}

function keysFor(keybindings: KeybindingsManager, action: "tui.input.submit" | "tui.input.newLine" | "tui.select.cancel", fallback: string): string[] {
	return (keybindings.keysFor(action)[0] ?? fallback).split("+");
}

function noteHint(card: AskCard, keys: KeybindingsManager): string {
	const note = card.editNote();
	const save = formatKeyHint(keysFor(keys, "tui.input.submit", "enter").join("+"));
	const newline = formatKeyHint(keysFor(keys, "tui.input.newLine", "shift+enter").join("+"));
	const escape = formatKeyHint(keysFor(keys, "tui.select.cancel", "escape").join("+"));
	const onlyPicked = note?.target.kind === "option" && !card.answer(note.target.field).checked.has(note.target.option);
	return `${save} save · ${newline} new line · blank removes · ${escape} keep${onlyPicked ? " · sent only if chosen" : ""}`;
}

function optionNoteKey(card: AskCard, keys: KeybindingsManager): string | false | undefined {
	const active = card.active();
	if (active === "submit") return false;
	const field = card.field(active);
	if (field.kind !== "choice") return false;
	const dropdown = isDropdown(field);
	if (card.otherField() !== undefined) return false;
	return keys.keysFor("app.ask.note").find(key => !dropdown || key.includes("+"));
}

function footerHint(card: AskCard, keys: KeybindingsManager): string {
	const active = card.active();
	const field = active === "submit" ? undefined : card.field(active);
	const noteKey = optionNoteKey(card, keys);
	const note = noteKey ? ` · ${formatKeyHint(noteKey)} Note` : "";
	const enter = formatKeyHint(keys.keysFor("tui.select.confirm")[0] ?? "enter");
	const opensOther = card.enterOpensOther();
	const next = opensOther ? "write" : !field || card.sole ? "submit" : "next";
	const choose = card.otherField() !== undefined ? (opensOther ? "" : `${formatKeyHint("space")} edit · `)
		: field?.kind === "choice" && field.multi ? `${formatKeyHint("space")} toggle · ` : "";
	const cancel = formatKeyHint(keys.keysFor("tui.select.cancel")[0] ?? "escape");
	const open = card.dropdown() === undefined ? "" : ` · ${formatKeyHint("space")} choose`;
	const typing = card.typingInForm();
	const side = formatKeyHint(typing ? SIDE_QUESTION_KEY : "?");
	const general = formatKeyHint(typing ? TYPING_GENERAL_NOTE_KEY : GENERAL_NOTE_KEY);
	return `${choose}${enter} ${next}${open}${note} · ${general} General note · ${side} Side question · ↑/↓ move · ${cancel} cancel`;
}

interface AskLook {
	base: UiNode;
	card: AskCard;
	keybindings: KeybindingsManager;
}

/**
 * Use omp's HTML form painter for the form. It does not paint added footer children. When the dock would outgrow
 * the screen, omp gives this top-level block the rows the rest of the dock leaves, and the form gets them less the footer.
 */
function paintAsk(node: UiNode, cx: PaintContext) {
	const props = node.props();
	const term = "term" in props ? props.term : undefined;
	if (!term || typeof term !== "object" || !("base" in term)) return { rows: [] };
	const { base, card, keybindings } = term as AskLook;
	const inner = cx.width - 4;
	if (inner < 4) return { rows: cx.paint(base, cx.width, cx.height).rows, fittable: true };
	const side = card.sideQuestion();
	const note = card.editNote();
	const editor = side ?? note?.editor;
	const theme = cx.theme;
	// A fitted card keeps three rows for the form (its borders and one body row) and gives the footer the rest.
	const room = cx.height === undefined ? undefined : Math.max(0, cx.height - 3);
	const extra: string[] = [];
	if (editor) {
		const label = wrap(theme.fg("muted", side ? "Side question" : note?.label ?? "Note"), inner);
		const hint = side ? "Enter ask · Esc back" : noteHint(card, keybindings);
		const hints = wrap(theme.fg("dim", editor.busy() ? `Pasting… · ${hint}` : hint), inner);
		// With a fixed height the editor shows the rows around its caret.
		const editorRows = room === undefined ? undefined : Math.max(1, room - label.length - hints.length);
		extra.push(...label, ...cx.paint(editor.node, inner - 4, editorRows).rows.map(row => `  ${theme.fg("accent", "│")} ${row}`), ...hints);
	} else {
		const general = card.generalNote();
		if (general) extra.push(...wrap(theme.fg("muted", `✎ General note: ${notePreview(general.text)}`), inner).slice(0, 1));
		extra.push(...wrap(theme.fg("dim", footerHint(card, keybindings)), inner));
	}
	// Past the room, hint rows go first, then the editor's.
	if (room !== undefined && extra.length > room) extra.length = room;
	// omp indents a folded question's options by two cells, and keeps one for the scroll bar.
	card.foldWidth = inner - 3;
	const rows = cx.paint(base, cx.width, cx.height === undefined ? undefined : cx.height - extra.length).rows;
	if (rows.length < 2) return { rows, fittable: true };
	const border = theme.fg("border", theme.symbols.box.vertical);
	const footer = extra.map(row => `${border} ${padTo(truncate(row, inner, ""), inner)} ${border}`);
	return { rows: [...rows.slice(0, -1), ...footer, rows.at(-1)!], fittable: true };
}

defineRolePainter("col", LOOK, paintAsk);

export function askCardView(card: AskCard, cwd: string, terminalRows: () => number, keybindings: KeybindingsManager): UiNode {
	const abort = new AbortController();
	onCleanup(() => abort.abort());
	const pictureRows = () => Math.max(1, Math.min(14, Math.floor(terminalRows() * 0.7) - 4));
	const media = formMedia(card.form, cwd, pictureRows(), abort.signal);
	const editRows = () => card.sideQuestion() || card.editNote() ? card.editorRows() + 2 : 2;
	// The host's form painter reads this data structurally. The Note editor is
	// drawn in our footer rather than in its original single-line slot.
	const tagged = taggedForm(card);
	const terminalModel = {
		form: tagged.form,
		fields: tagged.fields,
		questions: tagged.questions,
		layout: card.layout,
		sole: card.sole,
		active: card.active,
		row: card.row,
		dropdown: card.dropdown,
		hidden: card.hidden,
		focused: card.focused,
		scroll: card.scroll,
		get painted() { return card.painted; },
		set painted(painted: AskCard["painted"]) { card.painted = painted; },
		reachable: card.reachable.bind(card),
		field: tagged.field,
		// omp draws the highlighted Other row as a one-line field, where line breaks would become spaces.
		answer: (index: number) => {
			const answer = card.answer(index);
			const other = notePreview(answer.other);
			return { ...answer, other: { text: other, cursor: other.length } };
		},
		answered: card.answered.bind(card),
		error: card.error.bind(card),
		errorCount: card.errorCount.bind(card),
		foldChoice: card.foldChoice.bind(card),
		progress: card.progress.bind(card),
		question: card.question.bind(card),
		rows: card.rows.bind(card),
		vim: card.vim.bind(card),
		note: () => undefined,
		// The card has no Decline-style actions, so the Submit row's Enter always submits.
		actions: [],
		pressed: () => undefined,
		set wrapWidth(width: number | undefined) { card.wrapWidth = width; },
	};
	const baseLook = () => ({ look: "omp.html-form", model: terminalModel, ...(card.automatic ? { title: "Ask auto" } : {}),
		terminalRows: Math.max(8, terminalRows() - Math.ceil(editRows() / 0.7)), media: media(), remaining: card.remaining(),
		// This makes omp leave the caret out: the Other row is not a field, its text area is.
		terminalCursor: card.otherField() !== undefined,
	});
	const base = new UiNode("col", { role: "omp.ask.card", term: baseLook });
	const group = computed(() => {
		const active = card.active();
		return active === "submit" ? -1 : card.layout.groups.findIndex(group => group.fields.includes(active));
	});
	const reveal = signal(0);
	let last = untrack(group);
	effect(() => {
		const next = group();
		if (next !== last) reveal.set(reveal.peek() + 1);
		last = next;
	});
	const footer = () => {
		const side = card.sideQuestion();
		const note = card.editNote();
		const editor = side ?? note?.editor;
		if (editor) {
			return [
				new UiNode("col", { key: "ask-edit", role: "omp-tools.ask.edit", gap: "sm", children: [
					new UiNode("text", { role: "omp.ask.note", wrap: "word", text: side ? "Side question" : note?.label }),
					new UiNode("col", { role: "omp.field", children: editor.node }),
				] }),
				new UiNode("row", { key: ACTION_ROW, motionKey: ACTION_ROW, role: "omp.actions", align: "center", gap: "sm", children: [
					() => editor.busy() && new UiNode("text", { role: "omp.ask.note", text: "Pasting…" }),
					new UiNode("spacer", { grow: 1 }),
					button("cancel", side ? "Back" : "Keep"),
					button(side ? "ask-btw" : "save-note", side ? "Ask" : "Save", undefined, true),
				] }),
			];
		}
		const saved = card.generalNote();
		const remaining = card.remaining();
		const active = card.active();
		const noteKey = optionNoteKey(card, keybindings);
		const typing = card.typingInForm();
		return new UiNode("row", { key: ACTION_ROW, motionKey: ACTION_ROW, role: "omp.actions", align: "center", gap: "sm", children: [
			noteKey && keyButton("note", "Note on this option", noteKey.split("+")),
			keyButton("general-note", saved ? "General note (saved)" : "General note", (typing ? TYPING_GENERAL_NOTE_KEY : GENERAL_NOTE_KEY).split("+"), saved !== undefined),
			keyButton("side-question", "Side question", (typing ? SIDE_QUESTION_KEY : "?").split("+")),
			new UiNode("spacer", { grow: 1 }),
			remaining === undefined ? null : new UiNode("text", { role: "omp.ask.summary", truncate: "end", spans: [{ s: "muted", t: `Submits these answers in ${Math.ceil(remaining / 1000)}s` }] }),
			button("cancel", "Cancel"),
			button("submit", "Submit", (active === "submit" || card.sole) && !card.enterOpensOther() ? (keybindings.keysFor("tui.select.confirm")[0] ?? "enter").split("+") : undefined, true),
		] });
	};
	const root = new UiNode("col", {
		// Tern gives its question look and the button that folds the card to one line only to an `omp.ask.card` that is
		// the dialog's own child, so the card has no node around it. In a plain terminal the role picks `paintAsk`.
		role: () => nativeRendering() ? "omp.ask.card" : LOOK,
		term: { base, card, keybindings } satisfies AskLook,
		gap: "md",
		transition: "layout",
		reveal: "start",
		onKey: (key: KeyEvent) => card.key(key),
		onPaste: (paste: PasteEvent) => { card.paste(paste.text); return true; },
		onAction: (act: string) => card.action(act),
		children: [
			new UiNode("row", { key: "head", motionKey: "head", role: "omp.ask.card.head", align: "baseline", gap: "sm", justify: "between", children: [
				new UiNode("text", { role: "omp.ask.card.tag", spans: [{ s: "accent", t: "ask" }, ...(card.automatic ? [{ s: "muted", t: " auto" }] : [])] }),
				() => {
					const progress = card.progress()?.replace(/ answered$/, "");
					return progress && new UiNode("text", { role: "omp.ask.card.progress", spans: [{ s: "muted", t: progress }] });
				},
			] }),
			new UiNode("list", {
				key: "body-scroll",
				role: BODY_ROLE,
				max: () => ({ lines: Math.max(1, Math.floor(terminalRows() * (card.sideQuestion() || card.editNote() ? NATIVE_EDIT_FORM_ROWS : NATIVE_FORM_ROWS))) }),
				children: new UiNode("col", { key: "body", role: "omp.ask.card.body", gap: "lg", children: () => formBody(card, media(), pictureRows(), reveal()) }),
			}),
			footer,
		],
	});
	// omp sets `ownsKeys` on a custom view, which keeps Tern from focusing any field in it. Tern draws typed letters
	// at once only in a focused field; in another, each letter waits for omp. omp reads this for every frame.
	Object.defineProperty(root, "ownsKeys", { get: () => !card.typesInFirstField(), set() {} });
	return root;
}