import { nativeRendering, type UiNode } from "@oh-my-pi/pi-tui";
import { stripControl } from "@oh-my-pi/pi-tui/text/sanitize";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import type { Home, Page, PhrasesPage, QuestionPage, RulePage } from "./coach-dashboard";
import {
	type CoachCount, type CoachExample, type CoachHabitRow, type CoachPhrase, type CoachReviewNext, type CoachRuleDetail, type CoachSnapshot, type CoachWeek, coachPercent, ownUses, reviewSize,
} from "./coach-memory";
import { coachRule, coachRuleLabel, isScoredRule, type RecordedCoachRule, unclassified } from "./coach-rules";
import { correctedSpans, isRight, type Review, type ReviewedQuestion, reviewLength } from "./coach-review";
import type { CoachSlipResult } from "./english-coach-answer";
import type { CoachFix } from "./english-coach-diff";
import { KEEP_COMMAND } from "./english-coach-panel";
import { el } from "./panel-layout";
import { COACH_TEAL, COACH_WEIGHT, installSheet } from "./tern-theme";

export const COACH_ROLE = "omp-tools.coach";
const date = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", year: "numeric" });
const day = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });

export const RESET_WARNING = "This deletes your slips, examples, sentences for review, kept phrases, right uses and scores, “not a mistake” marks, current habit, and your choice to stay on it, for every pane. It does not change omp session files or provider records.";
export const UNCLASSIFIED = "These fixes did not match a known grammar rule. They count in your history but do not drive advice.";
const UNSCORED = "The coach sees where you slip, but cannot count the places that you get right.";
export const NO_WORDS = "No words kept for this fix.";
export const NO_HABIT = { title: "No habit yet", note: "The coach picks the slip that touches the most of your prompts." };
export const WRONG = "the coach was wrong";
export const SKIP = "skip to the next one";
export const exampleRows = 4;
export const phraseRows = 10;
export const PHRASES_NOTE = `Better ways to say things you already wrote. A phrase is yours once you use it ${ownUses} times in your own prompts.`;
export const PHRASE_COLUMNS = ["you wrote", "a teammate says", "in your prompts"] as const;

export function dayOf(at: number): string {
	return (new Date(at).getFullYear() === new Date().getFullYear() ? day : date).format(at);
}

export function scoreWords({ rule, score, staying }: NonNullable<CoachSnapshot["habit"]>): { big: string; beside?: string; notes: string[] } {
	if (score.kind === "unscored" || !isScoredRule(rule)) return { big: "No score for this habit", notes: [UNSCORED] };
	const changed = score.changedAt === undefined ? [] : [`The checking model changed on ${day.format(score.changedAt)}, so the score started again.`];
	if (score.kind === "counting") {
		const { chances } = score;
		const first = "Your first score shows after 10 places.";
		return {
			big: "Counting your prompts",
			beside: `${chances} ${chances === 1 ? "place" : "places"} seen that ${chances === 1 ? "needs" : "need"} ${coachRule(rule).needs}`,
			notes: changed.length > 0 ? [first, ...changed] : [`${first} Older prompts counted only mistakes, so there is no score for them.`],
		};
	}
	const week = score.weeks.at(-1)!;
	const percent = coachPercent(week);
	const notes = [
		staying ? "You stay on this habit, so the coach does not move on." : "At 90% for two weeks, the coach moves to the next habit.",
		...changed,
	];
	if (percent !== undefined) return { big: `${percent}%`, beside: `right ${week.right} of ${week.chances} times in your own prompts`, notes };
	if (week.chances === 0) return { big: "Nothing to count yet", beside: "this week", notes };
	return { big: `${week.right} of ${week.chances}`, beside: "times right in your own prompts", notes };
}

export function explainWords(rule: RecordedCoachRule, vietnamese: boolean): { lead: string; steps: readonly string[] } {
	if (rule === unclassified) return { lead: UNCLASSIFIED, steps: [] };
	const { explanation } = coachRule(rule);
	return { lead: vietnamese ? `${explanation.vietnamese} ${explanation.lead}` : explanation.lead, steps: explanation.steps };
}

function scoreText({ right, chances }: CoachCount): string {
	return `right ${right} of ${chances} ${chances === 1 ? "time" : "times"} this week`;
}

export function twoWeeksWords(rule: RecordedCoachRule, { habit, score }: CoachRuleDetail): string | undefined {
	if (score.kind === "unscored") return rule === unclassified ? undefined : UNSCORED;
	const { thisWeek, lastWeek } = score;
	if (thisWeek.chances === 0 && lastWeek.chances === 0 && !habit) return "The coach counts right uses only for the habit that you work on.";
	const now = thisWeek.chances > 0 ? scoreText(thisWeek) : "Nothing to count yet this week";
	return lastWeek.chances > 0 ? `${now} · ${lastWeek.right} of ${lastWeek.chances} last week` : now;
}

