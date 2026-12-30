import type { ExtensionAPI, ExtensionContext, ExtensionOverlayHandle, ExtensionUiHost } from "@oh-my-pi/pi-coding-agent";
import { type KeyEvent, nativeRendering, type PasteEvent, type UiNode, signal } from "@oh-my-pi/pi-tui";
import { layoutText } from "@oh-my-pi/pi-tui/term/painters/editor";
import { truncate, visibleWidth, wrap } from "@oh-my-pi/pi-tui/text/width";
import { AskEditor } from "./ask-editor";
import {
	answerKeys, answerTitle, askWords, clean, COACH_ROLE, coachHead, coachPage, dayOf, dueWords, exampleRows, explainWords, nextWords, NO_EXAMPLES, NO_WORDS, noHabits,
	noPhrases, PHRASE_COLUMNS, phraseCount, phraseRows, PHRASES_NOTE, RESET_WARNING, REVIEW_NOTE, reviewScore, SKIP, scoreWords, slipRate, STOP, stayLabel, twoWeeksWords, usedWords,
	weekWords, WRONG,
} from "./coach-dashboard-view";
import { type CoachMemory, coachPercent, type CoachPhrase, type CoachRuleDetail, type CoachSnapshot, openCoachMemory } from "./coach-memory";
import { answerReview, correctedSpans, isRight, type Review, startReview } from "./coach-review";
import { type RecordedCoachRule, coachRuleLabel, unclassified } from "./coach-rules";
import { fixSpans, resultSpans } from "./english-coach-panel";
import { el, holdOverlay } from "./panel-layout";

type Tone = "accent" | "muted" | "success" | "warning";
interface Line {
	text: string;
	tone?: Tone;
}

export interface Home {
	kind: "home";
	snapshot: CoachSnapshot;
	selected: number;
	message?: string;
}

export interface RulePage {
	kind: "rule";
	rule: RecordedCoachRule;
	detail: CoachRuleDetail;
	/** Whether the user's language is Vietnamese, which has a line of its own. */
	vietnamese: boolean;
	/** The first example on screen, and the one that the keys act on. */
	first: number;
	selected: number;
	message?: string;
}

/** The kept phrases, a few at a time as the examples of a habit page. */
export interface PhrasesPage {
	kind: "phrases";
	generation: string;
	phrases: readonly CoachPhrase[];
	first: number;
	selected: number;
	message?: string;
}

/** The next question of a review, with the field for its answer. */
export interface QuestionPage {
	kind: "question";
	review: Review;
	field: AskEditor;
}

export type Page = Home | RulePage | PhrasesPage | QuestionPage
	/** What the last answer of a review was, before the next question. */
	| { kind: "answer"; review: Review }
	/** The end of a review. */
	| { kind: "reviewed"; review: Review }
	| { kind: "reset"; generation: string }
	| { kind: "unavailable" };

interface Body {
	lines: Line[];
	selectedLine?: number;
}

const upperFirst = (text: string) => text[0]!.toUpperCase() + text.slice(1);
const plain = (spans: readonly { t: string }[]) => spans.map(span => span.t).join("");

const unavailable: Page = { kind: "unavailable" };
/** The cells of a weekly bar in a plain terminal. */
const barCells = 20;

