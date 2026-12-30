import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isCoachMemoryBusy, openCoachMemory, type ReviewedSlip } from "../extensions/coach-memory";

const day = 86_400_000;

type Slip = Parameters<ReturnType<typeof openCoachMemory>["recordCheck"]>[0]["fixes"][number];

/** One fix of a checked prompt, in its first sentence unless `sentence` says otherwise. */
function slip(rule: string | undefined, rest: Partial<Slip> = {}): Slip {
	return { rule, sentence: 0, ...rest };
}

/** The right uses of the articles habit that the check of a prompt reported. */
function score(rightUses: number, model = "smol") {
	return { rule: "articles", rightUses, model } as const;
}

/** What the store holds of the habit and the questions. No page shows either yet. */
function learned(path: string) {
	const db = new Database(path, { readonly: true });
	try {
		return {
			habit: db.query("SELECT rule, since FROM habit").get(),
			questions: db.query("SELECT rule, outcome FROM questions ORDER BY id").all(),
		};
	} finally {
		db.close();
	}
}

function withMemory(run: (path: string) => void): void {
	const dir = mkdtempSync(join(tmpdir(), "coach-memory-test-"));
	try {
		run(join(dir, "coach", "memory.sqlite"));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

test("a prompt delivered twice is recorded once, and its fixes come back with the ids that mark them", () => {
	withMemory(path => {
		const first = openCoachMemory({ path });
		const second = openCoachMemory({ path });
		const input = { id: "one", at: Date.now(), generation: first.beginCheck(), fixes: [slip("articles"), slip("prepositions")] };
		const ids = first.recordCheck(input)?.ids;
		expect(ids).toHaveLength(2);
		expect(second.recordCheck(input)).toBeUndefined();
		expect(second.markNotMistake(ids![1]!, input.generation)).toBe(true);
		second.close();
		first.close();

		const restarted = openCoachMemory({ path });
		try {
			expect(restarted.snapshot()).toMatchObject({ prompts: 1, habits: [{ rule: "articles", affectedPrompts: 1 }] });
			expect(restarted.ruleDetail("prepositions").examples).toEqual([]);
		} finally {
			restarted.close();
		}
	});
});

test("a pane with the older plugin can still write its recurring-rule cues, and reset deletes them", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const older = new Database(path);
		try {
			older.run("INSERT INTO cues (rule, at) VALUES ('articles', 1)");
			memory.recordCheck({ id: "one", generation: memory.beginCheck(), at: Date.now(), fixes: [slip("articles")] });
			expect(older.query("SELECT rule, at FROM cues").all()).toEqual([{ rule: "articles", at: 1 }]);
			expect(memory.reset(memory.beginCheck())).toBe(true);
			expect(older.query("SELECT rule FROM cues").all()).toEqual([]);
		} finally {
			older.close();
			memory.close();
		}
	});
});

test("a caller that must not block learns at once that another pane has the store locked", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path, busyTimeout: 0 });
		const other = new Database(path);
		const generation = memory.beginCheck();
		const check = { id: "one", generation, at: Date.now(), fixes: [] };
		const caught = (work: () => unknown) => {
			try {
				work();
			} catch (error) {
				return error;
			}
		};
		try {
			other.run("BEGIN EXCLUSIVE");
			const started = performance.now();
			expect(isCoachMemoryBusy(caught(() => memory.recordCheck(check)))).toBe(true);
			expect(isCoachMemoryBusy(caught(() => openCoachMemory({ path, busyTimeout: 0 })))).toBe(true);
			expect(performance.now() - started).toBeLessThan(500);
			other.run("COMMIT");
			expect(memory.recordCheck(check)).toEqual({ ids: [], kept: [] });
		} finally {
			other.close();
			memory.close();
		}
	});
});

test("my habits are the prompts each rule touched in the last 14 days, the current habit first, with an example each", () => {
	withMemory(path => {
		const now = new Date(2026, 10, 26, 12).getTime();
		const memory = openCoachMemory({ path, clock: () => now });
		const generation = memory.beginCheck();
		let count = 0;
		const record = (at: number, ...fixes: Slip[]) => memory.recordCheck({ at, id: `${count++}`, generation, fixes });
		const example = { before: "add page", after: "add a page" };
		try {
			record(now - 14 * day, slip("verb-tense"), slip("verb-form"));
			record(now - 13 * day, slip("  ARTICLES  ", { example }), slip("articles"), slip("unknown"), slip(undefined));
			record(now - day, slip("verb-form"));
			record(now - day, slip("verb-form"), slip("prepositions"));
			record(now);
			expect(memory.stayOnHabit("prepositions", generation)).toBe(true);
			expect(memory.snapshot()).toMatchObject({ prompts: 5, recentPrompts: 4, habit: { rule: "prepositions" }, habits: [
				{ rule: "prepositions", affectedPrompts: 1 },
				{ rule: "verb-form", affectedPrompts: 2 },
				{ rule: "articles", affectedPrompts: 1, example },
				{ rule: "verb-tense", affectedPrompts: 0 },
				{ rule: "unclassified", affectedPrompts: 1 },
			] });
		} finally {
			memory.close();
		}
	});
});

test("rejecting one fix keeps the other fix and the checked prompt", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const generation = memory.beginCheck();
		const example = { before: "opened issue", after: "opened an issue" };
		try {
			memory.recordCheck({ id: "a", generation, at: Date.now(), fixes: [
				slip("articles", { example }),
				slip("articles"),
			] });
			const [latest, older] = memory.ruleDetail("articles").examples;
			expect([latest?.words, older?.words]).toEqual([undefined, example]);
			expect(memory.markNotMistake(latest!.id, generation)).toBe(true);
			expect(memory.markNotMistake(latest!.id, generation)).toBe(false);
			expect(memory.ruleDetail("articles").examples).toEqual([older!]);
			expect(memory.snapshot()).toMatchObject({ prompts: 1, habits: [{ rule: "articles", affectedPrompts: 1, example }] });
			expect(memory.markNotMistake(older!.id, generation)).toBe(true);
			expect(memory.snapshot()).toMatchObject({ prompts: 1, habits: [{ rule: "articles", affectedPrompts: 0, example: undefined }] });
		} finally {
			memory.close();
		}
	});
});

