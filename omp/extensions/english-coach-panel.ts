import { type ExtensionUiHost, formatKeyHint } from "@oh-my-pi/pi-coding-agent";
import { nativeRendering, type UiNode } from "@oh-my-pi/pi-tui";
import { type Block, defineRolePainter } from "@oh-my-pi/pi-tui/term/paint";
import { replaceTabs, visibleWidth, wrap } from "@oh-my-pi/pi-tui/text/width";
import type { TspPropNode, TspSpan } from "@oh-my-pi/pi-wire";
import { type CoachCount, coachPercent, type SuggestedPhrase } from "./coach-memory";
import { correctedSpans } from "./coach-review";
import type { CoachRuleId } from "./coach-rules";
import type { CoachSlipResult } from "./english-coach-answer";
import type { CoachCorrection, CoachFix, CoachQuestion, CoachSegment, CoachSuggestion } from "./english-coach-diff";
import { el, interruptKeys, scrollBox } from "./panel-layout";
import { COACH_PANEL_ROLE, COACH_TEAL, COACH_WEIGHT, installSheet } from "./tern-theme";

const PANEL_HEIGHT_RATIO = 0.4;

export const ROLE = (name: string) => `${COACH_PANEL_ROLE}.${name}`;
const FRAME_ROLE = ROLE("frame");
const TAG = "coach";
/** The terminal's own cyan, the teal of a plain terminal. omp themes have no token for it. */
const CYAN_SLOT = 6;