function homeBody({ snapshot, selected, message }: Home): Body {
	const { habit, habits } = snapshot;
	const lines: Line[] = [];
	if (message) lines.push({ text: message, tone: "success" });
	if (habit) {
		const { big, beside, notes } = scoreWords(habit);
		lines.push({ text: `Working on ${coachRuleLabel(habit.rule)}`, tone: "accent" }, { text: beside ? `${big}  ${beside}` : big });
		lines.push(...notes.map((text): Line => ({ text, tone: "muted" })));
		if (habit.score.kind === "weeks") {
			lines.push({ text: "" });
			for (const week of habit.score.weeks) {
				const { score, from } = weekWords(week);
				const percent = coachPercent(week);
				const filled = Math.round(barCells * (percent ?? 0) / 100);
				const bar = percent === undefined ? "" : `${"█".repeat(filled)}${"░".repeat(barCells - filled)}  `;
				lines.push({ text: `${from.padEnd(7)}${bar}${score}`, tone: week === habit.score.weeks.at(-1) ? "accent" : "muted" });
			}
		}
	} else {
		lines.push({ text: "No habit yet" }, { text: "The coach picks the slip that touches the most of your prompts.", tone: "muted" });
	}
	lines.push({ text: "" });
	let selectedLine: number | undefined;
	if (habits.length === 0) lines.push({ text: noHabits(snapshot), tone: "muted" });
	else lines.push({ text: "Your habits · prompts with a slip", tone: "muted" });
	for (const [index, row] of habits.entries()) {
		if (index === selected) selectedLine = lines.length;
		lines.push({ text: `${index === selected ? "› " : "  "}${coachRuleLabel(row.rule).padEnd(17)} ${slipRate(row, snapshot)}`, tone: index === selected ? "accent" : undefined });
		if (row.example) lines.push({ text: `  ${clean(row.example.before)} → ${clean(row.example.after)}`, tone: "muted" });
	}
	if (snapshot.due > 0) {
		const { count, time } = dueWords(snapshot);
		lines.push({ text: "" }, { text: `${count}  ${time}` });
	}
	const { kept, used } = phraseCount(snapshot);
	if (snapshot.due === 0) lines.push({ text: "" });
	lines.push(snapshot.phrases.kept > 0 ? { text: `${kept}  ${used}` } : { text: noPhrases(), tone: "muted" });
	return { lines, selectedLine };
}

function phrasesBody({ phrases, first, selected, message }: PhrasesPage): Body {
	const lines: Line[] = message ? [{ text: message, tone: "success" }] : [];
	if (phrases.length === 0) return { lines: [...lines, { text: noPhrases(), tone: "muted" }] };
	lines.push({ text: PHRASES_NOTE, tone: "muted" }, { text: "" }, { text: `${PHRASE_COLUMNS[0]} → ${PHRASE_COLUMNS[1]}  ${PHRASE_COLUMNS[2]}`, tone: "muted" });
	let selectedLine: number | undefined;
	for (const [row, { words, phrase, uses }] of phrases.slice(first, first + phraseRows).entries()) {
		const isSelected = first + row === selected;
		if (isSelected) selectedLine = lines.length;
		lines.push({ text: `${isSelected ? "› " : "  "}${clean(words)} → ${clean(phrase)}  ${usedWords(uses)}`, tone: isSelected ? "accent" : undefined });
	}
	return { lines, selectedLine };
}

function answerBody(review: Review): Body {
	const reviewed = review.done.at(-1)!;
	return { lines: [
		{ text: answerTitle(reviewed), tone: "muted" },
		{ text: "" }, { text: plain(correctedSpans(reviewed.question)), tone: "accent" }, { text: "" },
		...(reviewed.results?.map(resultSpans) ?? reviewed.question.slips.map(fixSpans)).map((spans): Line => ({ text: plain(spans) })),
	] };
}

function reviewedBody(review: Review): Body {
	return { lines: [
		{ text: reviewScore(review), tone: "accent" }, { text: "" },
		...review.done.map((item): Line => ({
			text: `${isRight(item) ? "✓" : "!"} ${plain(correctedSpans(item.question))}  ${nextWords(item.next)}`,
			tone: isRight(item) ? undefined : "warning",
		})),
		{ text: "" }, { text: REVIEW_NOTE, tone: "muted" },
	] };
}

function ruleBody({ rule, detail, vietnamese, first, selected, message }: RulePage): Body {
	const { lead, steps } = explainWords(rule, vietnamese);
	const { examples } = detail;
	const lines: Line[] = [];
	if (message) lines.push({ text: message, tone: "success" });
	lines.push({ text: lead }, ...steps.map((step, index): Line => ({ text: `${index + 1}  ${step.replaceAll("**", "")}` })), { text: "" });
	lines.push({ text: examples.length > 0 ? "From your prompts" : NO_EXAMPLES, tone: "muted" });
	let selectedLine: number | undefined;
	for (const [row, { words, at }] of examples.slice(first, first + exampleRows).entries()) {
		const isSelected = first + row === selected;
		if (isSelected) selectedLine = lines.length;
		const fix = words ? `${clean(words.before) || "(nothing)"} → ${clean(words.after) || "(nothing)"}` : NO_WORDS;
		lines.push({ text: `${isSelected ? "› " : "  "}${fix}  ${dayOf(at)}`, tone: isSelected ? "accent" : undefined });
	}
	lines.push({ text: "" });
	const score = twoWeeksWords(rule, detail);
	if (score) lines.push({ text: score }, { text: "" });
	if (examples.length > 0) lines.push({ text: `x  ${WRONG}`, tone: "muted" });
	if (rule !== unclassified) lines.push({ text: `p  ${stayLabel(detail)}`, tone: "muted" });
	if (detail.habit) lines.push({ text: `s  ${SKIP}`, tone: "muted" });
	return { lines, selectedLine };
}