export const examplesTitle = ({ examples }: CoachRuleDetail) => examples.length > 0 ? "From your prompts" : "No slips of this kind recorded.";

export const stayLabel = ({ habit }: CoachRuleDetail) => habit?.staying ? "let the coach move on" : "stay on this habit";

export function weekWords(week: CoachWeek): { score: string; from: string } {
	const percent = coachPercent(week);
	return { score: percent !== undefined ? `${percent}%` : week.chances > 0 ? `${week.right}/${week.chances}` : "", from: day.format(week.from) };
}

export function slipRate({ affectedPrompts }: CoachHabitRow, { recentPrompts }: CoachSnapshot): string {
	if (recentPrompts === 0) return "";
	const rate = Math.round(100 * affectedPrompts / recentPrompts);
	return `${rate === 0 && affectedPrompts > 0 ? "<1" : rate} in 100`;
}

export function noHabits({ prompts }: CoachSnapshot): string {
	return prompts ? "No slips recorded." : "Check an English prompt to get started.";
}

export function dueWords({ due }: CoachSnapshot): { count: string; time: string } {
	return { count: `${due} ${due === 1 ? "sentence" : "sentences"} to review`, time: `${due > reviewSize ? `${reviewSize} at a time, ` : ""}${Math.ceil(Math.min(due, reviewSize) * 0.4)} min` };
}

export function phraseCount({ phrases: { kept, uses } }: CoachSnapshot): { kept: string; used: string } {
	return { kept: `${kept} ${kept === 1 ? "phrase" : "phrases"} kept`, used: `${uses || "none"} used in your own prompts this week` };
}

export function noPhrases(): string {
	return `No phrases kept yet. ${nativeRendering() ? "Pick + keep" : `Run ${KEEP_COMMAND}`} under a correction to start.`;
}

export function usedWords(uses: number): string {
	return uses === 0 ? "not yet" : `used ${uses}×`;
}

export function askWords({ kind, at }: ReviewedQuestion["question"]): string {
	return kind === "phrase" ? "Say this the way a teammate would. Use your phrase." : `You wrote this on ${day.format(at)}. Write it the right way.`;
}

const COUNTS = ["no", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];

function resultTitle(results: readonly CoachSlipResult[]): string {
	const count = (value: number) => COUNTS[value] ?? String(value);
	const right = results.filter(result => result.kind === "right").length;
	const rest = results.length - right;
	if (rest === 0) return right === 1 ? "Right" : right === 2 ? "Right, both" : `Right, all ${count(right)}`;
	const text = right === 0 ? `${count(rest)} to look at` : `${count(right)} right, ${count(rest)} to look at`;
	return text[0]!.toUpperCase() + text.slice(1);
}

function answerRow({ corrected, reason }: CoachFix): [TspSpan[], TspSpan[]][] {
	return reason ? [[[{ t: corrected, s: "ins" }], [{ t: reason }]]] : [];
}

function lookAtRow(result: CoachSlipResult): [TspSpan[], TspSpan[]][] {
	const { fix } = result;
	switch (result.kind) {
		case "right": return [];
		case "still": return [[[{ t: `you wrote “${fix.original}”`, s: "del" }], [{ t: fix.reason ?? fix.corrected }]]];
		case "different": return [[[{ t: `you wrote “${result.wrote}”` }], [{ t: fix.corrected, s: "ins" }, ...(fix.reason ? [{ t: `  ${fix.reason}` }] : [])]]];
	}
}

function answerWords(slips: readonly CoachFix[], results: readonly CoachSlipResult[]): [TspSpan[], TspSpan[]][] {
	const looks = results.flatMap(lookAtRow);
	return looks.length > 0 ? looks : slips.flatMap(answerRow);
}

export function answerTitle({ results }: ReviewedQuestion): string {
	return results ? resultTitle(results) : "The answer";
}

export function reviewScore({ done }: Review): string {
	return `${done.filter(isRight).length} of ${done.length} right`;
}

export function nextWords(next: CoachReviewNext): string {
	return next.kind === "left" ? "leaves review" : next.days === 0 ? "again today" : next.days === 1 ? "again tomorrow" : `again in ${next.days} days`;
}

export const REVIEW_NOTE = "Review answers do not change your score. Only your own prompts do.";

export function answerKeys({ waiting }: Review): { enter: string; escape: string } {
	return waiting.length > 0 ? { enter: "next", escape: STOP } : { enter: "finish", escape: "back" };
}

