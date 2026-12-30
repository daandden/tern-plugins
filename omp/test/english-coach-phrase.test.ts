import { Database } from "bun:sqlite";
import { afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { initTheme, Settings } from "@oh-my-pi/pi-coding-agent";
import { getBaseConfigRoot } from "@oh-my-pi/pi-utils";
import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { englishCoachFixture, pinHabit, until, withCoachMemory } from "./helpers/english-coach-session";

const cleanups: (() => Promise<void>)[] = [];
beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});
afterEach(async () => {
	setSystemTime();
	await Promise.all(cleanups.splice(0).map(cleanup => cleanup()));
	rmSync(join(getBaseConfigRoot(), "coach"), { recursive: true, force: true });
});

const store = () => join(getBaseConfigRoot(), "coach", "memory.sqlite");
const PROMPT = "can you explain me how the cache work? i want to be sure before i merge";
const CORRECTION = [
	"Better: can you explain to me how the cache works? i want to be sure before i merge",
	"Fix 1 [prepositions]: explain me → explain to me", "Fix 2 [subject-verb-agreement]: cache work → cache works", "Right: []",
];
const SAY = "can you walk me through how the cache works?";
const natural = (...texts: string[]) => `Natural: ${JSON.stringify(texts)}`;
const NATURAL = natural("explain me", "walk me through");
const phrases = () => withCoachMemory(memory => memory.phrases().phrases);

async function fixture(options: Parameters<typeof englishCoachFixture>[0]) {
	const coach = await englishCoachFixture(options);
	cleanups.push(coach.dispose);
	return coach;
}
async function check(prompt: string, ...reply: readonly string[]) {
	pinHabit("word-order");
	const coach = await fixture({ reply: () => reply.join("\n") });
	await coach.input(prompt);
	await until(() => coach.lines().length > 0 || coach.notices.length > 0);
	expect(coach.notices).toEqual([]);
	return coach;
}