function body(page: Page): Body {
	switch (page.kind) {
		case "home": return homeBody(page);
		case "rule": return ruleBody(page);
		case "phrases": return phrasesBody(page);
		case "question": {
			const question = page.review.questions[page.review.done.length]!;
			return { lines: [
				{ text: askWords(question), tone: "muted" },
				{ text: "" }, { text: question.sentence, tone: "accent" },
				...(question.hint ? [{ text: "" }, { text: question.hint, tone: "muted" } satisfies Line] : []),
				{ text: "" },
			] };
		}
		case "answer": return answerBody(page.review);
		case "reviewed": return reviewedBody(page.review);
		case "reset": return { lines: [
			{ text: "Delete Coach memory?", tone: "warning" }, { text: RESET_WARNING },
			{ text: "" }, { text: "Y  Delete Coach memory" }, { text: "Esc  Keep Coach memory" },
		] };
		case "unavailable": return { lines: [
			{ text: "Coach memory is unavailable.", tone: "warning" },
			{ text: "The English coach can still show corrections. Close and reopen this view to try again." },
		] };
	}
}

/** The keys of a page in a plain terminal, and the ones that a narrow terminal shows. */
function pageHints(page: Page): { full: string; short: string } {
	switch (page.kind) {
		case "home": {
			const { habits, due, phrases: { kept } } = page.snapshot;
			return {
				full: `${habits.length > 0 ? "Enter Open habit · ↑↓ Select · " : ""}${due > 0 ? "R Review · " : ""}${kept > 0 ? "F Phrases · " : ""}Esc Close`,
				short: `↑↓ · Enter · ${due > 0 ? "R · " : ""}${kept > 0 ? "F · " : ""}PgDn · Esc`,
			};
		}
		case "question": return { full: `Enter Check · Tab Show answer · Esc ${upperFirst(STOP)}`, short: "Enter · Tab · Esc" };
		case "answer": {
			const { enter, escape } = answerKeys(page.review);
			return { full: `Enter ${upperFirst(enter)} · Esc ${upperFirst(escape)}`, short: "Enter · Esc" };
		}
		case "reviewed": return { full: "Enter Back to the coach · Esc Close", short: "Enter · Esc" };
		case "reset": return { full: "Y Delete · Esc Keep", short: "Y Delete · Esc Keep" };
		case "unavailable": return { full: "Esc Close", short: "Esc" };
		case "rule": return { full: page.detail.examples.length > 1 ? "↑↓ Sentence · Esc Back" : "Esc Back", short: "Esc · ↑↓ · PgDn" };
		case "phrases": {
			const { length } = page.phrases;
			return { full: `${length > 1 ? "↑↓ Select · " : ""}${length > 0 ? "X Remove · " : ""}Esc Back`, short: length > 0 ? "Esc · ↑↓ · X" : "Esc" };
		}
	}
}

function visibleBody(body: Body, width: number, height: number, scroll: number, followSelection: boolean) {
	const rows: Line[] = [];
	let selected: { start: number; end: number } | undefined;
	for (const [index, line] of body.lines.entries()) {
		const start = rows.length;
		for (const text of line.text ? wrap(line.text, width) : [""]) rows.push({ text, tone: line.tone });
		if (body.selectedLine === index) selected = { start, end: rows.length };
	}
	const maxScroll = Math.max(0, rows.length - height);
	let offset = Math.min(scroll, maxScroll);
	if (followSelection && selected) {
		if (selected.start < offset) offset = selected.start;
		else if (selected.end > offset + height) offset = Math.min(selected.start, selected.end - height);
	}
	return { rows: rows.slice(offset, offset + height), offset, maxScroll };
}