export const STOP = "stop, keep the rest for later";

export function clean(words: string): string {
	return stripControl(words).replace(/\s+/g, " ").trim();
}

/** A page's child; a falsy one draws nothing. */
type Part = UiNode | false | undefined | null | "";

const ROLE = (name: string) => `${COACH_ROLE}.${name}`;
const MISS = "color-mix(in oklch, var(--sf-c-del) 8%, transparent)";
const MISS_RING = "color-mix(in oklch, var(--sf-c-del) 28%, transparent)";
const HABIT = `.sf-row:is([data-role='${ROLE("habit")}'], [data-role='${ROLE("habit.sel")}'])`;
const PHRASE = `.sf-row:is([data-role='${ROLE("phrase")}'], [data-role='${ROLE("phrase.sel")}'])`;
const SHEET_CSS = `
.sf-col[data-role='${COACH_ROLE}'] { --coach: ${COACH_TEAL}; font-family: var(--sans); font-size: 13px; line-height: 18px; font-weight: ${COACH_WEIGHT}; }
[data-role='${COACH_ROLE}'] .sf-text { font: inherit; }
[data-role='${COACH_ROLE}'] .sf-t-strong { font-weight: 700; }
.sf-col[data-role='${ROLE("page")}'] { gap: 18px; }
.sf-overlay:has([data-role='${COACH_ROLE}']) .sf-ov-head { white-space: pre; }
.sf-overlay:has([data-role='${COACH_ROLE}']) .sf-ov-body { scroll-padding: var(--ov-y, 16px) 0 58px; }
.sf-row[data-role='${ROLE("now")}'] { gap: 12px 24px; }
.sf-col[data-role='${ROLE("score")}'] { gap: 8px; }
[data-role='${ROLE("now")}'] > .sf-col[data-role='${ROLE("score")}'] { flex: 1 1 240px; min-width: 0; }
[data-role='${ROLE("name")}'] .sf-t-accent { color: var(--coach); }
.sf-row[data-role='${ROLE("total")}'] { gap: 4px 10px; }
.sf-text[data-role='${ROLE("big")}'] { font: 700 30px/34px var(--sans); }
.sf-text[data-role='${ROLE("words")}'] { font: 700 20px/28px var(--sans); }
[data-role='${ROLE("beside")}'] { color: var(--t3); }
[data-role='${ROLE("note")}'] { color: var(--t4); }
.sf-row[data-role='${ROLE("weeks")}'] { flex: none; gap: 4px; }
.sf-col:is([data-role='${ROLE("week")}'], [data-role='${ROLE("week.now")}']) { width: 44px; gap: 5px; text-align: center; font-variant-numeric: tabular-nums; }
.sf-text[data-role='${ROLE("week.score")}'] { min-height: 18px; font-size: 12px; color: var(--t4); }
[data-role='${ROLE("week.now")}'] > .sf-text[data-role='${ROLE("week.score")}'] { color: var(--t1); }
[data-role='${ROLE("weeks")}'] .sf-chart { width: 22px; }
[data-role='${ROLE("weeks")}'] .sf-chart .bars { height: 54px; }
[data-role='${ROLE("weeks")}'] .sf-chart .b { width: 22px; max-width: none; border-radius: 4px 4px 0 0; background: color-mix(in oklch, var(--coach) 38%, transparent); }
[data-role='${ROLE("weeks")}'] [data-role='${ROLE("week.now")}'] .sf-chart .b { background: var(--coach); }
.sf-text[data-role='${ROLE("week.from")}'] { font-size: 11px; color: var(--t4); }
[data-role='${ROLE("habits.head")}'] { padding: 0 10px 6px; justify-content: space-between; color: var(--t4); }
${HABIT} { display: grid; grid-template-columns: clamp(100px, 30%, 200px) minmax(0, 1fr) max-content; column-gap: 10px; align-items: center; box-sizing: border-box; width: 100%; min-height: 30px; padding: 0 10px; border-radius: 7px; cursor: pointer; }
:is([data-role='${ROLE("habit")}'], [data-role='${ROLE("phrase")}']):hover { background: var(--l1); }
:is([data-role='${ROLE("habit.sel")}'], [data-role='${ROLE("phrase.sel")}']) { background: var(--l3); }
.sf-row[data-role='${ROLE("example")}'] { min-width: 0; gap: 10px; }
[data-role='${ROLE("example")}'] > .sf-text { min-width: 0; color: var(--t2); }
[data-role='${ROLE("example")}'] .sf-t-strike { color: var(--t4); text-decoration-color: var(--sf-c-del); }
[data-role='${ROLE("rate")}'] { grid-column: 3; color: var(--t2); font-variant-numeric: tabular-nums; }
.sf-col[data-role='${ROLE("todo")}'] { gap: 7px; padding: 0 10px; }
.sf-row:is([data-role='${ROLE("due")}'], [data-role='${ROLE("kept")}']) { gap: 2px 12px; cursor: pointer; }
:is([data-role='${ROLE("due")}'], [data-role='${ROLE("kept")}']) > .sf-text + .sf-text { color: var(--t4); }
:is([data-role='${ROLE("due")}'], [data-role='${ROLE("kept")}']):hover > .sf-text { color: var(--t1); }
:is(${PHRASE}, .sf-row[data-role='${ROLE("phrases.head")}']) { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr) clamp(96px, 18%, 120px); column-gap: 14px; align-items: baseline; box-sizing: border-box; width: 100%; padding: 6px 10px; }
.sf-row[data-role='${ROLE("phrases.head")}'] { padding-top: 0; padding-bottom: 4px; color: var(--t4); }
${PHRASE} { border-radius: 7px; cursor: pointer; }
${PHRASE} > .sf-text { min-width: 0; overflow-wrap: anywhere; }
${PHRASE} > .sf-text:first-child { color: var(--t4); }
:is(${PHRASE}, [data-role='${ROLE("phrases.head")}']) > .sf-text:last-child { text-align: right; font-variant-numeric: tabular-nums; }
${PHRASE} > .sf-text[data-role='${ROLE("unused")}'] { color: var(--t4); }
.sf-row[data-role='${ROLE("progress")}'] { gap: 5px; }
.sf-text[data-role^='${ROLE("progress")}.'] { flex: 1 1 0; height: 4px; overflow: hidden; border-radius: 2px; background: var(--l1); }
.sf-text[data-role='${ROLE("progress.done")}'] { background: var(--coach); }
.sf-text[data-role='${ROLE("progress.now")}'] { background: color-mix(in oklch, var(--coach) 50%, transparent); }
.sf-text[data-role='${ROLE("sentence")}'] { font-size: 16px; line-height: 26px; overflow-wrap: anywhere; }
[data-role='${ROLE("sentence")}'] :is(.sf-t-del, .sf-t-ins) { padding: 1px 4px; border-radius: 4px; }
[data-role='${ROLE("sentence")}'] .sf-t-del { text-decoration: line-through; background: color-mix(in oklch, var(--sf-c-del) 12%, transparent); }
[data-role='${ROLE("sentence")}'] .sf-t-ins { background: color-mix(in oklch, var(--sf-c-ins) 14%, transparent); }
[data-role='${ROLE("field")}'] .sf-editor.sf-editor { padding: 10px 13px; border-radius: 10px; font-family: var(--sans); font-size: 14px; line-height: 22px; font-weight: inherit; }
[data-role='${ROLE("field")}'] .sf-editor.sf-editor.focused { box-shadow: inset 0 0 0 1px var(--coach); }
.sf-col[data-role='${ROLE("answers")}'] { display: grid; grid-template-columns: auto minmax(50%, 1fr); gap: 3px 14px; }
[data-role='${ROLE("answers")}'] > .sf-text { min-width: 0; }
[data-role='${ROLE("answers")}'] > .sf-text:nth-child(even) { color: var(--t3); }
[data-role='${ROLE("answers")}'] .sf-t-del { text-decoration: none; }
.sf-text[data-role='${ROLE("result")}'] { font: 700 18px/24px var(--sans); }
.sf-row[data-role='${ROLE("reviewed")}'] { display: grid; grid-template-columns: 1em minmax(0, 1fr) max-content; column-gap: 6px; padding: 4px 0; }
[data-role='${ROLE("reviewed")}'] > .sf-text:last-child { color: var(--t4); }
.sf-text[data-role='${ROLE("prose")}'] { font-size: 13.5px; line-height: 1.6; color: var(--t1); }
.sf-col[data-role='${ROLE("explain")}'] { gap: 8px; }
.sf-col[data-role='${ROLE("steps")}'] { display: grid; grid-template-columns: max-content minmax(0, 1fr); gap: 6px 16px; }
:is(.sf-col[data-role='${ROLE("said")}'], .sf-row[data-role='${ROLE("count")}']) { padding-top: 18px; box-shadow: inset 0 1px 0 var(--l2); }
[data-role='${ROLE("said")}'] > .sf-text { padding-bottom: 5px; }
.sf-row:is([data-role='${ROLE("fix")}'], [data-role='${ROLE("fix.sel")}']) { min-height: 28px; margin: 0 -10px; padding: 0 10px; gap: 2px 14px; border-radius: 7px; }
[data-role='${ROLE("fix")}'] { cursor: pointer; }
[data-role='${ROLE("fix")}']:hover { background: var(--l1); }
[data-role='${ROLE("fix.sel")}'] { background: var(--l3); }
:is([data-role='${ROLE("fix")}'], [data-role='${ROLE("fix.sel")}']) > .sf-text:first-child { min-width: 0; }
[data-role^='${ROLE("fix")}'] :is(.sf-t-ins, .sf-t-del) { padding: 1px 4px; border-radius: 4px; }
[data-role^='${ROLE("fix")}'] .sf-t-ins { background: color-mix(in oklch, var(--sf-c-ins) 14%, transparent); }
[data-role^='${ROLE("fix")}'] .sf-t-del { text-decoration-color: currentColor; background: color-mix(in oklch, var(--sf-c-del) 12%, transparent); }
.sf-row[data-role='${ROLE("count")}'] { gap: 6px 10px; }
.sf-row[data-role='${ROLE("count")}'] > .sf-meter { --mt: var(--coach); flex: 0 1 240px; }
[data-role='${ROLE("warn")}'] { padding: 14px 16px; border-radius: 12px; background: ${MISS}; box-shadow: inset 0 0 0 1px ${MISS_RING}; }
[data-role='${ROLE("warn")}'] > .sf-icon { flex: none; width: 20px; height: 20px; color: var(--sf-c-del); }
.sf-row[data-role='${ROLE("foot")}'] { position: sticky; bottom: 0; z-index: 1; margin: 0 calc(-1 * var(--ov-x, 18px)) calc(-1 * var(--ov-end, 16px)); padding: 12px var(--ov-x, 18px) var(--ov-end, 16px); border-radius: 0 0 var(--ov-r, 16px) var(--ov-r, 16px); backdrop-filter: var(--ov-frost, blur(24px)); gap: 6px 16px; box-shadow: inset 0 1px 0 var(--l2); }
.sf-text[data-role^='${ROLE("hint")}'] { cursor: pointer; font-size: 12px; color: var(--t4); }
[data-role^='${ROLE("hint")}'] .sf-t-muted { color: var(--t2); }
[data-role^='${ROLE("hint")}']:hover { color: var(--t1); }
[data-role='${ROLE("hint.end")}'] { margin-left: auto; }`;
installSheet("omp-tools-coach", SHEET_CSS);

