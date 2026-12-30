import { Database } from "bun:sqlite";
import { afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { initTheme, Settings } from "@oh-my-pi/pi-coding-agent";
import * as host from "@oh-my-pi/pi-coding-agent";
import { getBaseConfigRoot } from "@oh-my-pi/pi-utils";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { type CoachMemory, openCoachMemory } from "../extensions/coach-memory";
import { englishCoachFixture, panelTree, pinHabit, until, withCoachMemory } from "./helpers/english-coach-session";
import { el } from "../extensions/panel-layout";
import { allNodes, writePluginSettings } from "./support";

const FIX = "Better: This works.\nFix 1: this work → This works\nWhy 1: Agreement";
const RULED_FIX = FIX.replace("Fix 1", "Fix 1 [subject-verb-agreement]");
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

test("a plain prompt reaches the main agent immediately and its private correction draws in both backends", async () => {
	const answer = Promise.withResolvers<string>();
	const coach = await fixture({ reply: () => answer.promise });
	const original = "it not work";
	const image = { type: "image" as const, mimeType: "image/png", data: "image-not-for-the-coach" };
	const messages = [...coach.main.messages];
	const result = await coach.input(original, { images: [image] });
	expect(result).toEqual([undefined]);
	expect(coach.lines()).toEqual([]);
	await until(() => coach.requests.length === 1);
	expect(coach.requests[0]!.model).toBe("small");
	expect(coach.requests[0]!.messages.filter((message: any) => message.role === "user")).toEqual([
		{ role: "user", content: original },
	]);
	expect(JSON.stringify(coach.requests)).not.toContain(image.data);
	expect(coach.requests[0]!.max_completion_tokens ?? coach.requests[0]!.max_tokens).toBe(2000);
	expect(coach.requests[0]!.reasoning_effort).toBe("low");
	answer.resolve("Better: It doesn't work.\nFix 1: it not work → It doesn't work\nWhy 1: Missing auxiliary verb");
	await until(() => coach.lines().length > 0);
	expect(coach.lines()).toEqual(["it not doesn't work.", "it not work → It doesn't work  Missing auxiliary verb"]);
	expect(coach.nativeText()).toEqual(["it not doesn't work."]);
	expect(coach.nativeHovers()).toEqual([
		{ text: "not doesn't", title: "not → doesn't: Missing auxiliary verb" },
	]);
	expect(coach.nativeSpans()[0]).toEqual([
		{ t: "it " }, { t: "not", s: "del" }, { t: " " }, { t: "doesn't", s: "ins" }, { t: " work" }, { t: ".", s: "ins" },
	]);
	expect([...coach.placements.entries()]).toEqual([["omp-tools.english-coach", { placement: "aboveEditor" }]]);
	expect(coach.main.messages).toEqual(messages);
	const usage = coach.main.sessionManager.getEntries().filter(entry => entry.type === "model_usage");
	expect(usage).toMatchObject([{ purpose: "english-coach", model: "small", usage: { input: 100, output: 10 } }]);
});

test.each(["No mistakes", "Not English"])("the %s outcome does not open a panel", async reply => {
	const coach = await fixture({ reply: () => reply });
	await coach.input("this work");
	await coach.checked();
	expect(coach.widgets.size).toBe(0);
	expect(coach.notices).toEqual([]);
});

test.each(["Here is some advice.", "Better: This works.", "Better: This works. 😀\nFix 1: this work → This works\nWhy 1: Agreement"])(
	"an unreadable reply %j shows a warning outside the panel",
	async reply => {
		const coach = await fixture({ reply: () => reply });
		await coach.input("this work");
		await until(() => coach.notices.length > 0);
		expect(coach.lines()).toEqual([]);
		expect(coach.notices[0]?.message).toContain("unreadable reply");
	},
);

test("a missing or malformed reason is left out, and the correction and the other reasons still show", async () => {
	pinHabit("word-order");
	const coach = await fixture({
		reply: () => [
			"Better: He opens a report in the app now.",
			"Fix 1 [subject-verb-agreement]: he open → He opens",
			"Fix 2 [articles]: open report → opens a report",
			"Fix 3 [articles]: in app → in the app",
			"Why 1: Chủ ngữ số ít",
			"Why 2: 😀",
			"Why 3: xem [[COACH_7]]",
			"Why 8: no such fix",
			"Why",
			"Note: a line of a kind nobody asked for",
		].join("\n"),
	});
	await coach.input("he open report in app now.");
	await until(() => coach.lines().length > 0 || coach.notices.length > 0);
	expect(coach.notices).toEqual([]);
	expect(coach.lines()).toEqual([
		"he open opens a report in the app now.",
		"he open → He opens  Chủ ngữ số ít",
		"open report → opens a report",
		"in app → in the app",
	]);
	expect(coach.nativeHovers()).toEqual([
		{ text: "open opens", title: "open → opens: Chủ ngữ số ít" },
		{ text: "a", title: "+ a" },
		{ text: "the", title: "+ the" },
	]);
});

test.each([
	["after its last fix", "Better: This works.\nFix 1: this work → This works", ["this work works.", "this work → This works"]],
	["in a reason", "Better: This works.\nFix 1: this work → This works\nWhy 1: Chủ ng", ["this work works.", "this work → This works  Chủ ng"]],
	["in a later line", "Better: This works.\nFix 1: this work → This works\nWhy 1: Agreement\nWh", ["this work works.", "this work → This works  Agreement"]],
])("a reply cut off %s still shows the correction", async (_place, reply, expected) => {
	const coach = await fixture({ reply: () => reply, finishReason: () => "length" });
	await coach.input("this work");
	await until(() => coach.lines().length > 0 || coach.notices.length > 0);
	expect(coach.notices).toEqual([]);
	expect(coach.lines()).toEqual(expected);
	expect(coach.requests).toHaveLength(1);
});

test("a reply cut off before its first fix warns that it was too long", async () => {
	const coach = await fixture({ reply: () => "Better: This wor", finishReason: () => "length" });
	await coach.input("this work");
	await until(() => coach.notices.length > 0);
	expect(coach.lines()).toEqual([]);
	expect(coach.notices[0]?.message).toContain("token limit");
});

test("each change explains its own mistake: listed in a plain terminal, on hover in Tern", async () => {
	const coach = await fixture({ reply: () => "Better: A user enters the wrong password.\nFix 1: user → A user\nFix 2: input → enters\nWhy 1: Missing article\nWhy 2: Word choice" });
	await coach.input("user input wrong password");
	await until(() => coach.lines().length > 0);
	expect(coach.lines()).toEqual(["A user input enters the wrong password.",
		"user → A user  Missing article",
		"input → enters  Word choice"]);
	expect(coach.nativeText()).toEqual(["A user input enters the wrong password."]);
	expect(coach.nativeHovers()).toEqual([
		{ text: "A", title: "+ A: Missing article" },
		{ text: "input enters the", title: "input → enters the: Word choice" },
	]);
});

test("a fix the model made up is not explained, and Tern lists no reasons below the sentence", async () => {
	const coach = await fixture({ reply: () => "Better: It works.\nFix 1: it work → It works\nFix 2: foo → bar\nWhy 1: Agreement\nWhy 2: Spelling" });
	await coach.input("it work");
	await until(() => coach.lines().length > 0);
	expect(coach.nativeText()).toEqual(["it work works."]);
	expect(coach.nativeHovers().map(hover => hover.title)).toEqual(["work → works.: Agreement"]);
	expect(coach.lines()).toEqual(["it work works.", "it work → It works  Agreement"]);
});

test("Tern explains a reported punctuation replacement but not an unreported period", async () => {
	const coach = await fixture({ reply: () => "Better: Wait, what now? Check again.\nFix 1 [punctuation]: ; → ,\nWhy 1: Use a comma" });
	await coach.input("Wait; what now? Check again");
	await until(() => coach.lines().length > 0);
	expect(coach.nativeText()).toEqual(["Wait, what now? Check again."]);
	expect(coach.nativeHovers()).toEqual([{ text: ",", title: "+ ,: Use a comma" }]);
});

test("a rewrite that keeps the prompt's paragraph breaks is read as one correction", async () => {
	pinHabit("word-order");
	const coach = await fixture({
		reply: () => "Better: It works.\n\nIt fails too.\n\nFix 1 [subject-verb-agreement]: it work → It works\nFix 2 [subject-verb-agreement]: it fail → It fails\nWhy 1: Agreement\nWhy 2: Agreement",
	});
	await coach.input("it work.\n\nit fail too.");
	await until(() => coach.lines().length > 0 || coach.notices.length > 0);
	expect(coach.notices).toEqual([]);
	expect(coach.nativeText()).toEqual(["it work works.", "it fail fails too."]);
});

function affected(memory: CoachMemory, rule: string): number {
	return memory.snapshot().habits.find(row => row.rule === rule)?.affectedPrompts ?? 0;
}

test.each([
	["List errors first, then list error again", "List errors first, then list errors again", "list error", "list errors"],
	["Keep this error on screen, then fix this error today", "Keep this error on screen, then fix these errors today", "this error", "these errors"],
])("Coach memory anchors repeated wording to the actual edit in %j", async (input, rewrite, original, corrected) => {
	pinHabit("word-order");
	const memory = openCoachMemory();
	try {
		const coach = await fixture({ reply: () => `Better: ${rewrite}\nFix 1 [noun-number]: ${original} → ${corrected}\nWhy 1: Plural nouns` });
		await coach.input(input);
		await until(() => coach.lines().length > 0);
		expect(coach.nativeHovers()).toHaveLength(1);
		expect(coach.nativeHovers()[0]?.title).toContain("Plural nouns");
		expect(affected(memory, "noun-number")).toBe(1);
		expect(memory.ruleDetail("noun-number").examples).toMatchObject([{ words: { before: original, after: corrected } }]);
	} finally {
		memory.close();
	}
});

test("Coach memory does not guess between two edits matching the same reported mistake", async () => {
	const memory = openCoachMemory();
	try {
		const coach = await fixture({
			reply: () => "Better: List errors here, then list errors there.\nFix 1 [noun-number]: list error → list errors\nWhy 1: Plural nouns",
		});
		await coach.input("List error here, then list error there.");
		await until(() => coach.lines().length > 0);
		expect(coach.nativeText()).toEqual(["List error errors here, then list error errors there."]);
		expect(coach.nativeHovers()).toEqual([]);
		expect(affected(memory, "noun-number")).toBe(0);
	} finally {
		memory.close();
	}
});

test("Coach memory counts grounded fixes without storing protected, unmatched or full-prompt examples", async () => {
	const memory = openCoachMemory();
	try {
		const coach = await fixture({
			reply: body => {
				const input = body.messages.at(-1).content as string;
				if (input === "add dashboard") {
					return "Better: add a dashboard\nFix 1 [articles]: add dashboard → add a dashboard\nWhy 1: Missing article";
				}
				return `Better: ${input.replace("add dashboard", "add a dashboard")}\nFix 1 [articles]: dashboard → a dashboard\nFix 2 [articles]: phantom → invented\nWhy 1: Missing article\nWhy 2: Missing article`;
			},
		});
		await coach.input("please add dashboard beside `private_key()`");
		await until(() => coach.lines().length > 0);
		expect(affected(memory, "articles")).toBe(1);
		expect(memory.ruleDetail("articles").examples).toMatchObject([{ words: { before: "dashboard", after: "a dashboard" } }]);
		await coach.input("add dashboard");
		await until(() => coach.lines().length > 0);
		expect(affected(memory, "articles")).toBe(2);
		expect(memory.ruleDetail("articles").examples[0]?.words).toBeUndefined();
	} finally {
		memory.close();
	}
});

test.each([
	["https://private.example/token", "https://private.example/token"],
	["src/private.ts", "src/private.ts"],
	["`privateCall()`", "privateCall"],
])("Coach memory counts the fix without storing model-added protected text %j", async (added, corrected) => {
	const memory = openCoachMemory();
	try {
		const coach = await fixture({
			reply: () => `Better: we need ${added} before the meeting\nFix 1 [spelling]: help → ${corrected}\nWhy 1: Spelling`,
		});
		await coach.input("we need help before the meeting");
		await until(() => coach.lines().length > 0);
		expect(affected(memory, "spelling")).toBe(1);
		const [example] = memory.ruleDetail("spelling").examples;
		expect(example).toBeDefined();
		expect(example?.words).toBeUndefined();
	} finally {
		memory.close();
	}
});

test.each([
	{ source: "rpc" },
	{ source: "extension" },
	{ mode: "rpc" },
	{ mode: "print" },
	{ mode: "acp" },
	{ hasUI: false },
	{ agent: { id: "worker", kind: "task" } },
	{ text: "/model sonnet" },
])("noninteractive, non-main, or command input does not start coaching: %j", async options => {
	const coach = await fixture();
	const context = { ...coach.ctx, ...options } as typeof coach.ctx;
	expect(await coach.input(options.text ?? "this work", { source: options.source as "rpc" | "extension" | undefined ?? "interactive" }, context)).toEqual([undefined]);
	await Bun.sleep(25);
	expect(coach.requests).toEqual([]);
	expect(coach.lines()).toEqual([]);
});

test("the project's englishCoach override is reloaded on a session switch", async () => {
	const coach = await fixture({ settings: { englishCoach: false } });
	await coach.input("this work");
	await Bun.sleep(25);
	expect(coach.requests).toEqual([]);
	expect(coach.lines()).toEqual([]);
	writePluginSettings(coach.ctx.cwd, { englishCoach: true });
	await coach.emit("session_switch");
	await coach.input("this work");
	await coach.checked();
	expect(coach.requests).toHaveLength(1);
	writePluginSettings(coach.ctx.cwd, { englishCoach: false });
	await coach.emit("session_switch");
	await coach.input("this work");
	await Bun.sleep(25);
	expect(coach.requests).toHaveLength(1);
});

test("a missing smol selector is refreshed once, warned once, and never uses the main model", async () => {
	const coach = await fixture();
	const provider = `coach-missing-${crypto.randomUUID()}`;
	let discoveries = 0;
	coach.main.modelRegistry.registerProvider(provider, {
		api: "openai-completions", apiKey: "fixture-key",
		fetchDynamicModels: async () => { discoveries++; return []; },
	});
	coach.settings.setModelRole("smol", `${provider}/absent`);
	await coach.input("this work");
	await until(() => coach.notices.length > 0);
	expect(coach.notices).toEqual([{ message: `@smol has no model (${provider}/absent). Coaching is off for this session.`, level: "warning" }]);
	expect(discoveries).toBe(1);
	const renders = coach.renders();
	await coach.input("another sentence");
	await Bun.sleep(25);
	expect(discoveries).toBe(1);
	expect(coach.renders()).toBe(renders);
	expect(coach.requests).toEqual([]);
	expect(coach.notices).toHaveLength(1);
	expect(coach.lines()).toEqual([]);
});

test("a provider refresh can find the smol model without using the main model", async () => {
	const coach = await fixture();
	const small = coach.ctx.models.resolve("@smol")!;
	const provider = `coach-discovery-${crypto.randomUUID()}`;
	let discoveries = 0;
	coach.main.modelRegistry.registerProvider(provider, {
		api: "openai-completions", apiKey: "fixture-key", baseUrl: small.baseUrl,
		fetchDynamicModels: async () => { discoveries++; return [{ ...small, id: "discovered", contextWindow: 128000, maxTokens: 4096 }]; },
	});
	coach.settings.setModelRole("smol", `${provider}/discovered`);
	expect(coach.ctx.models.resolve("@smol")).toBeUndefined();
	await coach.input("this work");
	await coach.checked();
	expect(coach.requests.map(body => body.model)).toEqual(["discovered"]);
	expect(discoveries).toBe(1);
});

test("credentials lost after smol resolution warn once and never send a request", async () => {
	const coach = await fixture();
	const model = coach.ctx.models.resolve("@smol")!;
	const credential = spyOn(coach.main.modelRegistry, "getApiKey").mockResolvedValue(undefined);
	try {
		await coach.input("this work");
		await until(() => coach.notices.length > 0);
		expect(coach.notices).toEqual([{ message: `@smol has no credential (${model.provider}/${model.id}). Coaching is off for this session.`, level: "warning" }]);
		await coach.input("another sentence");
		expect(coach.lines()).toEqual([]);
		await Bun.sleep(25);
		expect(coach.requests).toEqual([]);
	} finally {
		credential.mockRestore();
	}
});

test("a 301-token prompt is not sent, while a 300-token prompt is checked", async () => {
	const coach = await fixture();
	await coach.input(`${"a ".repeat(300)}a`);
	expect(coach.requests).toEqual([]);
	await coach.input(`${"a ".repeat(299)}a`);
	await coach.checked();
	expect(coach.requests).toHaveLength(1);
});

test("reasoning is disabled when the selected model permits it", async () => {
	const coach = await fixture();
	const small = coach.ctx.models.resolve("@smol")!;
	const provider = `coach-optional-reasoning-${crypto.randomUUID()}`;
	coach.main.modelRegistry.registerProvider(provider, {
		api: "openai-completions", apiKey: "fixture-key", baseUrl: small.baseUrl,
		models: [{
			...small, id: "optional-reasoning", contextWindow: 128000, maxTokens: 4096,
			thinking: { ...small.thinking!, requiresEffort: false },
			compat: { supportsReasoningEffort: true, reasoningDisableMode: "none-effort" },
		}],
	});
	coach.settings.setModelRole("smol", `${provider}/optional-reasoning`);
	await coach.input("This works.");
	await coach.checked();
	expect(coach.requests).toHaveLength(1);
	expect(coach.requests[0]!.reasoning_effort).toBe("none");
});

test("a provider error warns outside the panel and records its attempted usage", async () => {
	const coach = await fixture({ fail: ["small"] });
	await coach.input("this work");
	await until(() => coach.notices.length > 0);
	expect(coach.notices[0]?.message).toContain("fixture provider unavailable");
	expect(coach.lines()).toEqual([]);
	expect(coach.main.sessionManager.getEntries().filter(entry => entry.type === "model_usage")).toMatchObject([
		{ purpose: "english-coach", model: "small", stopReason: "error" },
	]);
});

test("a check continued after a repetition stop charges both requests to the private English coach ledger", async () => {
	let attempts = 0;
	const coach = await fixture({ finishReason: () => ++attempts === 1 ? "repetition" : "stop" });
	await coach.input("This works.");
	await coach.checked();
	expect(coach.requests.map(body => body.model)).toEqual(["small", "small"]);
	expect(coach.main.sessionManager.getEntries().filter(entry => entry.type === "model_usage")).toMatchObject([
		{ purpose: "english-coach", model: "small", stopReason: "stop", usage: { input: 200, output: 20 } },
	]);
	expect(coach.main.messages).toEqual([]);
});

test("usage is dropped when its initiating session changes while the provider is answering", async () => {
	const answer = Promise.withResolvers<string>();
	const coach = await fixture({ reply: () => answer.promise });
	await coach.input("This works.");
	await until(() => coach.requests.length === 1);
	const ledger = coach.main.sessionManager;
	ledger.newSession();
	answer.resolve("No mistakes");
	await Bun.sleep(30);
	expect(coach.lines()).toEqual([]);
	expect(ledger.getEntries().filter(entry => entry.type === "model_usage")).toEqual([]);
});

test("credential service errors warn without emoji or an input rejection", async () => {
	const coach = await fixture();
	const credential = spyOn(coach.main.modelRegistry, "getApiKey").mockRejectedValue(new Error("credential service unavailable ⚠️"));
	try {
		expect(await coach.input("This works.")).toEqual([undefined]);
		await until(() => coach.notices.length > 0);
		expect(coach.notices[0]?.message).toBe("English coach: Check failed: credential service unavailable ");
		expect(coach.lines()).toEqual([]);
		expect(coach.requests).toEqual([]);
	} finally {
		credential.mockRestore();
	}
});

test("a one-character rewrite is a valid correction", async () => {
	const coach = await fixture({ reply: () => "Better: a\nFix 1: an → a\nWhy 1: Article" });
	await coach.input("an");
	await until(() => coach.lines().length > 0);
	expect(coach.lines()).toEqual(["an a", "an → a  Article"]);
	expect(coach.nativeSpans()[0]).toEqual([{ t: "an", s: "del" }, { t: " " }, { t: "a", s: "ins" }]);
});

test("capitalization is never corrected: case-only mistakes are no mistakes, and case changes beside a real fix stay as typed", async () => {
	const clean = await fixture({ reply: () => "Better: I use Git Diff.\nFix 1: i → I\nFix 2: git diff → Git Diff\nWhy 1: Capitalization\nWhy 2: Capitalization" });
	await clean.input("i use git diff.");
	await clean.checked();
	expect(clean.lines()).toEqual([]);
	const mixed = await fixture({ reply: () => "Better: It fails in Git Diff.\nFix 1: it fail → It fails\nWhy 1: Agreement" });
	await mixed.input("it fail in git diff");
	await until(() => mixed.lines().length > 0);
	expect(mixed.nativeText()).toEqual(["it fail fails in git diff."]);
	expect(mixed.nativeHovers()).toEqual([{ text: "fail fails", title: "fail → fails: Agreement" }]);
});

test("a project's token limit skips longer prompts and caps replies for prompts at or below the limit", async () => {
	const coach = await fixture({ settings: { englishCoachMaxTokens: 4 } });
	await coach.input("a a a a a");
	expect(coach.lines()).toEqual([]);
	expect(coach.requests).toEqual([]);
	await coach.input("a a a a");
	await coach.checked();
	expect(coach.requests).toHaveLength(1);
	expect(coach.requests[0]!.max_completion_tokens ?? coach.requests[0]!.max_tokens).toBe(224);
	await coach.input("a a a");
	await coach.checked(2);
	expect(coach.requests).toHaveLength(2);
});

test("a session switch reloads the token limit from the new project's plugin overrides", async () => {
	const coach = await fixture({ settings: { englishCoachMaxTokens: 4 } });
	await coach.input("a a a a");
	await coach.checked();
	expect(coach.requests[0]!.max_completion_tokens ?? coach.requests[0]!.max_tokens).toBe(224);
	const other = await fixture({ settings: { englishCoachMaxTokens: 6 } });
	const context = { ...coach.ctx, cwd: other.ctx.cwd };
	await coach.emit("session_switch", {}, context);
	await coach.input("a a a a a a a", {}, context);
	expect(coach.lines()).toEqual([]);
	expect(coach.requests).toHaveLength(1);
	await coach.input("a a a a a a", {}, context);
	await coach.checked(2);
	expect(coach.requests).toHaveLength(2);
	expect(coach.requests[1]!.max_completion_tokens ?? coach.requests[1]!.max_tokens).toBe(236);
});

test.each([0, -1, "4", null, true])("an invalid token limit %j warns once and disables coaching for the session", async limit => {
	const coach = await fixture({ settings: { englishCoachMaxTokens: limit } });
	expect(coach.notices[0]?.message).toBe("englishCoachMaxTokens must be a positive number. Coaching is off for this session.");
	expect(coach.requests).toEqual([]);
	await coach.input("This works.");
	expect(coach.lines()).toEqual([]);
	const renders = coach.renders();
	await coach.input("Another sentence.");
	await Bun.sleep(25);
	expect(coach.requests).toEqual([]);
	expect(coach.renders()).toBe(renders);
	expect(coach.lines()).toEqual([]);
});

test.each([
	[undefined, "Vietnamese"],
	["Japanese", "Japanese"],
])("reasons are asked for in the englishCoachLanguage %j", async (setting, language) => {
	const coach = await fixture({ settings: setting === undefined ? {} : { englishCoachLanguage: setting } });
	await coach.input("this work");
	await coach.checked();
	const system = JSON.stringify(coach.requests[0]!.messages.filter((message: any) => message.role !== "user"));
	expect(system).toContain(language);
	expect(system).not.toMatch(/\{\{\w+\}\}/);
});

test.each(["", "  ", 3])("an invalid englishCoachLanguage %j warns once and disables coaching for the session", async setting => {
	const coach = await fixture({ settings: { englishCoachLanguage: setting } });
	expect(coach.notices[0]?.message).toBe("englishCoachLanguage must name a language. Coaching is off for this session.");
	await coach.input("This works.");
	await Bun.sleep(25);
	expect(coach.requests).toEqual([]);
});

describe("English coach submission cancellation", () => {
	test("a newer prompt aborts the pending request and keeps only its own outcome", async () => {
		const first = Promise.withResolvers<string>();
		const second = Promise.withResolvers<string>();
		const coach = await fixture({
			reply: body => body.messages.at(-1).content === "first prompt" ? first.promise : second.promise,
		});
		try {
			await coach.input("first prompt");
			await until(() => coach.requests.length === 1);
			expect(coach.abortedRequests).toEqual([]);
			expect(await coach.input("second prompt")).toEqual([undefined]);
			expect(coach.lines()).toEqual([]);
			await until(() => coach.requests.length === 2 && coach.abortedRequests.length === 1);
			expect(coach.abortedRequests[0]!.messages.at(-1).content).toBe("first prompt");
			second.resolve("No mistakes");
			await coach.checked();
			first.resolve("Better: First prompt.\nFix 1: first → First\nWhy 1: Capitalization");
			await Bun.sleep(30);
			expect(coach.lines()).toEqual([]);
		} finally {
			first.resolve("No mistakes");
			second.resolve("No mistakes");
		}
	});

	test.each(["/model sonnet", "/btw", ""])("an unchecked submission %j aborts the request and removes its panel", async text => {
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		try {
			await coach.input("pending prompt");
			await until(() => coach.requests.length === 1);
			expect(await coach.input(text)).toEqual([undefined]);
			await until(() => coach.abortedRequests.length === 1);
			expect(coach.lines()).toEqual([]);
			answer.resolve("No mistakes");
			await Bun.sleep(30);
			expect(coach.requests).toHaveLength(1);
			expect(coach.lines()).toEqual([]);
		} finally {
			answer.resolve("No mistakes");
		}
	});

	test("an unchecked command ends a completed correction, and the next prompt opens a new panel", async () => {
		const coach = await fixture({ reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		await coach.input("/model sonnet");
		expect(coach.lines()).toEqual([]);
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		expect(coach.requests).toHaveLength(2);
	});

	test.each(["session_before_switch", "session_switch", "session_before_branch", "session_tree", "session_shutdown"])(
		"%s aborts the pending request and removes its panel without a late outcome",
		async event => {
			const answer = Promise.withResolvers<string>();
			const coach = await fixture({ reply: () => answer.promise });
			try {
				await coach.input("pending prompt");
				await until(() => coach.requests.length === 1);
				await coach.emit(event);
				await until(() => coach.abortedRequests.length === 1);
				expect(coach.lines()).toEqual([]);
				answer.resolve("No mistakes");
				await Bun.sleep(30);
				expect(coach.lines()).toEqual([]);
			} finally {
				answer.resolve("No mistakes");
			}
		},
	);

	test("a session switch removes a completed outcome and permits a fresh panel", async () => {
		const coach = await fixture({ reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		await coach.emit("session_switch");
		expect(coach.lines()).toEqual([]);
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		expect(coach.requests).toHaveLength(2);
	});

	test("failure to open a correction warns without rejecting input", async () => {
		const coach = await fixture({ reply: () => FIX });
		const widget = spyOn(coach.ctx.ui, "setWidget").mockImplementationOnce(() => {
			throw new Error("panel unavailable");
		});
		try {
			expect(await coach.input("this work")).toEqual([undefined]);
			await until(() => coach.notices.length > 0);
			expect(coach.notices[0]?.message).toContain("panel unavailable");
			expect(coach.lines()).toEqual([]);
		} finally {
			widget.mockRestore();
		}
	});

	test("failure to remove an old panel is reported without rejecting input dispatch", async () => {
		const coach = await fixture({ reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		const widget = spyOn(coach.ctx.ui, "setWidget").mockImplementationOnce(() => {
			throw new Error("panel cleanup failed");
		});
		try {
			expect(await coach.input("/model sonnet")).toEqual([undefined]);
			expect(coach.notices[0]?.message).toContain("panel cleanup failed");
			expect(coach.requests).toHaveLength(1);
		} finally {
			widget.mockRestore();
		}
	});

	test("a cancelled credential lookup cannot warn or disable the next check", async () => {
		const lookup = Promise.withResolvers<string | undefined>();
		const coach = await fixture();
		const credential = spyOn(coach.main.modelRegistry, "getApiKey").mockImplementationOnce(() => lookup.promise);
		try {
			await coach.input("first prompt");
			await coach.input("second prompt");
			await coach.checked();
			lookup.resolve(undefined);
			await Bun.sleep(30);
			expect(coach.lines()).toEqual([]);
			await coach.input("third prompt");
			await coach.checked(2);
			expect(coach.lines()).toEqual([]);
			expect(coach.notices).toEqual([]);
		} finally {
			lookup.resolve(undefined);
			credential.mockRestore();
		}
	});

	test("a cancelled credential error cannot replace the newest outcome", async () => {
		const lookup = Promise.withResolvers<string | undefined>();
		const coach = await fixture();
		const credential = spyOn(coach.main.modelRegistry, "getApiKey").mockImplementationOnce(() => lookup.promise);
		try {
			await coach.input("first prompt");
			await coach.input("second prompt");
			await coach.checked();
			lookup.reject(new Error("old credential error"));
			await Bun.sleep(30);
			expect(coach.lines()).toEqual([]);
			expect(coach.notices).toEqual([]);
			expect(coach.requests).toHaveLength(1);
		} finally {
			lookup.resolve(undefined);
			credential.mockRestore();
		}
	});

	test("a cancelled provider refresh cannot warn or disable the next check", async () => {
		const refresh = Promise.withResolvers<void>();
		const coach = await fixture();
		const smol = coach.settings.getModelRole("smol");
		coach.settings.setModelRole("smol", "missing-coach-provider/absent");
		const discovery = spyOn(coach.main.modelRegistry, "refreshDiscoverableProviders").mockImplementationOnce(() => refresh.promise);
		try {
			await coach.input("first prompt");
			expect(discovery).toHaveBeenCalledTimes(1);
			coach.settings.setModelRole("smol", smol);
			await coach.input("second prompt");
			await coach.checked();
			refresh.resolve();
			await Bun.sleep(30);
			expect(coach.lines()).toEqual([]);
			expect(coach.notices).toEqual([]);
			expect(coach.requests).toHaveLength(1);
		} finally {
			refresh.resolve();
			discovery.mockRestore();
		}
	});
});

describe("bounded English coach panel", () => {
	const input = Array.from({ length: 24 }, (_, index) => `fix word${index}`).join("\n");
	const reply = [
		`Better: ${Array.from({ length: 24 }, (_, index) => `fix correction${index}`).join(" ")}`,
		...Array.from({ length: 24 }, (_, index) => `Fix ${index + 1}: word${index} → correction${index}`),
		...Array.from({ length: 24 }, (_, index) => `Why ${index + 1}: Word choice`),
	].join("\n");

	test("a long correction keeps every line and caps its scroll body at forty percent of the terminal", async () => {
		const coach = await fixture({ reply: () => reply });
		await coach.input(input);
		await until(() => coach.lines().length > 0);
		const lines = coach.lines();
		expect(lines.slice(0, 2)).toEqual(["fix word0 correction0", "fix word1 correction1"]);
		expect(lines).toContain("fix word23 correction23");
		expect(lines.at(-1)).toBe("word23 → correction23  Word choice");
		const body = () => allNodes(panelTree([...coach.widgets.values()][0]!)).find(node => node.p.role === "omp-tools.panel-body");
		expect(body()?.p.max).toEqual({ lines: 11 });
		coach.resize(4);
		expect(body()?.p.max).toEqual({ lines: 1 });
	});

	test("Tern keeps the full correction text and explains each change on hover", async () => {
		const coach = await fixture({ reply: () => reply });
		await coach.input(input);
		await until(() => coach.lines().length > 0);
		const native = coach.nativeText();
		expect(native).toContain("fix word0 correction0");
		expect(native).toContain("fix word23 correction23");
		expect(coach.nativeHovers().at(-1)?.title).toBe("word23 → correction23: Word choice");
	});
});

describe("closing the English coach panel", () => {
	test("a running check has no panel and does not take Escape from the composer", async () => {
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		await coach.input("this work");
		await until(() => coach.requests.length === 1);
		expect(coach.key("\x1b")).toBe(false);
		expect(coach.widgets.size).toBe(0);
		answer.resolve(FIX);
		await until(() => coach.lines().length > 0);
	});

	test("Esc keeps the panel while the editor has text, omp's ask dialog or turn-end form is open, or a tool approval waits", async () => {
		const coach = await fixture({ reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		coach.type("draft");
		expect(coach.key("\x1b")).toBe(false);
		coach.type("");
		await coach.ask("tool_execution_start");
		expect(coach.key("\x1b")).toBe(false);
		expect(coach.lines()[0]).toBe("this work works.");
		await coach.ask("tool_execution_end");
		await coach.emit("tool_approval_requested", { toolCallId: "approve-1", toolName: "generate_image" });
		expect(coach.key("\x1b")).toBe(false);
		await coach.emit("tool_approval_resolved", { toolCallId: "approve-1", toolName: "generate_image", approved: false });
		// omp asks a reply's closing question in its own form, without an ask call.
		let pendingForm = true;
		Object.defineProperty(coach.main, "hasPendingYieldAsk", { get: () => pendingForm });
		expect(coach.key("\x1b")).toBe(false);
		pendingForm = false;
		expect(coach.key("\x1b")).toBe(true);
		expect(coach.widgets.size).toBe(0);
	});

	test("Esc still closes the panel after a conversation switch drops omp's terminal input listeners", async () => {
		const coach = await fixture({ reply: () => FIX });
		coach.dropTerminalInput();
		await coach.emit("session_switch");
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		expect(coach.key("\x1b")).toBe(true);
		expect(coach.widgets.size).toBe(0);
	});

	test("the panel closes on a remapped interrupt key, on Escape only while the interrupt has no key, and never on Ctrl+C", async () => {
		const keymap = host.getKeybindings();
		try {
			host.setKeybindings(host.KeybindingsManager.inMemory({ "app.interrupt": "ctrl+x" }));
			const coach = await fixture({ reply: () => FIX });
			await coach.input("this work");
			await until(() => coach.lines().length > 0);
			expect(coach.key("\x1b")).toBe(false);
			expect(coach.key("\x03")).toBe(false);
			expect(coach.lines()[0]).toBe("this work works.");
			expect(coach.key("\x18")).toBe(true);
			expect(coach.widgets.size).toBe(0);

			host.setKeybindings(host.KeybindingsManager.inMemory({ "app.interrupt": [] }));
			await coach.input("this work");
			await until(() => coach.lines().length > 0);
			expect(coach.key("\x1b")).toBe(true);
			expect(coach.widgets.size).toBe(0);

			host.setKeybindings(host.KeybindingsManager.inMemory({ "app.interrupt": ["ctrl+c", "ctrl+x"] }));
			await coach.input("this work");
			await until(() => coach.lines().length > 0);
			expect(coach.key("\x03")).toBe(false);
			expect(coach.key("\x1b")).toBe(false);
			expect(coach.lines()[0]).toBe("this work works.");
			expect(coach.key("\x18")).toBe(true);
		} finally {
			host.setKeybindings(keymap);
		}
	});

	test("clicking the esc hint in Tern closes the panel", async () => {
		const coach = await fixture({ reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		coach.click("esc close");
		expect(coach.widgets.size).toBe(0);
	});
});

test("in Tern the correction counts its fixes above the sentence, without buttons or key boxes", async () => {
	const coach = await fixture({
		reply: () => "Better: can you explain to me how the cache works?\nFix 1: explain me → explain to me\nFix 2: cache work → cache works\nWhy 1: thiếu giới từ\nWhy 2: chủ ngữ số ít",
	});
	await coach.input("can you explain me how the cache work?");
	await until(() => coach.lines().length > 0);
	expect(coach.nativePanel()).toEqual(["coach", "2 small fixes", "esc close", "can you explain to me how the cache work works?"]);
	const kinds = allNodes(panelTree(coach.widgets.get("omp-tools.english-coach")!, true)).map(node => node.k);
	expect(kinds).not.toContain("button");
	expect(kinds).not.toContain("kbd");
});

async function freshStore(run: (store: string) => Promise<void>): Promise<void> {
	const dir = mkdtempSync(join(tmpdir(), "coach-store-test-"));
	const previous = process.env.PI_CONFIG_DIR;
	process.env.PI_CONFIG_DIR = relative(homedir(), dir);
	try {
		await run(join(dir, "coach", "memory.sqlite"));
	} finally {
		process.env.PI_CONFIG_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	}
}

const panelNode = () => el("text", { text: "Which page?" });

describe("a question about the current habit", () => {
	const PROMPT = "it work now. please add dashboard to settings page! then open note";
	const BETTER = "it works now. please add a dashboard to the settings page! then open the note";
	const FIXES = [
		"Fix 1 [subject-verb-agreement]: it work → it works",
		"Fix 2 [articles]: add dashboard → add a dashboard",
		"Fix 3 [articles]: settings page → the settings page",
		"Fix 4 [articles]: open note → open the note",
		"Why 1: chủ ngữ số ít",
		"Why 2: nhắc lần đầu",
		"Why 3: chỉ có một trang",
		"Why 4: ghi chú đã biết",
	];
	const HINTS = [
		"Hint 1: Chủ ngữ là ngôi nào?",
		"Hint 2: Danh từ đếm được số ít cần một từ đứng trước.",
		"Hint 3: Người đọc biết trang nào không?",
		"Hint 4: Ghi chú nào?",
	];
	const reply = (extras: readonly string[] = HINTS) => [`Better: ${BETTER}`, ...FIXES, ...extras].join("\n");
	const ANSWER = [
		"it work works now. please add a dashboard to the settings page! then open the note",
		"it work → it works  chủ ngữ số ít",
		"add dashboard → add a dashboard  nhắc lần đầu",
		"settings page → the settings page  chỉ có một trang",
		"open note → open the note  ghi chú đã biết",
	];
	const outcomes = () => {
		const db = new Database(join(getBaseConfigRoot(), "coach", "memory.sqlite"), { readonly: true });
		try {
			return db.query<{ outcome: string }, []>("SELECT outcome FROM questions ORDER BY id").all().map(row => row.outcome);
		} finally {
			db.close();
		}
	};
	async function asked(options: Parameters<typeof englishCoachFixture>[0] = {}) {
		const coach = await fixture({ reply: () => reply(), ...options });
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0 || coach.notices.length > 0);
		return coach;
	}

	test("marks its slips in the first sentence that has one, with a hint and a countdown, and gives nothing else away", async () => {
		const coach = await asked();
		expect(coach.notices).toEqual([]);
		expect(coach.panel()).toEqual([
			"Your turn · 2 words are missing",
			"please add ___ dashboard to ___ settings page!",
			"Danh từ đếm được số ít cần một từ đứng trước.",
			"alt+w fix it · esc close · the answer shows in 10 s",
		]);
		expect(coach.nativePanel()).toEqual([
			"coach", "Your turn", "alt+w fix it", "esc close",
			"please add   dashboard to   settings page!",
			"Danh từ đếm được số ít cần một từ đứng trước.",
			"answer in 10 s",
		]);
		for (const native of [false, true]) {
			const panel = JSON.stringify(panelTree(coach.widgets.get("omp-tools.english-coach")!, native)).replaceAll("\u00a0", " ");
			for (const secret of ["add a", "the settings", "works", "the note", "nhắc", "chỉ có", "hovercard"]) expect(panel).not.toContain(secret);
		}
		expect(outcomes()).toEqual(["offered"]);
	});

	test("shows the answer with every fix of the prompt after 10 seconds", async () => {
		const coach = await asked();
		coach.pass(9_000);
		expect(coach.panel().at(-1)).toBe("alt+w fix it · esc close · the answer shows in 1 s");
		expect(coach.nativePanel().at(-1)).toBe("answer in 1 s");
		expect(outcomes()).toEqual(["offered"]);
		coach.pass(1_000);
		expect(coach.lines()).toEqual(ANSWER);
		expect(coach.nativePanel()).toEqual([
			"coach", "4 small fixes", "esc close", ANSWER[0]!,
			"add a dashboard", "nhắc lần đầu", "the settings page", "chỉ có một trang",
		]);
		expect(coach.nativeHovers().map(hover => hover.title)).toEqual([
			"work → works: chủ ngữ số ít", "+ a: nhắc lần đầu", "+ the: chỉ có một trang", "+ the: ghi chú đã biết",
		]);
		expect(outcomes()).toEqual(["ignored"]);
		expect(coach.timers()).toBe(0);
	});

	test("shows the answer at once on a click on the countdown", async () => {
		const coach = await asked();
		coach.pass(3_000);
		coach.click("answer in 7 s");
		expect(coach.lines()).toEqual(ANSWER);
		expect(coach.timers()).toBe(0);
		expect(outcomes()).toEqual(["shown"]);
		coach.click("a");
		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("3 small fixes"));
		expect(coach.nativePanel()).not.toContain("add a dashboard");
	});

	test.each<[string, (coach: Awaited<ReturnType<typeof asked>>) => unknown]>([
		["Esc", coach => coach.key("\x1b")],
		["the close hint", coach => coach.click("esc close")],
		["the next prompt", coach => coach.input("/model sonnet")],
		["a session change", coach => coach.emit("session_before_switch")],
		["a branch", coach => coach.emit("session_before_branch")],
	])("%s closes it and stops its timer, and it counts only as offered", async (_way, close) => {
		const coach = await asked();
		coach.type("draft");
		expect(coach.key("\x1b")).toBe(false);
		expect(coach.timers()).toBe(1);
		coach.type("");
		await close(coach);
		expect(coach.widgets.size).toBe(0);
		expect(coach.timers()).toBe(0);
		coach.pass(20_000);
		expect(coach.widgets.size).toBe(0);
		expect(outcomes()).toEqual(["offered"]);
	});

	test.each<[string, readonly string[], string[]]>([
		["is missing", HINTS.slice(2), []],
		["is cut off", ["Hint 2"], []],
		["is broken", ["Hint 2 Danh từ", "Hint 2: 😀", ...HINTS.slice(2)], []],
		["holds a hidden word", ["Hint 2: Dùng A hay an?"], []],
		["holds the hidden word of another gap", ["Hint 2: Một từ như 'the'."], []],
		["holds a hidden word inside another word", ["Hint 2: Danh từ nào? Then thế nào?"], ["Danh từ nào? Then thế nào?"]],
		["writes its accents apart", ["Hint 2: Ba\u0323n cho\u0323n tu\u031b\u0300 na\u0300o?"], ["Ba\u0323n cho\u0323n tu\u031b\u0300 na\u0300o?"]],
	])("when the hint of its first slip %s, the question shows only a safe hint", async (_case, extras, hint) => {
		const coach = await asked({ reply: () => reply(extras) });
		expect(coach.notices).toEqual([]);
		expect(coach.lines()).toEqual(["please add ___ dashboard to ___ settings page!", ...hint]);
	});

	test("marks the user's own words where one must change, and leaves other slips of the sentence as typed", async () => {
		pinHabit("verb-form");
		const coach = await fixture({
			reply: () => [
				"Better: we should update the page in [[COACH_1]] or its tests, [[COACH_2]]. today. then merge",
				"Fix 1 [verb-form]: should updated → should update",
				"Fix 2 [articles]: page → the page",
				"Fix 3 [prepositions]: on [[COACH_1]] → in [[COACH_1]]",
			].join("\n"),
		});
		await coach.input("we should updated page on src/app.ts or its tests, e.g. today. then merge");
		await until(() => coach.lines().length > 0);
		expect(coach.panel().slice(0, 2)).toEqual(["Your turn · 1 place to fix", "we should updated page on src/app.ts or its tests, e.g. today."]);
		expect(coach.nativeSpans()[0]!.filter(span => span.s)).toEqual([{ t: "updated", s: "accent" }, { t: "src/app.ts", s: "dim" }, { t: "e.g", s: "dim" }]);
	});

	test("a prompt without a slip of the habit shows its corrections at once", async () => {
		pinHabit("word-order");
		const coach = await asked();
		expect(coach.lines()).toEqual(ANSWER);
		expect(coach.timers()).toBe(0);
		expect(outcomes()).toEqual([]);
	});

	test("a reset in another pane closes a waiting question, and its outcome is not written", async () => {
		const coach = await asked();
		const other = openCoachMemory();
		try {
			expect(other.reset(other.beginCheck())).toBe(true);
			coach.pass(1_000);
			expect(coach.widgets.size).toBe(0);
			expect(coach.timers()).toBe(0);

			await coach.input(PROMPT);
			await until(() => coach.lines().length > 0);
			expect(other.reset(other.beginCheck())).toBe(true);
			coach.click("answer in 10 s");
			expect(coach.widgets.size).toBe(0);
			expect(outcomes()).toEqual([]);
			expect(other.snapshot()).toMatchObject({ prompts: 0, habit: undefined });
		} finally {
			other.close();
		}
	});

	test("leaves out a slip that another pane marks as not a mistake, and ends without one", async () => {
		const coach = await asked();
		const mark = (index: number) => withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("articles").examples[index]!.id, memory.beginCheck()));
		mark(2);
		coach.pass(1_000);
		expect(coach.lines()[0]).toBe("please add dashboard to ___ settings page!");
		expect(coach.lines().join(" ")).not.toContain("Danh từ");
		expect(coach.panel().at(-1)).toContain("the answer shows in 9 s");
		mark(1);
		coach.pass(1_000);
		expect(coach.lines()).toEqual([
			"it work works now. please add dashboard to settings page! then open the note", "it work → it works  chủ ngữ số ít", "open note → open the note  ghi chú đã biết",
		]);
		expect(coach.timers()).toBe(0);
		expect(outcomes()).toEqual(["offered"]);
	});

	test("shows an answer without a fix that another pane marked a moment ago", async () => {
		const coach = await asked();
		withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("subject-verb-agreement").examples[0]!.id, memory.beginCheck()));
		coach.click("answer in 10 s");
		expect(coach.lines()).toEqual([ANSWER[0]!.replace("work works", "work"), ...ANSWER.slice(2)]);
	});

	test("a reset while the check runs leaves the plain correction, and nothing of it is recorded", async () => {
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		await coach.input(PROMPT);
		await until(() => coach.requests.length === 1);
		const other = openCoachMemory();
		try {
			expect(other.reset(other.beginCheck())).toBe(true);
			answer.resolve(reply());
			await until(() => coach.lines().length > 0);
			expect(coach.lines()).toEqual(ANSWER);
			expect(other.snapshot()).toMatchObject({ prompts: 0, habit: undefined });
			expect(outcomes()).toEqual([]);
		} finally {
			other.close();
		}
	});

	test.each<[string, "getApiKey" | "refreshDiscoverableProviders" | undefined]>([
		["right after the submission", undefined],
		["while the credential is looked up", "getApiKey"],
		["while the model is looked up", "refreshDiscoverableProviders"],
	])("a reset %s leaves nothing of the prompt from before it", async (_when, lookup) => {
		pinHabit("articles");
		const coach = await fixture({ reply: () => reply() });
		const waiting = Promise.withResolvers<void>();
		const resume = Promise.withResolvers<void>();
		const registry = coach.ctx.modelRegistry;
		const original = lookup && (registry[lookup] as (...args: unknown[]) => Promise<unknown>).bind(registry);
		const held = lookup && spyOn(registry, lookup).mockImplementation((async (...args: unknown[]) => {
			waiting.resolve();
			await resume.promise;
			return original!(...args);
		}) as never);
		let resolved = 0;
		const { resolve } = coach.ctx.models;
		const ctx = lookup === "refreshDiscoverableProviders"
			? Object.create(coach.ctx, { models: { value: { resolve: (spec: string) => resolved++ === 0 ? undefined : resolve(spec) } } })
			: coach.ctx;
		const other = openCoachMemory();
		try {
			await coach.input(PROMPT, {}, ctx);
			if (lookup) await waiting.promise;
			expect(other.reset(other.beginCheck())).toBe(true);
			resume.resolve();
			await until(() => coach.lines().length > 0);
			expect(coach.lines()).toEqual(ANSWER);
			expect(other.snapshot()).toMatchObject({ prompts: 0, habit: undefined, habits: [] });
			expect(outcomes()).toEqual([]);
		} finally {
			held?.mockRestore();
			other.close();
		}
	});

	test("while the store is locked the answer still shows on time, and its outcome is saved after the lock", async () => {
		await freshStore(async store => {
			const coach = await asked();
			const other = new Database(store);
			try {
				other.run("BEGIN EXCLUSIVE");
				coach.pass(10_000);
				expect(coach.lines()).toEqual(ANSWER);
				other.run("COMMIT");
				await until(() => outcomes()[0] === "ignored");
			} finally {
				other.close();
				await coach.emit("session_shutdown");
			}
		});
	});
});

describe("writing the fix in the composer's place", () => {
	const PROMPT = "it work now. please add dashboard to settings page! then open note";
	const SENTENCE = "please add dashboard to settings page!";
	const REPLY = [
		"Better: it works now. please add a dashboard to the settings page! then open the note",
		"Fix 1 [subject-verb-agreement]: it work → it works",
		"Fix 2 [articles]: add dashboard → add a dashboard",
		"Fix 3 [articles]: settings page → the settings page",
		"Fix 4 [articles]: open note → open the note",
		"Why 1: chủ ngữ số ít",
		"Why 2: nhắc lần đầu",
		"Why 3: chỉ có một trang",
		"Why 4: ghi chú đã biết",
		"Hint 2: Danh từ đếm được số ít cần một từ đứng trước.",
	].join("\n");
	const ANSWER = "it work works now. please add a dashboard to the settings page! then open the note";
	const stored = () => {
		const db = new Database(join(getBaseConfigRoot(), "coach", "memory.sqlite"), { readonly: true });
		try {
			return {
				questions: db.query<{ outcome: string }, []>("SELECT outcome FROM questions ORDER BY id").all().map(row => row.outcome),
				slips: db.query<{ outcome: string }, []>("SELECT outcome FROM answers ORDER BY fix_id").all().map(row => row.outcome),
			};
		} finally {
			db.close();
		}
	};
	async function asked(options: Parameters<typeof englishCoachFixture>[0] = {}) {
		const coach = await fixture({ reply: () => REPLY, ...options });
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0 || coach.notices.length > 0);
		return coach;
	}
	type Coach = Awaited<ReturnType<typeof asked>>;

	test.each<[string, (coach: Coach) => Promise<unknown>]>([
		["Alt+W", coach => coach.shortcut("alt+w")],
		["a click on a gap", async coach => { coach.click(""); await Bun.sleep(0); }],
		["a click on the key hint", async coach => { coach.click("alt+w fix it"); await Bun.sleep(0); }],
		["/english-coach fix", coach => coach.command("/english-coach fix")],
	])("%s opens it with the sentence as the user wrote it, in place of the panel", async (_way, open) => {
		const coach = await asked();
		expect(coach.nativePanel().slice(0, 4)).toEqual(["coach", "Your turn", "alt+w fix it", "esc close"]);
		expect(coach.panel().at(-1)).toBe("alt+w fix it · esc close · the answer shows in 10 s");
		await open(coach);
		expect(coach.fieldText()).toBe(SENTENCE);
		expect(coach.widgets.size).toBe(0);
		expect(coach.field(true)?.filter(Boolean)).toEqual(["coach", "Write it the right way", "enter check", "esc back", "only you see this"]);
		expect(coach.field()?.filter(Boolean)).toEqual(["Write it the right way", "enter check · tab show the answer · esc back · only you see this"]);
		expect(coach.requests).toHaveLength(1);
		expect(stored()).toEqual({ questions: ["offered"], slips: [] });
	});

	test("a click on the user's own marked word opens it too", async () => {
		pinHabit("verb-form");
		const coach = await fixture({ reply: () => "Better: we should update `page.ts` today\nFix 1 [verb-form]: should updated → should update".replace("`page.ts`", "[[COACH_1]]") });
		await coach.input("we should updated `page.ts` today");
		await until(() => coach.lines().length > 0);
		coach.click("updated");
		await Bun.sleep(0);
		expect(coach.fieldText()).toBe("we should updated `page.ts` today");
	});

	test("when omp reports a conflict for Alt+W, the panel names the command, which keeps the question", async () => {
		const coach = await asked({ conflicts: { "alt+w": { kind: "reserved" } } });
		expect(coach.panel().at(-1)).toBe("/english-coach fix · esc close · the answer shows in 10 s");
		expect(coach.nativePanel().slice(2, 4)).toEqual(["/english-coach fix", "esc close"]);
		await coach.command("/english-coach fix");
		await coach.fieldKey("escape");
		expect(coach.lines()[0]).toBe("please add ___ dashboard to ___ settings page!");
	});

	test.each<[string, string, string, string[], string[]]>([
		["both fixed, whatever the case, spaces and end punctuation", "Please  add A dashboard to the settings page.", "Right, both", ["right", "right"],
			["add a dashboard", "nhắc lần đầu", "the settings page", "chỉ có một trang"]],
		["one left as it was", "please add a dashboard to settings page!", "One right, one to look at", ["right", "still"],
			["you wrote “settings page”", "chỉ có một trang"]],
		["nothing changed", "please add dashboard to settings page!", "Two to look at", ["still", "still"],
			["you wrote “add dashboard”", "nhắc lần đầu", "you wrote “settings page”", "chỉ có một trang"]],
		["another word in a gap", "please add this dashboard to the settings page", "One right, one to look at", ["different", "right"],
			["you wrote “add this dashboard”", "add a dashboard  nhắc lần đầu"]],
		["words beside a gap that make the slip go away", "please add dashboards to our settings page", "Two to look at", ["different", "different"],
			["you wrote “add dashboards”", "add a dashboard  nhắc lần đầu", "you wrote “to our settings page”", "the settings page  chỉ có một trang"]],
		["a later word that makes the slip go away", "please add a dashboard to settings pages", "One right, one to look at", ["right", "different"],
			["you wrote “to settings pages”", "the settings page  chỉ có một trang"]],
		["a word more in the right place", "please add a big dashboard to the settings page", "Right, both", ["right", "right"],
			["add a dashboard", "nhắc lần đầu", "the settings page", "chỉ có một trang"]],
		["a rewritten sentence", "could you put a new chart on the settings page?", "Two to look at", ["different", "different"],
			["you wrote “could you put a new chart on the settings page?”", "add a dashboard  nhắc lần đầu", "you wrote “could you put a new chart on the settings page?”", "the settings page  chỉ có một trang"]],
		["the place taken out", "please add a dashboard", "One right, one to look at", ["right", "different"],
			["you wrote “dashboard”", "the settings page  chỉ có một trang"]],
	])("Enter checks it here, slip by slip: %s", async (_case, text, title, slips, rows) => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		coach.write(text);
		await coach.fieldKey("enter");
		expect(coach.field()).toBeUndefined();
		expect(coach.nativePanel()).toEqual(["coach", title, "esc close", ANSWER, ...rows, ...(slips.every(slip => slip === "right") ? [] : ["comes back in your next review"])]);
		expect(coach.nativeHovers()).toHaveLength(4);
		expect(stored()).toEqual({ questions: ["answered"], slips });
		expect(coach.requests).toHaveLength(1);
		expect(coach.timers()).toBe(0);
	});

	test.each<[string, string[], string]>([
		["we should update the page on src/app.ts today", ["right"], "Right"],
		["we should updated the page on src/app.ts today", ["still"], "One to look at"],
		["we must have updated page on src/app.ts today", ["different"], "One to look at"],
		["we should be updating page on src/app.ts today", ["different"], "One to look at"],
	])("a word that must change: %s", async (text, slips, title) => {
		pinHabit("verb-form");
		const coach = await fixture({
			reply: () => [
				"Better: we should update the page in [[COACH_1]] today.",
				"Fix 1 [verb-form]: should updated → should update",
				"Fix 2 [articles]: page → the page",
				"Fix 3 [prepositions]: on [[COACH_1]] → in [[COACH_1]]",
			].join("\n"),
		});
		await coach.input("we should updated page on src/app.ts today.");
		await until(() => coach.lines().length > 0);
		await coach.shortcut("alt+w");
		coach.write(text);
		await coach.fieldClick("enter check");
		expect(coach.nativePanel()[1]).toBe(title);
		expect(stored().slips).toEqual(slips);
	});

	test.each<[string, string]>([
		["we discuss the plan today", "right"],
		["We discuss the new plan today.", "right"],
		["we discuss about the plan today", "still"],
		["foo", "different"],
		["we discuss", "different"],
		["the plan today", "different"],
		["we talk the plan today", "different"],
	])("a word that must go: %s", async (text, outcome) => {
		pinHabit("prepositions");
		const coach = await fixture({ reply: () => "Better: we discuss the plan today\nFix 1 [prepositions]: discuss about → discuss" });
		await coach.input("we discuss about the plan today");
		await until(() => coach.lines().length > 0);
		await coach.shortcut("alt+w");
		coach.write(text);
		await coach.fieldKey("enter");
		expect(stored().slips).toEqual([outcome]);
	});

	test("a sentence of changed words alone needs only the right words", async () => {
		pinHabit("noun-number");
		const coach = await fixture({ reply: () => "Better: information. then stop\nFix 1 [noun-number]: informations → information" });
		await coach.input("informations. then stop");
		await until(() => coach.lines().length > 0);
		await coach.shortcut("alt+w");
		coach.write("information");
		await coach.fieldKey("enter");
		expect(stored().slips).toEqual(["right"]);
	});

	const NEIGHBOURS = "These file is ready";
	test.each<[string, string[]]>([
		["their own words", ["Fix 1 [noun-number]: file → files", "Fix 2 [noun-number]: is → are"]],
		["a neighbouring word, the changed one too", ["Fix 1 [noun-number]: These file → These files", "Fix 2 [noun-number]: file is → files are"]],
	])("two slips next to each other that quote %s end apart", async (_case, fixes) => {
		pinHabit("noun-number");
		const results = async (text: string) => {
			withCoachMemory(memory => memory.reset(memory.beginCheck()));
			pinHabit("noun-number");
			const coach = await fixture({ reply: () => ["Better: These files are ready", ...fixes].join("\n") });
			await coach.input(NEIGHBOURS);
			await until(() => coach.lines().length > 0);
			expect(coach.lines()[0]).toBe("These file is ready");
			await coach.shortcut("alt+w");
			coach.write(text);
			await coach.fieldKey("enter");
			return stored().slips;
		};
		expect(await results("These files is ready")).toEqual(["right", "still"]);
		expect(await results("These file are ready")).toEqual(["still", "right"]);
		expect(await results("These files were ready")).toEqual(["right", "different"]);
		expect(await results("These files are ready")).toEqual(["right", "right"]);
		expect(await results(NEIGHBOURS)).toEqual(["still", "still"]);
	});

	test("a plain terminal says how each slip ended, beside every other fix", async () => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		coach.write("please add a dashboard to settings page");
		await coach.fieldKey("enter");
		expect(coach.panel()).toEqual([
			"One right, one to look at", ANSWER,
			"it work → it works  chủ ngữ số ít",
			"right: add a dashboard  nhắc lần đầu",
			"still there: settings page → the settings page  chỉ có một trang",
			"open note → open the note  ghi chú đã biết",
			"comes back in your next review",
			"esc close",
		]);
		const other = await asked();
		await other.shortcut("alt+w");
		other.write("please add this dashboard to the settings page");
		await other.fieldKey("enter");
		expect(other.panel()[3]).toBe("you wrote “add this dashboard”, the coach suggests add a dashboard  nhắc lần đầu");
	});

	test("Enter does nothing while the field is empty or right after a paste, and a pasted line break becomes a space", async () => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		coach.write("  ");
		await coach.fieldKey("enter");
		expect(coach.fieldText()).toBe("  ");
		coach.write("");
		coach.fieldPaste("please add a\ndashboard");
		expect(coach.fieldText()).toBe("please add a dashboard");
		await coach.fieldKey("enter", { afterPaste: true });
		expect(stored()).toEqual({ questions: ["offered"], slips: [] });
	});

	test("the store keeps how each slip ended and nothing of what the user typed", async () => {
		await freshStore(async store => {
			const coach = await asked();
			await coach.shortcut("alt+w");
			coach.write("please add xylophone dashboard to zeppelin page");
			await coach.fieldKey("enter");
			expect(stored().slips).toEqual(["different", "different"]);
			const bytes = readFileSync(store).toString("latin1");
			for (const word of ["xylophone", "zeppelin"]) expect(bytes).not.toContain(word);
			expect(JSON.stringify(coach.main.sessionManager.getEntries())).not.toContain("xylophone");
			await coach.emit("session_shutdown");
		});
	});

	test("while the store is locked the result still shows, and is saved after the lock", async () => {
		await freshStore(async store => {
			const coach = await asked();
			await coach.shortcut("alt+w");
			const other = new Database(store);
			try {
				other.run("BEGIN EXCLUSIVE");
				await coach.fieldKey("enter");
				expect(coach.nativePanel()[1]).toBe("Two to look at");
				other.run("COMMIT");
				await until(() => stored().slips.length === 2);
				expect(stored()).toEqual({ questions: ["answered"], slips: ["still", "still"] });
			} finally {
				other.close();
				await coach.emit("session_shutdown");
			}
		});
	});

	test("a slip marked as not a mistake leaves the result", async () => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		coach.write("please add a dashboard to settings page");
		await coach.fieldKey("enter");
		coach.click("the");
		coach.click("not a mistake");
		await until(() => coach.nativePanel()[1] === "Right");
		expect(coach.nativePanel().slice(-2)).toEqual(["add a dashboard", "nhắc lần đầu"]);
	});

	test("the countdown stops while it is open and goes on after Esc", async () => {
		const coach = await asked();
		coach.pass(4_000);
		await coach.shortcut("alt+w");
		coach.pass(60_000);
		expect(coach.fieldText()).toBe(SENTENCE);
		coach.write("please add a dash");
		await coach.fieldKey("escape");
		expect(coach.field()).toBeUndefined();
		expect(coach.nativePanel().at(-1)).toBe("answer in 6 s");
		coach.pass(6_000);
		expect(coach.lines()[0]).toBe(ANSWER);
		expect(stored()).toEqual({ questions: ["ignored"], slips: [] });
	});

	test("Tab shows the answer", async () => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		await coach.fieldKey("tab");
		expect(coach.field()).toBeUndefined();
		expect(coach.lines()[0]).toBe(ANSWER);
		expect(coach.nativePanel()[1]).toBe("4 small fixes");
		expect(coach.timers()).toBe(0);
		expect(stored()).toEqual({ questions: ["shown"], slips: [] });
	});

	test.each<[string, (coach: Coach) => unknown, boolean]>([
		["Enter", coach => coach.fieldKey("enter"), true],
		["Tab", coach => coach.fieldKey("tab"), true],
		["Esc", coach => coach.fieldKey("escape"), true],
		["a click on back", coach => coach.fieldClick("esc back"), true],
		["another dialog", coach => coach.displace(panelNode()), true],
		["the next prompt", coach => coach.input("/model sonnet"), false],
		["a session change", coach => coach.emit("session_before_switch"), false],
		["a branch", coach => coach.emit("session_before_branch"), false],
		["a reload", coach => coach.emit("session_shutdown", { reason: "reload" }), false],
	])("%s gives the composer back with its draft", async (_way, close, panel) => {
		const coach = await asked();
		coach.type("my draft");
		await coach.shortcut("alt+w");
		coach.write("something else");
		await close(coach);
		await Bun.sleep(0);
		expect(coach.composer()).toBe("my draft");
		expect(coach.field()?.join("")).toBe(_way === "another dialog" ? "Which page?" : undefined);
		expect(coach.widgets.size).toBe(panel ? 1 : 0);
		coach.type("");
		expect(coach.key("\x1b")).toBe(panel);
		expect(coach.timers()).toBe(0);
		expect(coach.notices).toEqual([]);
	});

	test("when it cannot open, the question goes on and the draft stays", async () => {
		const coach = await asked();
		coach.type("my draft");
		const custom = spyOn(coach.ctx.ui, "custom").mockRejectedValue(new Error("no room"));
		await coach.shortcut("alt+w");
		custom.mockRestore();
		expect(coach.notices).toEqual([{ message: expect.stringContaining("no room"), level: "warning" }]);
		expect(coach.composer()).toBe("my draft");
		coach.pass(1_000);
		expect(coach.nativePanel().at(-1)).toBe("answer in 9 s");
		await coach.shortcut("alt+w");
		expect(coach.fieldText()).toBe(SENTENCE);
	});

	test("it does not take the place of an ask that waits, and without a question there is nothing to fix", async () => {
		const coach = await asked();
		await coach.ask("tool_execution_start");
		await coach.displace(panelNode());
		await coach.shortcut("alt+w");
		expect(coach.field()).toEqual(["Which page?"]);
		expect(coach.lines()[0]).toBe("please add ___ dashboard to ___ settings page!");
		await coach.ask("tool_execution_end");
		coach.pass(10_000);
		await coach.command("/english-coach fix");
		expect(coach.lines()[0]).toBe(ANSWER);
		expect(coach.notices.map(notice => notice.level)).toEqual(["info", "info"]);
	});

	test("a slip that another pane marks as not a mistake is not graded, and the last one closes it", async () => {
		const mark = (index: number) => withCoachMemory(memory => memory.markNotMistake(memory.ruleDetail("articles").examples[index]!.id, memory.beginCheck()));
		const coach = await asked();
		await coach.shortcut("alt+w");
		coach.write(SENTENCE.replace("settings", "the settings"));
		mark(2);
		await coach.fieldKey("enter");
		expect(coach.nativePanel().slice(0, 4)).toEqual(["coach", "Right", "esc close", ANSWER.replace("add a dashboard", "add dashboard")]);
		expect(stored()).toEqual({ questions: ["answered"], slips: ["right"] });

		withCoachMemory(memory => memory.reset(memory.beginCheck()));
		const second = await asked();
		await second.shortcut("alt+w");
		mark(2);
		mark(1);
		second.pass(1_000);
		await Bun.sleep(0);
		expect(second.field()).toBeUndefined();
		expect(second.lines()[0]).toBe("it work works now. please add dashboard to settings page! then open the note");
		expect(stored()).toEqual({ questions: ["offered"], slips: [] });
	});

	test("a reset in another pane closes it", async () => {
		const coach = await asked();
		await coach.shortcut("alt+w");
		const other = openCoachMemory();
		try {
			expect(other.reset(other.beginCheck())).toBe(true);
			coach.pass(1_000);
			await Bun.sleep(0);
			expect(coach.field()).toBeUndefined();
			expect(coach.widgets.size).toBe(0);
			expect(coach.timers()).toBe(0);
			expect(coach.notices).toEqual([]);
		} finally {
			other.close();
		}
	});
});