describe("a more natural phrase", () => {
	test("shows below the fixes in the corrected sentence, with + keep in Tern and the command in a plain terminal", async () => {
		const coach = await check(PROMPT, ...CORRECTION, NATURAL);
		expect(coach.nativePanel()).toEqual([
			"coach", "2 small fixes", "esc close", "can you explain to me how the cache work works? i want to be sure before i merge", "more natural", SAY, "+ keep",
		]);
		expect(coach.nativeSpans().flat()).toContainEqual({ t: "walk me through", s: "strong" });
		expect(coach.lines().at(-1)).toBe(`more natural  ${SAY}  /english-coach keep`);
	});

	test.each<[string, string[]]>([
		["none", [natural()]],
		["no line", []],
		["words that are not in the prompt", [natural("explain us", "walk us through")]],
		["words of two sentences", [natural("work? i want", "runs, because")]],
		["one text", [natural("explain me")]],
		["three texts", [natural("explain me", "walk me through", "show me")]],
		["something other than text", ['Natural: ["explain me", 3]']],
		["no list", ["Natural: explain me → walk me through"]],
		["a list that was cut off", [NATURAL.slice(0, -5)]],
		["two suggestions", [NATURAL, natural("be sure", "double-check")]],
		["an emoji", [natural("explain me", "walk me through 🙂")]],
		["a fix again", [natural("explain me", "explain to me")]],
		["a fix again, with more words", [natural("explain me how the cache work", "explain to me how the cache work")]],
		["the same words", [natural("explain me", "Explain me")]],
		["a technical term as the phrase", [natural("be sure", "run lint")]],
		["a name in the phrase", [natural("be sure", "ask on Slack")]],
		["a whole rewrite", [natural("explain me", "take me by the hand and show me one by one how")]],
		["an empty phrase", [natural("the cache", "")]],
	])("is left out with %s, and the correction and the score stay", async (_case, line) => {
		pinHabit("articles");
		const coach = await fixture({ reply: () => [...CORRECTION.slice(0, -1), 'Right: ["the cache"]', ...line].join("\n") });
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0);
		expect(coach.notices).toEqual([]);
		expect(coach.nativeText()).toHaveLength(1);
		expect(coach.lines()).toHaveLength(3);
		expect(withCoachMemory(memory => memory.thisWeek("articles"))).toEqual({ right: 1, chances: 1 });
	});

	test.each<[string, string, string, string, string]>([
		["protected text", "can you explain me src/cache.ts now? it fail", "can you explain me [[COACH_1]] now? it fails", "explain me [[COACH_1]]", "walk me through it"],
		["a word of a path", "please look at src/explain.ts, it fail", "please look at [[COACH_1]], it fails", "explain", "walk me through"],
		["a term", "we must refactor again, it fail", "we must refactor again, it fails", "refactor again", "clean it up"],
		["a name", "please ask Docker again, it fail", "please ask Docker again, it fails", "ask Docker again", "have another go"],
		["half of a change", "we use informations many here", "we use much information here", "use informations", "draw on"],
		["an identifier", "call useState again, it fail", "call useState again, it fails", "call useState", "reach for it"],
	])("never replaces %s", async (_case, prompt, better, words, phrase) => {
		const coach = await check(prompt, `Better: ${better}`, "Fix 1 [subject-verb-agreement]: it fail → it fails", "Fix 2 [noun-number]: use informations many → use much information", natural(words, phrase));
		expect(coach.nativePanel()).not.toContain("more natural");
	});

	test.each<[string, string, string, string[]]>([
		["into them", "please explain me this", "please explain this to me", ["explain me this → explain this to me"]],
		["into them, by a fix that quotes only them", "please explain me this", "please explain this to me", ["explain me → explain this to me"]],
		["into them in another form", "please explain me these informations", "please explain this information to me", ["explain me these informations → explain this information to me"]],
		["into them, short and in another form", "please explain me these", "please explain this to me", ["explain me these → explain this to me"]],
		["out of them", "please explain me this new cache", "please explain this new cache to me", ["explain me this new cache → explain this new cache to me"]],
	])("is left out when the correction moves a word %s", async (_case, prompt, better, fixes) => {
		const coach = await check(prompt, `Better: ${better}`, ...fixes.map((fix, index) => `Fix ${index + 1} [prepositions]: ${fix}`), NATURAL);
		expect(coach.nativePanel()).not.toContain("more natural");
	});

	test("stays when the correction takes out a word in another place", async () => {
		const coach = await check(
			"we discuss about it, so explain me why", "Better: we discuss it, so explain to me why",
			"Fix 1 [prepositions]: discuss about → discuss", "Fix 2 [prepositions]: explain me → explain to me", NATURAL,
		);
		expect(coach.nativePanel()).toContain("we discuss it, so walk me through why");
	});

	test("stays when another fix adds a word that this place loses", async () => {
		const coach = await check(
			"please explain me why, i am not familiar to it", "Better: please explain to me why, i am not familiar with it",
			"Fix 1 [prepositions]: explain me → explain to me", "Fix 2 [prepositions]: familiar to → familiar with", natural("i am not familiar to", "i'm new to"),
		);
		expect(coach.nativePanel()).toContain("please explain to me why, i'm new to it");
	});

	test("keeps the corrections beside it, also an article that it brings itself", async () => {
		const coach = await check(
			"please make new dashboard, she need it", "Better: please make a new dashboard, she needs it",
			"Fix 1 [articles]: make new → make a new", "Fix 2 [subject-verb-agreement]: she need → she needs", natural("new dashboard", "a fresh dashboard"),
		);
		expect(coach.nativePanel()).toContain("please make a fresh dashboard, she needs it");
	});

	test("does not show for a clean prompt", async () => {
		const coach = await fixture({ reply: () => `No mistakes\nRight: []\n${NATURAL}` });
		await coach.input(PROMPT);
		await coach.checked();
		await Bun.sleep(20);
		expect(coach.widgets.size).toBe(0);
	});

	test("shows with the answer of a question, not before it", async () => {
		pinHabit("prepositions");
		const coach = await fixture({ reply: () => [...CORRECTION, NATURAL].join("\n") });
		await coach.input(PROMPT);
		await until(() => coach.nativePanel().includes("Your turn"));
		expect(coach.nativePanel().join("\n")).not.toContain("walk");
		await coach.command("/english-coach keep");
		expect(coach.notices.at(-1)?.message).toContain("no phrase to keep");
		expect(coach.nativePanel()).toContain("Your turn");
		coach.pass(10_000);
		expect(coach.nativePanel()).toContain(SAY);
		await coach.command("/english-coach keep");
		expect(coach.nativePanel()).toContain("kept");
	});

	test.each<[string, (db: Database) => void]>([
		["locked", db => db.run("BEGIN IMMEDIATE")],
		["reset", db => db.run("UPDATE memory SET generation = 'other' WHERE singleton = 1")],
	])("does not show when the store is %s as the reply arrives", async (_state, change) => {
		pinHabit("word-order");
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		await coach.input(PROMPT);
		await until(() => coach.requests.length === 1);
		const other = new Database(store());
		try {
			change(other);
			answer.resolve([...CORRECTION, NATURAL].join("\n"));
			await until(() => coach.lines().length > 0);
			expect(coach.nativePanel()).toContain("2 small fixes");
			expect(coach.nativePanel()).not.toContain("more natural");
		} finally {
			other.close();
		}
	});
});

