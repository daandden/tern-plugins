import { Database } from "bun:sqlite";
import { afterEach, beforeAll, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import { type ExtensionAPI, type ExtensionCommandContext, type ExtensionUIContext, type ExtensionUiHost, Settings, initTheme } from "@oh-my-pi/pi-coding-agent";
import { resolveChildren, setNativeRenderingForTest, type UiNode } from "@oh-my-pi/pi-tui";
import { decodeInput } from "@oh-my-pi/pi-tui/driver/input/decoder";
import { visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join, relative } from "node:path";
import { registerCoachDashboard } from "../extensions/coach-dashboard";
import type { CoachMemory } from "../extensions/coach-memory";
import { coachRuleIds } from "../extensions/coach-rules";
import { clickNode, pinHabit, withCoachMemory } from "./helpers/english-coach-session";
import { allNodes, fakeContext, nodeTree, type PlainNode } from "./support";

beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});

const ESC = "\x1b";
const home = { dir: "", previous: process.env.PI_CONFIG_DIR };
const opened: { closed(): Promise<boolean>; key(data: string): Promise<void> }[] = [];
beforeEach(() => {
	// A Wednesday; its week starts on 28 December.
	setSystemTime(new Date(2026, 11, 30, 12));
	home.dir = mkdtempSync(join(tmpdir(), "coach-dashboard-test-"));
	process.env.PI_CONFIG_DIR = relative(homedir(), home.dir);
});
afterEach(async () => {
	// An open popup keeps Esc from every panel.
	for (const coach of opened.splice(0)) while (!await coach.closed()) await coach.key(ESC);
	setSystemTime();
	setNativeRenderingForTest(false);
	if (home.previous === undefined) delete process.env.PI_CONFIG_DIR;
	else process.env.PI_CONFIG_DIR = home.previous;
	rmSync(home.dir, { recursive: true, force: true });
});

/** Opens `/english-coach` with `args`, in Tern when `native`. */
function openCoach({ args = "", columns = 100, rows = 40, native = false, language = "Vietnamese" } = {}) {
	setNativeRenderingForTest(native);
	const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	registerCoachDashboard({ registerCommand: (name, command) => { commands.set(name, command); } } as ExtensionAPI, () => {}, () => language);
	const command = commands.get("english-coach");
	if (!command) throw new Error("Missing /english-coach command");
	const mounted = Promise.withResolvers<UiNode>();
	const host: ExtensionUiHost = { requestRender() {}, size: () => ({ columns, rows }), suspend: run => run() };
	const custom: ExtensionUIContext["custom"] = async <T>(
		factory: (host: ExtensionUiHost, theme: never, keybindings: never, done: (value: T) => void) => unknown,
		options?: Parameters<ExtensionUIContext["custom"]>[1],
	) => {
		expect(options).toMatchObject({ overlay: true, fullscreen: !native });
		const result = Promise.withResolvers<T>();
		const [root] = resolveChildren(await factory(host, undefined as never, undefined as never, result.resolve))();
		if (!root) throw new Error("The coach popup did not mount");
		mounted.resolve(root);
		return result.promise;
	};
	const ctx = Object.assign(fakeContext(), { mode: "tui", hasUI: true, ui: { custom } }) as ExtensionCommandContext;
	let closed = false;
	void Promise.resolve(command.handler(args, ctx)).then(() => { closed = true; });
	const texts = (node: PlainNode): string[] => [
		...(Array.isArray(node.p.spans) ? [node.p.spans.map((span: { t: string }) => span.t).join("")] : typeof node.p.text === "string" ? [node.p.text] : []),
		...node.c.flatMap(texts),
	];
	const coach = {
		closed: async () => {
			await Bun.sleep(0);
			return closed;
		},
		async key(data: string) {
			const root = await mounted.promise;
			// A Tern popup is an overlay whose first child takes the keys.
			const keyed = root.kind === "overlay" ? root.children()[0]! : root;
			for (const event of decodeInput(data, { kitty: true })) if (event.type === "key") keyed.handlers.onKey?.(event.key);
		},
		click: async (text: string) => clickNode(await mounted.promise, text),
		nodes: async () => allNodes(nodeTree(await mounted.promise)),
		/** The popup's title, then every text on it. */
		async texts() {
			const [root] = nodeTree(await mounted.promise);
			const head = Array.isArray(root!.p.head) ? [root!.p.head.map((span: { t: string }) => span.t).join("")] : [];
			return [...head, ...root!.c.flatMap(texts)].map(text => text.trim()).filter(Boolean);
		},
	};
	opened.push(coach);
	return coach;
}

