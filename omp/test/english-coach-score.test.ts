import { Database } from "bun:sqlite";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { initTheme, Settings } from "@oh-my-pi/pi-coding-agent";
import { getBaseConfigRoot } from "@oh-my-pi/pi-utils";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { openCoachMemory } from "../extensions/coach-memory";
import type { CoachRuleId, ScoredCoachRuleId } from "../extensions/coach-rules";
import { englishCoachFixture, panelTree, pinHabit, until, withCoachMemory } from "./helpers/english-coach-session";
import { allNodes } from "./support";

const cleanups: (() => Promise<void>)[] = [];
beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});
afterEach(async () => {
	await Promise.all(cleanups.splice(0).map(cleanup => cleanup()));
	rmSync(join(getBaseConfigRoot(), "coach"), { recursive: true, force: true });
});
async function fixture(options: Parameters<typeof englishCoachFixture>[0] = {}) {
	const value = await englishCoachFixture(options);
	cleanups.push(value.dispose);
	return value;
}

const right = (...quotes: string[]) => `Right: ${JSON.stringify(quotes)}`;
const thisWeek = (rule: CoachRuleId) => withCoachMemory(memory => memory.thisWeek(rule));
const checkedPrompts = () => withCoachMemory(memory => memory.snapshot().prompts);

async function check(rule: CoachRuleId | undefined, ...prompts: readonly (readonly [prompt: string, reply: string])[]) {
	if (rule) pinHabit(rule);
	const before = checkedPrompts();
	const replies = prompts.map(([, reply]) => reply);
	const coach = await fixture({ reply: () => replies.shift()! });
	for (const [index, [prompt]] of prompts.entries()) {
		await coach.input(prompt);
		await until(() => checkedPrompts() > before + index || coach.notices.length > 0);
	}
	expect(coach.notices).toEqual([]);
	return coach;
}

