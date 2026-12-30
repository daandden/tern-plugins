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
function openCoach({ args = "", columns = 100, rows = 40, native = false } = {}) {
	setNativeRenderingForTest(native);
	const commands = new Map<string, Parameters<ExtensionAPI["registerCommand"]>[1]>();
	registerCoachDashboard({ registerCommand: (name, command) => { commands.set(name, command); } } as ExtensionAPI, () => {});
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
const checked = (...prompts: Checked[]) => {
	pinHabit("articles");
	withCoachMemory(memory => { for (const prompt of prompts) record(memory, prompt); });
};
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
			"Working on  a, an, the", "64%", "right 14 of 22 times in your own prompts",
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
			"Working on a, an, the", "64%  right 14 of 22 times in your own prompts", /7 Dec +█+░+ +41%/, /28 Dec +█+░+ +64%/,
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
		expect((await coach.texts()).join("\n")).toContain("Use the base form after a modal");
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

describe("a habit's rule page", () => {
	test("shows an example, pins by key, and marks it as not a mistake, without exercises", async () => {
		checked({ slips: 1 });
		withCoachMemory(memory => memory.setPinnedFocus(undefined, memory.beginCheck()));
		const coach = openCoach();
		await coach.key(ENTER);
		const text = async () => (await coach.texts()).join("\n");
		expect(await text()).toContain("Before: add dashboard");
		expect(await text()).toContain("After:  add a dashboard");
		expect((await text()).toLowerCase()).not.toContain("practice");
		await coach.key("p");
		expect(await text()).toContain("Before: add dashboard");
		await coach.key("f");
		expect(await text()).toContain("Focus pinned.");
		await coach.key("x");
		expect(await text()).toContain("Removed this fix from your counts.");
		expect(withCoachMemory(memory => memory.snapshot().habits)).toMatchObject([{ affectedPrompts: 0 }]);
	});

	test("in Tern does the same by click", async () => {
		checked({ slips: 1 }, { slips: 1 });
		const coach = openCoach({ native: true });
		await coach.key(ENTER);
		expect((await coach.nodes()).some(node => node.p.spans?.some((span: { t: string; s?: string }) => span.t === "a" && span.s === "ins"))).toBe(true);
		expect((await coach.texts()).join("\n").toLowerCase()).not.toContain("practice");
		await coach.click("f unpin");
		expect(await coach.texts()).toContain("Focus unpinned.");
		await coach.click("Older");
		await coach.click("Newer");
		await coach.click("x not a mistake");
		expect(await coach.texts()).toContain("Removed this fix from your counts.");
		expect(withCoachMemory(memory => memory.snapshot().habits)).toMatchObject([{ affectedPrompts: 1 }]);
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