const ENTER = "\r";
const DOWN = "\x1b[B";
const day = 86_400_000;

let checks = 0;
interface Checked { ago?: number; right?: number; slips?: number; model?: string }
/** Records a prompt from `ago` days ago with these right uses and slips of `a, an, the`. */
function record(memory: CoachMemory, { ago = 0, right, slips = 0, model = "smol" }: Checked): void {
	const example = { before: "add dashboard", after: "add a dashboard" };
	memory.recordCheck({
		id: `${checks++}`, generation: memory.beginCheck(), at: Date.now() - ago * day,
		fixes: Array.from({ length: slips }, () => ({ rule: "articles", example, sentence: 0 })),
		score: right === undefined ? undefined : { rule: "articles", rightUses: right, model },
	});
}
const checked = (...prompts: Checked[]) => withCoachMemory(memory => {
	for (const rule of ["articles", undefined] as const) memory.setPinnedFocus(rule, memory.beginCheck());
	for (const prompt of prompts) record(memory, prompt);
});
/** Four weeks as in the agreed design: 41%, 48%, 55% and 64%. */
const FOUR_WEEKS: Checked[] = [
	{ ago: 21, right: 7, slips: 10 }, { ago: 14, right: 10, slips: 11 }, { ago: 7, right: 11, slips: 9 }, { right: 14, slips: 8 },
];

