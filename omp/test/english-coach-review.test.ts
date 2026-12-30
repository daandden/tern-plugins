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

const day = 86_400_000;
const storeBytes = () => readFileSync(join(getBaseConfigRoot(), "coach", "memory.sqlite")).toString("utf8");

async function check(prompt: string, ...reply: readonly string[]) {
	pinHabit("articles");
	const coach = await englishCoachFixture({ reply: () => reply.join("\n") });
	cleanups.push(coach.dispose);
	await coach.input(prompt);
	await until(() => coach.lines().length > 0 || coach.notices.length > 0);
	expect(coach.notices).toEqual([]);
	return coach;
}
type Coach = Awaited<ReturnType<typeof check>>;

async function fix(coach: Coach, text: string) {
	await coach.shortcut("alt+w");
	coach.write(text);
	await coach.fieldKey("enter");
}

async function reviewAfter(coach: Coach, days: number) {
	setSystemTime(Date.now() + days * day);
	await coach.command("/english-coach");
	await coach.fieldKey("r");
	return coach.field()!.map(line => line.trim()).filter(Boolean);
}
async function closePopup(coach: Coach) {
	while (coach.field()) await coach.fieldKey("escape");
}

describe("the sentence around a slip", () => {
	test("is all that is kept of a prompt, without its code, paths and URLs, and review brings it back", async () => {
		const coach = await check(
			"the secret plan is ready. add page to src/hidden/token.ts and `hiddenCall()` as https://hidden.example/x says! nobody reads this",
			"Better: the secret plan is ready. add a page to [[COACH_1]] and [[COACH_2]] as [[COACH_3]] says! nobody reads this",
			"Fix 1 [articles]: add page to [[COACH_1]] → add a page to [[COACH_1]]",
			"Why 1: [[COACH_1]] chưa có trang nào",
			"Hint 1: [[COACH_2]] cần một trang nào?",
		);
		const bytes = storeBytes();
		for (const words of ["secret plan", "nobody reads", "hidden"]) expect(bytes).not.toContain(words);
		const question = "add page to [path] and [code] as [link] says!";
		expect((await reviewAfter(coach, 1)).slice(2, 4)).toEqual([question, "[code] cần một trang nào?"]);
		for (const letter of "add a page to src/x.ts and it as the link says") await coach.fieldKey(letter, { text: letter });
		await coach.fieldKey("enter");
		expect(coach.field()!.map(line => line.trim())).toContain("Right");
		expect(coach.field()!.map(line => line.trim())).toContain("right: add a page to [path]  [path] chưa có trang nào");
		expect(coach.requests).toHaveLength(1);
		await closePopup(coach);
	});

	test.each<[string, string, string[]]>([
		["a quote of both sentences", "the zebra is new. please add page", [
			"Better: the zebra is new. please add a page", "Fix 1 [articles]: the zebra is new. please add page → the zebra is new. please add a page",
		]],
		["a short quote over the sentence end", "we like the zebra. page is ready", [
			"Better: we like the zebra. a page is ready", "Fix 1 [articles]: zebra. page → zebra. a page",
		]],
		["a quote over a line break", "we like the zebra\nplease add page", [
			"Better: we like the zebra please add a page", "Fix 1 [articles]: the zebra please add page → the zebra please add a page",
		]],
		["a reason and a hint about the other sentence", "the zebra is new. please add page", [
			"Better: the zebra is new. please add a page", "Fix 1 [articles]: add page → add a page",
			"Why 1: khác với “zebra” ở câu trước", "Hint 1: Bạn đã viết the zebra. Còn ở đây?",
		]],
		["a change that goes over the sentence end", "it fail. zebra run", [
			"Better: it fails then run", "Fix 1 [sentence-structure]: fail. zebra run → fails then run",
		]],
	])("is kept without the other sentence: %s", async (_case, prompt, reply) => {
		await check(prompt, ...reply);
		expect(withCoachMemory(memory => memory.snapshot().prompts)).toBe(1);
		expect(storeBytes()).not.toContain("zebra");
	});

	test("is shown in review in place of a quote that goes over its end, with a reason that names its own words", async () => {
		const coach = await check(
			"the zebra is new. please add page",
			"Better: the zebra is new. please add a page", "Fix 1 [articles]: zebra is new. please add page → zebra is new. please add a page",
			"Why 1: “page” cần “a”, không “the”",
		);
		await reviewAfter(coach, 1);
		for (const letter of "please add page") await coach.fieldKey(letter, { text: letter });
		await coach.fieldKey("enter");
		expect(coach.field()!.map(line => line.trim())).toContain("still there: please add page → please add a page  “page” cần “a”, không “the”");
		await closePopup(coach);
	});

	test("comes back the next day, and 4 days after I fixed it in the panel", async () => {
		const reply = ["Better: please add a page", "Fix 1 [articles]: add page → add a page"];
		const shown = await check("please add page", ...reply);
		shown.pass(10_000);
		expect(await reviewAfter(shown, 1)).toContain("please add page");
		await closePopup(shown);
		withCoachMemory(memory => memory.reset(memory.beginCheck()));
		const fixed = await check("please add page", ...reply);
		await fix(fixed, "please add a page");
		expect((await reviewAfter(fixed, 3))[0]).toContain("English coach");
		await closePopup(fixed);
		expect(await reviewAfter(fixed, 1)).toContain("please add page");
		await closePopup(fixed);
	});

	test("asks for a slip whose neighbour was marked as not a mistake, and leaves the neighbour", async () => {
		const coach = await check("these file is ready", "Better: these files are ready", "Fix 1 [noun-number]: file → files", "Fix 2 [subject-verb-agreement]: is → are");
		withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("noun-number").examples[0]!.id, memory.beginCheck()));
		await reviewAfter(coach, 1);
		await coach.fieldKey("tab");
		expect(coach.field()!.map(line => line.trim())).toContain("these file are ready");
		await closePopup(coach);
	});

	test("shows a fix marked as not a mistake as the user wrote it, and goes with its last slip", async () => {
		const coach = await check(
			"we should updated it and add page",
			"Better: we should update it and add a page", "Fix 1 [verb-form]: should updated → should update", "Fix 2 [articles]: add page → add a page",
		);
		coach.pass(10_000);
		withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("verb-form").examples[0]!.id, memory.beginCheck()));
		await reviewAfter(coach, 1);
		await coach.fieldKey("tab");
		expect(coach.field()!.map(line => line.trim())).toContain("we should updated it and add a page");
		await closePopup(coach);
		setSystemTime(Date.now() + day);
		expect(withCoachMemory(memory => memory.snapshot().due)).toBe(1);
		withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("articles").examples[0]!.id, memory.beginCheck()));
		expect(withCoachMemory(memory => memory.snapshot().due)).toBe(0);
		expect(storeBytes()).not.toContain("we should");
	});
});

describe("a slip that is still there after my fix", () => {
	const LINE = "comes back in your next review";
	const long = `please add page ${"and check it again ".repeat(16)}`.trim();
	test.each<[string, string, boolean]>([
		["says that it comes back", "please add page", true],
		["does not when its sentence is too long to keep", long, false],
	])("%s", async (_case, prompt, comesBack) => {
		const coach = await check(prompt, `Better: ${prompt.replace("add page", "add a page")}`, "Fix 1 [articles]: add page → add a page");
		expect(coach.nativePanel()).not.toContain(LINE);
		await fix(coach, prompt);
		expect(coach.nativePanel()[1]).toBe("One to look at");
		expect(coach.nativePanel().includes(LINE)).toBe(comesBack);
		expect(coach.panel().includes(LINE)).toBe(comesBack);
	});
});