// The frame is the Side question panel's: omp's own sheet draws the `omp.btw.aside` roles.
// The sentence is 16px on 27px lines beside a 13px terminal font on 18px rows, and scales with that font.
const TEXT = "font-family: var(--sans); font-size: var(--sf-fs); line-height: var(--sf-lh);";
const SMALL = "font-family: var(--sans); font-size: calc(var(--sf-fs) * 0.92); line-height: var(--sf-lh);";
// The fix field is a dialog that Tern draws as a card over the composer, folded to one row. It takes the panel's
// frame in place of the card, and hides the folded row: a click there would leave the field open without the keys.
const FIELD_DIALOG = `.sf-col[data-role='omp.dock.dialog'][data-role='omp.dock.dialog']:has(> [data-role='${COACH_PANEL_ROLE}'])`;
const SHEET_CSS = `
[data-role='${COACH_PANEL_ROLE}'] > [data-role='omp.btw.aside'] { --coach: ${COACH_TEAL}; gap: 8px; border-left-color: var(--coach); margin-bottom: 16px; }
[data-role='${COACH_PANEL_ROLE}'] :is(.sf-text, .sf-editor.sf-editor), [data-role^='${ROLE("card")}'] { font-weight: ${COACH_WEIGHT}; }
[data-role='${COACH_PANEL_ROLE}'] .sf-t-strong { font-weight: 700; }
:is([data-role='${ROLE("tag")}'], [data-role='${ROLE("title")}']) { ${TEXT} }
[data-role='${ROLE("tag")}'] { flex: none; color: var(--coach); }
[data-role='${ROLE("title")}'] { min-width: 0; color: var(--t2); }
[data-role='omp.btw.aside.head'] > .sf-icon[data-role='${ROLE("icon")}'] { flex: none; height: var(--sf-lh); color: var(--coach); }
.sf-icon[data-role='${ROLE("icon")}'] .ico { width: 13px; height: 13px; }
.sf-row[data-role='${ROLE("hints")}'] { flex: none; margin-left: auto; gap: 14px; }
[data-role='${ROLE("hint")}'] { cursor: pointer; ${SMALL} color: var(--t4); }
[data-role='${ROLE("hint")}'] .sf-t-muted { color: var(--t2); }
[data-role='${ROLE("body")}'] { min-inline-size: 0; max-inline-size: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
[data-role='${ROLE("diff")}'] { font-family: var(--sans); font-size: calc(var(--sf-fs) * 1.23); line-height: calc(var(--sf-lh) * 1.5); }
[data-role='${ROLE("diff")}'] .sf-text { font-family: inherit; font-size: inherit; line-height: inherit; }
[data-role='${ROLE("diff")}'] :is(.sf-t-del, .sf-t-ins, .sf-t-success) { padding: 1px 4px; border-radius: 4px; }
[data-role='${ROLE("diff")}'] .sf-t-del { background: color-mix(in oklch, var(--sf-c-del) 12%, transparent); text-decoration-color: currentColor; }
[data-role='${ROLE("diff")}'] :is(.sf-t-ins, .sf-t-success) { color: var(--sf-c-ins); background: color-mix(in oklch, var(--sf-c-ins) 14%, transparent); }
[data-role^='${ROLE("change")}'] { cursor: pointer; }
:is([data-role='${ROLE("change")}']:hover, [data-role='${ROLE("change.open")}']) :is(.sf-t-ins, .sf-t-success, .sf-t-del:last-child) { box-shadow: 0 0 0 1.5px currentColor; }
[data-role='${ROLE("ask")}'] .sf-t-accent { color: inherit; background: color-mix(in oklch, var(--coach) 16%, transparent); box-shadow: inset 0 -2px 0 var(--coach); }
:is([data-role='${ROLE("gap")}'], [data-role='${ROLE("mark")}']) { cursor: pointer; }
:is([data-role='${ROLE("gap")}'], [data-role='${ROLE("mark")}']):hover .sf-t-accent { background: color-mix(in oklch, var(--coach) 28%, transparent); }
[data-role='${ROLE("gap")}'] .sf-t-accent { display: inline-block; width: calc(var(--sf-fs) * 3); height: calc(var(--sf-fs) * 1.54); border-radius: 5px; vertical-align: middle; }
[data-role='${ROLE("mark")}'] .sf-t-accent { padding: 1px 4px; border-radius: 4px; }
[data-role='${ROLE("countdown")}'] { align-self: flex-start; margin-top: 1px; cursor: pointer; ${SMALL} color: var(--t4); font-variant-numeric: tabular-nums; }
${FIELD_DIALOG} { width: calc(100% - 32px) !important; max-width: calc(var(--rd-composer) - 16px) !important; border-radius: 0; overflow: visible; background: none; backdrop-filter: none; -stencil-rim: none; box-shadow: none; }
${FIELD_DIALOG} + * { display: none; }
${FIELD_DIALOG} [data-role='omp.btw.aside'] { margin-bottom: 0; }
[data-role='${ROLE("field")}'] .sf-editor.sf-editor { padding: 10px 13px; border-radius: 10px; font-family: var(--sans); font-size: calc(var(--sf-fs) * 1.23); line-height: calc(var(--sf-lh) * 1.44); }
[data-role='${ROLE("field")}'] .sf-editor.sf-editor.focused { box-shadow: inset 0 0 0 1px var(--l1); }
[data-role='${ROLE("note")}'] { ${SMALL} color: var(--t4); }
.sf-row[data-role='${ROLE("score")}'] { gap: 10px; }
.sf-row[data-role='${ROLE("score")}'] > .sf-meter { --mt: var(--coach); flex: 0 0 120px; }
.sf-col[data-role='${ROLE("answers")}'] { display: grid; grid-template-columns: auto minmax(50%, 1fr); gap: 3px 14px; }
[data-role='${ROLE("answer")}'] { ${TEXT} }
[data-role='${ROLE("answer")}'] .sf-t-del { text-decoration: none; }
[data-role='${ROLE("why")}'] { min-width: 0; ${TEXT} color: var(--t3); }
.sf-row[data-role='${ROLE("natural")}'] { gap: 10px; }
[data-role='${ROLE("natural")}'] > .sf-text { flex: none; }
[data-role='${ROLE("natural")}'] > .sf-text[data-role='${ROLE("say")}'] { flex: 0 1 auto; min-width: 0; font-family: var(--sans); font-size: calc(var(--sf-fs) * 1.08); line-height: calc(var(--sf-lh) * 1.1); }
:is([data-role='${ROLE("reject")}'], [data-role='${ROLE("keep")}']) { flex: none; cursor: pointer; ${SMALL} color: var(--t3); }
:is([data-role='${ROLE("hint")}'], [data-role='${ROLE("reject")}'], [data-role='${ROLE("keep")}'], [data-role='${ROLE("countdown")}']):hover { color: var(--t1); }
[data-role='${ROLE("card.fix")}'] { font-size: 14px; line-height: 20px; }
[data-role='${ROLE("card.fix")}'] .sf-t-del { text-decoration-color: currentColor; }
[data-role='${ROLE("card.why")}'] { font-size: 13px; line-height: 18px; color: var(--t3); }`;
installSheet("omp-tools-english-coach", SHEET_CSS);

