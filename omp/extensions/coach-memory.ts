import { Database, SQLiteError } from "bun:sqlite";
import { createHash, randomUUID } from "node:crypto";
import { chmodSync, closeSync, constants, fchmodSync, fstatSync, lstatSync, mkdirSync, openSync } from "node:fs";
import { dirname, join } from "node:path";
import { getBaseConfigRoot } from "@oh-my-pi/pi-utils";
import { type CoachRuleId, type RecordedCoachRule, type ScoredCoachRuleId, classifyCoachRule, isReviewedRule, isScoredRule, unclassified } from "./coach-rules";

const day = 86_400_000;
/** How far back the choice of a habit looks. */
const habitWindow = 14 * day;
/** The chances that a percentage needs. */
const enoughChances = 10;
/** The weeks beside the score, this one included. */
const scoreWeeks = 4;
/** The score of a week from which questions leave out the hint. */
const noHintScore = 0.75;
/** The score that two whole weeks in a row need before the coach moves on. */
const moveOnScore = 0.9;
/** The days until a slip comes back in review. Each right answer takes the next one, and a right answer after the last ends its review. */
const reviewDays: readonly number[] = [1, 4, 8, 16, 32];
/** Where a slip that the user fixed in the panel starts in `reviewDays`. */
const daysAfterFix = 4;
/** The most sentences that one review asks. */
export const reviewSize = 5;
/** The longest sentence that is kept, and how many are. */
const maxSentence = 300;
const maxSentences = 100;
/** The prompts that use a phrase before it is the user's own, and leaves review. */
export const ownUses = 3;

interface ExampleWords {
	before: string;
	after: string;
}

/** One sentence of a prompt, with its code, paths and URLs replaced. */
export interface KeptSentence {
	/** Its number in the prompt, as `sentence` of a fix. */
	sentence: number;
	/** The user's own words. */
	text: string;
	/** The sentence with its corrections, as the review reads it back. It names fixes by their index in the check. */
	correction: string;
}

interface CoachCheck {
	id: string;
	generation: string;
	at: number;
	/** In the order they stand in the prompt; `sentence` counts the prompt's sentences. */
	fixes: readonly { rule: string | undefined; example?: ExampleWords; sentence: number }[];
	/** The sentences that hold the fixes. Coach memory keeps those that review can use. */
	sentences?: readonly KeptSentence[];
	/** The right uses of the habit that the check looked for. A prompt without them stays out of the score with its slips. */
	score?: { rule: ScoredCoachRuleId; rightUses: number; model: string };
	/** Its correction already showed without a question, so none is asked. */
	late?: boolean;
	/** Whether the prompt says a phrase. Only asked for the kept ones, so the prompt itself stays outside. */
	says?: (phrase: string) => boolean;
}

/** What a checked prompt's panel asks first: the slips of the current habit in one sentence, as indices of the check's fixes. */
interface CoachMemoryQuestion {
	id: number;
	rule: CoachRuleId;
	slips: readonly number[];
	/** False once the user gets the habit right often enough to do without a hint. */
	hint: boolean;
}

export interface RecordedCheck {
	/** The id of each fix, in order. */
	ids: readonly number[];
	/** The ids of the fixes that come back in review, because their sentence was kept. */
	kept: readonly number[];
	question?: CoachMemoryQuestion;
}

/** How a question ended without a try. One that closed before its answer showed stays `offered`. */
export type CoachQuestionOutcome = "shown" | "ignored";

/** A phrase that the coach suggested: what the user wrote, what to say in its place, and the sentence around it. */
export interface SuggestedPhrase {
	words: string;
	phrase: string;
	sentence: Omit<KeptSentence, "sentence">;
}

/** A phrase that the user kept. `uses` counts the later prompts that say it. */
export interface CoachPhrase {
	id: number;
	words: string;
	phrase: string;
	uses: number;
}

/** How a slip ended when the user wrote the fix: `different` is neither the old words nor the suggested ones. */
export type CoachSlipOutcome = "right" | "still" | "different";

/** A kept sentence that a review asks, for its due slips or for the phrase that belongs in it. */
export type CoachReviewItem = {
	/** The id of the sentence. */
	sentence: number;
	/** When the user wrote it. */
	at: number;
	/** The `correction` it was kept with. */
	correction: string;
	/** The indices of the fixes marked "not a mistake" since. */
	rejected: readonly number[];
} & (
	| {
		kind: "slips";
		/** Its due slips in prompt order. `index` is the one that `correction` names. */
		slips: readonly { id: number; index: number }[];
		/** False while the first slip is of a habit that the user gets right often enough to do without a hint. */
		hint: boolean;
	}
	| { kind: "phrase" }
);

/** How a slip or a phrase ended in review: checked against what the user wrote, or `shown` without a try. */
export type ReviewOutcome = CoachSlipOutcome | "shown";

export interface ReviewedSlip {
	fix: number;
	outcome: ReviewOutcome;
}

/** When a reviewed sentence comes back, 0 days when another of its slips is due already. One that `left` has nothing in review any more, so it is deleted. */
export type CoachReviewNext = { kind: "again"; days: number } | { kind: "left" };

/** The right uses of a habit, out of all places that needed it. */
export interface CoachCount {
	right: number;
	chances: number;
}