function text(spans: TspSpan[], role?: string, wrap = false): UiNode {
	return el("text", { ...(role ? { role } : {}), spans, ...(wrap ? { wrap: "word" as const } : {}) });
}

function line(spans: TspSpan[], role?: string): UiNode {
	return el("text", { ...(role ? { role } : {}), spans, lines: 1, truncate: "end" });
}

const KEY_NAMES: Record<string, string> = { escape: "esc", up: "↑", down: "↓" };
const keyName = (key: string) => KEY_NAMES[key] ?? key;

interface KeyWord {
	key: string;
	label: string;
}

function keyWord({ key, label }: KeyWord, role = "hint"): UiNode {
	return el("text", {
		key: `hint-${key}`,
		role: ROLE(role),
		spans: [{ t: keyName(key), s: "muted" }, ...(label ? [{ t: ` ${label}`, s: "dim" }] : [])],
		actions: { click: `key:${key}` },
	});
}

function shownAfter(moves: number) {
	return { reveal: { at: "nearest", n: moves } } as const;
}

function footer(leave: string, actions: readonly (KeyWord | readonly KeyWord[] | false | undefined)[] = []): UiNode {
	return el("row", { key: "foot", role: ROLE("foot"), align: "center", wrap: true, children: [
		...actions.filter(action => !!action).map(action =>
			"key" in action ? keyWord(action) : el("row", { gap: "none", children: action.map(each => keyWord(each)) })),
		keyWord({ key: "escape", label: leave }, "hint.end"),
	] });
}