describe("the score of the current habit", () => {
	// A Wednesday; its week starts on 28 December.
	const now = new Date(2026, 11, 30, 12).getTime();
	const december = (date: number) => new Date(2026, 11, date).getTime();
	function withScore(run: (coach: {
		memory: ReturnType<typeof openCoachMemory>;
		/** Records a prompt with these right uses and slips of the articles habit, and no list of right uses when `right` is undefined. */
		record: (at: number, right: number | undefined, slips?: number, model?: string) => ReturnType<ReturnType<typeof openCoachMemory>["recordCheck"]>;
	}) => void): void {
		withMemory(path => {
			const memory = openCoachMemory({ path, clock: () => now });
			let count = 0;
			try {
				expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
				run({ memory, record: (at, right, slips = 0, model) => memory.recordCheck({
					id: `${count++}`, generation: memory.beginCheck(), at,
					fixes: Array.from({ length: slips }, () => slip("articles")),
					score: right === undefined ? undefined : score(right, model),
				}) });
			} finally {
				memory.close();
			}
		});
	}

	test("counts right uses and slips by calendar week, this week and the three before it", () => {
		withScore(({ memory, record }) => {
			record(december(7) - 1, 5);
			record(december(7), 9, 3);
			record(december(21) - 1, 2, 1);
			record(december(21), 11, 9);
			record(december(28), 10, 5);
			record(now, 4, 3);
			expect(memory.snapshot()).toMatchObject({ week: december(28), habit: { rule: "articles", score: { kind: "weeks", weeks: [
				{ from: december(7), right: 9, chances: 12 },
				{ from: december(14), right: 2, chances: 3 },
				{ from: december(21), right: 11, chances: 20 },
				{ from: december(28), right: 14, chances: 22 },
			] } } });
			expect(memory.thisWeek("articles")).toEqual({ right: 14, chances: 22 });
			expect(memory.thisWeek("pronouns")).toEqual({ right: 0, chances: 0 });
			expect(memory.ruleDetail("articles").score).toEqual({ kind: "weeks", thisWeek: { right: 14, chances: 22 }, lastWeek: { right: 11, chances: 20 } });
		});
	});

	test("leaves out a prompt without a list of right uses, with its slips, and counts one with an empty list", () => {
		withScore(({ memory, record }) => {
			record(now, undefined, 4);
			expect(memory.thisWeek("articles")).toEqual({ right: 0, chances: 0 });
			record(now, 0, 2);
			expect(memory.thisWeek("articles")).toEqual({ right: 0, chances: 2 });
			expect(memory.snapshot().habits).toMatchObject([{ rule: "articles", affectedPrompts: 2 }]);
		});
	});

	test("counts only slips of its own rule beside its right uses", () => {
		withScore(({ memory }) => {
			memory.recordCheck({ id: "mixed", generation: memory.beginCheck(), at: now, fixes: [slip("articles"), slip("pronouns")], score: score(1) });
			expect(memory.thisWeek("articles")).toEqual({ right: 1, chances: 2 });
		});
	});

	test("waits until the habit has had 10 chances in total", () => {
		withScore(({ memory, record }) => {
			expect(memory.snapshot().habit?.score).toEqual({ kind: "counting", chances: 0 });
			record(december(14), 4, 2);
			record(now, 3);
			expect(memory.snapshot().habit?.score).toEqual({ kind: "counting", chances: 9 });
			record(now, 0, 1);
			expect(memory.snapshot().habit?.score.kind).toBe("weeks");
		});
	});

	test("loses a slip that is marked as not a mistake", () => {
		withScore(({ memory, record }) => {
			const ids = record(now, 2, 2)!.ids;
			expect(memory.markNotMistake(ids[0]!, memory.beginCheck())).toBe(true);
			expect(memory.thisWeek("articles")).toEqual({ right: 2, chances: 3 });
		});
	});

	test("starts again, with its date, each time the checking model changes", () => {
		withScore(({ memory, record }) => {
			record(december(21), 20, 0, "one");
			record(december(28), 6, 0, "one");
			record(december(29), 1, 2, "two");
			expect(memory.snapshot().habit?.score).toEqual({ kind: "counting", chances: 3, changedAt: december(29) });
			record(now, 7, 0, "two");
			expect(memory.snapshot().habit?.score).toMatchObject({ kind: "weeks", changedAt: december(29), weeks: [
				{ chances: 0 }, { chances: 0 }, { chances: 0 }, { right: 8, chances: 10 },
			] });
			record(now, 1, 0, "one");
			expect(memory.snapshot().habit?.score).toEqual({ kind: "counting", chances: 1, changedAt: now });
			expect(memory.thisWeek("articles")).toEqual({ right: 1, chances: 1 });
		});
	});

	test("leaves the hint out of a question while the latest week with 10 chances is at 75% or more", () => {
		withScore(({ record }) => {
			const hint = (at: number, right: number, slips = 1) => record(at, right, slips)?.question?.hint;
			expect(hint(december(7), 8)).toBe(true);
			expect(hint(december(14), 7, 3)).toBe(true);
			expect(hint(december(15), 5, 1)).toBe(false);
			// A thin week says nothing new.
			expect(hint(december(21), 0, 5)).toBe(false);
			expect(hint(now, 0, 9)).toBe(false);
			expect(hint(now, 0, 1)).toBe(true);
		});
	});

	test("does not exist for spelling and punctuation, which have no right uses to count", () => {
		withScore(({ memory }) => {
			memory.stayOnHabit("spelling", memory.beginCheck());
			expect(memory.snapshot().habit).toMatchObject({ rule: "spelling", score: { kind: "unscored" } });
			expect(memory.ruleDetail("spelling").score).toEqual({ kind: "unscored" });
		});
	});
});

test("reset clears private data and rejects stale checks and dashboard actions in another pane", () => {
	withMemory(path => {
		const at = Date.UTC(2026, 10, 26, 12);
		const first = openCoachMemory({ path, clock: () => at });
		const second = openCoachMemory({ path, clock: () => at });
		try {
			const generation = first.beginCheck();
			const secret = "reset-keeps-no-example";
			const input = {
				id: "external-identity", generation, at, score: score(3),
				fixes: [slip("articles", { example: { before: secret, after: "an example" } })],
			};
			first.recordCheck(input);
			const [example] = first.ruleDetail("articles").examples;
			if (!example) throw new Error("Expected a fix");
			expect(first.stayOnHabit("articles", generation)).toBe(true);
			expect(first.thisWeek("articles")).toEqual({ right: 3, chances: 4 });
			expect(statSync(path).mode & 0o777).toBe(0o600);
			expect(readFileSync(path).includes(secret)).toBe(true);
			expect(readFileSync(path).includes(input.id)).toBe(false);

			expect(second.reset(second.beginCheck())).toBe(true);
			expect(first.recordCheck(input)).toBeUndefined();
			expect(first.markNotMistake(example.id, generation)).toBe(false);
			expect(first.stayOnHabit("articles", generation)).toBe(false);
			expect(first.snapshot()).toMatchObject({ prompts: 0, habit: undefined, habits: [] });
			expect(first.thisWeek("articles")).toEqual({ right: 0, chances: 0 });
			expect(first.ruleDetail("articles")).toMatchObject({ habit: undefined, examples: [] });
			expect(first.beginCheck()).not.toBe(generation);
			expect(readdirSync(dirname(path))).toEqual(["memory.sqlite"]);
			expect(readFileSync(path).includes(secret)).toBe(false);

			first.recordCheck({ ...input, generation: first.beginCheck() });
			expect(second.snapshot().prompts).toBe(1);
		} finally {
			second.close();
			first.close();
		}
	});
});

test("a corrupt store is unavailable, not an empty history", () => {
	withMemory(path => {
		mkdirSync(dirname(path));
		writeFileSync(path, "not a SQLite database");
		expect(() => openCoachMemory({ path })).toThrow();
		expect(readFileSync(path, "utf8")).toBe("not a SQLite database");
	});
});