// The plain terminal's frame: the rail beside every row, and the tag before the title in the first one.
defineRolePainter("col", FRAME_ROLE, (node, cx): Block => {
	const glyph = `${cx.theme.symbols.symbol("btw.rail")} `;
	const rail = cx.theme.palette(CYAN_SLOT, glyph);
	const inner = Math.max(1, cx.width - visibleWidth(glyph));
	const [title, ...rest] = node.children();
	const rows = rest.flatMap(child => cx.paint(child, inner).rows);
	if (title) rows.unshift(`${cx.theme.palette(CYAN_SLOT, TAG)} ${cx.paint(title, Math.max(1, inner - TAG.length - 1)).rows[0] ?? ""}`);
	return { rows: rows.map(row => `${rail}${row}`) };
});

// The plain terminal's question: `accent` marks each slip, in the panel's cyan.
defineRolePainter("text", ROLE("ask"), (node, cx): Block => {
	const { spans = [] } = node.props() as { spans?: readonly TspSpan[] };
	const text = spans.map(({ t, s }) =>
		s === "accent" ? cx.theme.palette(CYAN_SLOT, /^_+$/.test(t) ? t : cx.theme.style("underline", t)) : cx.theme.style(s, t));
	return { rows: wrap(replaceTabs(text.join("")), cx.width) };
});

/** What Coach memory knows of a shown correction. An unrecorded one offers no "not a mistake", because no count holds its fixes. */
export type CoachRecord =
	/** `check` is the id of the prompt's check, and `kept` has the ids of the fixes that come back in review. */
	| { kind: "recorded"; check: string; generation: string; ids: ReadonlyMap<CoachFix, number>; kept: ReadonlySet<number> }
	| { kind: "unrecorded" };

export interface CoachCorrectionState {
	kind: "correction";
	correction: CoachCorrection;
	record: CoachRecord;
	/** How the question about the prompt ended. Tern lists the answers of its slips below the sentence. */
	answer?: CoachAnswer;
	/** The change whose reasons show above the sentence in Tern. */
	open?: number;
	/** A more natural way to say one place. Only a recorded prompt has one, because Coach memory could not keep another. */
	suggestion?: CoachSuggestion & { toKeep: SuggestedPhrase; kept: boolean };
}

/** The slips a question asked about: shown without a try, or checked against what the user wrote. */
export type CoachAnswer =
	| { kind: "revealed"; slips: readonly CoachFix[] }
	| { kind: "checked"; results: readonly CoachSlipResult[]; score?: { rule: CoachRuleId; week: CoachCount } };

/** What opens the fix field from the composer: the shortcut, or the command when something else holds the shortcut. */
export const FIX_KEY = "alt+w";
export const FIX_COMMAND = "/english-coach fix";
/** What keeps the phrase on the panel from the composer. */
export const KEEP_COMMAND = "/english-coach keep";

export type CoachPanelState =
	| CoachCorrectionState
	/** `seconds` is the time left until the answer shows. */
	| { kind: "question"; question: CoachQuestion; seconds: () => number; opener: typeof FIX_KEY | typeof FIX_COMMAND };

export type CoachPanelAction =
	| { kind: "close" }
	| { kind: "answer" }
	| { kind: "fix" }
	| { kind: "keep" }
	| { kind: "toggle"; change: number }
	| { kind: "reject"; fix: CoachFix };

type Act = (action: CoachPanelAction) => void;