function message(note: string | undefined): UiNode | undefined {
	return note ? text([{ t: note, s: "success" }]) : undefined;
}

function weekBar(week: CoachWeek, current: boolean): UiNode {
	const { score, from } = weekWords(week);
	const percent = coachPercent(week);
	return el("col", {
		key: `week-${week.from}`,
		role: ROLE(current ? "week.now" : "week"),
		align: "center",
		children: [
			text([{ t: score }], ROLE("week.score")),
			el("chart", { kind: "bars", min: 0, max: 1, series: [{ value: percent === undefined ? 0 : percent / 100 }] }),
			text([{ t: from }], ROLE("week.from")),
		],
	});
}

function habitNow({ habit }: CoachSnapshot): UiNode {
	if (!habit) {
		return el("col", { key: "now", role: ROLE("score"), children: [
			text([{ t: NO_HABIT.title }], ROLE("words")),
			text([{ t: NO_HABIT.note }], ROLE("note"), true),
		] });
	}
	const { score } = habit;
	const { big, beside, notes } = scoreWords(habit);
	return el("row", { key: "now", role: ROLE("now"), align: "end", wrap: true, children: [
		el("col", { role: ROLE("score"), children: [
			text([{ t: "Working on", s: "accent" }, { t: "  " }, { t: coachRuleLabel(habit.rule), s: "strong" }], ROLE("name")),
			el("row", { role: ROLE("total"), align: "baseline", wrap: true, children: [
				text([{ t: big }], ROLE(/^\d/.test(big) ? "big" : "words")),
				beside && text([{ t: beside }], ROLE("beside"), true),
			] }),
			...notes.map(note => text([{ t: note }], ROLE("note"), true)),
		] }),
		score.kind === "weeks" && el("row", { role: ROLE("weeks"), align: "end", children: score.weeks.map((week, index) => weekBar(week, index === score.weeks.length - 1)) }),
	] });
}