describe("the current habit", () => {
	const now = new Date(2026, 11, 28, 12).getTime();
	function withHabits(run: (coach: {
		path: string;
		memory: ReturnType<typeof openCoachMemory>;
		record: (at: number, ...rules: string[]) => ReturnType<ReturnType<typeof openCoachMemory>["recordCheck"]>;
	}) => void): void {
		withMemory(path => {
			const memory = openCoachMemory({ path, clock: () => now });
			let count = 0;
			try {
				run({ path, memory, record: (at, ...rules) =>
					memory.recordCheck({ id: `${count++}`, generation: memory.beginCheck(), at, fixes: rules.map(rule => slip(rule)) }) });
			} finally {
				memory.close();
			}
		});
	}
	/** Fills a store as the plugin before habits left it: prompts and fixes, with no habit chosen. */
	function history(path: string, prompts: readonly { at: number; rules: readonly string[] }[]): void {
		olderStore(path, db => {
			for (const [index, { at, rules }] of prompts.entries()) {
				db.run("INSERT INTO checks (id, at) VALUES (?, ?)", [`old-${index}`, at]);
				for (const rule of rules) db.run("INSERT INTO fixes (check_id, rule) VALUES (?, ?)", [`old-${index}`, rule]);
			}
		});
	}

	test("is the rule that touched the most prompts in the last 14 days, never spelling or punctuation", () => {
		withMemory(path => {
			history(path, [
				...Array.from({ length: 6 }, () => ({ at: now - 15 * day, rules: ["word-order"] })),
				...Array.from({ length: 5 }, () => ({ at: now - day, rules: ["spelling", "punctuation", "unclassified"] })),
				...Array.from({ length: 2 }, () => ({ at: now - 13 * day, rules: ["prepositions"] })),
				{ at: now - day, rules: ["verb-form", "verb-form", "verb-form"] },
			]);
			const memory = openCoachMemory({ path, clock: () => now });
			try {
				const recorded = memory.recordCheck({
					id: "new", generation: memory.beginCheck(), at: now, fixes: [slip("word-order"), slip("verb-form"), slip("prepositions")],
				});
				expect(recorded?.question?.slips).toEqual([2]);
				expect(learned(path).habit).toEqual({ rule: "prepositions", since: now });
				expect(memory.snapshot().habit?.rule).toBe("prepositions");
			} finally {
				memory.close();
			}
		});
	});

	test("stays when another rule overtakes it, and a prompt without its slip asks nothing", () => {
		withHabits(({ path, record }) => {
			expect(record(now, "articles")?.question?.slips).toEqual([0]);
			for (let index = 0; index < 5; index++) expect(record(now + index, "verb-form")?.question).toBeUndefined();
			expect(record(now + 6, "verb-form", "articles")?.question?.slips).toEqual([1]);
			expect(learned(path).habit).toEqual({ rule: "articles", since: now });
		});
	});

	test("waits for a slip that can be chosen", () => {
		withHabits(({ path, record }) => {
			expect(record(now)?.question).toBeUndefined();
			expect(record(now, "spelling", "punctuation", "unknown")?.question).toBeUndefined();
			expect(learned(path).habit).toBeNull();
			expect(record(now + 1, "pronouns")?.question).toBeDefined();
			expect(learned(path).habit).toEqual({ rule: "pronouns", since: now + 1 });
		});
	});

	test("is the pinned rule, whatever it is, from the day it is pinned", () => {
		withHabits(({ path, memory, record }) => {
			record(now - 3 * day, "articles");
			expect(memory.stayOnHabit("spelling", memory.beginCheck())).toBe(true);
			expect(learned(path).habit).toEqual({ rule: "spelling", since: now });
			expect(record(now + 1, "articles", "spelling")?.question?.slips).toEqual([1]);
			expect(memory.stayOnHabit(undefined, memory.beginCheck())).toBe(true);
			// The coach does not work on spelling by itself.
			expect(record(now + 2, "articles", "spelling")?.question?.slips).toEqual([0]);
			expect(learned(path).habit).toEqual({ rule: "articles", since: now });
		});
	});

	test("is chosen when the coach opens a store that has 14 days of slips and no habit", () => {
		withMemory(path => {
			history(path, [{ at: now - 13 * day, rules: ["prepositions"] }, { at: now - 15 * day, rules: ["articles"] }]);
			const memory = openCoachMemory({ path, clock: () => now });
			try {
				expect(memory.snapshot().habit).toBeUndefined();
				memory.settleHabit();
				expect(memory.snapshot().habit).toMatchObject({ rule: "prepositions", since: now, staying: false });
			} finally {
				memory.close();
			}
		});
	});

	test("is never word choice, unless I stay on it, also where an earlier version chose it", () => {
		withHabits(({ path, memory, record }) => {
			expect(record(now, "word-choice", "word-choice")?.question).toBeUndefined();
			expect(memory.snapshot().habit).toBeUndefined();
			const db = new Database(path);
			db.run("INSERT INTO habit (singleton, rule, since) VALUES (1, 'word-choice', 5)");
			db.close();
			memory.settleHabit();
			expect(memory.snapshot().habit).toMatchObject({ rule: "word-choice", score: { kind: "unscored" } });
			expect(record(now + 1, "articles")?.question).toBeDefined();
			expect(memory.snapshot().habit?.rule).toBe("articles");
			expect(memory.stayOnHabit("word-choice", memory.beginCheck())).toBe(true);
			memory.settleHabit();
			expect(memory.snapshot().habit).toMatchObject({ rule: "word-choice", staying: true });
		});
	});

	test("skips to the rule that touched the most other prompts, and ends my choice to stay", () => {
		withHabits(({ memory, record }) => {
			record(now - 3 * day, "articles", "spelling", "word-choice");
			record(now - 2 * day, "articles", "spelling", "word-choice", "verb-form");
			record(now - day, "articles", "spelling", "verb-form", "pronouns");
			record(now - 15 * day, "prepositions");
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			expect(memory.skipHabit("articles", memory.beginCheck())).toBe(true);
			expect(memory.snapshot().habit).toMatchObject({ rule: "verb-form", since: now, staying: false });
			// Another pane still shows the page of the habit that this one left.
			expect(memory.skipHabit("articles", memory.beginCheck())).toBe(false);
			expect(memory.snapshot().habit?.rule).toBe("verb-form");
			expect(memory.skipHabit("verb-form", memory.beginCheck())).toBe(true);
			expect(memory.snapshot().habit?.rule).toBe("articles");
			expect(memory.skipHabit("articles", "before a reset")).toBe(false);
			expect(memory.snapshot().habit?.rule).toBe("articles");
		});
	});

	test("stays after a skip when no other rule has a slip that can be chosen", () => {
		withHabits(({ memory, record }) => {
			record(now - 3 * day, "articles", "spelling", "punctuation", "word-choice", "unknown");
			record(now - 15 * day, "verb-form");
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			expect(memory.skipHabit("articles", memory.beginCheck())).toBe(true);
			expect(memory.snapshot().habit).toMatchObject({ rule: "articles", staying: false });
		});
	});
});

describe("the coach moves on from a habit", () => {
	const december = (date: number, hour = 12) => new Date(2026, 11, date, hour).getTime();
	interface Prompt { right?: number; slips?: number; others?: readonly string[]; model?: string }
	/** Works on articles since `since`, a day in December. Its weeks start on 7, 14, 21 and 28 December. */
	function working(since: number, run: (coach: {
		memory: ReturnType<typeof openCoachMemory>;
		prompt: (at: number, prompt?: Prompt) => void;
		habit: () => string | undefined;
	}) => void): void {
		withMemory(path => {
			let now = december(since);
			const memory = openCoachMemory({ path, clock: () => now });
			let count = 0;
			const prompt = (at: number, { right, slips = 0, others = [], model }: Prompt = {}) => {
				now = at;
				memory.recordCheck({
					id: `${count++}`, generation: memory.beginCheck(), at,
					fixes: [...Array.from({ length: slips }, () => slip("articles")), ...others.map(rule => slip(rule))],
					score: right === undefined ? undefined : score(right, model),
				});
			};
			try {
				prompt(now, { slips: 1 });
				run({ memory, prompt, habit: () => memory.snapshot().habit?.rule });
			} finally {
				memory.close();
			}
		});
	}

	test("after two whole weeks in a row at 90% with 10 chances in each", () => {
		working(1, ({ memory, prompt, habit }) => {
			prompt(december(8), { right: 9, slips: 1 });
			prompt(december(15), { right: 18, slips: 2, others: ["verb-form"] });
			prompt(december(20, 23));
			expect(habit()).toBe("articles");
			prompt(december(21, 0));
			expect(memory.snapshot().habit).toMatchObject({ rule: "verb-form", since: december(21, 0) });
		});
	});

	test("when the coach opens, without a new prompt", () => {
		withMemory(path => {
			let now = december(1);
			const memory = openCoachMemory({ path, clock: () => now });
			try {
				const record = (at: number, rule: string, right: number) =>
					memory.recordCheck({ id: `${at}`, generation: memory.beginCheck(), at, fixes: [slip(rule)], score: score(right) });
				record(december(1), "articles", 0);
				record(december(8), "articles", 20);
				record(december(15), "pronouns", 20);
				now = december(21);
				memory.settleHabit();
				expect(memory.snapshot().habit?.rule).toBe("pronouns");
			} finally {
				memory.close();
			}
		});
	});

	test.each<[string, Prompt, Prompt]>([
		["one is below 90%", { right: 9, slips: 1 }, { right: 17, slips: 2 }],
		["one has 9 chances", { right: 9 }, { right: 20 }],
		["one has no prompt with a list of right uses", { right: 20 }, {}],
		["another model checked one", { right: 20, model: "other" }, { right: 20 }],
	])("not when %s", (_case, first, second) => {
		working(1, ({ prompt, habit }) => {
			prompt(december(8), first);
			prompt(december(15), { ...second, others: ["verb-form"] });
			prompt(december(22));
			expect(habit()).toBe("articles");
		});
	});

	test("not across a week with fewer than 10 chances", () => {
		working(1, ({ prompt, habit }) => {
			prompt(december(8), { right: 20 });
			prompt(december(15), { right: 9 });
			prompt(december(22), { right: 20, others: ["verb-form"] });
			prompt(december(28));
			expect(habit()).toBe("articles");
		});
	});

	test("not before the habit has been current for two weeks", () => {
		working(8, ({ prompt, habit }) => {
			prompt(december(9), { right: 20 });
			prompt(december(15), { right: 20, others: ["verb-form"] });
			prompt(december(22, 11));
			expect(habit()).toBe("articles");
			prompt(december(22, 12));
			expect(habit()).toBe("verb-form");
		});
	});

	test("not while I stay on it", () => {
		working(1, ({ memory, prompt, habit }) => {
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			prompt(december(8), { right: 20 });
			prompt(december(15), { right: 20, others: ["verb-form"] });
			prompt(december(22));
			expect(habit()).toBe("articles");
			expect(memory.stayOnHabit(undefined, memory.beginCheck())).toBe(true);
			expect(habit()).toBe("verb-form");
		});
	});

	test("not without another habit to go to, and back to an earlier one when its slips return", () => {
		working(1, ({ memory, prompt, habit }) => {
			prompt(december(8), { right: 20 });
			prompt(december(15), { right: 20, others: ["spelling", "word-choice"] });
			prompt(december(21));
			expect(habit()).toBe("articles");
			prompt(december(22), { others: ["verb-form"] });
			expect(habit()).toBe("verb-form");
			prompt(december(23), { slips: 1 });
			expect(memory.skipHabit("verb-form", memory.beginCheck())).toBe(true);
			expect(memory.snapshot().habit).toMatchObject({ rule: "articles", since: december(23) });
			// The good weeks of the first time do not move it on at once.
			prompt(december(24), { others: ["verb-form"] });
			expect(habit()).toBe("articles");
		});
	});
});