describe("the home page", () => {
	test("in Tern shows the habit, this week's score, four weekly bars, and my habits with an example each", async () => {
		checked(...FOUR_WEEKS);
		withCoachMemory(memory => memory.recordCheck({
			id: "other", generation: memory.beginCheck(), at: Date.now(),
			fixes: [{ rule: "verb-form", example: { before: "was reject", after: "was rejected" }, sentence: 0 }, { rule: "pronouns", sentence: 0 }],
		}));
		const coach = openCoach({ native: true });
		expect(await coach.texts()).toEqual([
			"English coach  week of 28 Dec",
			"Working on  a, an, the", "64%", "right 14 of 22 times in your own prompts", "At 90% for two weeks, the coach moves to the next habit.",
			"41%", "7 Dec", "48%", "14 Dec", "55%", "21 Dec", "64%", "28 Dec",
			"Your habits", "prompts with a slip",
			"a, an, the", "add dashboard", "add a dashboard", "67 in 100",
			"I or me", "33 in 100",
			"Verb endings", "was reject", "was rejected", "33 in 100",
			"enter open habit", "esc close",
		]);
		const kinds = (await coach.nodes()).map(node => node.k);
		for (const kind of ["button", "kbd", "card"]) expect(kinds).not.toContain(kind);
	});

	test("in a plain terminal has the same facts as text", async () => {
		checked(...FOUR_WEEKS);
		const text = (await openCoach().texts()).join("\n");
		for (const fact of [
			"Working on a, an, the", "64%  right 14 of 22 times in your own prompts", "At 90% for two weeks, the coach moves to the next habit.", /7 Dec +█+░+ +41%/, /28 Dec +█+░+ +64%/,
			/› a, an, the +100 in 100/, "add dashboard → add a dashboard", "Enter Open habit · ↑↓ Select · Esc Close",
		]) expect(text).toMatch(fact);
	});

	test.each([false, true])("until the habit has had 10 chances says that it is still counting (Tern: %p)", async native => {
		checked({ right: 1, slips: 3 });
		const texts = (await openCoach({ native }).texts()).join(" ").replace(/\s+/g, " ");
		expect(texts).toContain("English coach first days");
		expect(texts).toContain("Counting your prompts 4 places seen that need a, an or the");
		expect(texts).toContain("Your first score shows after 10 places. Older prompts counted only mistakes, so there is no score for them.");
		expect(texts).not.toContain("%");
	});

	test.each([false, true])("shows a week with fewer than 10 chances as its two numbers (Tern: %p)", async native => {
		checked({ ago: 7, right: 5, slips: 5 }, { right: 4, slips: 2 });
		const coach = openCoach({ native });
		const texts = (await coach.texts()).join(" ").replace(/\s+/g, " ");
		expect(texts).toContain("4 of 6 times right in your own prompts");
		expect(texts).toContain("50%");
		expect(texts).toContain("4/6");
		expect(texts).not.toContain("67%");
	});

	test.each([false, true])("gives the date on which another checking model started a new score (Tern: %p)", async native => {
		checked({ ago: 9, right: 20, model: "older" }, { ago: 1, right: 9, slips: 3 });
		const texts = (await openCoach({ native }).texts()).join(" ").replace(/\s+/g, " ");
		expect(texts).toContain("75% right 9 of 12 times");
		expect(texts).toContain("The checking model changed on 29 Dec, so the score started again.");
	});

	test("on a habit that I stay on does not promise to move on", async () => {
		checked(...FOUR_WEEKS);
		pinHabit("articles");
		const text = (await openCoach().texts()).join("\n");
		expect(text).toContain("You stay on this habit, so the coach does not move on.");
		expect(text).not.toContain("At 90%");
	});

	test("chooses a habit when it opens on slips from before habits", async () => {
		withCoachMemory(memory => {
			record(memory, { slips: 1 });
			memory.setPinnedFocus(undefined, memory.beginCheck());
		});
		const db = new Database(join(home.dir, "coach", "memory.sqlite"));
		db.run("DELETE FROM habit");
		db.close();
		expect((await openCoach().texts()).join("\n")).toContain("Working on a, an, the");
	});

	test("without a habit, without a slip, and with a habit that has no score says so", async () => {
		const empty = (await openCoach().texts()).join("\n");
		expect(empty).toContain("No habit yet");
		expect(empty).toContain("Check an English prompt to get started.");
		withCoachMemory(memory => record(memory, {}));
		expect((await openCoach().texts()).join("\n")).toContain("No slips recorded.");
		pinHabit("spelling");
		const spelling = (await openCoach().texts()).join("\n");
		expect(spelling).toContain("Working on Spelling");
		expect(spelling).toContain("No score for this habit");
	});

	test.each<[string, (coach: ReturnType<typeof openCoach>) => Promise<unknown>]>([
		["Enter", coach => coach.key(ENTER)],
		["a click on enter", coach => coach.click("enter open habit")],
		["a click on the habit", async coach => {
			const row = (await coach.nodes()).find(node => node.p.actions?.click === "rule:0");
			expect(row?.p.title).toBe("Open this habit");
			await coach.click("a, an, theadd dashboardadd a dashboard100 in 100");
		}],
	])("%s opens the habit, and Esc or its click goes back and then closes", async (_way, open) => {
		checked({ right: 1, slips: 1 });
		const coach = openCoach({ native: true });
		await open(coach);
		expect((await coach.texts())[0]).toMatch(/^a, an, the/);
		await coach.click("esc back");
		expect((await coach.texts())[0]).toContain("English coach");
		expect(await coach.closed()).toBe(false);
		await coach.click("esc close");
		expect(await coach.closed()).toBe(true);
	});

	test("↑ and ↓ choose the habit that Enter opens", async () => {
		checked({ slips: 1 });
		withCoachMemory(memory => memory.recordCheck({ id: "verb", generation: memory.beginCheck(), at: Date.now(), fixes: [{ rule: "verb-form", sentence: 0 }] }));
		const coach = openCoach();
		await coach.key(DOWN);
		await coach.key(ENTER);
		expect((await coach.texts()).join("\n")).toContain("use the plain verb: it should update.");
		await coach.key(ESC);
		expect((await coach.texts()).join("\n")).toContain("› Verb endings");
		await coach.key(ESC);
		expect(await coach.closed()).toBe(true);
	});

	test("fits a narrow terminal, where the habits can be reached and paged to", async () => {
		pinHabit("articles");
		withCoachMemory(memory => {
			for (const rule of coachRuleIds) memory.recordCheck({ id: rule, generation: memory.beginCheck(), at: Date.now(), fixes: [{ rule, sentence: 0 }] });
		});
		const coach = openCoach({ columns: 24, rows: 10 });
		for (const line of await coach.texts()) expect(visibleWidth(line)).toBeLessThanOrEqual(24);
		await coach.key(DOWN);
		expect((await coach.texts()).some(line => line.startsWith("› "))).toBe(true);
		for (let page = 0; page < 12; page++) {
			expect((await coach.texts()).length).toBeLessThanOrEqual(10);
			await coach.key("\x1b[6~");
		}
		expect((await coach.texts()).join("\n")).toContain("Word order");
	});
});