function click(act: Act, action: CoachPanelAction) {
	return { actions: { click: action.kind }, onAction: () => act(action) };
}

/** A small muted word that works by key and by click. */
export function hint(key: string, label: string, run: () => void): UiNode {
	return el("text", {
		key,
		role: ROLE("hint"),
		spans: [{ t: key, s: "muted" }, ...(label ? [{ t: ` ${label}`, s: "dim" }] : [])],
		actions: { click: "hint" },
		onAction: run,
	});
}

/** One fix as a terminal line: original → corrected, then why. */
export function fixSpans({ original, corrected, reason }: CoachFix): TspSpan[] {
	return [
		{ t: original, s: "muted" },
		{ t: " → ", s: "dim" },
		{ t: corrected, s: "strong" },
		...(reason ? [{ t: `  ${reason}`, s: "muted" }] : []),
	];
}

/** A slip the user tried to fix as a terminal line: how it ended, then as any other fix. */
export function resultSpans(result: CoachSlipResult): TspSpan[] {
	const { fix } = result;
	const reason: TspSpan[] = fix.reason ? [{ t: `  ${fix.reason}`, s: "muted" }] : [];
	switch (result.kind) {
		case "right": return [{ t: "right: ", s: "dim" }, { t: fix.corrected, s: "ins" }, ...reason];
		case "still": return [{ t: "still there: ", s: "dim" }, ...fixSpans(fix)];
		case "different": return [{ t: `you wrote “${result.wrote}”, the coach suggests `, s: "dim" }, { t: fix.corrected, s: "strong" }, ...reason];
	}
}

/** One change as the hover shows it: what it removed and what it added. */
type Change = { removed: string; added: string };

function changeOf(segments: readonly CoachSegment[]): Change {
	const join = (kinds: readonly CoachSegment["kind"][]) =>
		segments.filter(segment => kinds.includes(segment.kind)).map(segment => segment.text.trim()).join(" ");
	return { removed: join(["del"]), added: join(["ins", "punct"]) };
}

function changeText({ removed, added }: Change): string {
	return removed && added ? `${removed} → ${added}` : added ? `+ ${added}` : `− ${removed}`;
}

/** The card a change shows on hover: that change alone, then why, one line per fix that explains it. */
function hovercard({ removed, added }: Change, reasons: readonly string[]): TspPropNode {
	const fix: TspSpan[] = removed && added
		? [{ t: removed, s: "del" }, { t: " → ", s: "dim" }, { t: added, s: "ins" }]
		: added ? [{ t: "+ ", s: "dim" }, { t: added, s: "ins" }] : [{ t: removed, s: "del" }];
	return {
		k: "col",
		p: { gap: "xs" },
		c: [
			{ k: "text", p: { role: ROLE("card.fix"), spans: fix, wrap: "word" } },
			...reasons.map((reason): TspPropNode => ({ k: "text", p: { role: ROLE("card.why"), spans: [{ t: reason }], wrap: "word" } })),
		],
	};
}

/** Edge spaces as no-break spaces: a line's pieces are separate boxes, and a box's trailing space would hang with no width. */
function keepEdges(spans: TspSpan[]): TspSpan[] {
	const first = spans[0];
	const last = spans.at(-1);
	if (first) first.t = first.t.replace(/^\s+/, space => "\u00a0".repeat(space.length));
	if (last) last.t = last.t.replace(/\s+$/, space => "\u00a0".repeat(space.length));
	return spans;
}

/** Splits a text into words, each with the space after it, so a line of pieces still wraps by word. */
function words(text: string): string[] {
	return text.match(/\S+\s*|\s+/g) ?? [];
}

/** One inline box of a correction line in Tern; `note` is what a change shows on hover and opens on a click. */
interface Piece {
	spans: TspSpan[];
	note?: { id: number; change: Change; reasons: string[] };
}

/**
 * A correction line as inline pieces, so each change can carry its own
 * hover: kept text one word per piece (so the line still wraps by word), and
 * each explained change one piece. Spaces end the piece before them, so no
 * wrapped line starts with one.
 */