function habitRow(row: CoachHabitRow, index: number, { snapshot, selected }: Home, moves: number): UiNode {
	const { rule, example } = row;
	return el("row", {
		key: `habit-${rule}`,
		role: ROLE(index === selected ? "habit.sel" : "habit"),
		title: "Open this habit",
		...(index === selected ? shownAfter(moves) : {}),
		actions: { click: `rule:${index}` },
		children: [
			line([{ t: coachRuleLabel(rule) }]),
			el("row", { role: ROLE("example"), align: "baseline", children: example && [
				line([{ t: clean(example.before), s: "strike" }]),
				line([{ t: clean(example.after) }]),
			] }),
			text([{ t: slipRate(row, snapshot) }], ROLE("rate")),
		],
	});
}

function dueRow(snapshot: CoachSnapshot): UiNode {
	const { count, time } = dueWords(snapshot);
	return el("row", { key: "due", role: ROLE("due"), align: "baseline", title: "Start a review", actions: { click: "key:r" }, children: [text([{ t: count }]), text([{ t: time }])] });
}

function todoRows(snapshot: CoachSnapshot): UiNode {
	const { kept, used } = phraseCount(snapshot);
	return el("col", { key: "todo", role: ROLE("todo"), children: [
		snapshot.habits.length === 0 && text([{ t: noHabits(snapshot) }], ROLE("beside"), true),
		snapshot.due > 0 && dueRow(snapshot),
		snapshot.phrases.kept === 0 ? text([{ t: noPhrases() }], ROLE("beside"), true)
			: el("row", { key: "kept", role: ROLE("kept"), align: "baseline", wrap: true, title: "Open your phrases", actions: { click: "key:f" }, children: [text([{ t: kept }]), text([{ t: used }])] }),
	] });
}

function homePage(page: Home, moves: number): Part[] {
	const { habits, due, phrases } = page.snapshot;
	return [
		message(page.message),
		habitNow(page.snapshot),
		habits.length > 0 && el("col", { key: "habits", children: [
			el("row", { role: ROLE("habits.head"), children: [text([{ t: "Your habits" }]), text([{ t: "prompts with a slip" }])] }),
			...habits.map((row, index) => habitRow(row, index, page, moves)),
		] }),
		todoRows(page.snapshot),
		footer("close", [habits.length > 0 && { key: "enter", label: "open habit" }, due > 0 && { key: "r", label: "review" }, phrases.kept > 0 && { key: "f", label: "phrases" }]),
	];
}

function exampleSpans({ before, after }: NonNullable<CoachExample["words"]>): TspSpan[] {
	const [a, b] = [before, after].map(words => clean(words).split(" ").filter(Boolean)) as [string[], string[]];
	const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lengths[i]![j] = a[i] === b[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
		}
	}
	const spans: TspSpan[] = [];
	const push = (word: string, s?: "del" | "ins") => {
		const last = spans.at(-1);
		if (last && last.s === s) last.t += ` ${word}`;
		else if (!s) spans.push({ t: last ? ` ${word}` : word });
		else {
			if (last?.s) spans.push({ t: " " });
			else if (last) last.t += " ";
			spans.push({ t: word, s });
		}
	};
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			push(a[i++]!);
			j++;
		} else if (i < a.length && (j === b.length || lengths[i + 1]![j]! >= lengths[i]![j + 1]!)) push(a[i++]!, "del");
		else push(b[j++]!, "ins");
	}
	return spans;
}

