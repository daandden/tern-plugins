/// <reference types="bun" />
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openCoachMemory } from "../../../../omp/extensions/coach-memory";
import type { CoachRuleId, ScoredCoachRuleId } from "../../../../omp/extensions/coach-rules";

/** The model of `english-coach-provider.ts`, so prompts checked live go on with the same score. */
const MODEL = "coach";
const DAY = 86_400_000;

/** One past prompt. Without `right` it has no list of right uses, so it stays out of the score. */
interface Prompt {
	daysAgo: number;
	right?: number;
	slips?: readonly CoachRuleId[];
	/** The words of its slips, in place of the rule's own example. */
	example?: { before: string; after: string };
	model?: string;
}

interface Scenario {
	/** The current habit, since the day before the first prompt. */
	habit: ScoredCoachRuleId;
	prompts: readonly Prompt[];
}

const examples: Partial<Record<CoachRuleId, { before: string; after: string }>> = {
	articles: { before: "add dashboard", after: "add a dashboard" },
	"verb-form": { before: "was reject", after: "was rejected" },
	"sentence-structure": { before: "because slow", after: "because it is slow" },
	"subject-verb-agreement": { before: "look like", after: "looks like" },
	"noun-number": { before: "every folders", after: "every folder" },
};

const times = <T>(count: number, item: T): T[] => Array.from({ length: count }, () => item);
/** One week of the habit `articles`: a prompt with every right use, and one prompt per slip. */
const week = (daysAgo: number, right: number, chances: number, model?: string): Prompt[] =>
	[{ daysAgo, right, model }, ...times(chances - right, { daysAgo, right: 0, slips: ["articles"], model } satisfies Prompt)];
/** Prompts from before the score: `count` of them with a slip of `rule`. */
const older = (count: number, rule: CoachRuleId): Prompt[] => times(count, { daysAgo: 1, slips: [rule] });

// Add a scenario for each new page or state. A later field of `Prompt` or `Scenario` is optional, so these stay valid.
const scenarios: Record<string, Scenario> = {
	/** State 6: 41%, 48%, 55% and 64%, and 31, 21, 16, 9 and 7 in 100 prompts with a slip. */
	score: { habit: "articles", prompts: [
		...week(21, 7, 17), ...week(14, 10, 21), ...week(7, 11, 20), ...week(0, 14, 22),
		...older(14, "articles"), ...older(21, "verb-form"), ...older(16, "sentence-structure"), ...older(9, "subject-verb-agreement"), ...older(7, "noun-number"),
		...times(14, { daysAgo: 1 }),
	] },
	/** State 12: four chances, the same habits. */
	"first-days": { habit: "articles", prompts: [
		...week(0, 1, 4),
		...older(28, "articles"), ...older(21, "verb-form"), ...older(16, "sentence-structure"), ...older(9, "subject-verb-agreement"), ...older(7, "noun-number"),
		...times(15, { daysAgo: 1 }),
	] },
	/** This week has 4 of 6, beside a week without a prompt and two with a percentage. */
	thin: { habit: "articles", prompts: [...week(21, 6, 12), ...week(7, 8, 14), ...week(0, 4, 6)] },
	/** Another model checked the prompts until yesterday. */
	"model-change": { habit: "articles", prompts: [...week(7, 18, 20, "older"), ...week(1, 9, 13)] },
	/** 90% this week, so a question has no hint. */
	known: { habit: "articles", prompts: week(0, 18, 20) },
	/** State 9: current for 16 days, 14 of 22 this week and 11 of 20 last week, and four examples of its own on top. */
	habit: { habit: "articles", prompts: [
		{ daysAgo: 15 }, ...week(7, 11, 20), ...older(5, "verb-form"), ...older(6, "spelling"), ...week(0, 14, 18),
		...[["restart service", "restart the service"], ["in menu", "in the menu"], ["move card", "move the card"], ["add dashboard", "add a dashboard"]]
			.map(([before = "", after = ""]): Prompt => ({ daysAgo: 0, right: 0, slips: ["articles"], example: { before, after } })),
	] },
	/** Two whole weeks at 95%, and one slip of another rule: the coach moves on when `/english-coach` opens. */
	"moves-on": { habit: "articles", prompts: [...week(14, 19, 20), ...week(7, 19, 20), { daysAgo: 7, slips: ["verb-form"] }] },
};

const [run, name = ""] = process.argv.slice(2);
const scenario = scenarios[name];
if (!run || !scenario) throw new Error(`Usage: bun seed-coach.ts RUN_DIR ${Object.keys(scenarios).join("|")}`);
const home = resolve(run, "data/home");
if (!existsSync(home)) throw new Error(`${home} does not exist. Create the run's omp home first.`);
const prompts = [...scenario.prompts].sort((a, b) => b.daysAgo - a.daysAgo);
const end = Date.now();
/** The store lives through the past days, so its dates are theirs. */
let now = end - (prompts[0]!.daysAgo + 1) * DAY;
const memory = openCoachMemory({ path: `${home}/.omp/coach/memory.sqlite`, clock: () => now });
try {
	const generation = memory.beginCheck();
	if (memory.snapshot().prompts > 0) throw new Error("This run's Coach memory already holds prompts. Reset it, or use a new run.");
	memory.setPinnedFocus(scenario.habit, generation);
	memory.setPinnedFocus(undefined, generation);
	for (const { daysAgo, right, slips = [], example, model = MODEL } of prompts) {
		now = end - daysAgo * DAY;
		memory.recordCheck({
			id: crypto.randomUUID(), generation, at: now,
			fixes: slips.map((rule, sentence) => ({ rule, example: example ?? examples[rule], sentence })),
			score: right === undefined ? undefined : { rule: scenario.habit, rightUses: right, model },
		});
	}
	console.log(JSON.stringify(memory.snapshot(), null, 2));
} finally {
	memory.close();
}