function dashboard(ui: ExtensionUiHost, initial: Page, done: () => void, memory: CoachMemory | undefined, vietnamese: boolean) {
	const view = signal({ page: initial, scroll: 0, followSelection: false });
	let visible = { offset: 0, maxScroll: 0, height: 1 };
	/** How often the selection moved. */
	let moves = 0;
	/** The rows of the field for an answer at most. */
	const fieldRows = () => Math.max(1, Math.min(5, Math.floor(ui.size().rows / 4)));
	const show = (next: ReturnType<typeof view.peek>) => {
		const { page } = view.peek();
		view.set(next);
		if (page.kind === "question") page.field.close();
	};
	const go = (page: Page) => show({ page, scroll: 0, followSelection: false });
	function home(message?: string, activeRule?: RecordedCoachRule): void {
		if (!memory) return go(unavailable);
		const snapshot = memory.snapshot();
		const selected = Math.max(0, snapshot.habits.findIndex(row => row.rule === activeRule));
		show({ page: { kind: "home", snapshot, selected, message }, scroll: 0, followSelection: activeRule !== undefined });
	}
	function rulePage(rule: RecordedCoachRule, message?: string, at = { first: 0, selected: 0 }): void {
		if (!memory) return;
		const detail = memory.ruleDetail(rule);
		// A fix that was marked leaves the list shorter.
		const first = Math.max(0, Math.min(at.first, detail.examples.length - exampleRows));
		const selected = Math.max(0, Math.min(at.selected, detail.examples.length - 1));
		go({ kind: "rule", rule, detail, vietnamese, first, selected, message });
	}
	function phrasesPage(message?: string, at = { first: 0, selected: 0 }): void {
		if (!memory) return;
		const { generation, phrases } = memory.phrases();
		// A phrase that was removed leaves the list shorter.
		const first = Math.max(0, Math.min(at.first, phrases.length - phraseRows));
		const selected = Math.max(0, Math.min(at.selected, phrases.length - 1));
		go({ kind: "phrases", generation, phrases, first, selected, message });
	}
	/** Names the habit when it is no longer `rule`. */
	function workingOn(rule: RecordedCoachRule): string {
		const habit = memory?.currentHabit();
		return habit && habit !== rule ? ` You work on “${coachRuleLabel(habit)}” now.` : "";
	}
	/** Selects an example of a habit page or a phrase. The first row on screen moves only when the selected one would leave it. */
	function selectRow(page: RulePage | PhrasesPage, index: number): void {
		const [count, rows] = page.kind === "rule" ? [page.detail.examples.length, exampleRows] : [page.phrases.length, phraseRows];
		const selected = Math.max(0, Math.min(count - 1, index));
		const first = Math.min(selected, Math.max(page.first, selected - rows + 1));
		moves++;
		view.set({ page: { ...page, first, selected }, scroll: visible.offset, followSelection: true });
	}
	/** Goes on with a review: to its next question, or to its end. */
	function goOn(review: Review): void {
		go(review.done.length < review.questions.length
			? { kind: "question", review, field: new AskEditor("", [], fieldRows, () => {}) }
			: { kind: "reviewed", review });
	}
	function generationOf(page: Page): string | undefined {
		switch (page.kind) {
			case "home": return page.snapshot.generation;
			case "rule": return page.detail.generation;
			case "question":
			case "answer":
			case "reviewed": return page.review.generation;
			case "phrases":
			case "reset": return page.generation;
			case "unavailable": return undefined;
		}
	}
	function refreshGeneration(): boolean {
		const generation = generationOf(view.peek().page);
		if (memory && generation && memory.beginCheck() !== generation) {
			home("Coach memory was reset in another pane.");
			return true;
		}
		return false;
	}
	function onKey(input: KeyEvent): boolean {
		if (input.kind === "release") return true;
		const key = input.id;
		const { page } = view.peek();
		if (page.kind === "question" && !["enter", "tab", "escape", "pageUp", "pageDown"].includes(key)) return page.field.key(input);
		if (input.afterPaste) return true;
		if (key === "escape" && !["rule", "phrases", "question", "answer"].includes(page.kind)) {
			done();
			return true;
		}
		if (!memory) return true;
		try {
			if (refreshGeneration()) return true;
			if (key === "pageUp" || key === "pageDown" || (!["home", "rule", "phrases"].includes(page.kind) && (key === "up" || key === "down"))) {
				const step = key === "up" || key === "down" ? 1 : Math.max(1, visible.height - 1);
				const scroll = visible.offset + (key === "up" || key === "pageUp" ? -step : step);
				view.set({ page, scroll: Math.max(0, Math.min(visible.maxScroll, scroll)), followSelection: false });
				return true;
			}
			switch (page.kind) {
				case "home": {
					const { habits } = page.snapshot;
					const row = habits[page.selected];
					if (key === "up" || key === "down") {
						const selected = Math.max(0, Math.min(habits.length - 1, page.selected + (key === "up" ? -1 : 1)));
						moves++;
						view.set({ page: { ...page, selected }, scroll: visible.offset, followSelection: true });
					} else if (key === "enter" && row) rulePage(row.rule);
					else if (key === "r") {
						const review = startReview(memory);
						if (review) goOn(review);
						else home();
					} else if (key === "f" && page.snapshot.phrases.kept > 0) phrasesPage();
					break;
				}
				case "rule": {
					const { rule, detail, selected } = page;
					const example = detail.examples[selected];
					if (key === "escape") home(undefined, rule);
					else if (key === "up" || key === "down") selectRow(page, selected + (key === "up" ? -1 : 1));
					else if (input.kind !== "press") break;
					else if (key === "p" && rule !== unclassified) {
						const staying = detail.habit?.staying === true;
						const saved = memory.stayOnHabit(staying ? undefined : rule, detail.generation);
						rulePage(rule, !saved ? "Coach memory changed."
							: staying ? `The coach moves on by itself again.${workingOn(rule)}`
							: "You stay on this habit until you press p again or skip.", page);
					} else if (key === "s" && rule !== unclassified && detail.habit) {
						const skipped = memory.skipHabit(rule, detail.generation);
						const habit = memory.currentHabit();
						if (skipped && habit && habit !== rule) rulePage(habit, "You work on this habit now.");
						else rulePage(rule, skipped ? "No other habit had a slip in the last 14 days, so you keep this one." : "Coach memory changed.", page);
					} else if (key === "x" && example) {
						const marked = memory.markNotMistake(example.id, detail.generation);
						rulePage(rule, marked ? "Removed this fix from your counts." : "This fix is no longer in your counts.", page);
					}
					break;
				}
				case "phrases": {
					const phrase = page.phrases[page.selected];
					if (key === "escape") home();
					else if (key === "up" || key === "down") selectRow(page, page.selected + (key === "up" ? -1 : 1));
					else if (key === "x" && input.kind === "press" && phrase) {
						memory.removePhrase(phrase.id, page.generation);
						phrasesPage(`Removed “${clean(phrase.phrase)}”.`, page);
					}
					break;
				}
				case "question": {
					const text = page.field.line.peek().text;
					if (key === "escape") home();
					else if (input.kind === "press" && (key === "tab" || (key === "enter" && text.trim()))) {
						const review = answerReview(memory, page.review, key === "tab" ? undefined : text);
						if (review) go({ kind: "answer", review });
						else home("Coach memory was reset in another pane.");
					}
					break;
				}
				case "answer":
					if (key === "escape") home();
					else if (key === "enter" && input.kind === "press") goOn(page.review);
					break;
				case "reviewed":
					if (key === "enter" && input.kind === "press") home();
					break;
				case "reset":
					if (key === "y" && input.kind === "press") {
						const reset = memory.reset(page.generation);
						home(reset ? "Coach memory reset." : "Coach memory was reset in another pane.");
					}
					break;
				case "unavailable": break;
			}
		} catch {
			go(unavailable);
		}
		return true;
	}
	// A key a click stands for: a word or button sends `key:<id>`, so a click does what its key does.
	const press = (id: string) => onKey({ id, kind: "press", raw: "" } as KeyEvent);
	const onAction = (act: string): void => {
		if (act.startsWith("key:")) press(act.slice(4));
		else if (act.startsWith("rule:")) {
			const { page } = view.peek();
			if (page.kind !== "home") return;
			const selected = Number(act.slice(5));
			view.set({ page: { ...page, selected }, scroll: 0, followSelection: false });
			press("enter");
		} else if (act.startsWith("row:")) {
			const { page } = view.peek();
			if (page.kind === "rule" || page.kind === "phrases") selectRow(page, Number(act.slice(4)));
		}
	};
	const onPaste = (paste: PasteEvent): boolean => {
		const { page } = view.peek();
		if (page.kind === "question") page.field.paste(paste.text.replace(/\s*[\r\n]\s*/g, " "));
		return true;
	};
	const tern = nativeRendering() ? el("col", { role: COACH_ROLE, onKey, onPaste, onAction, children: () => coachPage(view().page, moves) }) : undefined;
	// omp sets `ownsKeys` on the view it shows, which keeps Tern from focusing a field in it: each letter then waits for
	// omp. omp reads it for every frame.
	if (tern) Object.defineProperty(tern, "ownsKeys", { get: () => view.peek().page.kind !== "question", set() {} });
	const node = tern
		? el("overlay", {
			anchor: "center",
			size: "lg",
			modal: true,
			head: () => coachHead(view().page),
			children: tern,
		})
		: el("col", {
			role: "omp-tools.coach-dashboard",
			onKey,
			onPaste,
			children: () => {
				const { page, scroll, followSelection } = view();
				const size = ui.size();
				const indent = size.columns >= 30 ? "  " : "";
				const width = Math.max(1, Math.min(78, size.columns - indent.length * 2));
				const field = page.kind === "question" ? page.field : undefined;
				const typed = field ? Math.min(fieldRows(), layoutText(field.line().text, Math.max(1, width - 2)).length) : 0;
				const height = Math.max(1, size.rows - (size.rows >= 3 ? 2 : 1) - typed);
				const { rows, offset, maxScroll } = visibleBody(body(page), width, height, scroll, followSelection);
				visible = { offset, maxScroll, height };
				const hints = pageHints(page);
				const full = maxScroll ? `${hints.full} · PgUp/PgDn Scroll` : hints.full;
				const footer = visibleWidth(full) > width ? hints.short : full;
				const toNode = ({ text, tone }: Line): UiNode => el("text", {
					lines: 1, truncate: "end",
					spans: [{ t: indent + (text ? truncate(text, width) : " "), s: tone }],
				});
				return [
					size.rows >= 3 && toNode({ text: coachHead(page).map(span => span.t).join(""), tone: "accent" }),
					...rows.map(toNode),
					field && el("row", { key: "field", children: [
						el("text", { spans: [{ t: `${indent}› `, s: "accent" }] }),
						el("col", { grow: 1, children: field.node }),
					] }),
					size.rows >= 2 && toNode({ text: footer, tone: "muted" }),
				];
			},
		});
	return { node, refresh() {
		try {
			refreshGeneration();
		} catch {
			go(unavailable);
		}
	} };
}