describe("marking a fix as not a mistake in Tern", () => {
	const PROMPT = "can you explain me how the cache work?";
	const REPLY = "Better: can you explain to me how the cache works?\nFix 1 [prepositions]: explain me → explain to me\nFix 2 [verb-form]: cache work → cache works\nWhy 1: thiếu giới từ\nWhy 2: chủ ngữ số ít";
	const count = (rule: string) => withCoachMemory(memory => affected(memory, rule));

	test("a click on a fix opens a line with its reason, and marking it there takes it out of the panel and Coach memory", async () => {
		pinHabit("word-order");
		const before = { prepositions: count("prepositions"), verbs: count("verb-form") };
		const coach = await fixture({ reply: () => REPLY });
		await coach.input(PROMPT);
		await until(() => coach.lines().length > 0);
		expect(count("verb-form")).toBe(before.verbs + 1);

		coach.click("work works");
		expect(coach.nativeText().slice(0, -1)).toEqual(["chủ ngữ số ít", "not a mistake"]);
		coach.click("work works");
		expect(coach.nativeText()).toHaveLength(1);
		coach.click("work works");
		coach.click("to");
		expect(coach.nativeText().slice(0, -1)).toEqual(["thiếu giới từ", "not a mistake"]);

		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("1 small fix"));
		expect(coach.nativeText()).toEqual(["can you explain me how the cache work works?"]);
		expect(coach.lines()).toEqual(["can you explain me how the cache work works?", "cache work → cache works  chủ ngữ số ít"]);
		expect(count("prepositions")).toBe(before.prepositions);
		expect(count("verb-form")).toBe(before.verbs + 1);

		coach.click("work works");
		coach.click("not a mistake");
		await until(() => coach.widgets.size === 0);
		expect(count("verb-form")).toBe(before.verbs);
		expect(coach.notices).toEqual([]);
	});

	test("of two slips next to each other leaves the other one", async () => {
		pinHabit("word-order");
		const coach = await fixture({ reply: () => "Better: These files are ready.\nFix 1 [noun-number]: These file → These files\nFix 2 [subject-verb-agreement]: file is → files are" });
		await coach.input("These file is ready.");
		await until(() => coach.lines().length > 0);
		expect(coach.nativeText()).toEqual(["These file files is are ready."]);
		coach.click("file files");
		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("1 small fix"));
		expect(coach.nativeText()).toEqual(["These file is are ready."]);
	});

	test("a change that another fix still explains stays, and one that no fix explains shows the user's own words", async () => {
		const coach = await fixture({
			reply: () => "Better: Wait, yesterday I found the issue.\nFix 1: Wait; → Wait,\nFix 2: yesterday I find → yesterday I found\nFix 3: find the issue → found the issue\nWhy 1: dấu phẩy\nWhy 2: thì quá khứ\nWhy 3: chuyện hôm qua",
		});
		await coach.input("Wait; yesterday I find the issue.");
		await until(() => coach.lines().length > 0);
		coach.click("find found");
		expect(coach.nativeText().slice(0, -1)).toEqual(["thì quá khứ", "not a mistake", "chuyện hôm qua", "not a mistake"]);
		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("2 small fixes"));
		expect(coach.nativeText()).toEqual(["Wait, yesterday I find found the issue."]);
		expect(coach.nativeHovers()[1]?.title).toBe("find → found: chuyện hôm qua");
		coach.click(",");
		coach.click("not a mistake");
		await until(() => coach.nativePanel().includes("1 small fix"));
		expect(coach.nativeText()).toEqual(["Wait; yesterday I find found the issue."]);
	});
});