export interface CoachWeek extends CoachCount {
	from: number;
}

/** The score in whole percent. Too few chances have none. */
export function coachPercent({ right, chances }: CoachCount): number | undefined {
	return chances < enoughChances ? undefined : Math.round(100 * right / chances);
}

/** What the coach shows of the current habit. `changedAt` is the day a new checking model started this score. */
export type CoachScore =
	/** The coach cannot count right uses of the rule. */
	| { kind: "unscored" }
	/** The habit has had too few chances so far. */
	| { kind: "counting"; chances: number; changedAt?: number }
	/** This week last, after the three before it. */
	| { kind: "weeks"; weeks: readonly CoachWeek[]; changedAt?: number };

export interface CoachHabitRow {
	rule: RecordedCoachRule;
	/** The checked prompts of the last 14 days that have a slip of the rule. */
	affectedPrompts: number;
	example?: ExampleWords;
}

interface CurrentHabit {
	rule: CoachRuleId;
	since: number;
	/** The user stays on it, so the coach does not move on by itself. */
	staying: boolean;
}

export interface CoachSnapshot {
	generation: string;
	prompts: number;
	/** The checked prompts of the last 14 days. */
	recentPrompts: number;
	/** The day this week started. */
	week: number;
	habit?: CurrentHabit & { score: CoachScore };
	habits: readonly CoachHabitRow[];
	/** The kept sentences that are due for review. */
	due: number;
	/** The kept phrases, and how many times prompts of this calendar week used one. */
	phrases: { kept: number; uses: number };
}

/** A fix of a rule, with its words when they were safe to keep. */
export interface CoachExample {
	id: number;
	at: number;
	words?: ExampleWords;
}

/** The right uses of a rule this week and last week, counted by one checking model. */
export type CoachRuleScore = { kind: "unscored" } | { kind: "weeks"; thisWeek: CoachCount; lastWeek: CoachCount };

export interface CoachRuleDetail {
	generation: string;
	/** Set while the rule is the current habit. */
	habit?: Omit<CurrentHabit, "rule">;
	score: CoachRuleScore;
	/** Newest first. */
	examples: readonly CoachExample[];
}

export interface CoachMemory {
	beginCheck(): string;
	/** The habit whose right uses a check looks for. */
	currentHabit(): CoachRuleId | undefined;
	/**
	 * Records a checked prompt, settles the habit as `settleHabit` does, and decides what the panel asks.
	 * Returns nothing when the prompt was already recorded or a reset came first.
	 */
	recordCheck(check: CoachCheck): RecordedCheck | undefined;
	/** Records how a question ended. False when it already has an outcome or a reset deleted it. */
	recordOutcome(question: number, outcome: CoachQuestionOutcome, generation: string): boolean;
	/** Records how each slip of a question ended when the user wrote the fix. False as for `recordOutcome`. */
	recordAnswer(question: number, slips: readonly { fix: number; outcome: CoachSlipOutcome }[], generation: string): boolean;
	/** The right uses and chances of a habit this week. */
	thisWeek(rule: CoachRuleId): CoachCount;
	/** Chooses a habit when there is none, and moves on from one that the user gets right. */
	settleHabit(): void;
	snapshot(): CoachSnapshot;
	/** The sentences that a review asks now: the current habit and phrases first, then the other rules by how often they occur. */
	review(): { generation: string; items: readonly CoachReviewItem[] };
	/** Records how the due slips of a reviewed sentence ended, and says when it comes back. Undefined after a reset. */
	recordReview(sentence: number, slips: readonly ReviewedSlip[], generation: string): CoachReviewNext | undefined;
	/** As `recordReview`, for the sentence of a phrase. */
	recordPhraseReview(sentence: number, outcome: ReviewOutcome, generation: string): CoachReviewNext | undefined;
	/** Keeps a phrase suggested for the check with the id `check`. One that is already kept stays as it is. False after a reset. */
	keepPhrase(check: string, phrase: SuggestedPhrase, generation: string): boolean;
	/** The kept phrases, newest first. */
	phrases(): { generation: string; phrases: readonly CoachPhrase[] };
	/** Deletes a phrase, its uses and its sentence. False when it is gone already. */
	removePhrase(id: number, generation: string): boolean;
	ruleDetail(rule: RecordedCoachRule): CoachRuleDetail;
	markNotMistake(id: number, generation: string): boolean;
	/** Makes `rule` the habit and stays on it. Without a rule, the coach moves on by itself again. */
	stayOnHabit(rule: CoachRuleId | undefined, generation: string): boolean;
	/** Leaves the habit `rule` for the next one, and no longer stays on it. It goes on when no other rule has a slip. */
	skipHabit(rule: CoachRuleId, generation: string): boolean;
	reset(generation: string): boolean;
	close(): void;
}