/** omp 19.9.0 sends a numbered `reveal` to Tern only for a node it already drew, so the key is the row's place on screen. */
function exampleRow({ at, words }: CoachExample, row: number, index: number, selected: boolean, moves: number): UiNode {
	return el("row", {
		key: `fix-${row}`,
		role: ROLE(selected ? "fix.sel" : "fix"),
		align: "center",
		wrap: true,
		...(selected ? shownAfter(moves) : { actions: { click: `row:${index}` } }),
		children: [
			words ? text(exampleSpans(words), undefined, true) : text([{ t: NO_WORDS }], ROLE("note")),
			text([{ t: dayOf(at) }], ROLE("note")),
			selected && keyWord({ key: "x", label: WRONG }, "hint.end"),
		],
	});
}

function rulePage(page: RulePage, moves: number): Part[] {
	const { rule, detail, first, selected } = page;
	const { habit, score, examples } = detail;
	const { lead, steps } = explainWords(rule, page.vietnamese);
	const week = score.kind === "weeks" ? score.thisWeek : undefined;
	const count = twoWeeksWords(rule, detail);
	return [
		message(page.message),
		el("col", { key: "explain", role: ROLE("explain"), children: [
			text([{ t: lead }], undefined, true),
			steps.length > 0 && el("col", { role: ROLE("steps"), children: steps.flatMap((step, index) => [
				text([{ t: String(index + 1) }], ROLE("note")),
				text(step.split("**").map((t, part) => part % 2 ? { t, s: "strong" } : { t }), undefined, true),
			]) }),
		] }),
		el("col", { key: "said", role: ROLE("said"), children: [
			text([{ t: examplesTitle(detail) }], ROLE("note")),
			...examples.slice(first, first + exampleRows).map((example, row) => exampleRow(example, row, first + row, first + row === selected, moves)),
		] }),
		count && el("row", { key: "count", role: ROLE("count"), align: "center", wrap: true, children: [
			week && coachPercent(week) !== undefined && el("meter", { value: week.right / week.chances, style: "bar", size: "md" }),
			text([{ t: count }], ROLE("beside"), true),
		] }),
		footer("back", [
			examples.length > 1 && [{ key: "up", label: "" }, { key: "down", label: "sentence" }],
			rule !== unclassified && { key: "p", label: stayLabel(detail) },
			habit && { key: "s", label: SKIP },
		]),
	];
}

function phraseRow({ words, phrase, uses }: CoachPhrase, row: number, index: number, selected: boolean, moves: number): UiNode {
	return el("row", {
		key: `phrase-${row}`,
		role: ROLE(selected ? "phrase.sel" : "phrase"),
		...(selected ? shownAfter(moves) : {}),
		actions: { click: `row:${index}` },
		children: [
			text([{ t: clean(words) }], undefined, true),
			text([{ t: clean(phrase), s: "strong" }], undefined, true),
			uses === 0 ? text([{ t: usedWords(uses) }], ROLE("unused")) : text([{ t: usedWords(uses), s: "success" }]),
		],
	});
}

function phrasesPage({ phrases, first, selected, message: note }: PhrasesPage, moves: number): Part[] {
	return [
		message(note),
		text([{ t: phrases.length > 0 ? PHRASES_NOTE : noPhrases() }], ROLE("beside"), true),
		phrases.length > 0 && el("col", { key: "phrases", children: [
			el("row", { role: ROLE("phrases.head"), children: PHRASE_COLUMNS.map(name => text([{ t: name }])) }),
			...phrases.slice(first, first + phraseRows).map((phrase, row) => phraseRow(phrase, row, first + row, first + row === selected, moves)),
		] }),
		footer("back", [
			phrases.length > 1 && [{ key: "up", label: "" }, { key: "down", label: "select" }],
			phrases.length > 0 && { key: "x", label: "remove" },
		]),
	];
}

/** Tern 1.0.7 draws no box without content, so each bar holds a no-break space. */
function reviewSteps({ done, waiting }: Review, asking: boolean): UiNode {
	return el("row", { key: "steps", role: ROLE("progress"), children: [...done.map(({ question }) => question), ...waiting].map((question, index) =>
		el("text", { key: `step-${question.id}`, role: ROLE(index < done.length ? "progress.done" : asking && index === done.length ? "progress.now" : "progress.rest"), spans: [{ t: "\u00a0" }] })) });
}

function questionPage({ review, field }: QuestionPage): Part[] {
	const question = review.waiting[0]!;
	return [
		reviewSteps(review, true),
		text([{ t: askWords(question) }], ROLE("beside"), true),
		text([{ t: question.sentence }], ROLE("sentence"), true),
		el("col", { key: "field", role: ROLE("field"), children: field.node }),
		question.hint && text([{ t: question.hint }], ROLE("note"), true),
		footer(STOP, [{ key: "enter", label: "check" }, { key: "tab", label: "show answer" }]),
	];
}

