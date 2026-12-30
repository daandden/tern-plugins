import type { UiNode } from "@oh-my-pi/pi-tui";
import { stripControl } from "@oh-my-pi/pi-tui/text/sanitize";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import type { Home, Page, RulePage } from "./coach-dashboard";
import { type CoachHabitRow, type CoachScore, type CoachSnapshot, type CoachWeek, coachPercent } from "./coach-memory";
import { type CoachRuleId, coachRule, coachRuleLabel, isScoredRule, unclassified } from "./coach-rules";
import { el } from "./panel-layout";
import { COACH_TEAL, installSheet } from "./tern-theme";

export const COACH_ROLE = "omp-tools.coach";
export const date = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric", year: "numeric" });
const day = new Intl.DateTimeFormat("en-GB", { month: "short", day: "numeric" });

export const RESET_WARNING = "This deletes your slips, examples, right uses and scores, “not a mistake” marks, current habit, pinned focus and question results in every pane. It does not change omp session files or provider records.";
export const UNCLASSIFIED = "These fixes did not match a known grammar rule. They count in your history but do not drive advice.";

/** The current habit's score as words: the largest text, what stands beside it, and the notes below. */
export function scoreWords(rule: CoachRuleId, score: CoachScore): { big: string; beside?: string; notes: string[] } {
	if (score.kind === "unscored" || !isScoredRule(rule)) {
		return { big: "No score for this habit", notes: ["The coach sees where you slip, but cannot count the places that you get right."] };
	}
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
	if (percent !== undefined) return { big: `${percent}%`, beside: `right ${week.right} of ${week.chances} times in your own prompts`, notes: changed };
	if (week.chances === 0) return { big: "Nothing to count yet", beside: "this week", notes: changed };
	return { big: `${week.right} of ${week.chances}`, beside: "times right in your own prompts", notes: changed };
}

/** A week beside the score: its percentage, or its two numbers when they are too few for one. */
export function weekWords(week: CoachWeek): { score: string; from: string } {
	const percent = coachPercent(week);
	return { score: percent !== undefined ? `${percent}%` : week.chances > 0 ? `${week.right}/${week.chances}` : "", from: day.format(week.from) };
}

/** How many checked prompts of the last 14 days have a slip of the rule. */
export function slipRate({ affectedPrompts }: CoachHabitRow, { recentPrompts }: CoachSnapshot): string {
	if (recentPrompts === 0) return "";
	const rate = Math.round(100 * affectedPrompts / recentPrompts);
	return `${rate === 0 && affectedPrompts > 0 ? "<1" : rate} in 100`;
}

export function noHabits({ prompts }: CoachSnapshot): string {
	return prompts ? "No slips recorded." : "Check an English prompt to get started.";
}

/** Recorded words on one line. */
export function clean(words: string): string {
	return stripControl(words).replace(/\s+/g, " ").trim();
}

/** A page's child; a falsy one draws nothing. */
type Part = UiNode | false | undefined | null | "";

const ROLE = (name: string) => `${COACH_ROLE}.${name}`;
const MISS = "color-mix(in oklch, var(--sf-c-del) 8%, transparent)";
const MISS_RING = "color-mix(in oklch, var(--sf-c-del) 28%, transparent)";
const HABIT = `.sf-row:is([data-role='${ROLE("habit")}'], [data-role='${ROLE("habit.sel")}'])`;
const SHEET_CSS = `
.sf-col[data-role='${COACH_ROLE}'] { --coach: ${COACH_TEAL}; gap: 18px; font: 13px/18px var(--sans); }
[data-role='${COACH_ROLE}'] .sf-text { font: inherit; }
.sf-text[data-role='${ROLE("message")}'] { font: 13px/18px var(--sans); }
.sf-row[data-role='${ROLE("now")}'] { gap: 12px 24px; }
.sf-col[data-role='${ROLE("score")}'] { flex: 1 1 240px; min-width: 0; gap: 8px; }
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
[data-role='${ROLE("habit")}']:hover { background: var(--l1); }
[data-role='${ROLE("habit.sel")}'] { background: var(--l2); }
.sf-row[data-role='${ROLE("example")}'] { min-width: 0; gap: 10px; }
[data-role='${ROLE("example")}'] > .sf-text { min-width: 0; color: var(--t2); }
[data-role='${ROLE("example")}'] .sf-t-strike { color: var(--t4); text-decoration-color: var(--sf-c-del); }
[data-role='${ROLE("rate")}'] { color: var(--t2); font-variant-numeric: tabular-nums; }
.sf-text[data-role='${ROLE("prose")}'] { font: 13.5px/1.6 var(--sans); color: var(--t1); }
[data-role='${ROLE("diff")}'] { gap: 10px; font: 15px/1.6 var(--sans); }
[data-role='${ROLE("diff")}'] .sf-t-del { text-decoration: line-through; background: color-mix(in oklch, var(--sf-c-del) 14%, transparent); padding: 1px 3px; border-radius: 4px; }
[data-role='${ROLE("diff")}'] .sf-t-ins { font-weight: 600; background: color-mix(in oklch, var(--sf-c-ins) 16%, transparent); padding: 1px 3px; border-radius: 4px; }
.sf-text[data-role='${ROLE("diff.label")}'] { flex: 0 0 7ch; font: 11px/24px var(--sans); text-transform: uppercase; letter-spacing: 0.04em; }
[data-role='${ROLE("warn")}'] { padding: 14px 16px; border-radius: 12px; background: ${MISS}; box-shadow: inset 0 0 0 1px ${MISS_RING}; }
[data-role='${ROLE("warn")}'] > .sf-icon { flex: none; width: 20px; height: 20px; color: var(--sf-c-del); }
.sf-row[data-role='${ROLE("foot")}'] { padding-top: 12px; gap: 6px 16px; box-shadow: inset 0 1px 0 var(--l2); }
.sf-text[data-role^='${ROLE("hint")}'] { cursor: pointer; font-size: 12px; color: var(--t4); }
[data-role^='${ROLE("hint")}'] .sf-t-muted { color: var(--t2); }
[data-role^='${ROLE("hint")}']:hover { color: var(--t1); }
[data-role='${ROLE("hint.end")}'] { margin-left: auto; }`;
installSheet("omp-tools-coach", SHEET_CSS);

