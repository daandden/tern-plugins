import { Database } from "bun:sqlite";
import { describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { isCoachMemoryBusy, openCoachMemory } from "../extensions/coach-memory";

const day = 86_400_000;

type Slip = Parameters<ReturnType<typeof openCoachMemory>["recordCheck"]>[0]["fixes"][number];

/** One fix of a checked prompt, in its first sentence unless `sentence` says otherwise. */
function slip(rule: string | undefined, rest: Partial<Slip> = {}): Slip {
	return { rule, sentence: 0, ...rest };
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
			expect(restarted.snapshot()).toMatchObject({ prompts: 1, rules: [{ rule: "articles", occurrences: 1 }] });
			expect(restarted.ruleDetail("prepositions").example).toBeUndefined();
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
			expect(memory.recordCheck(check)).toEqual({ ids: [] });
		} finally {
			other.close();
			memory.close();
		}
	});
});

test("counts clean English prompts, distinct affected prompts and fixes in complete calendar weeks", () => {
	withMemory(path => {
		const at = new Date(2026, 10, 26, 12).getTime();
		const memory = openCoachMemory({ path, clock: () => at });
		const generation = memory.beginCheck();
		const record = (date: number, id: string, ...rules: (string | undefined)[]) =>
			memory.recordCheck({ at: new Date(2026, 10, date, 12).getTime(), id, generation, fixes: rules.map(rule => slip(rule)) });
		try {
			record(9, "previous-0", "articles");
			record(10, "previous-1", "articles");
			for (let index = 2; index < 5; index++) record(15, `previous-${index}`);
			record(16, "latest-0", "  ARTICLES  ", "articles", "unknown", undefined);
			record(16, "latest-1", "prepositions");
			for (let index = 2; index < 5; index++) record(22, `latest-${index}`);
			record(23, "this-week", "articles", "articles");

			const snapshot = memory.snapshot();
			expect(snapshot.prompts).toBe(11);
			expect(snapshot.rules).toMatchObject([
				{
					rule: "articles", affectedPrompts: 4, occurrences: 6,
					latestWeek: { affectedPrompts: 1, prompts: 5 },
					previousWeek: { affectedPrompts: 2, prompts: 5 },
					trend: { kind: "comparison", percentagePoints: -20 },
				},
				{ rule: "unclassified", affectedPrompts: 1, occurrences: 2 },
				{ rule: "prepositions", affectedPrompts: 1, occurrences: 1 },
			]);
			expect(snapshot.focus).toMatchObject({ rule: "articles", pinned: false });
			expect(snapshot.digest).toMatchObject({
				from: new Date(2026, 10, 16).getTime(),
				until: new Date(2026, 10, 23).getTime(),
				mostFrequent: "articles",
				latestWeek: { affectedPrompts: 2, prompts: 5 },
				previousWeek: { affectedPrompts: 2, prompts: 5 },
			});
			expect(memory.snapshot(new Date(2026, 11, 1).getTime()).rules[0]?.trend).toEqual({ kind: "small-sample" });
			expect(memory.setPinnedFocus("prepositions", generation)).toBe(true);
			expect(memory.snapshot().focus).toMatchObject({ rule: "prepositions", pinned: true });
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
			const detail = memory.ruleDetail("articles");
			if (!detail.example) throw new Error("The most recent fix was not recorded");
			expect(detail.example.words).toBeUndefined();
			expect(detail.canGoOlder).toBe(true);
			const older = memory.ruleDetail("articles", { before: detail.example.id });
			if (!older.example) throw new Error("The earlier fix was not recorded");
			expect(older.example.words).toEqual(example);
			expect(older.canGoNewer).toBe(true);
			expect(memory.markNotMistake(detail.example.id, generation)).toBe(true);
			expect(memory.markNotMistake(detail.example.id, generation)).toBe(false);
			expect(memory.ruleDetail("articles").example?.words).toEqual(example);
			expect(memory.snapshot()).toMatchObject({
				prompts: 1, rules: [{ rule: "articles", occurrences: 1, affectedPrompts: 1 }],
			});
			expect(memory.markNotMistake(older.example.id, generation)).toBe(true);
			expect(memory.snapshot()).toMatchObject({ prompts: 1, rules: [] });
		} finally {
			memory.close();
		}
	});
});