test("a question covers every slip of the habit in the first sentence that has one", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const generation = memory.beginCheck();
		try {
			expect(memory.stayOnHabit("articles", generation)).toBe(true);
			const fixes = [
				slip("verb-form", { sentence: 0 }),
				slip("articles", { sentence: 1 }),
				slip("prepositions", { sentence: 1 }),
				slip("articles", { sentence: 1 }),
				slip("articles", { sentence: 2 }),
			];
			expect(memory.recordCheck({ id: "one", generation, at: 1, fixes })?.question?.slips).toEqual([1, 3]);
			// A prompt that is counted after its correction showed has nobody left to ask.
			expect(memory.recordCheck({ id: "two", generation, at: 2, fixes, late: true })?.question).toBeUndefined();
			expect(learned(path).questions).toEqual([{ rule: "articles", outcome: "offered" }]);
		} finally {
			memory.close();
		}
	});
});

test("a question keeps its first outcome, and none from before a reset", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const generation = memory.beginCheck();
		const ask = (id: string) => {
			const question = memory.recordCheck({ id, generation: memory.beginCheck(), at: Date.now(), fixes: [slip("articles")] })?.question;
			if (!question) throw new Error("Expected a question");
			return question.id;
		};
		try {
			const shown = ask("one");
			expect(memory.recordOutcome(shown, "shown", generation)).toBe(true);
			expect(memory.recordOutcome(shown, "ignored", generation)).toBe(false);
			const waiting = ask("two");
			expect(learned(path).questions).toEqual([{ rule: "articles", outcome: "shown" }, { rule: "articles", outcome: "offered" }]);
			expect(memory.reset(generation)).toBe(true);
			expect(learned(path)).toEqual({ habit: null, questions: [] });
			expect(memory.recordOutcome(waiting, "shown", generation)).toBe(false);
			expect(learned(path)).toEqual({ habit: null, questions: [] });
		} finally {
			memory.close();
		}
	});
});

/** How each slip of the typed answers ended, oldest first. No page shows it yet. */
function answers(path: string) {
	const db = new Database(path, { readonly: true });
	try {
		return db.query("SELECT f.rule, a.outcome FROM answers a JOIN fixes f ON f.id = a.fix_id ORDER BY f.id").all();
	} finally {
		db.close();
	}
}

test("a typed answer keeps how each of its slips ended, once, and a reset deletes it", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const generation = memory.beginCheck();
		const ask = (id: string) => {
			const check = memory.recordCheck({
				id, generation: memory.beginCheck(), at: Date.now(), fixes: [slip("articles"), slip("prepositions"), slip("articles"), slip("articles")],
			});
			if (!check?.question) throw new Error("Expected a question");
			return { question: check.question.id, fixes: check.question.slips.map(index => check.ids[index]!) };
		};
		try {
			const { question, fixes } = ask("one");
			expect(memory.recordAnswer(question, [
				{ fix: fixes[0]!, outcome: "right" }, { fix: fixes[1]!, outcome: "still" }, { fix: fixes[2]!, outcome: "different" },
			], generation)).toBe(true);
			const ended = [{ rule: "articles", outcome: "right" }, { rule: "articles", outcome: "still" }, { rule: "articles", outcome: "different" }];
			expect(answers(path)).toEqual(ended);
			expect(learned(path).questions).toEqual([{ rule: "articles", outcome: "answered" }]);
			expect(memory.recordAnswer(question, [{ fix: fixes[0]!, outcome: "different" }], generation)).toBe(false);
			expect(memory.recordOutcome(question, "ignored", generation)).toBe(false);
			expect(answers(path)).toEqual(ended);

			const waiting = ask("two");
			expect(memory.reset(generation)).toBe(true);
			expect(memory.recordAnswer(waiting.question, [{ fix: waiting.fixes[0]!, outcome: "right" }], generation)).toBe(false);
			expect(answers(path)).toEqual([]);
		} finally {
			memory.close();
		}
	});
});

/** Makes a store as the plugin of commit 71575ea does, and keeps its connection for `use`. */
function olderStore(path: string, use: (db: Database) => void): void {
	mkdirSync(dirname(path), { recursive: true });
	const db = new Database(path, { strict: true });
	try {
		db.run("PRAGMA foreign_keys = ON");
		db.run(`
			CREATE TABLE IF NOT EXISTS memory (
				singleton INTEGER PRIMARY KEY CHECK (singleton = 1), generation TEXT NOT NULL, pinned_rule TEXT
			) STRICT;
			CREATE TABLE IF NOT EXISTS checks (id TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL) STRICT;
			CREATE INDEX IF NOT EXISTS checks_at ON checks(at);
			CREATE TABLE IF NOT EXISTS fixes (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
				rule TEXT NOT NULL, original TEXT, replacement TEXT,
				rejected INTEGER NOT NULL DEFAULT 0 CHECK (rejected IN (0, 1)),
				CHECK ((original IS NULL) = (replacement IS NULL))
			) STRICT;
			CREATE INDEX IF NOT EXISTS fixes_check ON fixes(check_id);
			CREATE INDEX IF NOT EXISTS active_fixes_rule ON fixes(rule, id) WHERE rejected = 0;
			CREATE TABLE IF NOT EXISTS cues (rule TEXT PRIMARY KEY NOT NULL, at INTEGER NOT NULL) STRICT;
			CREATE TABLE IF NOT EXISTS practice (
				rule TEXT PRIMARY KEY NOT NULL, attempts INTEGER NOT NULL, streak INTEGER NOT NULL, due_at INTEGER NOT NULL
			) STRICT;
			INSERT INTO memory (singleton, generation) VALUES (1, 'older-generation') ON CONFLICT DO NOTHING;
		`);
		use(db);
	} finally {
		db.close();
	}
}

/** What the store holds of the two-choice exercises that older plugins had. */
function schedule(path: string) {
	const db = new Database(path, { readonly: true });
	try {
		return db.query("SELECT rule FROM practice").all();
	} finally {
		db.close();
	}
}

test("a store of the older plugin upgrades with its history, and a pane that still runs that plugin keeps recording and resetting", () => {
	withMemory(path => {
		const at = Date.now();
		olderStore(path, older => {
			// The statements that 71575ea runs for a checked prompt, and for a confirmed reset.
			const record = (id: string, ...rules: string[]) => older.transaction(() => {
				older.run("INSERT INTO checks (id, at) VALUES (?, ?) ON CONFLICT DO NOTHING", [id, at]);
				for (const rule of rules) {
					older.run("INSERT INTO fixes (check_id, rule, original, replacement) VALUES (?, ?, ?, ?)", [id, rule, "add page", "add a page"]);
				}
			}).immediate();
			record("clean");
			record("wrong", "prepositions");
			record("slips", "articles", "spelling");
			older.run("UPDATE fixes SET rejected = 1 WHERE rule = 'prepositions'");
			older.run("UPDATE memory SET pinned_rule = 'spelling' WHERE singleton = 1");
			older.run("INSERT INTO practice (rule, attempts, streak, due_at) VALUES ('articles', 3, 1, 9)");

			const memory = openCoachMemory({ path });
			try {
				expect(memory.beginCheck()).toBe("older-generation");
				expect(schedule(path)).toEqual([]);
				expect(memory.snapshot()).toMatchObject({
					prompts: 3, habit: { rule: "spelling" },
					habits: [{ rule: "spelling", affectedPrompts: 1 }, { rule: "articles", affectedPrompts: 1 }],
				});
				expect(memory.ruleDetail("spelling").habit?.staying).toBe(true);
				expect(memory.ruleDetail("articles").examples).toMatchObject([{ words: { before: "add page", after: "add a page" } }]);
				expect(memory.ruleDetail("prepositions").examples).toEqual([]);
				const asked = memory.recordCheck({ id: "asked", generation: memory.beginCheck(), at, fixes: [slip("articles"), slip("spelling")] });
				expect(asked?.question?.slips).toEqual([1]);
				expect(memory.recordAnswer(asked!.question!.id, [{ fix: asked!.ids[1]!, outcome: "right" }], memory.beginCheck())).toBe(true);

				memory.recordCheck({ id: "scored", generation: memory.beginCheck(), at, fixes: [slip("articles")], score: score(2) });
				expect(memory.thisWeek("articles")).toEqual({ right: 2, chances: 3 });
				record("after-upgrade", "articles");
				expect(memory.snapshot().habits).toMatchObject([{ rule: "spelling", affectedPrompts: 2 }, { rule: "articles", affectedPrompts: 4 }]);
				expect(memory.thisWeek("articles")).toEqual({ right: 2, chances: 3 });

				older.transaction(() => {
					for (const table of ["checks", "cues", "practice"]) older.run(`DELETE FROM ${table}`);
					older.run("UPDATE memory SET generation = 'after-reset', pinned_rule = NULL WHERE singleton = 1");
				}).immediate();
				expect(learned(path)).toEqual({ habit: null, questions: [] });
				expect(answers(path)).toEqual([]);
				expect(memory.snapshot()).toMatchObject({ prompts: 0, habit: undefined, habits: [] });
			} finally {
				memory.close();
			}
		});
	});
});