const schema = `
CREATE TABLE IF NOT EXISTS memory (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  generation TEXT NOT NULL,
  pinned_rule TEXT
) STRICT;
CREATE TABLE IF NOT EXISTS checks (
  id TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE INDEX IF NOT EXISTS checks_at ON checks(at);
CREATE TABLE IF NOT EXISTS fixes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  rule TEXT NOT NULL,
  original TEXT,
  replacement TEXT,
  rejected INTEGER NOT NULL DEFAULT 0 CHECK (rejected IN (0, 1)),
  CHECK ((original IS NULL) = (replacement IS NULL))
) STRICT;
CREATE INDEX IF NOT EXISTS fixes_check ON fixes(check_id);
CREATE INDEX IF NOT EXISTS active_fixes_rule ON fixes(rule, id) WHERE rejected = 0;
-- Only panes with an older plugin use the next two tables: they still write to them.
CREATE TABLE IF NOT EXISTS cues (
  rule TEXT PRIMARY KEY NOT NULL,
  at INTEGER NOT NULL
) STRICT;
CREATE TABLE IF NOT EXISTS practice (
  rule TEXT PRIMARY KEY NOT NULL,
  attempts INTEGER NOT NULL,
  streak INTEGER NOT NULL,
  due_at INTEGER NOT NULL
) STRICT;
`;

/**
 * What each upgrade adds to the tables above, in order; `user_version` counts those a store has had. Panes with
 * an older plugin ignore the count and keep writing the tables they know, so an upgrade must leave those usable.
 */
const upgrades = [`
CREATE TABLE habit (
  singleton INTEGER PRIMARY KEY CHECK (singleton = 1),
  rule TEXT NOT NULL,
  since INTEGER NOT NULL
) STRICT;
CREATE TABLE questions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE,
  rule TEXT NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'offered'
) STRICT;
-- A pane with an older plugin resets only the tables it knows.
CREATE TRIGGER reset_habit AFTER UPDATE OF generation ON memory BEGIN
  DELETE FROM habit;
END;
`, `
CREATE TABLE answers (
  fix_id INTEGER PRIMARY KEY REFERENCES fixes(id) ON DELETE CASCADE,
  outcome TEXT NOT NULL
) STRICT;
`, `
CREATE TABLE scores (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id TEXT NOT NULL UNIQUE REFERENCES checks(id) ON DELETE CASCADE,
  rule TEXT NOT NULL,
  model TEXT NOT NULL,
  right_uses INTEGER NOT NULL
) STRICT;
CREATE INDEX scores_rule ON scores(rule, id);
DELETE FROM practice;
`, `
-- The first scores named the model with its provider.
UPDATE scores SET model = substr(model, instr(model, '/') + 1);
`, `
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
  days INTEGER NOT NULL,
  due_at INTEGER NOT NULL
) STRICT;
CREATE INDEX reviews_sentence ON reviews(sentence_id);
-- Triggers, because a pane with an older plugin also marks fixes.
CREATE TRIGGER end_review AFTER UPDATE OF rejected ON fixes WHEN NEW.rejected = 1 BEGIN
  DELETE FROM reviews WHERE fix_id = NEW.id;
END;
CREATE TRIGGER forget_sentence AFTER DELETE ON reviews
  WHEN NOT EXISTS (SELECT 1 FROM reviews WHERE sentence_id = OLD.sentence_id) BEGIN
  DELETE FROM sentences WHERE id = OLD.sentence_id;
END;
`, `
-- A phrase is in review while it has its sentence, which no slip shares. NOCASE, because letter case never makes another phrase.
CREATE TABLE phrases (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  words TEXT NOT NULL,
  phrase TEXT NOT NULL UNIQUE COLLATE NOCASE,
  at INTEGER NOT NULL,
  sentence_id INTEGER UNIQUE REFERENCES sentences(id) ON DELETE SET NULL,
  days INTEGER NOT NULL,
  due_at INTEGER NOT NULL
) STRICT;
CREATE INDEX phrases_check ON phrases(check_id);
CREATE TABLE phrase_uses (
  phrase_id INTEGER NOT NULL REFERENCES phrases(id) ON DELETE CASCADE,
  check_id TEXT NOT NULL REFERENCES checks(id) ON DELETE CASCADE,
  PRIMARY KEY (phrase_id, check_id)
) STRICT;
CREATE INDEX phrase_uses_check ON phrase_uses(check_id);
CREATE TRIGGER forget_phrase_sentence AFTER DELETE ON phrases BEGIN
  DELETE FROM sentences WHERE id = OLD.sentence_id;
END;
`];

function upgrade(db: Database): void {
	const done = db.query<{ user_version: number }, []>("PRAGMA user_version").get()?.user_version ?? 0;
	if (done >= upgrades.length) return;
	for (const step of upgrades.slice(done)) db.run(step);
	db.run(`PRAGMA user_version = ${upgrades.length}`);
}

/** The start of the calendar week that `at` is in. Weeks start on Monday. */
function weekStart(at: number): number {
	const monday = new Date(at);
	monday.setHours(0, 0, 0, 0);
	return monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
}

/** The same time of day a week earlier. */
function weekBefore(at: number): number {
	const date = new Date(at);
	return date.setDate(date.getDate() - 7);
}

/** The start of the day `days` after the one that `at` is in. */
function dayAfter(at: number, days: number): number {
	const date = new Date(at);
	date.setHours(0, 0, 0, 0);
	return date.setDate(date.getDate() + days);
}