function text(spans: TspSpan[], role?: string, wrap = false): UiNode {
	return el("text", { ...(role ? { role } : {}), spans, ...(wrap ? { wrap: "word" as const } : {}) });
}

/** One line of text that ends in an ellipsis where it does not fit. */
function line(spans: TspSpan[], role?: string): UiNode {
	return el("text", { ...(role ? { role } : {}), spans, lines: 1, truncate: "end" });
}

/** A button that does what its key does: the root turns `key:<id>` back into that key. */
function button(label: string, key: string, options: { variant?: "danger"; icon?: string; disabled?: boolean; keys?: string[] } = {}): UiNode {
	return el("button", {
		key: `button-${key}`,
		text: label,
		keys: options.keys ?? [key === "escape" ? "esc" : key],
		size: "sm",
		actions: { click: `key:${key}` },
		...(options.variant ? { variant: options.variant } : {}),
		...(options.icon ? { icon: options.icon } : {}),
		...(options.disabled ? { disabled: true } : {}),
	});
}

interface KeyWord {
	key: string;
	label: string;
}

/** The page's actions as small muted words that work by key and by click, Esc at the right end. */
function footer(leave: string, actions: readonly (KeyWord | false | undefined)[] = []): UiNode {
	const word = ({ key, label }: KeyWord, role: string) => el("text", {
		key: `hint-${key}`,
		role: ROLE(role),
		spans: [{ t: key === "escape" ? "esc" : key, s: "muted" }, { t: ` ${label}`, s: "dim" }],
		actions: { click: `key:${key}` },
	});
	return el("row", { key: "foot", role: ROLE("foot"), align: "center", wrap: true, children: [
		...actions.filter(action => !!action).map(action => word(action, "hint")),
		word({ key: "escape", label: leave }, "hint.end"),
	] });
}

function message(note: string | undefined): UiNode | undefined {
	return note ? text([{ t: note, s: "success" }], ROLE("message")) : undefined;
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
			text([{ t: "No habit yet" }], ROLE("words")),
			text([{ t: "The coach picks the slip that touches the most of your prompts." }], ROLE("note"), true),
		] });
	}
	const { score } = habit;
	const { big, beside, notes } = scoreWords(habit.rule, score);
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