/** Makes a store as the plugin of commit 4182636 left it, the last one without scores: `olderStore` with its two upgrades. */
function branchStore(path: string, use: (db: Database) => void): void {
	olderStore(path, db => {
		db.run(`
			CREATE TABLE habit (
				singleton INTEGER PRIMARY KEY CHECK (singleton = 1), rule TEXT NOT NULL, since INTEGER NOT NULL
			) STRICT;
			CREATE TABLE questions (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE,
				rule TEXT NOT NULL, outcome TEXT NOT NULL DEFAULT 'offered'
			) STRICT;
			CREATE TRIGGER reset_habit AFTER UPDATE OF generation ON memory BEGIN DELETE FROM habit; END;
			CREATE TABLE answers (fix_id INTEGER PRIMARY KEY REFERENCES fixes(id) ON DELETE CASCADE, outcome TEXT NOT NULL) STRICT;
			PRAGMA user_version = 2;
		`);
		use(db);
	});
}

test("a store of the shared branch before scores upgrades with its habit, questions and history", () => {
	withMemory(path => {
		const at = Date.now();
		branchStore(path, db => {
			db.run("INSERT INTO checks (id, at) VALUES ('slips', ?), ('clean', ?)", [at, at]);
			db.run("INSERT INTO fixes (check_id, rule, original, replacement, rejected) VALUES ('slips', 'articles', 'add page', 'add a page', 0), ('slips', 'pronouns', NULL, NULL, 1)");
			db.run("INSERT INTO habit (singleton, rule, since) VALUES (1, 'articles', 5)");
			db.run("INSERT INTO questions (check_id, rule, outcome) VALUES ('slips', 'articles', 'answered')");
			db.run("INSERT INTO answers (fix_id, outcome) VALUES (1, 'right')");
			db.run("INSERT INTO practice (rule, attempts, streak, due_at) VALUES ('articles', 1, 1, 9)");
		});
		const memory = openCoachMemory({ path });
		try {
			expect(learned(path)).toEqual({ habit: { rule: "articles", since: 5 }, questions: [{ rule: "articles", outcome: "answered" }] });
			expect(answers(path)).toEqual([{ rule: "articles", outcome: "right" }]);
			expect(schedule(path)).toEqual([]);
			// The slip from before the upgrade has no right uses beside it, so it stays out of the score.
			expect(memory.snapshot()).toMatchObject({
				prompts: 2, habit: { rule: "articles", score: { kind: "counting", chances: 0 } },
				habits: [{ rule: "articles", affectedPrompts: 1, example: { before: "add page", after: "add a page" } }],
			});
		} finally {
			memory.close();
		}
	});
});

/** Makes a store as the plugin of commit 2888e66 left it: `branchStore` with its third upgrade. */
function scoredStore(path: string, use: (db: Database) => void): void {
	branchStore(path, db => {
		db.run(`
			CREATE TABLE scores (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE,
				rule TEXT NOT NULL, model TEXT NOT NULL, right_uses INTEGER NOT NULL
			) STRICT;
			CREATE INDEX scores_rule ON scores(rule, id);
			PRAGMA user_version = 3;
		`);
		use(db);
	});
}

/** Makes a store as the plugin of commit b48fdae left it, the last one without review: `scoredStore` with its fourth upgrade, which changed only scores. */
function habitStore(path: string, use: (db: Database) => void): void {
	scoredStore(path, db => {
		db.run("PRAGMA user_version = 4");
		use(db);
	});
}

/** Makes a store as the plugin of commit b890280 left it, the last one without phrases: `habitStore` with its fifth upgrade, and a sentence that is due. */
function reviewStore(path: string, use: (db: Database) => void): void {
	habitStore(path, db => {
		db.run(`
			CREATE TABLE sentences (
				id INTEGER PRIMARY KEY AUTOINCREMENT,
				check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
				correction TEXT NOT NULL,
				reviewed INTEGER NOT NULL DEFAULT 0 CHECK (reviewed IN (0, 1))
			) STRICT;
			CREATE INDEX sentences_check ON sentences(check_id);
			CREATE TABLE reviews (
				fix_id INTEGER PRIMARY KEY REFERENCES fixes(id) ON DELETE CASCADE,
				sentence_id INTEGER NOT NULL REFERENCES sentences(id) ON DELETE CASCADE,
				days INTEGER NOT NULL, due_at INTEGER NOT NULL
			) STRICT;
			CREATE INDEX reviews_sentence ON reviews(sentence_id);
			CREATE TRIGGER end_review AFTER UPDATE OF rejected ON fixes WHEN NEW.rejected = 1 BEGIN
				DELETE FROM reviews WHERE fix_id = NEW.id;
			END;
			CREATE TRIGGER forget_sentence AFTER DELETE ON reviews
				WHEN NOT EXISTS (SELECT 1 FROM reviews WHERE sentence_id = OLD.sentence_id) BEGIN
				DELETE FROM sentences WHERE id = OLD.sentence_id;
			END;
			PRAGMA user_version = 5;
		`);
		use(db);
	});
}

test("a store of the shared branch that named the model with its provider goes on with the same score", () => {
	withMemory(path => {
		const at = Date.now();
		scoredStore(path, db => {
			db.run("INSERT INTO checks (id, at) VALUES ('one', ?), ('two', ?)", [at, at]);
			db.run("INSERT INTO habit (singleton, rule, since) VALUES (1, 'articles', 5)");
			db.run("INSERT INTO scores (check_id, rule, model, right_uses) VALUES ('one', 'articles', 'direct/smol', 2), ('two', 'articles', 'router/smol', 3)");
		});
		for (const id of ["three", "four"]) {
			const memory = openCoachMemory({ path });
			memory.recordCheck({ id, generation: memory.beginCheck(), at, fixes: [], score: score(1) });
			memory.close();
		}
		const memory = openCoachMemory({ path });
		try {
			expect(memory.snapshot().habit?.score).toEqual({ kind: "counting", chances: 7 });
		} finally {
			memory.close();
		}
	});
});

