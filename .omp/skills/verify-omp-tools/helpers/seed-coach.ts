/// <reference types="bun" />
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { openCoachMemory } from "../../../../omp/extensions/coach-memory";
import type { CoachRuleId, ScoredCoachRuleId } from "../../../../omp/extensions/coach-rules";
import { placedFixes } from "../../../../omp/extensions/english-coach-diff";
import { keptSentences, suggestedPhrase } from "../../../../omp/extensions/english-coach-keep";
import { prepareCoachPrompt } from "../../../../omp/extensions/english-coach-prompt";
import { readCoachReply } from "../../../../omp/extensions/english-coach-reply";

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
	/** Its text with the model's reply, in place of `slips`, so its sentences are kept for review. A phrase that the reply suggests is kept too. */
	kept?: Kept;
	/** The phrases kept before that it uses. */
	says?: readonly string[];
}

interface Kept {
	text: string;
	/** The reply without its right uses, one line each. */
	reply: readonly string[];
	/** How many reviews it was right in so far. */
	reviewed?: number;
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

/** Five sentences that are due today. Each right answer takes its next step: again in 4, 4, 8, 4 and 16 days. */
const due: Prompt[] = [
	{ daysAgo: 8, kept: { text: "please add dashboard to settings page", reply: [
		"Better: please add a dashboard to the settings page",
		"Fix 1 [articles]: add dashboard → add a dashboard", "Fix 2 [articles]: settings page → the settings page",
		"Why 1: nhắc lần đầu, chưa rõ cái nào", "Why 2: chỉ có một trang, agent biết trang nào", "Hint 1: Danh từ đếm được số ít cần một từ đứng trước. Bạn chọn từ nào?",
	] } },
	{ daysAgo: 8, kept: { text: "the patch was reject yesterday, why?", reply: [
		"Better: the patch was rejected yesterday, why?", "Fix 1 [verb-form]: was reject → was rejected",
		"Why 1: Sau “was” dùng quá khứ phân từ.", "Hint 1: Sau “was”, dùng dạng nào của “reject”?",
	] } },
	{ daysAgo: 7, kept: { reviewed: 1, text: "it look like the cache is stale", reply: [
		"Better: it looks like the cache is stale", "Fix 1 [subject-verb-agreement]: it look → it looks",
		"Why 1: “It” là ngôi thứ ba số ít.", "Hint 1: Chủ ngữ là ngôi nào?",
	] } },
	{ daysAgo: 6, kept: { text: "can you explain me how src/cache.ts works?", reply: [
		"Better: can you explain to me how [[COACH_1]] works?", "Fix 1 [prepositions]: explain me → explain to me",
		"Why 1: “Explain” cần “to” trước người nghe.", "Hint 1: “Explain” cần gì trước người nghe?",
	] } },
	{ daysAgo: 15, kept: { reviewed: 2, text: "read comment before you merge", reply: [
		"Better: read the comment before you merge", "Fix 1 [articles]: read comment → read the comment",
		"Why 1: Cả hai đều biết bình luận nào.", "Hint 1: Người đọc biết bình luận nào không?",
	] } },
];

/** A prompt whose phrase was kept. Its slip was right in as many reviews as `reviewed` says. */
const phrased = (daysAgo: number, words: string, phrase: string, reviewed?: number): Prompt => ({ daysAgo, kept: { reviewed, text: `${words} for every folders`, reply: [
	`Better: ${words} for every folder`, "Fix 1 [noun-number]: every folders → every folder", `Natural: ${JSON.stringify([words, phrase])}`,
] } });
const says = (daysAgo: number, ...phrases: string[]): Prompt => ({ daysAgo, says: phrases });

/** Twelve phrases, used 7 times and 4 of them this week. One is due today, and one was used three times. */
const phrases: Prompt[] = [
	phrased(10, "make it not too much", "keep it minimal", 2), ...[9, 8, 7].map(daysAgo => says(daysAgo, "keep it minimal")),
	{ daysAgo: 2, kept: { text: "can you explain me how the cache work?", reply: [
		"Better: can you explain to me how the cache works?", "Fix 1 [prepositions]: explain me → explain to me", "Fix 2 [subject-verb-agreement]: cache work → cache works",
		"Natural: [\"explain me\", \"walk me through\"]",
	] } },
	phrased(0, "say your idea", "weigh in"), phrased(0, "do it more fast", "speed it up"), phrased(0, "finish all things", "wrap it up"), phrased(0, "make them same", "line them up"),
	phrased(0, "remove what we not need", "trim it down"), phrased(0, "wait until later", "hold off"),
	phrased(0, "do the same like before", "same as last time"), phrased(0, "is it possible or not", "is that feasible"),
	phrased(0, "check again one more time", "take another look"), phrased(0, "i want be sure before merge", "double-check before merging"),
	says(0, "walk me through"), says(0, "walk me through", "double-check before merging"), says(0, "same as last time"),
];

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
	/** States 6, 7 and 13: a score, and five sentences due for review. */
	review: { habit: "articles", prompts: [...week(21, 7, 17), ...week(14, 10, 21), ...week(7, 11, 20), ...week(0, 14, 22), ...due] },
	/** States 6, 8 and 10: the score of `score`, twelve phrases, and five sentences due. The third belongs to a phrase. */
	phrases: { habit: "articles", prompts: [
		...week(21, 7, 17), ...week(14, 10, 21), ...week(7, 11, 20), ...week(0, 14, 22), ...older(20, "verb-form"), ...older(12, "sentence-structure"),
		...due.filter(({ kept }) => !/cache\.ts|guide/.test(kept!.text)), ...phrases,
	] },
	/** The most that the pages hold: 100 sentences that wait, 50 phrases, and long words in both. */
	full: { habit: "articles", prompts: [
		...week(21, 7, 17), ...week(14, 10, 21), ...week(7, 11, 20), ...week(0, 14, 22),
		...(["verb-tense", "verb-form", "noun-number", "prepositions", "word-order", "word-choice", "pronouns", "sentence-structure", "subject-verb-agreement", "spelling", "punctuation"] as const)
			.flatMap(rule => times(3, { daysAgo: 1, slips: [rule], example: { before: "the subscription_invoice_line_item_adjustments was not migrate", after: "the subscription_invoice_line_item_adjustments was not migrated" } } satisfies Prompt)),
		...Array.from({ length: 105 }, (_, index): Prompt => ({ daysAgo: 6, kept: { text: `please check report ${index} and ${"tell me what is wrong with it and ".repeat(6)}then stop`, reply: [
			`Better: please check the report ${index} and ${"tell me what is wrong with it and ".repeat(6)}then stop`, "Fix 1 [articles]: check report → check the report",
			"Why 1: Cả hai đều biết báo cáo nào, vì nó đã được nhắc đến trong cuộc trò chuyện trước, nên cần “the”.", "Hint 1: Người đọc đã biết bạn đang nói đến báo cáo nào chưa, hay đây là lần đầu bạn nhắc đến nó?",
		] } })),
		...Array.from({ length: 50 }, (_, index) => phrased(2, `do number ${index} in a way that is not slow`, `get number ${index} done before anyone has to wait`)),
	] },
	/** As `review`, at 90%: the sentences of the habit have no hint. */
	"review-known": { habit: "articles", prompts: [...week(0, 18, 20), ...due] },
};