/** What `/english-coach fix` and `/english-coach keep` do with the panel. */
type PanelCommands = Record<"fix" | "keep", (ctx: ExtensionContext) => void>;

/**
 * Registers `/english-coach`. `panel` runs the arguments that act on the panel, and `reset` opens the page that
 * confirms a reset. `language` is the user's own, as configured.
 */
export function registerCoachDashboard(pi: ExtensionAPI, panel: PanelCommands, language: () => string): void {
	pi.registerCommand("english-coach", {
		description: "See your habit and its score, fix the sentence on the panel with `fix`, keep its phrase with `keep`, or delete Coach memory with `reset`",
		async handler(args, ctx) {
			if (!ctx.hasUI || ctx.mode !== "tui") return;
			const action = args.trim();
			if (action === "fix" || action === "keep") return panel[action](ctx);
			let memory: CoachMemory | undefined;
			let refresh: ReturnType<typeof setInterval> | undefined;
			let overlay: ExtensionOverlayHandle | undefined;
			let initial: Page = unavailable;
			let release: (() => void) | undefined;
			try {
				try {
					memory = openCoachMemory();
					memory.settleHabit();
					initial = action === "reset"
						? { kind: "reset", generation: memory.beginCheck() }
						: { kind: "home", snapshot: memory.snapshot(), selected: 0 };
				} catch {
				}
				// Tern shows the dashboard as a popup over the session; a plain terminal gives it the screen.
				release = holdOverlay();
				await ctx.ui.custom<void>((ui, _theme, _keys, done) => {
					const view = dashboard(ui, initial, done, memory, /^(?:vietnamese|tiếng việt)$/iu.test(language()));
					refresh = setInterval(() => {
						if (overlay?.closed) done();
						else view.refresh();
					}, 1000).unref();
					return view.node;
				}, { overlay: true, fullscreen: !nativeRendering(), onHandle: handle => { overlay = handle; } });
			} finally {
				release?.();
				if (refresh !== undefined) clearInterval(refresh);
				memory?.close();
			}
		},
	});
}