test.each<[string, typeof olderStore]>([["71575ea", olderStore], ["2888e66", scoredStore], ["b48fdae", habitStore]])(
	"a store that commit %s left gets review with its history, and an older pane still records, marks and resets", (_commit, makeStore) => {
		withMemory(path => {
			const now = new Date(2026, 11, 30, 12).getTime();
			const kept = () => {
				const db = new Database(path, { readonly: true });
				try {
					return db.query<{ correction: string }, []>("SELECT correction FROM sentences").all().map(row => row.correction);
				} finally {
					db.close();
				}
			};
			makeStore(path, older => {
				const record = (id: string) => {
					older.run("INSERT INTO checks (id, at) VALUES (?, ?)", [id, now - 9 * day]);
					older.run("INSERT INTO fixes (check_id, rule, original, replacement) VALUES (?, 'articles', 'add page', 'add a page')", [id]);
				};
				record("before");
				record("wrong");
				older.run("UPDATE fixes SET rejected = 1 WHERE check_id = 'wrong'");
				older.run("UPDATE memory SET pinned_rule = 'articles' WHERE singleton = 1");
				const memory = openCoachMemory({ path, clock: () => now });
				try {
					expect(memory.snapshot()).toMatchObject({ prompts: 2, due: 0, habit: { rule: "articles" }, habits: [{ rule: "articles", affectedPrompts: 1 }] });
					expect(memory.ruleDetail("articles").habit?.staying).toBe(true);
					record("after");
					const recorded = memory.recordCheck({
						id: "new", generation: memory.beginCheck(), at: now - 2 * day, fixes: [slip("articles"), slip("pronouns", { sentence: 1 })],
						sentences: [{ sentence: 0, text: "one", correction: "one" }, { sentence: 1, text: "two", correction: "two" }],
					})!;
					// Slips without a sentence, from before the upgrade or from the older pane, never come up.
					expect(memory.review().items.map(item => item.correction)).toEqual(["one", "two"]);
					expect(memory.snapshot()).toMatchObject({ prompts: 4, habits: [{ rule: "articles", affectedPrompts: 3 }, { rule: "pronouns" }] });
					older.run("UPDATE fixes SET rejected = 1 WHERE id = ? AND rejected = 0", [recorded.ids[0]!]);
					expect(kept()).toEqual(["two"]);
					older.transaction(() => {
						for (const table of ["checks", "cues", "practice"]) older.run(`DELETE FROM ${table}`);
						older.run("UPDATE memory SET generation = 'after-reset', pinned_rule = NULL WHERE singleton = 1");
					}).immediate();
					expect(kept()).toEqual([]);
					expect(memory.snapshot().due).toBe(0);
				} finally {
					memory.close();
				}
			});
		});
	},
);

test.each<[string, typeof olderStore, number]>([["71575ea", olderStore, 0], ["b890280", reviewStore, 1]])(
	"a store that commit %s left gets phrases with its history, and an older pane still records and resets", (_commit, makeStore, waiting) => {
		withMemory(path => {
			const now = new Date(2026, 11, 30, 12).getTime();
			makeStore(path, older => {
				const record = (id: string) => {
					older.run("INSERT INTO checks (id, at) VALUES (?, ?)", [id, now - 9 * day]);
					older.run("INSERT INTO fixes (check_id, rule, original, replacement) VALUES (?, 'articles', 'add page', 'add a page')", [id]);
				};
				record("before");
				record("wrong");
				older.run("UPDATE fixes SET rejected = 1 WHERE check_id = 'wrong'");
				older.run("UPDATE memory SET pinned_rule = 'articles' WHERE singleton = 1");
				if (waiting > 0) {
					older.run("INSERT INTO sentences (check_id, correction) VALUES ('before', 'add page')");
					older.run("INSERT INTO reviews (fix_id, sentence_id, days, due_at) VALUES (1, 1, 1, ?)", [now - day]);
				}
				const memory = openCoachMemory({ path, clock: () => now });
				try {
					expect(memory.snapshot()).toMatchObject({
						prompts: 2, due: waiting, habit: { rule: "articles", staying: true }, habits: [{ rule: "articles", affectedPrompts: 1 }], phrases: { kept: 0, uses: 0 },
					});
					expect(memory.ruleDetail("articles").examples).toHaveLength(1);
					const generation = memory.beginCheck();
					memory.recordCheck({ id: "new", generation, at: now, fixes: [slip("prepositions")] });
					expect(memory.keepPhrase("new", { words: "explain me", phrase: "walk me through", sentence: { text: "one", correction: "one" } }, generation)).toBe(true);
					record("after");
					expect(memory.snapshot()).toMatchObject({ prompts: 4, phrases: { kept: 1 } });
					older.transaction(() => {
						for (const table of ["checks", "cues", "practice"]) older.run(`DELETE FROM ${table}`);
						older.run("UPDATE memory SET generation = 'after-reset', pinned_rule = NULL WHERE singleton = 1");
					}).immediate();
					expect(memory.phrases().phrases).toEqual([]);
					expect(older.query("SELECT id FROM sentences").all()).toEqual([]);
				} finally {
					memory.close();
				}
			});
		});
	},
);

test("an upgrade that fails leaves the older store as it was", () => {
	withMemory(path => {
		olderStore(path, older => {
			older.run("INSERT INTO checks (id, at) VALUES ('kept', 1)");
			older.run("INSERT INTO practice (rule, attempts, streak, due_at) VALUES ('articles', 1, 1, 9)");
			// The upgrade makes this table after it made others.
			older.run("CREATE TABLE scores (unrelated TEXT) STRICT");
		});
		const schema = () => {
			const db = new Database(path, { readonly: true });
			try {
				return db.query("SELECT name, sql FROM sqlite_schema ORDER BY name").all();
			} finally {
				db.close();
			}
		};
		const before = schema();
		expect(() => openCoachMemory({ path })).toThrow();
		expect(schema()).toEqual(before);
	});
});