describe("Coach memory never holds up a prompt", () => {
	async function longestPause(work: () => Promise<void>): Promise<number> {
		let last = performance.now();
		let longest = 0;
		const measure = () => {
			const now = performance.now();
			longest = Math.max(longest, now - last);
			last = now;
		};
		const timer = setInterval(measure, 5);
		try {
			await work();
			measure();
		} finally {
			clearInterval(timer);
		}
		return longest;
	}

	test("the store is first opened after the prompt is dispatched", async () => {
		const coach = await fixture({ reply: () => FIX });
		await freshStore(async store => {
			await coach.input("this work");
			expect(existsSync(store)).toBe(false);
			await until(() => coach.lines().length > 0);
			expect(existsSync(store)).toBe(true);
			await coach.emit("session_shutdown");
		});
	});

	test("while another pane has the store locked the plain correction shows without a question, and its slip is counted once the lock is gone", async () => {
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		await freshStore(async store => {
			const memory = openCoachMemory();
			const other = new Database(store);
			try {
				await coach.input("this work");
				await until(() => coach.requests.length === 1);
				other.run("BEGIN IMMEDIATE");
				answer.resolve(RULED_FIX);
				const pause = await longestPause(() => until(() => coach.lines().length > 0));
				expect(pause).toBeLessThan(500);
				coach.click("work works.");
				expect(coach.nativeText()).toEqual(["Agreement", "this work works."]);
				expect(memory.snapshot().prompts).toBe(0);
				other.run("COMMIT");
				await until(() => memory.snapshot().prompts === 1);
				expect(coach.timers()).toBe(0);
				expect(other.query("SELECT outcome FROM questions").all()).toEqual([]);
				expect(coach.notices).toEqual([]);
			} finally {
				other.close();
				memory.close();
				await coach.emit("session_shutdown");
			}
		});
	});

	test("a fix marked while the store is locked stays until the mark is saved, and says so when it cannot be", async () => {
		const coach = await fixture({ reply: () => FIX });
		await freshStore(async store => {
			const memory = openCoachMemory();
			const other = new Database(store);
			try {
				await coach.input("this work");
				await until(() => coach.lines().length > 0);
				coach.click("work works.");
				other.run("BEGIN IMMEDIATE");
				const pause = await longestPause(async () => {
					coach.click("not a mistake");
					await until(() => coach.notices.length > 0, 4000);
				});
				expect(pause).toBeLessThan(500);
				expect(coach.notices[0]?.message).toContain("still counted");
				expect(coach.lines()[0]).toBe("this work works.");
				coach.click("not a mistake");
				await Bun.sleep(100);
				other.run("COMMIT");
				await until(() => coach.widgets.size === 0);
				expect(memory.snapshot().habits).toEqual([]);
			} finally {
				other.close();
				memory.close();
				await coach.emit("session_shutdown");
			}
		});
	});

	test.each([
		["unreadable", (store: string) => {
			mkdirSync(dirname(store), { recursive: true });
			writeFileSync(store, "not a SQLite database");
			return () => {};
		}],
		["locked since before the prompt", (store: string) => {
			openCoachMemory().close();
			const other = new Database(store);
			other.run("BEGIN EXCLUSIVE");
			return () => other.close();
		}],
	])("with a store that is %s the plain correction still shows at once", async (_state, prepare) => {
		const coach = await fixture({ reply: () => RULED_FIX });
		await freshStore(async store => {
			const release = prepare(store);
			try {
				const pause = await longestPause(async () => {
					await coach.input("this work");
					await until(() => coach.lines().length > 0);
				});
				expect(pause).toBeLessThan(500);
				coach.click("work works.");
				expect(coach.nativeText()).toEqual(["Agreement", "this work works."]);
				expect(coach.notices).toEqual([]);
			} finally {
				release();
				await coach.emit("session_shutdown");
			}
		});
	});
});