function privateDatabase(path: string, useGlobalPath: boolean): Database {
	const dir = dirname(path);
	mkdirSync(dir, { recursive: true, mode: 0o700 });
	if (useGlobalPath) {
		if (!lstatSync(dir).isDirectory()) throw new Error("Coach memory directory is not a directory");
		chmodSync(dir, 0o700);
	}
	const fd = openSync(path, constants.O_CREAT | constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK, 0o600);
	try {
		const stat = fstatSync(fd);
		if (!stat.isFile() || stat.nlink !== 1) throw new Error("Coach memory must be a private file");
		if ((stat.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
	} finally {
		closeSync(fd);
	}
	return new Database(path, { create: false, strict: true });
}

/** Whether store work failed only because another pane has the store locked. */
export function isCoachMemoryBusy(error: unknown): boolean {
	return error instanceof SQLiteError && error.code === "SQLITE_BUSY";
}

/** Opens the store. Its calls wait up to `busyTimeout` ms, blocking the thread, while another pane has it locked. */
export function openCoachMemory(options: { path?: string; clock?: () => number; busyTimeout?: number } = {}): CoachMemory {
	const clock = options.clock ?? Date.now;
	const db = privateDatabase(options.path ?? join(getBaseConfigRoot(), "coach", "memory.sqlite"), options.path === undefined);
	try {
		db.run(`PRAGMA busy_timeout = ${options.busyTimeout ?? 2000}`);
		db.run("PRAGMA foreign_keys = ON");
		db.run("PRAGMA journal_mode = DELETE");
		db.run("PRAGMA secure_delete = ON");
		db.transaction(() => {
			db.run(schema);
			upgrade(db);
			db.run("INSERT INTO memory (singleton, generation) VALUES (1, ?) ON CONFLICT DO NOTHING", [randomUUID()]);
		}).immediate();
		return connectMemory(db, clock);
	} catch (error) {
		db.close();
		throw error;
	}
}

function connectMemory(db: Database, clock: () => number): CoachMemory {
	const memory = db.query<{ generation: string; pinned_rule: string | null }, []>(
		"SELECT generation, pinned_rule FROM memory WHERE singleton = 1",
	);
	function readMemory() {
		const row = memory.get();
		if (!row) throw new Error("Coach memory is missing its generation");
		return row;
	}
	/** How a check is stored: its own id could name its session. */
	const checkKey = (id: string) => createHash("sha256").update(id).digest("hex");
	const addCheck = db.query<unknown, [string, number]>("INSERT INTO checks (id, at) VALUES (?, ?) ON CONFLICT DO NOTHING");
	const addFix = db.query<unknown, [string, RecordedCoachRule, string | null, string | null]>(
		"INSERT INTO fixes (check_id, rule, original, replacement) VALUES (?, ?, ?, ?)",
	);

	const habitRow = db.query<{ rule: string; since: number }, []>("SELECT rule, since FROM habit WHERE singleton = 1");
	const saveHabit = db.query<unknown, [CoachRuleId, number]>(`
		INSERT INTO habit (singleton, rule, since) VALUES (1, ?, ?)
		ON CONFLICT(singleton) DO UPDATE SET rule = excluded.rule, since = excluded.since
	`);
	const rankedRules = db.query<{ rule: string; affectedPrompts: number }, [number]>(`
		SELECT f.rule, COUNT(DISTINCT f.check_id) FILTER (WHERE c.at > ?1) AS affectedPrompts
		  FROM fixes f JOIN checks c ON c.id = f.check_id WHERE f.rejected = 0
		 GROUP BY f.rule ORDER BY affectedPrompts DESC, COUNT(*) FILTER (WHERE c.at > ?1) DESC, f.rule
	`);
	/** The stored habit. One that an older pane just pinned is current from now. */
	function currentHabit(): CurrentHabit | undefined {
		const { pinned_rule } = readMemory();
		const row = habitRow.get();
		const rule = classifyCoachRule(pinned_rule ?? row?.rule);
		return rule === unclassified ? undefined : { rule, since: row?.rule === rule ? row.since : clock(), staying: pinned_rule !== null };
	}
	/** The rule that touched the most prompts in the 14 days before `at`, of those that the coach may choose by itself. */
	function nextHabit(at: number, current: CoachRuleId | undefined): CoachRuleId | undefined {
		return rankedRules.all(at - habitWindow).flatMap(row => row.affectedPrompts > 0 ? [classifyCoachRule(row.rule)] : [])
			.filter(isScoredRule).find(rule => rule !== current);
	}
	/** Whether the coach may leave the habit by itself. It never works on a rule without a score unless the user stays on it. */
	function isDone({ rule, since, staying }: CurrentHabit, at: number): boolean {
		if (staying) return false;
		if (!isScoredRule(rule)) return true;
		if (since > weekBefore(weekBefore(at))) return false;
		const after = startOf(rule);
		const thisWeek = weekStart(at);
		const lastWeek = weekBefore(thisWeek);
		return [{ from: lastWeek, until: thisWeek }, { from: weekBefore(lastWeek), until: lastWeek }].every(({ from, until }) => {
			const { right, chances } = countSeries(rule, after, from, until);
			return chances >= enoughChances && right / chances >= moveOnScore;
		});
	}
	/** The habit from `at` on. A new one, chosen here or pinned in an older pane, is current from then. */
	function settleHabit(at: number): CoachRuleId | undefined {
		const current = currentHabit();
		const habit = current && !isDone(current, at) ? current.rule : nextHabit(at, current?.rule) ?? current?.rule;
		if (habit && habit !== habitRow.get()?.rule) saveHabit.run(habit, at);
		return habit;
	}
	const addQuestion = db.query<unknown, [string, CoachRuleId]>("INSERT INTO questions (check_id, rule) VALUES (?, ?)");
	const endQuestion = db.query<unknown, [CoachQuestionOutcome | "answered", number]>("UPDATE questions SET outcome = ? WHERE id = ? AND outcome = 'offered'");
	const addAnswer = db.query<unknown, [number, CoachSlipOutcome]>("INSERT INTO answers (fix_id, outcome) VALUES (?, ?)");

	const addScore = db.query<unknown, [string, CoachRuleId, string, number]>("INSERT INTO scores (check_id, rule, model, right_uses) VALUES (?, ?, ?, ?)");
	/** Where the current series of a rule starts: after the last prompt that another model than the latest one checked. */
	const seriesStart = db.query<{ after: number }, [CoachRuleId]>(`
		SELECT COALESCE(MAX(id), 0) AS after FROM scores
		 WHERE rule = ?1 AND model <> (SELECT model FROM scores WHERE rule = ?1 ORDER BY id DESC LIMIT 1)
	`);
	const seriesPrompts = db.query<{ first: number | null } & CoachCount, [CoachRuleId, number, number, number]>(`
		SELECT MIN(c.at) AS first, COALESCE(SUM(s.right_uses), 0) AS right,
		       COALESCE(SUM(s.right_uses + (SELECT COUNT(*) FROM fixes f WHERE f.check_id = s.check_id AND f.rule = s.rule AND f.rejected = 0)), 0) AS chances
		  FROM scores s JOIN checks c ON c.id = s.check_id WHERE s.rule = ? AND s.id > ? AND c.at >= ? AND c.at < ?
	`);
	/** The right uses and chances of a rule's current series, from `from` up to `until`. */
	function countSeries(rule: CoachRuleId, after: number, from = 0, until = Number.MAX_SAFE_INTEGER) {
		const row = seriesPrompts.get(rule, after, from, until);
		if (!row) throw new Error("Coach memory counts are unavailable");
		return row;
	}
	const startOf = (rule: CoachRuleId) => seriesStart.get(rule)?.after ?? 0;
	function scoreOf(rule: CoachRuleId, week: number): CoachScore {
		if (!isScoredRule(rule)) return { kind: "unscored" };
		const after = startOf(rule);
		const { first, chances } = countSeries(rule, after);
		const changed = after > 0 && first !== null ? { changedAt: first } : {};
		if (chances < enoughChances) return { kind: "counting", chances, ...changed };
		const weeks: CoachWeek[] = [];
		for (let from = week, until: number | undefined; weeks.length < scoreWeeks; until = from, from = weekBefore(from)) {
			const { right, chances } = countSeries(rule, after, from, until);
			weeks.unshift({ from, right, chances });
		}
		return { kind: "weeks", weeks, ...changed };
	}
	/** Whether the latest week with enough chances reached the score from which a question gives no hint. */
	function knowsHabit(rule: CoachRuleId): boolean {
		const after = startOf(rule);
		const { first } = countSeries(rule, after);
		if (first === null) return false;
		for (let from = weekStart(clock()), until: number | undefined; (until ?? Infinity) > first; until = from, from = weekBefore(from)) {
			const week = countSeries(rule, after, from, until);
			if (week.chances >= enoughChances) return week.right / week.chances >= noHintScore;
		}
		return false;
	}

	const countSentences = db.query<{ count: number }, []>("SELECT COUNT(*) AS count FROM sentences");
	const dropSentence = db.query<unknown, []>("DELETE FROM sentences WHERE id = (SELECT id FROM sentences ORDER BY reviewed, id LIMIT 1)");
	const addSentence = db.query<unknown, [string, string]>("INSERT INTO sentences (check_id, correction) VALUES (?, ?)");
	const addReview = db.query<unknown, [number, number, number, number]>("INSERT INTO reviews (fix_id, sentence_id, days, due_at) VALUES (?, ?, ?, ?)");
	/** Keeps a sentence and returns its id. One that is too long is not kept. */
	function keepSentence(check: string, { text, correction }: Omit<KeptSentence, "sentence">): number | undefined {
		if (text.length > maxSentence) return undefined;
		if ((countSentences.get()?.count ?? 0) >= maxSentences) dropSentence.run();
		return Number(addSentence.run(check, correction).lastInsertRowid);
	}
	/** Keeps a sentence for `slips`, its fixes that review can use, and returns those that come back. */
	function keepSlips(check: string, item: KeptSentence, slips: readonly number[], at: number): readonly number[] {
		const sentence = slips.length > 0 ? keepSentence(check, item) : undefined;
		if (sentence === undefined) return [];
		for (const slip of slips) addReview.run(slip, sentence, reviewDays[0]!, dayAfter(at, reviewDays[0]!));
		return slips;
	}

	const addPhrase = db.query<unknown, [string, string, string, number, number, number]>(`
		INSERT INTO phrases (check_id, words, phrase, at, days, due_at) VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING
	`);
	const setPhraseSentence = db.query<unknown, [number, number | bigint]>("UPDATE phrases SET sentence_id = ? WHERE id = ?");
	const phraseRows = db.query<CoachPhrase & { sentence: number | null }, [number]>(`
		SELECT p.id, p.words, p.phrase, p.sentence_id AS sentence, (SELECT COUNT(*) FROM phrase_uses u WHERE u.phrase_id = p.id) AS uses
		  FROM phrases p WHERE p.at <= ? ORDER BY p.id DESC
	`);
	const deletePhrase = db.query<unknown, [number]>("DELETE FROM phrases WHERE id = ?");
	const addUse = db.query<unknown, [number, string]>("INSERT INTO phrase_uses (phrase_id, check_id) VALUES (?, ?)");
	const deleteSentence = db.query<unknown, [number]>("DELETE FROM sentences WHERE id = ?");
	/** Counts a prompt for each phrase that it says, of those kept before it. */
	function countPhrases(check: string, at: number, says: (phrase: string) => boolean): void {
		for (const { id, phrase, sentence, uses } of phraseRows.all(at)) {
			if (!says(phrase)) continue;
			addUse.run(id, check);
			if (sentence !== null && uses + 1 >= ownUses) deleteSentence.run(sentence);
		}
	}

	const recordCheck = db.transaction(({ generation, id, at, fixes, sentences = [], score, late, says }: CoachCheck): RecordedCheck | undefined => {
		if (generation !== readMemory().generation) return undefined;
		const key = checkKey(id);
		if (!addCheck.run(key, at).changes) return undefined;
		const rules = fixes.map(fix => classifyCoachRule(fix.rule));
		const ids = fixes.map(({ example }, index) =>
			Number(addFix.run(key, rules[index]!, example?.before ?? null, example?.after ?? null).lastInsertRowid));
		if (score) addScore.run(key, score.rule, score.model, score.rightUses);
		const kept = sentences.flatMap(item =>
			keepSlips(key, item, ids.filter((_id, index) => fixes[index]!.sentence === item.sentence && isReviewedRule(rules[index]!)), at));
		if (says) countPhrases(key, at, says);
		const habit = settleHabit(at);
		const first = habit && !late ? fixes[rules.indexOf(habit)] : undefined;
		if (!habit || !first) return { ids, kept };
		const slips = [...fixes.keys()].filter(index => rules[index] === habit && fixes[index]!.sentence === first.sentence);
		return { ids, kept, question: { id: Number(addQuestion.run(key, habit).lastInsertRowid), rule: habit, slips, hint: !knowsHabit(habit) } };
	});

	const promptCounts = db.query<{ prompts: number; recentPrompts: number }, [number]>(
		"SELECT COUNT(*) AS prompts, COUNT(*) FILTER (WHERE at > ?) AS recentPrompts FROM checks",
	);
	const latestExample = db.query<ExampleWords, [string]>(`
		SELECT original AS before, replacement AS after FROM fixes
		 WHERE rule = ? AND rejected = 0 AND original IS NOT NULL ORDER BY id DESC LIMIT 1
	`);
	/** The current habit first, then the rules by how many prompts they touched after `since`. Fixes of no known rule come last. */
	function habitRows(habit: CoachRuleId | undefined, since: number): CoachHabitRow[] {
		const rows = rankedRules.all(since).map(({ rule, affectedPrompts }) => ({ rule: classifyCoachRule(rule), affectedPrompts }));
		if (habit && !rows.some(row => row.rule === habit)) rows.push({ rule: habit, affectedPrompts: 0 });
		const place = (rule: RecordedCoachRule) => rule === habit ? 0 : rule === unclassified ? 2 : 1;
		return rows.sort((a, b) => place(a.rule) - place(b.rule)).map(row => ({ ...row, example: latestExample.get(row.rule) ?? undefined }));
	}

	/** The due slips, each with its rule, and the sentences of the due phrases, which have none. */
	const dueItems = db.query<{ sentence: number } & ({ id: number; rule: string } | { id: null; rule: null }), [number]>(`
		SELECT r.fix_id AS id, r.sentence_id AS sentence, f.rule, r.due_at FROM reviews r JOIN fixes f ON f.id = r.fix_id WHERE r.due_at <= ?1
		UNION ALL SELECT NULL, sentence_id, NULL, due_at FROM phrases WHERE sentence_id IS NOT NULL AND due_at <= ?1
		 ORDER BY due_at, sentence, id
	`);
	const countDue = db.query<{ due: number }, [number]>(`
		SELECT COUNT(*) AS due FROM (
			SELECT sentence_id FROM reviews WHERE due_at <= ?1
			UNION SELECT sentence_id FROM phrases WHERE sentence_id IS NOT NULL AND due_at <= ?1
		)
	`);
	const keptSentence = db.query<{ checkId: string; at: number; correction: string }, [number]>(
		"SELECT s.check_id AS checkId, c.at, s.correction FROM sentences s JOIN checks c ON c.id = s.check_id WHERE s.id = ?",
	);
	const checkFixes = db.query<{ id: number; rule: string; rejected: 0 | 1 }, [string]>("SELECT id, rule, rejected FROM fixes WHERE check_id = ? ORDER BY id");
	/** What a review asks about a sentence. Without slips in `due`, it is the sentence of a phrase. */
	function reviewItem(sentence: number, due: ReadonlySet<number>, known: CoachRuleId | undefined): CoachReviewItem {
		const kept = keptSentence.get(sentence);
		if (!kept) throw new Error("Coach memory is missing a sentence");
		const fixes = checkFixes.all(kept.checkId).map((fix, index) => ({ ...fix, index }));
		const item = { sentence, at: kept.at, correction: kept.correction, rejected: fixes.filter(fix => fix.rejected).map(fix => fix.index) };
		if (due.size === 0) return { kind: "phrase", ...item };
		const slips = fixes.filter(fix => due.has(fix.id));
		return { kind: "slips", ...item, slips: slips.map(({ id, index }) => ({ id, index })), hint: slips[0]?.rule !== known };
	}
	const review = db.transaction((at: number) => {
		const habit = currentHabit();
		const order = habitRows(habit?.rule, at - habitWindow).map(row => row.rule);
		// A phrase stands beside the current habit, and before every rule when there is none.
		const place = (rule: string | null) => rule === null ? 0 : order.indexOf(classifyCoachRule(rule)) + (habit ? 0 : 1);
		const due = new Map<number, Set<number>>();
		for (const { id, sentence } of dueItems.all(at).sort((a, b) => place(a.rule) - place(b.rule))) {
			const slips = due.get(sentence) ?? new Set();
			if (id !== null) slips.add(id);
			due.set(sentence, slips);
		}
		const known = habit && knowsHabit(habit.rule) ? habit.rule : undefined;
		return { generation: readMemory().generation, items: Array.from(due).slice(0, reviewSize).map(([sentence, slips]) => reviewItem(sentence, slips, known)) };
	});

	interface ReviewStep {
		days: number;
		dueAt: number;
	}
	/** Where something in review keeps its step: a slip by the id of its fix, a phrase by that of its sentence. */
	interface ReviewSteps {
		get(id: number): ReviewStep | null;
		set(days: number, dueAt: number, id: number): unknown;
		end(id: number): unknown;
	}
	const slipReview = db.query<ReviewStep, [number]>("SELECT days, due_at AS dueAt FROM reviews WHERE fix_id = ?");
	const setSlipReview = db.query<unknown, [number, number, number]>("UPDATE reviews SET days = ?, due_at = ? WHERE fix_id = ?");
	const endSlipReview = db.query<unknown, [number]>("DELETE FROM reviews WHERE fix_id = ?");
	const slipSteps: ReviewSteps = { get: id => slipReview.get(id), set: (days, dueAt, id) => setSlipReview.run(days, dueAt, id), end: id => endSlipReview.run(id) };
	const phraseReview = db.query<ReviewStep, [number]>("SELECT days, due_at AS dueAt FROM phrases WHERE sentence_id = ?");
	const setPhraseReview = db.query<unknown, [number, number, number]>("UPDATE phrases SET days = ?, due_at = ? WHERE sentence_id = ?");
	const phraseSteps: ReviewSteps = { get: id => phraseReview.get(id), set: (days, dueAt, id) => setPhraseReview.run(days, dueAt, id), end: id => deleteSentence.run(id) };
	/** When a sentence comes back, for whatever is in review with it. */
	const nextReview = db.query<{ dueAt: number | null }, [number]>(`
		SELECT MIN(due_at) AS dueAt FROM (
			SELECT due_at FROM reviews WHERE sentence_id = ?1 UNION ALL SELECT due_at FROM phrases WHERE sentence_id = ?1
		)
	`);
	const markReviewed = db.query<unknown, [number]>("UPDATE sentences SET reviewed = 1 WHERE id = ?");
	const recordReview = db.transaction((steps: ReviewSteps, sentence: number, answers: readonly { id: number; outcome: ReviewOutcome }[], generation: string): CoachReviewNext | undefined => {
		if (readMemory().generation !== generation) return undefined;
		const now = clock();
		markReviewed.run(sentence);
		for (const { id, outcome } of answers) {
			const last = steps.get(id);
			// Another pane can have asked the same question, marked the slip or removed the phrase, since this review started.
			if (!last || last.dueAt > now) continue;
			const days = outcome === "right" ? reviewDays[reviewDays.indexOf(last.days) + 1] : reviewDays[0]!;
			if (days === undefined) steps.end(id);
			else steps.set(days, dayAfter(now, days), id);
		}
		const dueAt = nextReview.get(sentence)?.dueAt ?? undefined;
		// A slip that this review did not ask can be due by now, or since days when the popup stayed open.
		return dueAt === undefined ? { kind: "left" } : { kind: "again", days: Math.max(0, Math.round((dueAt - dayAfter(now, 0)) / day)) };
	});

	const countKept = db.query<{ kept: number; uses: number }, [number]>(`
		SELECT (SELECT COUNT(*) FROM phrases) AS kept,
		       (SELECT COUNT(*) FROM phrase_uses u JOIN checks c ON c.id = u.check_id WHERE c.at >= ?) AS uses
	`);
	const phrases = db.transaction(() => ({
		generation: readMemory().generation,
		phrases: phraseRows.all(Number.MAX_SAFE_INTEGER).map(({ id, words, phrase, uses }): CoachPhrase => ({ id, words, phrase, uses })),
	}));

	const thisWeek = db.transaction((rule: CoachRuleId): CoachCount => {
		const { right, chances } = countSeries(rule, startOf(rule), weekStart(clock()));
		return { right, chances };
	});
	const snapshot = db.transaction((at: number): CoachSnapshot => {
		const { generation } = readMemory();
		const counts = promptCounts.get(at - habitWindow);
		if (!counts) throw new Error("Coach memory counts are unavailable");
		const habit = currentHabit();
		const week = weekStart(at);
		return {
			generation, ...counts, week,
			habit: habit && { ...habit, score: scoreOf(habit.rule, week) },
			habits: habitRows(habit?.rule, at - habitWindow),
			due: countDue.get(at)?.due ?? 0,
			phrases: countKept.get(week) ?? { kept: 0, uses: 0 },
		};
	});

	const examplesOf = db.query<{ id: number; at: number; original: string | null; replacement: string | null }, [RecordedCoachRule]>(`
		SELECT f.id, c.at, f.original, f.replacement FROM fixes f JOIN checks c ON c.id = f.check_id
		 WHERE f.rule = ? AND f.rejected = 0 ORDER BY f.id DESC
	`);
	function ruleScore(rule: RecordedCoachRule, at: number): CoachRuleScore {
		if (!isScoredRule(rule)) return { kind: "unscored" };
		const after = startOf(rule);
		const week = weekStart(at);
		const count = (from: number, until?: number): CoachCount => {
			const { right, chances } = countSeries(rule, after, from, until);
			return { right, chances };
		};
		return { kind: "weeks", thisWeek: count(week), lastWeek: count(weekBefore(week), week) };
	}
	const ruleDetail = db.transaction((rule: RecordedCoachRule, at: number): CoachRuleDetail => {
		const { generation } = readMemory();
		const habit = currentHabit();
		return {
			generation,
			habit: habit?.rule === rule ? { since: habit.since, staying: habit.staying } : undefined,
			score: ruleScore(rule, at),
			examples: examplesOf.all(rule).map(({ id, at, original, replacement }) =>
				({ id, at, words: original !== null && replacement !== null ? { before: original, after: replacement } : undefined })),
		};
	});

	const rejectFix = db.query<unknown, [number]>("UPDATE fixes SET rejected = 1 WHERE id = ? AND rejected = 0");
	const pin = db.query<unknown, [CoachRuleId | null]>("UPDATE memory SET pinned_rule = ? WHERE singleton = 1");
	const update = db.transaction((generation: string, action: () => boolean): boolean => {
		return readMemory().generation === generation && action();
	});

	const settle = db.transaction(() => { settleHabit(clock()); });

	return {
		beginCheck: () => readMemory().generation,
		currentHabit: () => currentHabit()?.rule,
		recordCheck: check => recordCheck.immediate(check),
		recordOutcome: (question, outcome, generation) => update.immediate(generation, () => endQuestion.run(outcome, question).changes !== 0),
		recordAnswer: (question, slips, generation) => update.immediate(generation, () => {
			if (!endQuestion.run("answered", question).changes) return false;
			for (const { fix, outcome } of slips) {
				addAnswer.run(fix, outcome);
				if (outcome === "right") setSlipReview.run(daysAfterFix, dayAfter(clock(), daysAfterFix), fix);
			}
			return true;
		}),
		thisWeek: rule => thisWeek(rule),
		settleHabit: () => settle.immediate(),
		snapshot: () => snapshot(clock()),
		review: () => review(clock()),
		recordReview: (sentence, slips, generation) => recordReview.immediate(slipSteps, sentence, slips.map(({ fix, outcome }) => ({ id: fix, outcome })), generation),
		recordPhraseReview: (sentence, outcome, generation) => recordReview.immediate(phraseSteps, sentence, [{ id: sentence, outcome }], generation),
		keepPhrase: (check, { words, phrase, sentence }, generation) => update.immediate(generation, () => {
			const at = clock();
			const key = checkKey(check);
			const added = addPhrase.run(key, words, phrase, at, reviewDays[0]!, dayAfter(at, reviewDays[0]!));
			const kept = added.changes ? keepSentence(key, sentence) : undefined;
			if (kept !== undefined) setPhraseSentence.run(kept, added.lastInsertRowid);
			return true;
		}),
		phrases: () => phrases(),
		removePhrase: (id, generation) => update.immediate(generation, () => deletePhrase.run(id).changes !== 0),
		ruleDetail: rule => ruleDetail(rule, clock()),
		markNotMistake: (id, generation) => update.immediate(generation, () => rejectFix.run(id).changes !== 0),
		stayOnHabit: (rule, generation) => update.immediate(generation, () => {
			pin.run(rule ?? null);
			settleHabit(clock());
			return true;
		}),
		skipHabit: (rule, generation) => update.immediate(generation, () => {
			if (currentHabit()?.rule !== rule) return false;
			pin.run(null);
			const at = clock();
			const next = nextHabit(at, rule);
			if (next) saveHabit.run(next, at);
			return true;
		}),
		reset: generation => update.immediate(generation, () => {
			db.run("DELETE FROM checks");
			db.run("DELETE FROM cues");
			db.run("DELETE FROM practice");
			db.run("UPDATE memory SET generation = ?, pinned_rule = NULL WHERE singleton = 1", [randomUUID()]);
			return true;
		}),
		close: () => db.close(),
	};
}