function linePieces(line: readonly CoachSegment[]): Piece[] {
	const pieces: Piece[] = [];
	const pushText = (segment: CoachSegment) => {
		for (const word of words(segment.text)) {
			const spans = [span(word, SPAN_TOKENS[segment.kind])];
			if (/^\s+$/.test(word) && pieces.length > 0) pieces.at(-1)!.spans.push(...spans);
			else pieces.push({ spans });
		}
	};
	for (let index = 0; index < line.length;) {
		const segment = line[index]!;
		// An addition's leading space also ends the piece before it.
		if (segment.change === undefined || !segment.fixes?.length || (segment.kind === "same" && line[index - 1]?.change !== segment.change)) {
			pushText(segment);
			index++;
			continue;
		}
		const own: CoachSegment[] = [];
		for (; index < line.length && line[index]!.change === segment.change; index++) own.push(line[index]!);
		pieces.push({
			spans: own.map(part => span(part.text, SPAN_TOKENS[part.kind])),
			note: { id: segment.change, change: changeOf(own), reasons: segment.fixes.flatMap(fix => fix.reason ?? []) },
		});
	}
	return pieces;
}

function correctionLine(line: readonly CoachSegment[], key: string, open: number | undefined, act: Act): UiNode {
	const pieces = linePieces(line);
	// omp's terminal row painter does not wrap, and a terminal has no hover, so it gets one wrapping text.
	// There, omp 19.9.0's `del` token only colors the text, so removed words also take `strike`.
	if (!nativeRendering()) {
		const spans = pieces.flatMap(piece => piece.spans).map(item => item.s === "del" ? { ...item, s: "del strike" } : item);
		return el("text", { key, spans, wrap: "word" });
	}
	return el("row", {
		key,
		wrap: true,
		gap: "none",
		align: "baseline",
		children: pieces.map(({ spans, note }, index) =>
			el("text", {
				key: String(index),
				spans: keepEdges(spans),
				wrap: "word",
				...(note
					? {
						role: ROLE(note.id === open ? "change.open" : "change"),
						title: [changeText(note.change), note.reasons.join("; ")].filter(Boolean).join(": "),
						hovercard: hovercard(note.change, note.reasons),
						...click(act, { kind: "toggle", change: note.id }),
					}
					: {}),
			})),
	});
}

/**
 * The fixes of the open change, each with its reason and "not a mistake".
 * They sit in the panel because omp 19.9.0 drops a click inside a hover card:
 * Tern sends it with the id of a card node, which omp does not know.
 */
function reasonLines({ correction, record, open }: CoachCorrectionState, act: Act): UiNode[] {
	if (open === undefined) return [];
	const fixes = correction.lines.flat().find(segment => segment.change === open)?.fixes ?? [];
	return fixes.map((fix, index) =>
		el("row", {
			key: `reason:${index}`,
			role: ROLE("reason"),
			align: "baseline",
			gap: "md",
			children: [
				el("text", { role: ROLE("why"), wrap: "word", spans: [{ t: fix.reason ?? `${fix.original} → ${fix.corrected}` }] }),
				record.kind === "recorded" && record.ids.has(fix) &&
					el("text", { role: ROLE("reject"), spans: [{ t: "not a mistake" }], ...click(act, { kind: "reject", fix }) }),
			],
		}));
}

const SPAN_TOKENS: Record<CoachSegment["kind"], string | undefined> = {
	same: undefined,
	del: "del",
	ins: "ins",
	punct: "success",
	protected: "dim",
};

function span(t: string, s: string | undefined): TspSpan {
	return s ? { t, s } : { t };
}

function title(state: CoachPanelState): string {
	if (state.kind === "question") return nativeRendering() ? "Your turn" : `Your turn · ${placesLabel(state.question)}`;
	const results = checkedResults(state);
	if (results.length > 0) return resultTitle(results);
	const count = state.correction.fixes.length;
	// The rewrite can hold a change that no reported fix explains.
	return count === 0 ? "Small fixes" : `${count} small ${count === 1 ? "fix" : "fixes"}`;
}