describe("protected code and links", () => {
	test("a reply that drops protected text fails once and records its usage", async () => {
		const coach = await fixture({
			reply: () => "Better: It fails.\nFix 1: it fail → It fails\nWhy 1: Agreement",
		});
		expect(await coach.input("it fail in src/private.ts")).toEqual([undefined]);
		await until(() => coach.notices.length > 0);
		expect(coach.lines()).toEqual([]);
		expect(coach.notices[0]?.message).toContain("unreadable reply");
		expect(coach.requests).toHaveLength(1);
		expect(coach.main.sessionManager.getEntries().filter(entry => entry.type === "model_usage")).toMatchObject([
			{ purpose: "english-coach", model: "small", usage: { input: 100, output: 10 } },
		]);
	});

	test.each([
		["repeated", "Better: It fails in [[COACH_1]] and [[COACH_1]].\nFix 1: it fail → It fails\nWhy 1: Agreement"],
		["invented rewrite", "Better: It fails in [[COACH_1]] and [[COACH_99]].\nFix 1: it fail → It fails\nWhy 1: Agreement"],
		["invented mistake", "Better: It fails in [[COACH_1]].\nFix 1: it fail [[COACH_99]] → It fails\nWhy 1: Agreement"],
	])("a %s placeholder fails without showing a partial correction", async (_kind, reply) => {
		const coach = await fixture({ reply: () => reply });
		await coach.input("it fail in src/private.ts");
		await until(() => coach.notices.length > 0);
		expect(coach.lines()).toEqual([]);
		expect(coach.notices[0]?.message).toContain("unreadable reply");
		expect(coach.requests).toHaveLength(1);
	});

	test("reordered protected text fails rather than changing the prompt's meaning", async () => {
		const coach = await fixture({
			reply: () => "Better: It fails from [[COACH_2]] to [[COACH_1]].\nFix 1: it fail → It fails\nWhy 1: Agreement",
		});
		await coach.input("it fail from src/first.ts to src/second.ts");
		await until(() => coach.notices.length > 0);
		expect(coach.lines()).toEqual([]);
		expect(coach.notices[0]?.message).toContain("unreadable reply");
		expect(coach.requests).toHaveLength(1);
	});

	test("code, paths, and URLs stay out of the request and return verbatim in corrections", async () => {
		const coach = await fixture({
			reply: body => {
				const input = body.messages.find((message: any) => message.role === "user").content as string;
				return `Better: ${input.replace("it fail", "It fails")}\nFix 1: ${input} → ${input.replace("it fail", "It fails")}\nWhy 1: Agreement`;
			},
		});
		const input = "it fail with `secretCall()` in src/private.ts at https://private.example/token";
		expect(await coach.input(input)).toEqual([undefined]);
		await until(() => coach.lines().length > 0);
		expect(coach.requests).toHaveLength(1);
		const request = JSON.stringify(coach.requests[0]);
		for (const secret of ["secretCall", "src/private.ts", "private.example", "/token"]) {
			expect(request).not.toContain(secret);
		}
		const fixed = "It fails with `secretCall()` in src/private.ts at https://private.example/token";
		const corrected = "it fail fails with `secretCall()` in src/private.ts at https://private.example/token";
		expect(coach.lines()).toEqual([corrected, `${input} → ${fixed}  Agreement`]);
		expect(coach.nativeText()).toContain(corrected);
		expect(coach.nativeSpans()[0]!.filter(span => span.s === "dim").map(span => span.t)).toEqual([
			"`secretCall()`", "src/private.ts", "https://private.example/token",
		]);
	});

	test("a short sentence above a large fenced paste is checked and shows one counted marker line", async () => {
		const coach = await fixture({
			settings: { englishCoachMaxTokens: 4 },
			reply: body => {
				const input = body.messages.find((message: any) => message.role === "user").content as string;
				return `Better: ${input.replace("it fail", "It fails").replace(/\s+/g, " ")}\nFix 1: it fail → It fails\nWhy 1: Agreement`;
			},
		});
		await coach.input(`it fail\n\`\`\`typescript\n${"const privateSecret = 123;\n".repeat(1000)}\`\`\``);
		await until(() => coach.lines().length > 0);
		expect(coach.requests).toHaveLength(1);
		expect(JSON.stringify(coach.requests)).not.toContain("privateSecret");
		expect(JSON.stringify(coach.requests)).not.toContain("typescript");
		expect(coach.lines()).toEqual(["it fail fails", "[code block, 1000 lines]", "it fail → It fails  Agreement"]);
		expect(coach.nativeText()).toEqual(["it fail fails", "[code block, 1000 lines]"]);
		expect(coach.nativeHovers().map(hover => hover.title)).toEqual(["fail → fails: Agreement"]);
	});

	test.each([
		"`onlyCode()`",
		"src/private.ts https://private.example/token",
		"```ts\nonlyCode();\n```",
		"`onlyCode()` /Users/private/file.ts C:\\private\\file.ts",
	])("protected-only input %j skips the model and stays quiet", async input => {
		const coach = await fixture();
		await coach.input(input);
		expect(coach.requests).toEqual([]);
		expect(coach.lines()).toEqual([]);
	});

	test("protected-only input cancels an unfinished check without showing its late correction", async () => {
		const answer = Promise.withResolvers<string>();
		const coach = await fixture({ reply: () => answer.promise });
		try {
			await coach.input("pending prompt");
			await until(() => coach.requests.length === 1);
			expect(await coach.input("```ts\nprivateSecret();\n```")).toEqual([undefined]);
			await until(() => coach.abortedRequests.length === 1);
			expect(coach.lines()).toEqual([]);
			answer.resolve("Better: Pending prompt.\nFix 1: pending → Pending\nWhy 1: Capitalization");
			await Bun.sleep(30);
			expect(coach.requests).toHaveLength(1);
			expect(coach.lines()).toEqual([]);
		} finally {
			answer.resolve("No mistakes");
		}
	});

	test("expanded pasted prose counts in full rather than as a compact paste chip", async () => {
		const coach = await fixture();
		await coach.input("This is the complete expanded prose from a large paste.\n".repeat(500));
		expect(coach.requests).toEqual([]);
		expect(coach.lines()).toEqual([]);
	});

	test("protected text and its placeholder tokens do not consume the English budget", async () => {
		const coach = await fixture({ settings: { englishCoachMaxTokens: 4 } });
		await coach.input(`it fail ${"`privateCode()` ".repeat(30)}${"src/private.ts ".repeat(30)}https://private.example/${"secret".repeat(1000)}`);
		await coach.checked();
		expect(coach.requests).toHaveLength(1);
		expect(JSON.stringify(coach.requests)).not.toContain("secret");
		expect(coach.lines()).toEqual([]);
	});

	test.each([
		["``privateCode(\n`nested`)\n``", "privateCode"],
		["C:\\private\\file.ts \\\\server\\secret\\file.ts relative\\secret\\file.ts", "secret"],
		["www.private.example/secret", "private"],
	])("protected form %j stays out of the request and returns exactly", async (protectedText, secret) => {
		const coach = await fixture({
			reply: body => {
				const input = body.messages.find((message: any) => message.role === "user").content as string;
				return `Better: ${input.replace("it fail", "It fails")}\nFix 1: it fail → It fails\nWhy 1: Agreement`;
			},
		});
		await coach.input(`it fail ${protectedText}`);
		await until(() => coach.lines().length > 0);
		expect(JSON.stringify(coach.requests)).not.toContain(secret);
		expect(coach.lines()).toEqual([...`it fail fails ${protectedText}`.split("\n"), "it fail → It fails  Agreement"]);
	});

	test.each([
		["~~~js\r\nprivateSecret();\r\nnext();\r\n~~~", 2],
		["````js\nprivateSecret();\n```\n````", 2],
		["```js\nprivateSecret();", 1],
		["```js\n```", 0],
		["```js\n\n```", 1],
	])("fenced form %j restores its line count without exposing the block", async (block, count) => {
		const coach = await fixture({
			reply: body => {
				const input = body.messages.find((message: any) => message.role === "user").content as string;
				return `Better: ${input.replace("it fail", "It fails").replace(/\s+/g, " ")}\nFix 1: it fail → It fails\nWhy 1: Agreement`;
			},
		});
		await coach.input(`it fail\n${block}`);
		await until(() => coach.lines().length > 0);
		expect(coach.requests).toHaveLength(1);
		expect(JSON.stringify(coach.requests)).not.toContain("privateSecret");
		expect(coach.lines()).toEqual(["it fail fails", `[code block, ${count} lines]`, "it fail → It fails  Agreement"]);
	});

	test("literal placeholder-like text and code containing it restore without replacing either twice", async () => {
		const coach = await fixture({
			reply: body => {
				const input = body.messages.find((message: any) => message.role === "user").content as string;
				return `Better: ${input.replace("it fail", "It fails")}\nFix 1: it fail → It fails\nWhy 1: Agreement`;
			},
		});
		await coach.input("it fail [[COACH_1]] with `[[COACH__2]]`");
		await until(() => coach.lines().length > 0);
		expect(coach.lines()).toEqual(["it fail fails [[COACH_1]] with `[[COACH__2]]`", "it fail → It fails  Agreement"]);
	});
});