describe("a habit's page", () => {
	const UP = "\x1b[A";
	type Words = { before: string; after: string };
	/** Slips of a rule, oldest first, one prompt a day up to today. */
	const slips = (rule: string, ...examples: (Words | undefined)[]) => withCoachMemory(memory => {
		for (const [index, example] of examples.entries()) memory.recordCheck({
			id: `${checks++}`, generation: memory.beginCheck(), at: Date.now() - (examples.length - 1 - index) * day, fixes: [{ rule, example, sentence: 0 }],
		});
	});
	const FIXES: Words[] = [
		{ before: "restart service", after: "restart the service" }, { before: "in menu", after: "in the menu" },
		{ before: "move card", after: "move the card" }, { before: "add dashboard", after: "add a dashboard" },
	];
	const habitOf = () => withCoachMemory(memory => memory.snapshot().habit);
	const joined = async (coach: ReturnType<typeof openCoach>) => (await coach.texts()).join(" ");
	/** Opens the page of the first habit, which is the current one. */
	async function openHabit(options: Parameters<typeof openCoach>[0] = {}) {
		const coach = openCoach(options);
		await coach.key(ENTER);
		return coach;
	}

	test("in Tern explains the habit, shows my fixes with their days, and this week's score beside last week's", async () => {
		checked({ ago: 7, right: 11, slips: 9 }, { right: 14, slips: 8 });
		slips("articles", ...FIXES);
		const coach = await openHabit({ native: true });
		expect(await coach.texts()).toEqual([
			"a, an, the  working on this since 30 Dec",
			"Vietnamese has no word for this, so nothing feels missing. Ask two questions before a noun:",
			"1", "Can you count it, and is it one? Then it needs a word in front.",
			"2", "Does the reader know which one? the. Not yet? a or an.",
			"From your prompts",
			"add a dashboard", "30 Dec", "x the coach was wrong", "move the card", "29 Dec", "in the menu", "28 Dec", "restart the service", "27 Dec",
			"right 14 of 22 times this week · 11 of 20 last week",
			"↑", "↓ sentence", "p stay on this habit", "s skip to the next one", "esc back",
		]);
		const nodes = await coach.nodes();
		expect(nodes.filter(node => node.k === "meter").map(node => node.p.value)).toEqual([14 / 22]);
		const spans = nodes.flatMap(node => node.p.spans ?? []);
		expect(spans).toContainEqual({ t: "a", s: "ins" });
		expect(spans).toContainEqual({ t: "the", s: "strong" });
		for (const kind of ["button", "kbd", "card"]) expect(nodes.map(node => node.k)).not.toContain(kind);
	});

	test("in a plain terminal has the same facts as text", async () => {
		checked({ ago: 7, right: 11, slips: 9 }, { right: 14, slips: 8 });
		const text = await joined(await openHabit());
		for (const fact of [
			"a, an, the  working on this since 30 Dec", "Vietnamese has no word for this", "2  Does the reader know which one? the. Not yet? a or an.",
			"From your prompts › add dashboard → add a dashboard  30 Dec", "right 14 of 22 times this week · 11 of 20 last week",
			"x  the coach was wrong", "p  stay on this habit", "s  skip to the next one", "↑↓ Sentence · Esc Back",
		]) expect(text).toContain(fact);
	});

	test.each([["Vietnamese", true], ["vietnamese", true], ["Tiếng Việt", true], ["Japanese", false]])("with %s as my language has the line about Vietnamese: %p", async (language, shown) => {
		checked({ slips: 1 });
		const text = await joined(await openHabit({ language }));
		expect(text.includes("Vietnamese has no word for this")).toBe(shown);
		expect(text).toContain("Ask two questions before a noun:");
	});

	test("shows a thin week without a bar, and says why another habit or spelling has no score", async () => {
		checked({ right: 3, slips: 2 });
		const thin = await openHabit({ native: true });
		expect(await thin.texts()).toContain("right 3 of 5 times this week");
		expect((await thin.nodes()).map(node => node.k)).not.toContain("meter");
		slips("pronouns", undefined);
		slips("spelling", undefined);
		for (const [steps, words] of [[1, "The coach counts right uses only for the habit that you work on."], [2, "cannot count the places that you get right"]] as const) {
			const coach = openCoach({ native: true });
			for (let step = 0; step < steps; step++) await coach.key(DOWN);
			await coach.key(ENTER);
			const text = await joined(coach);
			expect(text).toContain(words);
			expect(text).toContain("p stay on this habit");
			expect(text).not.toContain("skip to the next one");
		}
	});

	test("walks my fixes by key, four at a time, also those whose words were not kept", async () => {
		checked();
		slips("articles", undefined, ...FIXES, { before: "open file", after: "open the file" });
		const coach = await openHabit();
		const rows = async () => (await coach.texts()).filter(text => / (?:Dec|Nov)$/.test(text) && !text.includes("since"));
		expect(await rows()).toEqual([
			"› open file → open the file  30 Dec", "add dashboard → add a dashboard  29 Dec", "move card → move the card  28 Dec", "in menu → in the menu  27 Dec",
		]);
		await coach.key(UP);
		expect((await rows())[0]).toStartWith("› open file");
		for (let step = 0; step < 9; step++) await coach.key(DOWN);
		expect(await rows()).toEqual([
			"move card → move the card  28 Dec", "in menu → in the menu  27 Dec", "restart service → restart the service  26 Dec", "› No words kept for this fix.  25 Dec",
		]);
		await coach.key(UP);
		expect((await rows())[2]).toStartWith("› restart");
	});

	test.each<[string, boolean, (coach: ReturnType<typeof openCoach>) => Promise<unknown>]>([
		["x", false, async coach => {
			await coach.key(DOWN);
			await coach.key("x");
		}],
		["a click", true, async coach => {
			await coach.click("add a dashboard30 Dec");
			await coach.click("x the coach was wrong");
		}],
	])("takes a wrong fix out of the page, the counts and the score on %s", async (_way, native, mark) => {
		checked({ right: 3, slips: 1 });
		slips("articles", { before: "move card", after: "move the card" });
		const coach = await openHabit({ native });
		expect(await joined(coach)).toContain("right 3 of 4 times this week");
		await mark(coach);
		const text = await joined(coach);
		expect(text).toContain("Removed this fix from your counts.");
		expect(text).toContain("right 3 of 3 times this week");
		expect(text).toContain("move the card");
		expect(text).not.toContain("add a dashboard");
		expect(withCoachMemory(memory => memory.snapshot().habits)).toMatchObject([{ affectedPrompts: 1 }]);
	});

	test.each<[string, boolean, (coach: ReturnType<typeof openCoach>, key: string, label: string) => Promise<unknown>]>([
		["key", false, (coach, key) => coach.key(key)],
		["click", true, (coach, key, label) => coach.click(`${key} ${label}`)],
	])("stays on any habit by %s, spelling included, until I press it again", async (_way, native, press) => {
		checked({ slips: 1 });
		slips("spelling", undefined);
		const coach = openCoach({ native });
		await coach.key(DOWN);
		await coach.key(ENTER);
		await press(coach, "p", "stay on this habit");
		expect(habitOf()).toMatchObject({ rule: "spelling", staying: true });
		expect(await joined(coach)).toMatch(/Spelling {2}working on this since 30 Dec · you stay on it .*You stay on this habit until you press p again or skip\./);
		await press(coach, "p", "let the coach move on");
		expect(habitOf()).toMatchObject({ rule: "articles", staying: false });
		expect(await joined(coach)).toContain("The coach moves on by itself again. You work on “a, an, the” now.");
	});

	test.each<[string, boolean, (coach: ReturnType<typeof openCoach>) => Promise<unknown>]>([
		["s", false, coach => coach.key("s")],
		["a click", true, coach => coach.click("s skip to the next one")],
	])("skips to the next habit on %s and opens it, or says that there is none", async (_way, native, skip) => {
		checked({ slips: 1 });
		pinHabit("articles");
		const coach = await openHabit({ native });
		await skip(coach);
		expect(await joined(coach)).toContain("No other habit had a slip in the last 14 days, so you keep this one.");
		expect(habitOf()).toMatchObject({ rule: "articles", staying: false });
		slips("verb-form", undefined);
		await skip(coach);
		expect(habitOf()?.rule).toBe("verb-form");
		expect(await joined(coach)).toMatch(/^Verb endings {2}working on this since 30 Dec You work on this habit now\./);
	});
});