describe("keeping a phrase", () => {
	test.each<[string, (coach: Awaited<ReturnType<typeof check>>) => unknown]>([
		["a click on + keep", coach => coach.click("+ keep")],
		["/english-coach keep", coach => coach.command("/english-coach keep")],
	])("%s keeps it once, and the panel stays", async (_way, keep) => {
		const coach = await check(PROMPT, ...CORRECTION, NATURAL);
		await keep(coach);
		expect(coach.nativePanel()).toContain("kept");
		expect(coach.nativePanel()).not.toContain("+ keep");
		expect(coach.lines().at(-1)).toBe(`more natural  ${SAY}  kept`);
		await coach.command("/english-coach keep");
		expect(coach.notices).toEqual([]);
		expect(coach.requests).toHaveLength(1);
		expect(phrases()).toMatchObject([{ words: "explain me", phrase: "walk me through", uses: 0 }]);
	});

	test("without a panel says that there is none", async () => {
		const coach = await fixture({});
		await coach.command("/english-coach keep");
		expect(coach.notices).toMatchObject([{ message: expect.stringContaining("no phrase to keep"), level: "info" }]);
	});

	test("stores the sentence without its code and paths, and nothing else of the prompt", async () => {
		const coach = await check(
			"the plan is secret. can you explain me how src/hidden/token.ts work?",
			"Better: the plan is secret. can you explain to me how [[COACH_1]] works?",
			"Fix 1 [prepositions]: explain me → explain to me", "Fix 2 [spelling]: [[COACH_1]] work → [[COACH_1]] works", NATURAL,
		);
		coach.click("+ keep");
		const bytes = readFileSync(store()).toString("utf8");
		for (const words of ["secret", "hidden"]) expect(bytes).not.toContain(words);
		setSystemTime(Date.now() + 86_400_000);
		await coach.command("/english-coach");
		await coach.fieldKey("r");
		const lines = coach.field()!.map(line => line.trim());
		expect(lines).toContain("can you explain me how [path] work?");
		while (coach.field()) await coach.fieldKey("escape");
	});

	test("stores nothing of another sentence that a fix quotes or explains", async () => {
		const coach = await check(
			"the zebra is new. can you explain me how it work?", "Better: the zebra is new. can you explain to me how it works?",
			"Fix 1 [prepositions]: zebra is new. can you explain me → zebra is new. can you explain to me", "Fix 2 [subject-verb-agreement]: it work → it works",
			"Why 2: “it” là zebra", NATURAL,
		);
		coach.click("+ keep");
		expect(phrases()).toHaveLength(1);
		expect(readFileSync(store()).toString("utf8")).not.toContain("zebra");
	});

	test("a fix marked as not a mistake later leaves the suggestion and its kept sentence as the user wrote it", async () => {
		const coach = await check(PROMPT, ...CORRECTION, NATURAL);
		coach.click("+ keep");
		coach.click("work works");
		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("1 small fix"));
		expect(coach.nativePanel()).toContain("can you walk me through how the cache work?");
		expect(coach.nativePanel()).toContain("kept");
		setSystemTime(Date.now() + 86_400_000);
		expect(withCoachMemory(memory => memory.review().items.find(item => item.kind === "phrase")?.rejected)).toEqual([1]);
	});

	test("while the store is locked waits for it, and says so when it stays locked or was reset", async () => {
		const coach = await check(PROMPT, ...CORRECTION, NATURAL);
		const other = new Database(store());
		try {
			other.run("BEGIN IMMEDIATE");
			coach.click("+ keep");
			await until(() => coach.notices.length > 0, 4000);
			expect(coach.notices[0]?.message).toContain("not kept");
			expect(coach.nativePanel()).toContain("+ keep");
			coach.click("+ keep");
			await Bun.sleep(80);
			other.run("COMMIT");
			await until(() => coach.nativePanel().includes("kept"));
			expect(phrases()).toHaveLength(1);
		} finally {
			other.close();
		}
		const later = await check(PROMPT, ...CORRECTION, NATURAL);
		withCoachMemory(memory => memory.reset(memory.beginCheck()));
		later.click("+ keep");
		expect(later.notices[0]?.message).toContain("was reset");
		expect(phrases()).toEqual([]);
	});
});

describe("using a kept phrase", () => {
	test("counts each later prompt with its words once, a clean one too, and ends its review after three", async () => {
		pinHabit("word-order");
		const coach = await fixture({ reply: body => body.messages.at(-1).content === PROMPT ? [...CORRECTION, NATURAL].join("\n") : "No mistakes\nRight: []" });
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0);
		coach.click("+ keep");
		const uses = () => phrases()[0]?.uses;
		let count = 1;
		for (const [prompt, expected] of [
			["Walk me  through it, then walk me through `x`", 1], ["walk him through it", 1], ["sleepwalk me through it", 1], ["walk me `x` through", 1], ["walk me through the log", 2], ["now walk me\nthrough", 3],
		] as const) {
			await coach.input(prompt);
			await coach.checked(++count);
			await until(() => withCoachMemory(memory => memory.snapshot().prompts) === count);
			expect(uses()).toBe(expected);
		}
		expect(withCoachMemory(memory => memory.snapshot().phrases)).toEqual({ kept: 1, uses: 3 });
		setSystemTime(Date.now() + 86_400_000);
		expect(withCoachMemory(memory => memory.review().items.map(item => item.kind))).not.toContain("phrase");
	});
});