describe("English coach command allow list", () => {
	test.each([
		"/skill:review it fail",
		"/skill:team:review\tit fail",
		"/btw\nit fail",
	])("only the argument of %j reaches the coach model", async input => {
		const coach = await fixture({
			settings: { englishCoachMaxTokens: 2 },
			reply: () => "Better: It fails.\nFix 1: it fail → It fails\nWhy 1: Agreement",
		});
		expect(await coach.input(input)).toEqual([undefined]);
		await until(() => coach.lines()[0] === "it fail fails.");
		expect(coach.requests).toHaveLength(1);
		expect(coach.requests[0]!.messages.filter((message: any) => message.role === "user")).toEqual([
			{ role: "user", content: "it fail" },
		]);
		expect(coach.lines()).toEqual(["it fail fails.", "it fail → It fails  Agreement"]);
	});

	test.each(["coach-file", "team:coach-file"])("a discovered prompt-file command /%s sends only its unexpanded argument", async name => {
		const coach = await fixture({ promptCommands: [name] });
		expect(await coach.input(`/${name} it fail`)).toEqual([undefined]);
		await coach.checked();
		expect(coach.requests).toHaveLength(1);
		expect(coach.requests[0]!.messages.filter((message: any) => message.role === "user")).toEqual([
			{ role: "user", content: "it fail" },
		]);
		expect(JSON.stringify(coach.requests)).not.toContain("Expanded template");
	});

	test.each([
		"/",
		"/ fix this",
		"/model sonnet",
		"/resume 3f2a",
		"/unknown-coach-command fix this",
		"/coach-file-extra fix this",
		"/skill: fix this",
		"/skills:review fix this",
		"/btw",
		"/btw \t\n",
		"/skill:review",
		"/skill:review \t",
		"/coach-file",
		"/coach-file \n",
	])("unchecked command %j removes the previous outcome without a request", async input => {
		const coach = await fixture({ promptCommands: ["coach-file"], reply: () => FIX });
		await coach.input("this work");
		await until(() => coach.lines().length > 0);
		expect(await coach.input(input)).toEqual([undefined]);
		await Bun.sleep(25);
		expect(coach.lines()).toEqual([]);
		expect(coach.requests).toHaveLength(1);
	});

	test("prompt-file names are discovered once per session and replaced for a new cwd", async () => {
		const other = await fixture({ promptCommands: ["other-coach-file"] });
		const coach = await fixture({ promptCommands: ["coach-file"] });
		const discovery = spyOn(host, "discoverSlashCommands");
		try {
			await coach.emit("session_switch");
			expect(discovery).toHaveBeenCalledTimes(1);
			expect(discovery.mock.calls[0]).toEqual([{ cwd: coach.ctx.cwd }]);
			await coach.input("/coach-file it fail");
			await coach.checked();
			await coach.input("This works.");
			await coach.checked(2);
			await Bun.write(`${coach.ctx.cwd}/.omp/commands/late-coach-file.md`, "$ARGUMENTS");
			await coach.input("/late-coach-file it fail");
			expect(coach.lines()).toEqual([]);
			expect(discovery).toHaveBeenCalledTimes(1);
			expect(coach.requests).toHaveLength(2);

			const context = { ...coach.ctx, cwd: other.ctx.cwd };
			await coach.emit("session_switch", {}, context);
			expect(discovery).toHaveBeenCalledTimes(2);
			expect(discovery.mock.calls[1]).toEqual([{ cwd: other.ctx.cwd }]);
			await coach.input("/coach-file it fail", {}, context);
			expect(coach.lines()).toEqual([]);
			await coach.input("/other-coach-file it fail", {}, context);
			await coach.checked(3);
			expect(discovery).toHaveBeenCalledTimes(2);
			expect(coach.requests.at(-1)!.messages.filter((message: any) => message.role === "user")).toEqual([
				{ role: "user", content: "it fail" },
			]);
		} finally {
			discovery.mockRestore();
		}
	});

	test("allowed command arguments keep code and links out of the request and the English budget", async () => {
		const coach = await fixture({ settings: { englishCoachMaxTokens: 4 } });
		await coach.input(`/skill:review it fail \`privateCode()\` src/private.ts https://private.example/${"secret".repeat(1000)}`);
		await coach.checked();
		expect(coach.requests).toHaveLength(1);
		const request = JSON.stringify(coach.requests);
		for (const excluded of ["skill:review", "privateCode", "src/private.ts", "private.example", "secret"]) {
			expect(request).not.toContain(excluded);
		}
	});

	test("an allowed command with only code stays quiet", async () => {
		const coach = await fixture();
		await coach.input("/btw `privateCode()`");
		expect(coach.lines()).toEqual([]);
		expect(coach.requests).toEqual([]);
	});
});