/** What a check records of a prompt with this reply. */
function readKept({ text, reply }: Kept) {
	const prompt = prepareCoachPrompt(text, new Set())!;
	const read = readCoachReply(reply.join("\n"), prompt);
	if (read.kind !== "correction") throw new Error(`No correction for ${text}`);
	const placed = placedFixes(read.correction);
	return {
		fixes: placed.map(({ fix, sentence }) => ({ rule: fix.rule, example: fix.place?.example, sentence })),
		sentences: keptSentences(read.correction, placed, prompt),
		phrase: read.suggestion && suggestedPhrase(read.suggestion, placed, prompt),
	};
}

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
	memory.stayOnHabit(scenario.habit, generation);
	memory.stayOnHabit(undefined, generation);
	/** The right answers that are left to give, by the id of the first slip of a sentence. */
	const answers = new Map<number, number>();
	/** Gives them as the sentences come up, on the days until `until`. */
	const review = (until: number) => {
		for (; now < until; now += DAY) {
			for (const item of memory.review().items) {
				if (item.kind === "phrase") continue;
				const { sentence, slips } = item;
				const left = answers.get(slips[0]!.id) ?? 0;
				if (left === 0) continue;
				memory.recordReview(sentence, slips.map(({ id }) => ({ fix: id, outcome: "right" })), generation);
				answers.set(slips[0]!.id, left - 1);
			}
		}
	};
	for (const { daysAgo, right, slips = [], example, model = MODEL, kept, says = [] } of prompts) {
		review(end - daysAgo * DAY);
		now = end - daysAgo * DAY;
		const id = crypto.randomUUID();
		const { phrase, ...found } = kept ? readKept(kept) : { fixes: slips.map((rule, sentence) => ({ rule, example: example ?? examples[rule], sentence })) };
		const recorded = memory.recordCheck({
			id, generation, at: now, ...found, says: phrase => says.includes(phrase),
			score: right === undefined ? undefined : { rule: scenario.habit, rightUses: right, model },
		});
		if (phrase) memory.keepPhrase(id, phrase, generation);
		if (kept?.reviewed && recorded) answers.set(recorded.kept[0]!, kept.reviewed);
	}
	review(end);
	now = end;
	console.log(JSON.stringify(memory.snapshot(), null, 2));
} finally {
	memory.close();
}