describe("/english-coach reset", () => {
	test.each<[string, boolean, (coach: ReturnType<typeof openCoach>) => Promise<unknown>]>([
		["Esc", false, coach => coach.key(ESC)],
		["a click", true, coach => coach.click("Keep")],
	])("asks first, and %s keeps everything and closes", async (_way, native, keep) => {
		checked({ right: 3, slips: 1 });
		const coach = openCoach({ args: " reset ", native });
		expect((await coach.texts()).join("\n")).toContain("Delete Coach memory?");
		expect((await coach.texts()).join("\n")).toContain("right uses");
		await coach.key("n");
		await keep(coach);
		expect(await coach.closed()).toBe(true);
		expect(withCoachMemory(memory => memory.thisWeek("articles"))).toEqual({ right: 3, chances: 4 });
	});

	test.each<[string, boolean, (coach: ReturnType<typeof openCoach>) => Promise<unknown>]>([
		["Y", false, coach => coach.key("y")],
		["a click", true, coach => coach.click("Delete Coach memory")],
	])("deletes the scores with everything else on %s, then shows the empty home page", async (_way, native, confirm) => {
		checked({ right: 3, slips: 1 });
		const coach = openCoach({ args: "reset", native });
		await confirm(coach);
		const text = (await coach.texts()).join("\n");
		expect(text).toContain("Coach memory reset.");
		expect(text).toContain("Check an English prompt to get started.");
		expect(withCoachMemory(memory => memory.thisWeek("articles"))).toEqual({ right: 0, chances: 0 });
	});
});

test.each(["", "reset"])("an unreadable store shows as unavailable, not as an empty history (%j)", async args => {
	mkdirSync(join(home.dir, "coach"));
	writeFileSync(join(home.dir, "coach", "memory.sqlite"), "not SQLite");
	for (const native of [false, true]) {
		const coach = openCoach({ args, native });
		const text = (await coach.texts()).join("\n");
		expect(text).toContain("Coach memory is unavailable.");
		expect(text).not.toContain("Your habits");
		if (native) await coach.click("esc close");
		else await coach.key(ESC);
		expect(await coach.closed()).toBe(true);
	}
});