/** How the slips of a checked answer ended, without those marked "not a mistake" since. */
function checkedResults({ correction, answer }: CoachCorrectionState): CoachSlipResult[] {
	return answer?.kind === "checked" ? answer.results.filter(({ fix }) => correction.fixes.includes(fix)) : [];
}

const COUNTS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

export function resultTitle(results: readonly CoachSlipResult[]): string {
	const count = (value: number) => COUNTS[value] ?? String(value);
	const right = results.filter(result => result.kind === "right").length;
	const rest = results.length - right;
	if (rest === 0) return right === 1 ? "Right" : right === 2 ? "Right, both" : `Right, all ${count(right)}`;
	const text = right === 0 ? `${count(rest)} to look at` : `${count(right)} right, ${count(rest)} to look at`;
	return text[0]!.toUpperCase() + text.slice(1);
}

function placesLabel({ parts }: CoachQuestion): string {
	const places = parts.filter(part => part.kind === "gap" || part.kind === "mark");
	const missing = places.map(part => part.kind === "gap" ? part.words : 0);
	if (missing.includes(0)) return `${places.length} ${places.length === 1 ? "place" : "places"} to fix`;
	const count = missing.reduce((sum, value) => sum + value, 0);
	return `${count} ${count === 1 ? "word is" : "words are"} missing`;
}

function questionLine({ parts }: CoachQuestion, act: Act): UiNode {
	if (!nativeRendering()) {
		const spans = parts.map(part => part.kind === "gap" ? span("___", "accent")
			: span(part.text, part.kind === "mark" ? "accent" : part.kind === "protected" ? "dim" : undefined));
		return el("text", { role: ROLE("ask"), spans, wrap: "word" });
	}
	const pieces: { spans: TspSpan[]; role?: string }[] = [];
	for (const part of parts) {
		if (part.kind === "gap") pieces.push({ role: ROLE("gap"), spans: [span("\u00a0", "accent")] });
		else if (part.kind === "mark") pieces.push({ role: ROLE("mark"), spans: [span(part.text, "accent")] });
		else {
			for (const word of words(part.text)) {
				const item = span(word, part.kind === "protected" ? "dim" : undefined);
				const last = pieces.at(-1);
				if (last && !word.trim()) last.spans.push(item);
				else pieces.push({ spans: [item] });
			}
		}
	}
	return el("row", {
		role: ROLE("ask"),
		wrap: true,
		gap: "none",
		align: "baseline",
		children: pieces.map(({ spans, role }, index) =>
			el("text", { key: String(index), spans: keepEdges(spans), wrap: "word", ...(role ? { role, ...click(act, { kind: "fix" }) } : {}) })),
	});
}

/** What an asked slip should have been, with its reason. */
function answerRow({ corrected, reason }: CoachFix): [TspSpan[], TspSpan[]][] {
	return reason ? [[[{ t: corrected, s: "ins" }], [{ t: reason }]]] : [];
}

/** What the user wrote where a slip is not right, beside its reason, or beside the suggestion when it is neither old nor suggested. */
function lookAtRow(result: CoachSlipResult): [TspSpan[], TspSpan[]][] {
	const { fix } = result;
	switch (result.kind) {
		case "right": return [];
		case "still": return [[[{ t: `you wrote “${fix.original}”`, s: "del" }], [{ t: fix.reason ?? fix.corrected }]]];
		case "different": return [[[{ t: `you wrote “${result.wrote}”` }], [{ t: fix.corrected, s: "ins" }, ...(fix.reason ? [{ t: `  ${fix.reason}` }] : [])]]];
	}
}

/** What stands beside each asked slip in an answer: all of them while none is left to look at, else only those. */
export function answerWords(slips: readonly CoachFix[], results: readonly CoachSlipResult[]): [TspSpan[], TspSpan[]][] {
	const looks = results.flatMap(lookAtRow);
	return looks.length > 0 ? looks : slips.flatMap(answerRow);
}