describe("a right use of the current habit", () => {
	const PROMPT = "please open the settings page and add dashboard";
	const fixed = (...lines: string[]) =>
		["Better: please open the settings page and add a dashboard", "Fix 1 [articles]: add dashboard → add a dashboard", ...lines].join("\n");

	test("counts beside the slips of a correction, and in a clean prompt", async () => {
		await check("articles",
			[PROMPT, fixed(right("open the settings page"))],
			["read the log and write a test", `No mistakes\n${right("read the log", "a test")}`],
		);
		expect(thisWeek("articles")).toEqual({ right: 3, chances: 4 });
	});

	test("counts only where its quote stands in the prompt and the correction leaves it as it was", async () => {
		await check("articles", [
			"open the file, then fix the big error in a app",
			[
				"Better: open the file, then fix the big errors in an app",
				"Fix 1 [noun-number]: big error → big errors",
				"Fix 2 [articles]: a app → an app",
				right("open the file", "close the door", "the big error", "in a app", "the big errors"),
			].join("\n"),
		]);
		expect(thisWeek("articles")).toEqual({ right: 1, chances: 2 });
	});

	test("counts once per place, however often and however long it is quoted", async () => {
		await check("articles", [
			"open the file and close the file near `app.ts` in the end",
			`No mistakes\n${right("the file", "close the file", "THE FILE", "open the file", "the file", "in the end")}`,
		]);
		expect(thisWeek("articles")).toEqual({ right: 3, chances: 3 });
	});

	test.each<[string, string[]]>([
		["is missing", []],
		["is cut off", ['Right: ["open the settings page", "the sett']],
		["is not a list", ["Right: open the settings page"]],
		["holds something other than text", ['Right: ["open the settings page", 3]']],
		["comes twice", [right("open the settings page"), right()]],
	])("when the list %s, the prompt stays out of the score with its slips", async (_case, lines) => {
		await check("articles", [PROMPT, fixed(...lines, "Why 1: nhắc lần đầu")]);
		expect(thisWeek("articles")).toEqual({ right: 0, chances: 0 });
		expect(withCoachMemory(memory => memory.snapshot().habits)).toMatchObject([{ rule: "articles", affectedPrompts: 1 }]);
	});

	test("an empty list counts the slips alone", async () => {
		await check("articles", [PROMPT, fixed(right())]);
		expect(thisWeek("articles")).toEqual({ right: 0, chances: 1 });
	});

	test("is not looked for without a habit, or for a habit whose right uses the coach cannot count", async () => {
		await check(undefined, ["read the log", `No mistakes\n${right("read the log")}`]);
		for (const rule of ["spelling", "word-choice"] as const) {
			await check(rule, ["read the log twice", `No mistakes\n${right("read the log")}`]);
			expect(withCoachMemory(memory => memory.snapshot().habit)).toMatchObject({ rule, score: { kind: "unscored" } });
		}
		for (const rule of ["articles", "spelling", "word-choice"] as const) expect(thisWeek(rule)).toEqual({ right: 0, chances: 0 });
	});

	test("counts for the model that checked it, so another model starts a new score", async () => {
		pinHabit("articles");
		withCoachMemory(memory => memory.recordCheck({
			id: "before", generation: memory.beginCheck(), at: Date.now() - 1000, fixes: [], score: { rule: "articles", rightUses: 12, model: "another/model" },
		}));
		const coach = await fixture({ reply: () => `No mistakes\n${right("read the log")}` });
		await coach.input("read the log");
		await until(() => checkedPrompts() === 2);
		expect(withCoachMemory(memory => memory.snapshot().habit?.score)).toEqual({ kind: "counting", chances: 1, changedAt: expect.any(Number) });
	});

	test("goes on in the same score when the same model comes from another provider", async () => {
		await check("articles", ["read the log", `No mistakes\n${right("read the log")}`]);
		await check("articles", ["open the file", `No mistakes\n${right("open the file")}`]);
		expect(withCoachMemory(memory => memory.snapshot().habit?.score)).toEqual({ kind: "counting", chances: 2 });
	});

	test.each<[ScoredCoachRuleId, string[], string[]]>([
		["articles",
			["the page", "a user", "an hour", "an MCP server", "a PR", "a useful log", "an API", "a uuid", "an 8-bit color", "an uninstall script"],
			["an user", "a hour", "a issue", "open page", "a MCP server", "an useful"]],
		["subject-verb-agreement",
			["it works", "the tests pass", "the settings page shows", "they are", "I am", "does it", "this always fails", "each file has", "the build passes", "there is a", "there are two"],
			["it work", "the test pass", "they has", "does they", "each files have", "there is two", "the list of the files are", "it quickly"]],
		["verb-tense",
			["I fixed it yesterday", "the build has failed", "we will add", "it was slow", "I ran", "the test fails", "we are going to"],
			["I have fixed it yesterday", "I fix it yesterday", "it failed tomorrow", "fix the build"]],
		["verb-form",
			["should update", "can you check", "has failed", "without breaking", "to fix", "is running", "was written", "does it work", "let me see", "might need"],
			["should updated", "can to check", "have wrote", "without break", "will fixed", "look forward to hear", "in the morning"]],
		["noun-number",
			["two files", "every update", "all the tests", "one of the files", "more information", "two new tests", "this change", "each settings page", "3 errors"],
			["two file", "every updates", "one of the file", "informations", "the errors", "this pages", "many informations"]],
		["prepositions",
			["depends on", "at 9 am", "on Monday", "in the morning", "wait for", "instead of", "on the settings page", "similar to",
				"rely on", "relies on", "relied on", "relying on", "focuses on", "agreed on", "agreeing on", "applies for", "cared for", "searches for", "replied to", "referring to",
				"compared with", "comparing with", "gets rid of", "taking care of"],
			["depends of", "in Monday", "discuss about", "explain me", "on top", "relies of", "relied in", "relying to", "relys on", "agreeed on", "replies for", "refered to"]],
		["word-order",
			["why does it", "explain how the cache works", "can you", "tell me where it is", "is there", "know how to fix", "what is the"],
			["explain how does it work", "know where is the file", "the red button", "how it works"]],
		["pronouns",
			["we need", "tell me", "their settings", "I'm", "for us", "let them", "she has"],
			["for I", "me have", "their is", "it works", "between we"]],
		["sentence-structure",
			["there are no tests", "because it is slow", "I'm", "the page loads", "we should", "this is"],
			["there no tests", "because slow", "the page", "is slow"]],
	])("%s: passes its form test, and a wrong or doubtful form counts as neither", async (rule, uses, doubtful) => {
		await check(rule,
			[`${uses.join(". ")}.`, `No mistakes\n${right(...uses)}`],
			[`${doubtful.join(". ")}.`, `No mistakes\n${right(...doubtful)}`],
		);
		expect(thisWeek(rule)).toEqual({ right: uses.length, chances: uses.length });
	});
});