describe("review", () => {
	// A Wednesday.
	const start = new Date(2026, 11, 30, 18).getTime();
	/** The start of the day `days` after the first one: an item is due from midnight, whatever the hour it was written. */
	const morning = (days: number) => new Date(2026, 11, 30 + days).getTime();
	type Memory = ReturnType<typeof openCoachMemory>;
	/** The questions of a review that ask about slips. */
	const slipItems = (memory: Memory) => memory.review().items.flatMap(item => item.kind === "slips" ? [item] : []);
	function withReview(run: (coach: {
		memory: Memory;
		path: string;
		/** Moves the clock. */
		at: (time: number) => void;
		/** Records a prompt with one sentence per list of rules, and the text that is kept of it. */
		record: (sentences: Record<string, readonly string[]>) => NonNullable<ReturnType<Memory["recordCheck"]>>;
		/** The kept sentences that a review asks now, in order. */
		asked: () => string[];
		/** Answers the kept sentence with one outcome for each of its due slips. */
		answer: (sentence: string, ...outcomes: ReviewedSlip["outcome"][]) => ReturnType<Memory["recordReview"]>;
	}) => void): void {
		withMemory(path => {
			let now = start;
			let count = 0;
			const memory = openCoachMemory({ path, clock: () => now });
			const items = () => slipItems(memory);
			try {
				run({
					memory, path,
					at: time => { now = time; },
					record: sentences => {
						const recorded = memory.recordCheck({
							id: `${count++}`, generation: memory.beginCheck(), at: now,
							fixes: Object.values(sentences).flatMap((rules, sentence) => rules.map(rule => slip(rule, { sentence }))),
							sentences: Object.keys(sentences).map((text, sentence) => ({ sentence, text, correction: text })),
						});
						if (!recorded) throw new Error("Expected a recorded prompt");
						return recorded;
					},
					asked: () => items().map(item => item.correction),
					answer: (sentence, ...outcomes) => {
						const item = items().find(({ correction }) => correction === sentence);
						if (!item) throw new Error(`${sentence} is not due`);
						return memory.recordReview(item.sentence, item.slips.map(({ id }, index) => ({ fix: id, outcome: outcomes[index] ?? "right" })), memory.beginCheck());
					},
				});
			} finally {
				memory.close();
			}
		});
	}
	const kept = (path: string) => {
		const db = new Database(path, { readonly: true });
		try {
			return db.query<{ correction: string }, []>("SELECT correction FROM sentences ORDER BY id").all().map(row => row.correction);
		} finally {
			db.close();
		}
	};

	test("a slip comes back the next day, and after 4 days when I fixed it in the panel", () => {
		withReview(({ memory, at, record, asked }) => {
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			const fixed = record({ "fixed in the panel": ["articles"] });
			record({ "left alone": ["articles"], "another habit": ["pronouns"] });
			expect(memory.recordAnswer(fixed.question!.id, [{ fix: fixed.ids[0]!, outcome: "right" }], memory.beginCheck())).toBe(true);
			expect(asked()).toEqual([]);
			expect(memory.snapshot().due).toBe(0);
			at(morning(1) - 1);
			expect(asked()).toEqual([]);
			at(morning(1));
			expect(asked()).toEqual(["left alone", "another habit"]);
			expect(memory.snapshot().due).toBe(2);
			at(morning(4));
			expect(asked()).toHaveLength(3);
		});
	});

	test("a right answer comes back after 4, 8, 16 and 32 days, and one right at 32 days leaves with its sentence", () => {
		withReview(({ path, memory, at, record, asked, answer }) => {
			record({ "add page": ["articles"] });
			let day = 1;
			for (const days of [4, 8, 16, 32]) {
				at(morning(day) + 9 * 3_600_000);
				expect(answer("add page", "right")).toEqual({ kind: "again", days });
				at(morning(day + days) - 1);
				expect(asked()).toEqual([]);
				day += days;
			}
			at(morning(day));
			expect(kept(path)).toEqual(["add page"]);
			expect(answer("add page", "right")).toEqual({ kind: "left" });
			expect(kept(path)).toEqual([]);
			expect(memory.snapshot().habits).toMatchObject([{ rule: "articles" }]);
			at(morning(day + 100));
			expect(asked()).toEqual([]);
		});
	});

	test("a slip fixed in the panel goes on from its 4 days", () => {
		withReview(({ memory, at, record, answer }) => {
			const { question, ids } = record({ "add page": ["articles"] });
			memory.recordAnswer(question!.id, [{ fix: ids[0]!, outcome: "right" }], memory.beginCheck());
			at(morning(4));
			expect(answer("add page", "right")).toEqual({ kind: "again", days: 8 });
		});
	});

	test.each(["still", "different", "shown"] as const)("an answer that ends as %s comes back the next day, and starts over", outcome => {
		withReview(({ at, record, asked, answer }) => {
			record({ "add page": ["articles"] });
			at(morning(1));
			answer("add page", "right");
			at(morning(5));
			expect(answer("add page", outcome)).toEqual({ kind: "again", days: 1 });
			expect(asked()).toEqual([]);
			at(morning(6));
			expect(answer("add page", "right")).toEqual({ kind: "again", days: 4 });
		});
	});

	test("asks the due slips of one sentence together, each with its own dates, and keeps the sentence for the last of them", () => {
		withReview(({ path, memory, at, record, answer }) => {
			const { ids } = record({ "she add page": ["subject-verb-agreement", "articles", "spelling"] });
			at(morning(1));
			expect(memory.review().items).toMatchObject([{ at: start, slips: [{ index: 0 }, { index: 1 }], rejected: [] }]);
			expect(memory.snapshot().due).toBe(1);
			expect(answer("she add page", "right", "still")).toEqual({ kind: "again", days: 1 });
			at(morning(2));
			expect(memory.review().items).toMatchObject([{ slips: [{ index: 1 }] }]);
			expect(answer("she add page", "right")).toEqual({ kind: "again", days: 3 });
			at(morning(5));
			expect(memory.review().items).toMatchObject([{ slips: [{ index: 0 }], rejected: [] }]);
			expect(memory.markNotMistake(ids[0]!, memory.beginCheck())).toBe(true);
			expect(memory.review().items).toEqual([]);
			at(morning(6));
			expect(memory.review().items).toMatchObject([{ slips: [{ index: 1 }], rejected: [0] }]);
			expect(memory.markNotMistake(ids[1]!, memory.beginCheck())).toBe(true);
			expect(memory.review().items).toEqual([]);
			expect(kept(path)).toEqual([]);
		});
	});

	test("a sentence whose slip leaves review comes back for the slip that stays", () => {
		withReview(({ path, at, record, answer }) => {
			record({ "she add page": ["subject-verb-agreement", "articles"] });
			for (const day of [1, 5, 13, 29]) {
				at(morning(day));
				expect(answer("she add page", "right", "still")).toEqual({ kind: "again", days: 1 });
			}
			at(morning(60));
			expect(answer("she add page", "right")).toEqual({ kind: "again", days: 1 });
			at(morning(61));
			expect(answer("she add page", "right")).toEqual({ kind: "again", days: 3 });
			expect(kept(path)).toEqual(["she add page"]);
		});
	});

	test.each([["at midnight", 4], ["days before", 6]])("a sentence comes back today when another of its slips came due %s, during the review", (_when, answered) => {
		withReview(({ memory, at, record }) => {
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			const { question, ids } = record({ "she add page": ["subject-verb-agreement", "articles"] });
			memory.recordAnswer(question!.id, [{ fix: ids[1]!, outcome: "right" }], memory.beginCheck());
			at(morning(4) - 1);
			const [item] = slipItems(memory);
			expect(item!.slips).toEqual([{ id: ids[0]!, index: 0 }]);
			at(morning(answered));
			expect(memory.recordReview(item!.sentence, [{ fix: ids[0]!, outcome: "right" }], memory.beginCheck())).toEqual({ kind: "again", days: 0 });
			expect(slipItems(memory)).toMatchObject([{ slips: [{ index: 1 }] }]);
		});
	});

	test("takes at most five sentences: the current habit first, then the others by how often they occur", () => {
		withReview(({ memory, at, record, asked }) => {
			record({ "tense 1": ["verb-tense"], "unknown": ["no such rule"] });
			record({ "pronoun 1": ["pronouns"] });
			record({ "pronoun 2": ["pronouns"], "article 1": ["articles"] });
			record({ "both": ["verb-tense", "articles"], "pronoun 3": ["pronouns"] });
			expect(memory.stayOnHabit("articles", memory.beginCheck())).toBe(true);
			at(morning(1));
			expect(asked()).toEqual(["article 1", "both", "pronoun 1", "pronoun 2", "pronoun 3"]);
			expect(memory.snapshot().due).toBe(7);
			for (const item of slipItems(memory)) memory.recordReview(item.sentence, item.slips.map(({ id }) => ({ fix: id, outcome: "right" })), memory.beginCheck());
			expect(asked()).toEqual(["tense 1", "unknown"]);
		});
	});

	test("keeps no sentence over 300 characters, or with only spelling and punctuation slips", () => {
		withReview(({ path, record }) => {
			const longest = "a".repeat(300);
			const recorded = record({ [longest]: ["articles"], [`${longest}b`]: ["articles"], "typing slips": ["spelling", "punctuation"], "mixed": ["spelling", "pronouns"] });
			expect(kept(path)).toEqual([longest, "mixed"]);
			// Only these come back.
			expect(recorded.kept).toEqual([recorded.ids[0]!, recorded.ids[5]!]);
		});
	});

	test("keeps 100 sentences: a new one replaces the oldest never reviewed, or the oldest once all were", () => {
		withReview(({ path, memory, at, record, answer }) => {
			for (let index = 0; index < 100; index++) record({ [`s${index}`]: ["articles"] });
			at(morning(1));
			answer("s0", "right");
			record({ "new 1": ["articles"] });
			expect(kept(path)).toHaveLength(100);
			expect(kept(path).slice(0, 2)).toEqual(["s0", "s2"]);
			at(morning(2));
			for (let items = slipItems(memory); items.length > 0; items = slipItems(memory)) {
				for (const item of items) memory.recordReview(item.sentence, item.slips.map(({ id }) => ({ fix: id, outcome: "right" })), memory.beginCheck());
			}
			record({ "new 2": ["articles"] });
			expect(kept(path)).toHaveLength(100);
			expect(kept(path)[0]).toBe("s2");
			expect(kept(path).at(-1)).toBe("new 2");
		});
	});

	test("an answer counts once, and none from before a reset, which deletes every sentence", () => {
		withReview(({ path, memory, at, record, asked }) => {
			const secret = "reset-forgets-this-sentence";
			record({ [secret]: ["articles"] });
			at(morning(1));
			const { generation } = memory.review();
			const [item] = slipItems(memory);
			const right = () => memory.recordReview(item!.sentence, item!.slips.map(({ id }) => ({ fix: id, outcome: "right" as const })), generation);
			expect(right()).toEqual({ kind: "again", days: 4 });
			// Another pane had the same question open.
			expect(right()).toEqual({ kind: "again", days: 4 });
			expect(readFileSync(path).includes(secret)).toBe(true);
			expect(memory.reset(generation)).toBe(true);
			expect(right()).toBeUndefined();
			at(morning(50));
			expect(asked()).toEqual([]);
			expect(readFileSync(path).includes(secret)).toBe(false);
		});
	});

	test("changes no score, and leaves out the hint of the current habit from 75% on", () => {
		withReview(({ memory, at, record, answer }) => {
			record({ "add page": ["articles"], "me need it": ["pronouns"] });
			memory.recordCheck({ id: "scored", generation: memory.beginCheck(), at: start, fixes: [slip("articles")], score: score(5) });
			const hints = () => Object.fromEntries(slipItems(memory).map(item => [item.correction, item.hint]));
			at(morning(1));
			expect(hints()).toEqual({ "add page": true, "me need it": true });
			memory.recordCheck({ id: "more", generation: memory.beginCheck(), at: start, fixes: [], score: score(9) });
			expect(hints()).toEqual({ "add page": false, "me need it": true });
			answer("add page", "still");
			expect(memory.thisWeek("articles")).toEqual({ right: 14, chances: 15 });
		});
	});
});

