import { type ExtensionUiHost, formatKeyHint } from "@oh-my-pi/pi-coding-agent";
import { nativeRendering, type UiNode } from "@oh-my-pi/pi-tui";
import { type Block, defineRolePainter } from "@oh-my-pi/pi-tui/term/paint";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import type { TspPropNode, TspSpan } from "@oh-my-pi/pi-wire";
import type { CoachCorrection, CoachFix, CoachSegment } from "./english-coach-diff";
import { el, interruptKeys, scrollBox } from "./panel-layout";
import { COACH_PANEL_ROLE, installSheet } from "./tern-theme";

const PANEL_HEIGHT_RATIO = 0.4;

const ROLE = (name: string) => `${COACH_PANEL_ROLE}.${name}`;
const FRAME_ROLE = ROLE("frame");
const TAG = "coach";
/** The terminal's own cyan, the teal of a plain terminal. omp themes have no token for it. */
const CYAN_SLOT = 6;

// The frame is the Side question panel's: omp's own sheet draws the `omp.btw.aside` roles. Tern has no
// teal token, so a dark theme gives its own cyan, and a light one the darker teal of Tern's tab colors.
// The sentence is 16px on 27px lines beside a 13px terminal font on 18px rows, and scales with that font.
const TEXT = "font-family: var(--sans); font-size: var(--sf-fs); line-height: var(--sf-lh);";
const SMALL = "font-family: var(--sans); font-size: calc(var(--sf-fs) * 0.92); line-height: var(--sf-lh);";
const SHEET_CSS = `
[data-role='${COACH_PANEL_ROLE}'] > [data-role='omp.btw.aside'] { --coach: light-dark(var(--data-4), var(--ansi6)); border-left-color: var(--coach); margin-bottom: 16px; }
:is([data-role='${ROLE("tag")}'], [data-role='${ROLE("title")}']) { ${TEXT} }
[data-role='${ROLE("tag")}'] { flex: none; color: var(--coach); }
[data-role='${ROLE("title")}'] { min-width: 0; color: var(--t2); }
[data-role='omp.btw.aside.head'] > .sf-icon[data-role='${ROLE("icon")}'] { flex: none; height: var(--sf-lh); color: var(--coach); }
.sf-icon[data-role='${ROLE("icon")}'] .ico { width: 13px; height: 13px; }
[data-role='${ROLE("close")}'] { flex: none; margin-left: auto; cursor: pointer; ${SMALL} color: var(--t4); }
[data-role='${ROLE("close")}'] .sf-t-muted { color: var(--t2); }
[data-role='${ROLE("body")}'] { min-inline-size: 0; max-inline-size: 100%; white-space: pre-wrap; overflow-wrap: anywhere; }
[data-role='${ROLE("diff")}'] { font-family: var(--sans); font-size: calc(var(--sf-fs) * 1.23); line-height: calc(var(--sf-lh) * 1.5); }
[data-role='${ROLE("diff")}'] .sf-text { font: inherit; }
[data-role='${ROLE("diff")}'] :is(.sf-t-del, .sf-t-ins, .sf-t-success) { padding: 1px 4px; border-radius: 4px; }
[data-role='${ROLE("diff")}'] .sf-t-del { background: color-mix(in oklch, var(--sf-c-del) 12%, transparent); text-decoration-color: currentColor; }
[data-role='${ROLE("diff")}'] :is(.sf-t-ins, .sf-t-success) { color: var(--sf-c-ins); background: color-mix(in oklch, var(--sf-c-ins) 14%, transparent); }
[data-role^='${ROLE("change")}'] { cursor: pointer; }
:is([data-role='${ROLE("change")}']:hover, [data-role='${ROLE("change.open")}']) :is(.sf-t-ins, .sf-t-success, .sf-t-del:last-child) { box-shadow: 0 0 0 1.5px currentColor; }
[data-role='${ROLE("why")}'] { min-width: 0; ${TEXT} color: var(--t3); }
[data-role='${ROLE("reject")}'] { flex: none; cursor: pointer; ${SMALL} color: var(--t3); }
:is([data-role='${ROLE("close")}'], [data-role='${ROLE("reject")}']):hover { color: var(--t1); }
[data-role='${ROLE("card.fix")}'] { font-size: 14px; line-height: 20px; }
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

/** What Coach memory knows of a shown correction. An unrecorded one offers no "not a mistake", because no count holds its fixes. */
export type CoachRecord =
	| { kind: "recorded"; generation: string; ids: ReadonlyMap<CoachFix, number> }
	| { kind: "unrecorded" };

export interface CoachPanelState {
	correction: CoachCorrection;
	record: CoachRecord;
	/** The change whose reasons show above the sentence in Tern. */
	open?: number;
}

export type CoachPanelAction =
	| { kind: "close" }
	| { kind: "toggle"; change: number }
	| { kind: "reject"; fix: CoachFix };

type Act = (action: CoachPanelAction) => void;

function click(act: Act, action: CoachPanelAction) {
	return { actions: { click: action.kind }, onAction: () => act(action) };
}

/** One fix as a terminal line: original → corrected, then why. */
function fixSpans({ original, corrected, reason }: CoachFix): TspSpan[] {
	return [
		{ t: original, s: "muted" },
		{ t: " → ", s: "dim" },
		{ t: corrected, s: "strong" },
		...(reason ? [{ t: `  ${reason}`, s: "muted" }] : []),
	];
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
		for (const word of segment.text.match(/\S+\s*|\s+/g) ?? []) {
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
function reasonLines({ correction, record, open }: CoachPanelState, act: Act): UiNode[] {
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

function title(count: number): string {
	// The rewrite can hold a change that no reported fix explains.
	return count === 0 ? "Small fixes" : `${count} small ${count === 1 ? "fix" : "fixes"}`;
}

/** The coach panel; `state` must be reactive (a signal or a function of one). */
export function englishCoachPanel(ui: ExtensionUiHost, state: () => CoachPanelState, act: Act): UiNode {
	const maxLines = () => Math.max(1, Math.floor(ui.size().rows * PANEL_HEIGHT_RATIO));
	const heading = () => title(state().correction.fixes.length);
	const closeHint = () => {
		const key = interruptKeys()[0];
		return key && el("text", {
			key: "close",
			role: ROLE("close"),
			spans: [{ t: key === "escape" ? "esc" : formatKeyHint(key), s: "muted" }, { t: " close", s: "dim" }],
			...click(act, { kind: "close" }),
		});
	};
	const body = el("col", {
		role: ROLE("body"),
		gap: () => nativeRendering() ? "md" : "none",
		children: () => {
			const current = state();
			const sentence = el("col", {
				key: "diff",
				role: ROLE("diff"),
				children: current.correction.lines.map((line, index) => correctionLine(line, `line:${index}`, current.open, act)),
			});
			// The dock grows upward, so a line above the sentence leaves the clicked fix under the pointer.
			// Below it, a second click on the same spot would land on "not a mistake".
			if (nativeRendering()) return [...reasonLines(current, act), sentence];
			return [sentence, ...current.correction.fixes.map(fix => el("text", { spans: fixSpans(fix), wrap: "word" }))];
		},
	});
	const scroll = scrollBox(body, maxLines, "english-coach-body");
	return el("col", {
		role: () => nativeRendering() ? COACH_PANEL_ROLE : FRAME_ROLE,
		children: () => nativeRendering()
			? el("col", {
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
							el("text", { key: "title", role: ROLE("title"), spans: [{ t: heading() }], lines: 1, truncate: "end" }),
							closeHint(),
						],
					}),
					scroll,
				],
			})
			: [
				el("text", { key: "title", spans: () => [{ t: heading(), s: "muted" }], lines: 1, truncate: "end" }),
				scroll,
				el("col", { key: "foot", children: closeHint }),
			],
	});
}