/** The asked slips below the sentence. */
function answerRows(state: CoachCorrectionState): UiNode | undefined {
	const { correction, answer } = state;
	const slips = !answer ? [] : answer.kind === "revealed" ? answer.slips : answer.results.map(result => result.fix);
	const rows = answerWords(slips.filter(fix => correction.fixes.includes(fix)), checkedResults(state));
	return rows.length === 0 ? undefined : el("col", {
		key: "answers",
		role: ROLE("answers"),
		children: rows.flatMap(([words, why]) => [
			el("text", { role: ROLE("answer"), wrap: "word", spans: words }),
			el("text", { role: ROLE("why"), wrap: "word", spans: why }),
		]),
	});
}

/** Whether a slip that is not right yet comes back in review. */
function comesBack(state: CoachCorrectionState): boolean {
	const { record } = state;
	return record.kind === "recorded" && checkedResults(state).some(({ kind, fix }) => kind !== "right" && record.kept.has(record.ids.get(fix)!));
}

const COMES_BACK = "comes back in your next review";

/** The habit's score this week, once every slip is right. A week without chances has none. */
function scoreOf(state: CoachCorrectionState): CoachCount | undefined {
	const results = checkedResults(state);
	const week = state.answer?.kind === "checked" ? state.answer.score?.week : undefined;
	return week && week.chances > 0 && results.length > 0 && results.every(result => result.kind === "right") ? week : undefined;
}

export function scoreText({ right, chances }: CoachCount): string {
	return `right ${right} of ${chances} ${chances === 1 ? "time" : "times"} this week`;
}

function scoreRow(state: CoachCorrectionState): UiNode | undefined {
	const score = scoreOf(state);
	return score && el("row", {
		key: "score",
		role: ROLE("score"),
		align: "center",
		children: [
			// A bar claims as much as a percentage, so a thin week has neither.
			coachPercent(score) !== undefined && el("meter", { value: score.right / score.chances, style: "bar", size: "sm" }),
			el("text", { role: ROLE("note"), spans: [{ t: scoreText(score) }] }),
		],
	});
}

/** The sentence of a suggestion with its phrase in bold, and what keeps the phrase. A plain terminal has no click, so it names the command. */
function suggestionRow({ suggestion }: CoachCorrectionState, act: Act): UiNode | undefined {
	if (!suggestion) return undefined;
	const { phrase, correction, kept } = suggestion;
	const say = correctedSpans({ correction, slips: [phrase] }).map(({ t, s }): TspSpan => s ? { t, s: "strong" } : { t });
	if (!nativeRendering()) {
		return el("text", { key: "natural", wrap: "word", spans: [{ t: "more natural  ", s: "dim" }, ...say, { t: `  ${kept ? "kept" : KEEP_COMMAND}`, s: "muted" }] });
	}
	return el("row", {
		key: "natural",
		role: ROLE("natural"),
		align: "baseline",
		children: [
			el("text", { role: ROLE("note"), spans: [{ t: "more natural" }] }),
			el("text", { role: ROLE("say"), wrap: "word", spans: say }),
			kept
				? el("text", { key: "kept", role: ROLE("note"), spans: [{ t: "kept" }] })
				: el("text", { key: "keep", role: ROLE("keep"), spans: [{ t: "+ keep" }], ...click(act, { kind: "keep" }) }),
		],
	});
}

type FramePart = UiNode | (() => UiNode | false);

/** The frame of the panel and the fix field. Keys show as `hints` in the head in Tern, and as the last line, `foot`, in a plain terminal. */
export function coachFrame({ title, hints, body, foot }: {
	title: () => string;
	hints: () => UiNode[];
	body: FramePart[];
	foot: () => UiNode | undefined;
}): FramePart[] {
	if (!nativeRendering()) {
		return [
			el("text", { key: "title", spans: () => [{ t: title(), s: "muted" }], lines: 1, truncate: "end" }),
			...body,
			el("col", { key: "foot", children: foot }),
		];
	}
	return [el("col", {
		role: "omp.btw.aside",
		gap: "sm",
		children: [
			el("row", {
				key: "head",
				role: "omp.btw.aside.head",
				align: "center",
				children: () => [
					el("icon", { key: "icon", role: ROLE("icon"), name: "pen" }),
					el("text", { key: "tag", role: ROLE("tag"), spans: [{ t: TAG }] }),
					el("text", { key: "title", role: ROLE("title"), spans: [{ t: title() }], lines: 1, truncate: "end" }),
					el("row", { key: "hints", role: ROLE("hints"), align: "center", children: hints }),
				],
			}),
			...body,
		],
	})];
}