test("practice rotates exercises and schedules wrong answers sooner across panes", () => {
	withMemory(path => {
		let at = Date.UTC(2026, 10, 26, 12);
		const memory = openCoachMemory({ path, clock: () => at });
		const second = openCoachMemory({ path, clock: () => at });
		try {
			const task = memory.ruleDetail("articles").practice;
			if (!task) throw new Error("A classified rule needs a practice question");
			expect(task.prompt).toContain("opened ___ issue");
			expect(task.choices).toEqual(["a", "an"]);
			expect(memory.answerPractice(task, 0)).toMatchObject({ correct: false, answer: "an", dueAt: at + day });
			expect(second.answerPractice(task, 0)).toBeUndefined();
			const next = second.ruleDetail("articles").practice;
			if (!next) throw new Error("A follow-up question was not scheduled");
			expect(next.prompt).toContain("reopen ___ file");
			expect(second.answerPractice(next, 0)).toBeUndefined();
			at += day;
			expect(second.answerPractice(next, 0)).toMatchObject({ correct: true, answer: "the", dueAt: at + 4 * day });
			expect(memory.ruleDetail("articles").practice?.dueAt).toBe(at + 4 * day);
			expect(memory.ruleDetail("unclassified").practice).toBeUndefined();
		} finally {
			second.close();
			memory.close();
		}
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
			const input = { id: "external-identity", generation, at, fixes: [slip("articles", { example: { before: secret, after: "an example" } })] };
			first.recordCheck(input);
			const detail = first.ruleDetail("articles");
			if (!detail.example || !detail.practice) throw new Error("Expected a fix and a practice task");
			expect(first.setPinnedFocus("articles", generation)).toBe(true);
			expect(first.answerPractice(detail.practice, 1)?.correct).toBe(true);
			expect(statSync(path).mode & 0o777).toBe(0o600);
			expect(readFileSync(path).includes(secret)).toBe(true);
			expect(readFileSync(path).includes(input.id)).toBe(false);

			expect(second.reset(second.beginCheck())).toBe(true);
			expect(first.recordCheck(input)).toBeUndefined();
			expect(first.markNotMistake(detail.example.id, generation)).toBe(false);
			expect(first.setPinnedFocus("articles", generation)).toBe(false);
			expect(first.answerPractice(detail.practice, 1)).toBeUndefined();
			expect(first.snapshot()).toMatchObject({ prompts: 0, rules: [] });
			expect(first.snapshot().focus).toBeUndefined();
			expect(first.ruleDetail("articles").example).toBeUndefined();
			expect(first.ruleDetail("articles").practice?.dueAt).toBe(0);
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
				expect(memory.snapshot().focus).toMatchObject({ rule: "prepositions", pinned: false });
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
			expect(memory.setPinnedFocus("spelling", memory.beginCheck())).toBe(true);
			expect(learned(path).habit).toEqual({ rule: "spelling", since: now });
			expect(record(now + 1, "articles", "spelling")?.question?.slips).toEqual([1]);
			expect(memory.setPinnedFocus(undefined, memory.beginCheck())).toBe(true);
			expect(record(now + 2, "articles", "spelling")?.question?.slips).toEqual([1]);
			expect(learned(path).habit).toEqual({ rule: "spelling", since: now });
		});
	});
});

test("a question covers every slip of the habit in the first sentence that has one", () => {
	withMemory(path => {
		const memory = openCoachMemory({ path });
		const generation = memory.beginCheck();
		try {
			expect(memory.setPinnedFocus("articles", generation)).toBe(true);
			const fixes = [
				slip("verb-form", { sentence: 0 }),
				slip("articles", { sentence: 1 }),
				slip("prepositions", { sentence: 1 }),
				slip("articles", { sentence: 1 }),
				slip("articles", { sentence: 2 }),
			];
			expect(memory.recordCheck({ id: "one", generation, at: 1, fixes })?.question?.slips).toEqual([1, 3]);
			// A prompt that is counted after its correction showed has nobody left to ask.
			expect(memory.recordCheck({ id: "two", generation, at: 2, fixes, late: true })).toEqual({ ids: expect.any(Array) });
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

			const memory = openCoachMemory({ path });
			try {
				expect(memory.beginCheck()).toBe("older-generation");
				expect(memory.snapshot()).toMatchObject({
					prompts: 3, focus: { rule: "spelling", pinned: true },
					rules: [{ rule: "articles", occurrences: 1 }, { rule: "spelling", occurrences: 1 }],
				});
				expect(memory.ruleDetail("articles").example?.words).toEqual({ before: "add page", after: "add a page" });
				expect(memory.ruleDetail("prepositions").example).toBeUndefined();
				const asked = memory.recordCheck({ id: "asked", generation: memory.beginCheck(), at, fixes: [slip("articles"), slip("spelling")] });
				expect(asked?.question?.slips).toEqual([1]);
				expect(memory.recordAnswer(asked!.question!.id, [{ fix: asked!.ids[1]!, outcome: "right" }], memory.beginCheck())).toBe(true);

				record("after-upgrade", "articles");
				expect(memory.snapshot()).toMatchObject({ prompts: 5, rules: [{ rule: "articles", occurrences: 3 }, { rule: "spelling" }] });

				older.transaction(() => {
					for (const table of ["checks", "cues", "practice"]) older.run(`DELETE FROM ${table}`);
					older.run("UPDATE memory SET generation = 'after-reset', pinned_rule = NULL WHERE singleton = 1");
				}).immediate();
				expect(learned(path)).toEqual({ habit: null, questions: [] });
				expect(answers(path)).toEqual([]);
				expect(memory.snapshot()).toMatchObject({ prompts: 0, rules: [] });
			} finally {
				memory.close();
			}
		});
	});
});

test("an upgrade that fails leaves the older store as it was", () => {
	withMemory(path => {
		olderStore(path, older => {
			older.run("INSERT INTO checks (id, at) VALUES ('kept', 1)");
			// The upgrade makes this table last, after it made others.
			older.run("CREATE TABLE questions (unrelated TEXT) STRICT");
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