function habitRow(row: CoachHabitRow, index: number, { snapshot, selected }: Home): UiNode {
	const { rule, example } = row;
	return el("row", {
		key: `habit-${rule}`,
		role: ROLE(index === selected ? "habit.sel" : "habit"),
		title: "Open this habit",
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

function homePage(page: Home): Part[] {
	const { habits } = page.snapshot;
	return [
		message(page.message),
		habitNow(page.snapshot),
		habits.length === 0 ? text([{ t: noHabits(page.snapshot) }], ROLE("beside")) : el("col", { key: "habits", children: [
			el("row", { role: ROLE("habits.head"), children: [text([{ t: "Your habits" }]), text([{ t: "prompts with a slip" }])] }),
			...habits.map((row, index) => habitRow(row, index, page)),
		] }),
		footer("close", [habits.length > 0 && { key: "enter", label: "open habit" }]),
	];
}

function tokens(words: string): string[] {
	return words.match(/\S+|\s+/g) ?? [];
}

/** A word diff of an example: what `before` lost and what `after` gained. */
export function exampleDiff(before: string, after: string): { before: TspSpan[]; after: TspSpan[] } {
	const a = tokens(before);
	const b = tokens(after);
	const lengths = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
	for (let i = a.length - 1; i >= 0; i--) {
		for (let j = b.length - 1; j >= 0; j--) {
			lengths[i]![j] = a[i] === b[j] ? lengths[i + 1]![j + 1]! + 1 : Math.max(lengths[i + 1]![j]!, lengths[i]![j + 1]!);
		}
	}
	const out = { before: [] as TspSpan[], after: [] as TspSpan[] };
	const push = (list: TspSpan[], t: string, s?: string) => {
		const last = list.at(-1);
		if (last && last.s === s) last.t += t;
		else list.push(s ? { t, s } : { t });
	};
	let i = 0;
	let j = 0;
	while (i < a.length || j < b.length) {
		if (i < a.length && j < b.length && a[i] === b[j]) {
			push(out.before, a[i]!);
			push(out.after, b[j]!);
			i++;
			j++;
		} else if (j < b.length && (i === a.length || lengths[i]![j + 1]! >= lengths[i + 1]![j]!)) {
			push(out.after, b[j]!, /^\s+$/.test(b[j]!) ? undefined : "ins");
			j++;
		} else {
			push(out.before, a[i]!, /^\s+$/.test(a[i]!) ? undefined : "del");
			i++;
		}
	}
	return out;
}

function rulePage(page: RulePage): Part[] {
	const { rule, detail } = page;
	const { example } = detail;
	const exampleBody: UiNode[] = [];
	if (example) {
		exampleBody.push(el("badge", { text: date.format(example.at) }));
		if (example.words) {
			const diff = exampleDiff(clean(example.words.before) || "(nothing)", clean(example.words.after) || "(nothing)");
			exampleBody.push(el("col", { role: ROLE("diff"), children: [
				el("row", { align: "baseline", gap: "sm", children: [text([{ t: "before", s: "dim" }], ROLE("diff.label")), text(diff.before, undefined, true)] }),
				el("row", { align: "baseline", gap: "sm", children: [text([{ t: "after", s: "dim" }], ROLE("diff.label")), text(diff.after, undefined, true)] }),
			] }));
		} else {
			exampleBody.push(text([{ t: "No words kept for this fix.", s: "muted" }]));
		}
		if (detail.canGoOlder || detail.canGoNewer) {
			exampleBody.push(el("row", { gap: "sm", children: [
				button("Older", "left", { icon: "arrow-left", keys: ["←"], disabled: !detail.canGoOlder }),
				button("Newer", "right", { icon: "arrow-right", keys: ["→"], disabled: !detail.canGoNewer }),
			] }));
		}
	} else {
		exampleBody.push(text([{ t: "No fixes recorded for this rule.", s: "muted" }]));
	}
	return [
		message(page.message),
		el("card", { key: "how", head: [{ t: "How it works", s: "muted" }], children: text([{ t: rule === unclassified ? UNCLASSIFIED : coachRule(rule).explanation }], ROLE("prose"), true) }),
		el("card", { key: "example", head: [{ t: "Your example", s: "muted" }], children: el("col", { gap: "sm", children: exampleBody }) }),
		footer("back", [
			rule !== unclassified && { key: "f", label: detail.pinned ? "unpin" : "pin" },
			example && { key: "x", label: "not a mistake" },
		]),
	];
}

/** The popup's title for a page. */
export function coachHead(page: Page): TspSpan[] {
	switch (page.kind) {
		case "home": {
			const { habit, week } = page.snapshot;
			const counting = !habit || (habit.score.kind === "counting" && habit.score.changedAt === undefined);
			return [{ t: "English coach" }, { t: counting ? "  first days" : `  week of ${day.format(week)}`, s: "dim" }];
		}
		case "rule": return [{ t: coachRuleLabel(page.rule) }, { t: page.detail.pinned ? "  rule · pinned focus" : "  rule", s: "dim" }];
		case "reset": return [{ t: "Reset Coach memory" }];
		case "unavailable": return [{ t: "English coach" }];
	}
}

/** The popup's body for a page, in Tern. */
export function coachPage(page: Page): UiNode[] {
	const nodes = (() => {
		switch (page.kind) {
			case "home": return homePage(page);
			case "rule": return rulePage(page);
			case "reset": return [
				el("row", { key: "warn", role: ROLE("warn"), align: "start", gap: "md", children: [
					el("icon", { name: "warn" }),
					el("col", { grow: 1, gap: "xs", children: [
						text([{ t: "Delete Coach memory?", s: "strong" }]),
						text([{ t: RESET_WARNING }], ROLE("prose"), true),
					] }),
				] }),
				el("row", { key: "actions", gap: "sm", children: [el("spacer", { grow: 1 }), button("Keep", "escape"), button("Delete Coach memory", "y", { variant: "danger" })] }),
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
	return nodes.filter((node): node is UiNode => !!node);
}