export const frameRole = () => nativeRendering() ? COACH_PANEL_ROLE : FRAME_ROLE;

/** The coach panel; `state` must be reactive (a signal or a function of one). */
export function englishCoachPanel(ui: ExtensionUiHost, state: () => CoachPanelState, act: Act): UiNode {
	const maxLines = () => Math.max(1, Math.floor(ui.size().rows * PANEL_HEIGHT_RATIO));
	const closeKey = () => {
		const key = interruptKeys()[0];
		return key && (key === "escape" ? "esc" : formatKeyHint(key));
	};
	const closeHint = () => {
		const key = closeKey();
		return key ? [hint(key, "close", () => act({ kind: "close" }))] : [];
	};
	const hints = () => {
		const current = state();
		if (current.kind === "correction") return closeHint();
		return [hint(current.opener, current.opener === FIX_KEY ? "fix it" : "", () => act({ kind: "fix" })), ...closeHint()];
	};
	const countdown = () => {
		const current = state();
		return current.kind === "question" && el("text", {
			key: "countdown",
			role: ROLE("countdown"),
			spans: () => [{ t: `answer in ${current.seconds()} s` }],
			...click(act, { kind: "answer" }),
		});
	};
	/** A plain terminal's last line. The click that shows the answer at once is Tern's, so there it only counts. */
	const foot = () => {
		const current = state();
		if (current.kind === "correction") return closeHint()[0];
		const key = closeKey();
		const keys = [current.opener === FIX_KEY ? `${FIX_KEY} fix it` : FIX_COMMAND, ...(key ? [`${key} close`] : [])].join(" · ");
		return el("text", { key: "countdown", spans: () => [{ t: `${keys} · the answer shows in ${current.seconds()} s`, s: "dim" }] });
	};
	const body = el("col", {
		role: ROLE("body"),
		gap: () => nativeRendering() ? "md" : "none",
		children: () => {
			const current = state();
			if (current.kind === "question") {
				const { hint } = current.question;
				return [
					el("col", { key: "diff", role: ROLE("diff"), children: questionLine(current.question, act) }),
					hint && el("text", { key: "hint", role: ROLE("why"), wrap: "word", spans: [{ t: hint, ...(nativeRendering() ? {} : { s: "muted" }) }] }),
				];
			}
			const sentence = el("col", {
				key: "diff",
				role: ROLE("diff"),
				children: current.correction.lines.map((line, index) => correctionLine(line, `line:${index}`, current.open, act)),
			});
			// The dock grows upward, so a line above the sentence leaves the clicked fix under the pointer.
			// Below it, a second click on the same spot would land on "not a mistake".
			if (nativeRendering()) return [...reasonLines(current, act), sentence, answerRows(current),
				comesBack(current) && el("text", { key: "again", role: ROLE("note"), spans: [{ t: COMES_BACK }] }), scoreRow(current), suggestionRow(current, act)];
			const results = new Map(checkedResults(current).map(result => [result.fix, result]));
			const score = scoreOf(current);
			return [sentence, ...current.correction.fixes.map(fix => {
				const result = results.get(fix);
				return el("text", { spans: result ? resultSpans(result) : fixSpans(fix), wrap: "word" });
			}), comesBack(current) && el("text", { spans: [{ t: COMES_BACK, s: "muted" }], wrap: "word" }), score && el("text", { spans: [{ t: scoreText(score), s: "muted" }], wrap: "word" }), suggestionRow(current, act)];
		},
	});
	const scroll = scrollBox(body, maxLines, "english-coach-body");
	return el("col", {
		role: frameRole,
		children: () => coachFrame({ title: () => title(state()), hints, body: nativeRendering() ? [scroll, countdown] : [scroll], foot }),
	});
}