function answerPage(review: Review): Part[] {
	const reviewed = review.done.at(-1)!;
	const notes = answerWords(reviewed.question.slips, reviewed.results ?? []);
	const keys = answerKeys(review);
	return [
		reviewSteps(review, false),
		text([{ t: answerTitle(reviewed) }], ROLE("beside")),
		text(correctedSpans(reviewed.question, true), ROLE("sentence"), true),
		notes.length > 0 && el("col", { key: "answers", role: ROLE("answers"), children: notes.flatMap(([words, why]) => [text(words, undefined, true), text(why, undefined, true)]) }),
		footer(keys.escape, [{ key: "enter", label: keys.enter }]),
	];
}

function reviewedPage(review: Review): Part[] {
	return [
		text([{ t: reviewScore(review) }], ROLE("result")),
		el("col", { key: "reviewed", children: review.done.map(item => el("row", {
			key: `reviewed-${item.question.id}`,
			role: ROLE("reviewed"),
			children: [
				text([isRight(item) ? { t: "✓", s: "success" } : { t: "!", s: "warning" }]),
				text(correctedSpans(item.question).map(({ t, s }) => s ? { t, s: "strong" } : { t }), undefined, true),
				text([{ t: nextWords(item.next) }]),
			],
		})) }),
		text([{ t: REVIEW_NOTE }], ROLE("note"), true),
		footer("close", [{ key: "enter", label: "back to the coach" }]),
	];
}

/** The popup's title for a page. */
export function coachHead(page: Page): TspSpan[] {
	switch (page.kind) {
		case "home": {
			const { habit, weekStart } = page.snapshot;
			const counting = !habit || (habit.score.kind === "counting" && habit.score.changedAt === undefined);
			return [{ t: "English coach" }, { t: counting ? "  first days" : `  week of ${day.format(weekStart)}`, s: "dim" }];
		}
		case "rule": {
			const { habit } = page.detail;
			const since = habit && `  working on this since ${dayOf(habit.since)}${habit.staying ? " · you stay on it" : ""}`;
			return [{ t: coachRuleLabel(page.rule) }, ...(since ? [{ t: since, s: "dim" }] : [])];
		}
		case "phrases": return [{ t: "Phrases" }, { t: `  ${page.phrases.length} kept`, s: "dim" }];
		case "question": return [{ t: "Review" }, { t: `  ${page.review.done.length + 1} of ${reviewLength(page.review)}`, s: "dim" }];
		case "answer": return [{ t: "Review" }, { t: `  ${page.review.done.length} of ${reviewLength(page.review)}`, s: "dim" }];
		case "reviewed": return [{ t: "Review" }, { t: "  done", s: "dim" }];
		case "reset": return [{ t: "Reset Coach memory" }];
		case "unavailable": return [{ t: "English coach" }];
	}
}

function pageKey(page: Page): string {
	switch (page.kind) {
		case "rule": return `rule-${page.rule}`;
		case "question": return `question-${page.review.waiting[0]!.id}`;
		case "answer": return `answer-${page.review.done.length}`;
		default: return page.kind;
	}
}

export function coachPage(page: Page, moves: number): UiNode {
	const nodes = (() => {
		switch (page.kind) {
			case "home": return homePage(page, moves);
			case "rule": return rulePage(page, moves);
			case "phrases": return phrasesPage(page, moves);
			case "question": return questionPage(page);
			case "answer": return answerPage(page.review);
			case "reviewed": return reviewedPage(page.review);
			case "reset": return [
				el("row", { key: "warn", role: ROLE("warn"), align: "start", gap: "md", children: [
					el("icon", { name: "warn" }),
					el("col", { grow: 1, gap: "xs", children: [
						text([{ t: "Delete Coach memory?", s: "strong" }]),
						text([{ t: RESET_WARNING }], ROLE("prose"), true),
					] }),
				] }),
				footer("keep Coach memory", [{ key: "y", label: "delete Coach memory" }]),
			];
			case "unavailable": return [
				el("row", { key: "warn", role: ROLE("warn"), align: "start", gap: "md", children: [
					el("icon", { name: "warn" }),
					el("col", { grow: 1, gap: "xs", children: [
						text([{ t: "Coach memory is unavailable.", s: "strong" }]),
						text([{ t: "The English coach can still show corrections. Close and reopen this view to try again." }], ROLE("prose"), true),
					] }),
				] }),
				footer("close"),
			];
		}
	})();
	return el("col", { key: pageKey(page), role: ROLE("page"), reveal: "start", children: nodes.filter((node): node is UiNode => !!node) });
}