describe("the score in the panel", () => {
	const PROMPT = "please add dashboard to settings page";
	const ANSWER = "please add a dashboard to the settings page";
	const REPLY = [
		`Better: ${ANSWER}`,
		"Fix 1 [articles]: add dashboard → add a dashboard",
		"Fix 2 [articles]: settings page → the settings page",
		right(),
		"Why 1: nhắc lần đầu",
		"Why 2: chỉ có một trang",
		"Hint 1: Danh từ đếm được số ít cần một từ đứng trước.",
	].join("\n");
	async function asked(uses: number) {
		pinHabit("articles");
		const coach = await fixture({ reply: body => body.messages.at(-1).content === PROMPT ? REPLY : `No mistakes\n${right("read the log")}` });
		await coach.input("read the log");
		await until(() => checkedPrompts() > 0);
		const db = new Database(join(getBaseConfigRoot(), "coach", "memory.sqlite"));
		db.run("UPDATE scores SET right_uses = ?", [uses]);
		db.close();
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0);
		return coach;
	}
	async function answer(coach: Awaited<ReturnType<typeof asked>>, text: string) {
		await coach.shortcut("alt+w");
		coach.write(text);
		await coach.fieldKey("enter");
	}
	const bars = (coach: Awaited<ReturnType<typeof asked>>) =>
		allNodes(panelTree(coach.widgets.get("omp-tools.english-coach")!, true)).filter(node => node.k === "meter").map(node => node.p.value);

	test("shows under the reasons once every slip is fixed, in both renderers", async () => {
		const coach = await asked(14);
		await answer(coach, ANSWER);
		expect(coach.nativePanel()).toEqual([
			"coach", "Right, both", "esc close", "please add a dashboard to the settings page",
			"add a dashboard", "nhắc lần đầu", "the settings page", "chỉ có một trang", "right 14 of 16 times this week",
		]);
		expect(bars(coach)).toEqual([14 / 16]);
		expect(coach.panel().slice(-2)).toEqual(["right 14 of 16 times this week", "esc close"]);
	});

	test("has no bar in a week with fewer than 10 chances", async () => {
		const coach = await asked(1);
		await answer(coach, ANSWER);
		expect(coach.nativePanel().at(-1)).toBe("right 1 of 3 times this week");
		expect(bars(coach)).toEqual([]);
	});

	test("does not show while a slip is left, or after the answer showed by itself", async () => {
		const left = await asked(14);
		await answer(left, "please add a dashboard to settings page");
		expect(left.nativePanel().join()).not.toContain("this week");
		left.click("the");
		left.click("not a mistake");
		await until(() => left.nativePanel().includes("Right"));
		expect(left.nativePanel().at(-1)).toBe("right 14 of 15 times this week");
		await left.input(PROMPT);
		await until(() => left.lines().length > 0);
		left.pass(10_000);
		expect(left.nativePanel().join()).not.toContain("this week");
	});

	test("does not show while the store is locked", async () => {
		const coach = await asked(14);
		const other = new Database(join(getBaseConfigRoot(), "coach", "memory.sqlite"));
		try {
			other.run("BEGIN EXCLUSIVE");
			await answer(coach, ANSWER);
			expect(coach.nativePanel()[1]).toBe("Right, both");
			expect(coach.nativePanel().join()).not.toContain("this week");
		} finally {
			other.close();
		}
	});

	test("from 75% on, a question has no hint, and its answer keeps the reasons", async () => {
		const hint = "Danh từ đếm được số ít cần một từ đứng trước.";
		const known = await asked(9);
		expect(known.lines()).toEqual(["please add ___ dashboard to ___ settings page"]);
		known.pass(10_000);
		expect(known.nativePanel()).toContain("nhắc lần đầu");
		withCoachMemory(memory => memory.reset(memory.beginCheck()));
		const learning = await asked(5);
		expect(learning.lines()).toEqual(["please add ___ dashboard to ___ settings page", hint]);
	});
});