describe("a kept phrase", () => {
	// A Wednesday.
	const start = new Date(2026, 11, 30, 18).getTime();
	const morning = (days: number) => new Date(2026, 11, 30 + days).getTime();
	type Memory = ReturnType<typeof openCoachMemory>;
	const SENTENCE = "can you explain me how the cache work?";
	function withPhrases(run: (coach: {
		memory: Memory;
		path: string;
		at: (time: number) => void;
		/** Records a prompt now, with these slips in a sentence of their own. */
		prompt: (text: string, ...rules: string[]) => string;
		/** Keeps `phrase` for a prompt of its own. */
		keep: (phrase: string, sentence?: string) => boolean;
		/** The kept sentences that a review asks now, in order. */
		asked: () => string[];
	}) => void): void {
		withMemory(path => {
			let now = start;
			let count = 0;
			const memory = openCoachMemory({ path, clock: () => now });
			const prompt = (text: string, ...rules: string[]) => {
				const id = `${count++}`;
				memory.recordCheck({
					id, generation: memory.beginCheck(), at: now, fixes: rules.map(rule => slip(rule)),
					sentences: rules.length > 0 ? [{ sentence: 0, text, correction: text }] : [], says: phrase => text.includes(phrase),
				});
				return id;
			};
			try {
				run({
					memory, path, prompt,
					at: time => { now = time; },
					keep: (phrase, sentence = SENTENCE) => memory.keepPhrase(prompt("written"), { words: "explain me", phrase, sentence: { text: sentence, correction: sentence } }, memory.beginCheck()),
					asked: () => memory.review().items.map(item => item.correction),
				});
			} finally {
				memory.close();
			}
		});
	}
	const sentences = (path: string) => {
		const db = new Database(path, { readonly: true });
		try {
			return db.query<{ correction: string }, []>("SELECT correction FROM sentences ORDER BY id").all().map(row => row.correction);
		} finally {
			db.close();
		}
	};

	test("is listed newest first, once however often I keep it", () => {
		withPhrases(({ memory, keep }) => {
			expect(keep("walk me through")).toBe(true);
			expect(keep("keep it minimal")).toBe(true);
			expect(keep("Walk me through")).toBe(true);
			expect(memory.phrases().phrases).toMatchObject([{ words: "explain me", phrase: "keep it minimal", uses: 0 }, { phrase: "walk me through", uses: 0 }]);
			expect(memory.snapshot().phrases).toEqual({ kept: 2, uses: 0 });
		});
	});

	test("is due the next day, then follows the review dates, and stays listed after 32 days without its sentence", () => {
		withPhrases(({ memory, path, at, keep, asked }) => {
			keep("walk me through");
			expect(asked()).toEqual([]);
			let today = 1;
			at(morning(today) - 1);
			expect(memory.snapshot().due).toBe(0);
			const answer = (outcome: ReviewedSlip["outcome"]) => {
				const [item] = memory.review().items;
				expect(item).toMatchObject({ kind: "phrase", at: start, correction: SENTENCE });
				return memory.recordPhraseReview(item!.sentence, outcome, memory.beginCheck());
			};
			for (const outcome of ["still", "different", "shown"] as const) {
				at(morning(today++));
				expect(memory.snapshot().due).toBe(1);
				expect(answer(outcome)).toEqual({ kind: "again", days: 1 });
			}
			for (const days of [4, 8, 16, 32]) {
				at(morning(today));
				expect(answer("right")).toEqual({ kind: "again", days });
				at(morning(today += days) - 1);
				expect(asked()).toEqual([]);
			}
			at(morning(today));
			expect(answer("right")).toEqual({ kind: "left" });
			expect(sentences(path)).toEqual([]);
			expect(memory.phrases().phrases).toHaveLength(1);
		});
	});

	test("with a sentence over 300 characters is only listed", () => {
		withPhrases(({ memory, path, at, keep }) => {
			keep("walk me through", "a".repeat(300));
			keep("keep it minimal", "b".repeat(301));
			expect(sentences(path)).toEqual(["a".repeat(300)]);
			at(morning(50));
			expect(memory.snapshot()).toMatchObject({ due: 1, phrases: { kept: 2 } });
		});
	});

	test("comes up in a review with the current habit, before other habits", () => {
		withPhrases(({ memory, at, prompt, keep, asked }) => {
			prompt("tense", "verb-tense");
			prompt("article 1", "articles");
			keep("walk me through");
			prompt("article 2", "articles");
			memory.stayOnHabit("articles", memory.beginCheck());
			at(morning(1));
			expect(asked().slice(-1)).toEqual(["tense"]);
			expect(asked().slice(0, 3).sort()).toEqual(["article 1", "article 2", SENTENCE]);
			expect(memory.snapshot().due).toBe(4);
		});
	});

	test("counts one use per later prompt that says it, and this calendar week on the home page", () => {
		withPhrases(({ memory, at, prompt, keep }) => {
			prompt("walk me through it");
			keep("walk me through");
			keep("keep it minimal");
			prompt("walk me through it, then walk me through that");
			expect(memory.snapshot().phrases).toEqual({ kept: 2, uses: 1 });
			prompt("walk me through it and keep it minimal", "articles");
			expect(memory.snapshot().phrases.uses).toBe(3);
			// The next Monday.
			at(new Date(2027, 0, 4, 9).getTime());
			expect(memory.snapshot().phrases).toEqual({ kept: 2, uses: 0 });
			expect(memory.phrases().phrases.map(({ phrase, uses }) => [phrase, uses])).toEqual([["keep it minimal", 1], ["walk me through", 2]]);
		});
	});

	test("does not count a prompt from before it was kept that is recorded late", () => {
		withPhrases(({ memory, keep }) => {
			keep("walk me through");
			memory.recordCheck({ id: "late", generation: memory.beginCheck(), at: start - 1000, fixes: [], late: true, says: () => true });
			expect(memory.snapshot().phrases.uses).toBe(0);
		});
	});

	test("leaves review with its sentence after three uses, stays listed, and still counts", () => {
		withPhrases(({ memory, path, at, prompt, keep, asked }) => {
			keep("walk me through");
			prompt("walk me through a");
			prompt("walk me through b");
			at(morning(1));
			expect(asked()).toEqual([SENTENCE]);
			const [item] = memory.review().items;
			prompt("walk me through c");
			expect(asked()).toEqual([]);
			expect(sentences(path)).toEqual([]);
			// A review that already asked it finds nothing to bring back.
			expect(memory.recordPhraseReview(item!.sentence, "still", memory.beginCheck())).toEqual({ kind: "left" });
			prompt("walk me through d");
			expect(memory.phrases().phrases).toMatchObject([{ uses: 4 }]);
		});
	});

	test("goes with its sentence when I remove it, and on a reset, and none is kept from before a reset", () => {
		withPhrases(({ memory, path, at, prompt, keep }) => {
			const secret = "nobody-reads-this-sentence";
			keep("walk me through", secret);
			const { generation, phrases: [phrase] } = memory.phrases();
			expect(memory.removePhrase(phrase!.id, generation)).toBe(true);
			expect(memory.removePhrase(phrase!.id, generation)).toBe(false);
			expect(memory.phrases().phrases).toEqual([]);
			expect(sentences(path)).toEqual([]);
			keep("keep it minimal", secret);
			const id = prompt("another");
			at(morning(1));
			const [item] = memory.review().items;
			expect(memory.reset(generation)).toBe(true);
			expect(memory.keepPhrase(id, { words: "a", phrase: "b", sentence: { text: "c", correction: "c" } }, generation)).toBe(false);
			expect(memory.recordPhraseReview(item!.sentence, "right", generation)).toBeUndefined();
			expect(memory.snapshot()).toMatchObject({ due: 0, phrases: { kept: 0, uses: 0 } });
			for (const words of [secret, "walk me through", "keep it minimal"]) expect(readFileSync(path).includes(words)).toBe(false);
		});
	});

	test("shares the limit of 100 sentences, and stays listed when a newer one takes its place", () => {
		withPhrases(({ memory, path, prompt, keep }) => {
			keep("walk me through");
			for (let index = 0; index < 100; index++) prompt(`s${index}`, "articles");
			expect(sentences(path)).toHaveLength(100);
			expect(sentences(path)).not.toContain(SENTENCE);
			expect(memory.phrases().phrases).toHaveLength(1);
		});
	});
});
