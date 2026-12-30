import { spyOn } from "bun:test";
import * as ai from "@oh-my-pi/pi-ai";
import type { ExtensionContext, ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { resolveModelOverride } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { classifyCoachRule, coachRuleLabel, type ScoredCoachRuleId } from "../../extensions/coach-rules";
import { type CoachCorrection, type CoachFix, coachQuestion } from "../../extensions/english-coach-diff";
import { coachProtectedText, isTechnicalTerm, prepareCoachPrompt } from "../../extensions/english-coach-prompt";
import { type CoachReply, readCoachReply } from "../../extensions/english-coach-reply";
import type { LabeledPrompt, LabeledRange, LabeledSlip } from "./coach-prompts";
import { englishCoachFixture, pinHabit, until } from "./english-coach-session";
import { REFUSED } from "./request-proxy";

/** What came back for one prompt. A prompt without one was not run. */
export type CheckedReply = { id: string } & (
	| { kind: "reply"; /** The provider's id of the reply. */ response?: string; model: string; text: string; stopReason: string; output: number; cap: number }
	| { kind: "failed"; error: string }
);

/** A run that fails this often in a row stops, so it does not spend its requests on a broken login. */
const MAX_FAILURES = 3;

/** The replies that a run saved, in the order they came. */
export function readReplies(file: string): CheckedReply[] {
	return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter(Boolean).map(line => JSON.parse(line) as CheckedReply) : [];
}

/**
 * Sends each prompt through the coach, one after another, and saves each reply before the next prompt. It leaves out
 * the ones that `file` has already. Every model request goes to the request proxy on port `proxy`, and the first one that it
 * refuses ends the run.
 */
export async function checkPrompts({ prompts, registry, settings, proxy, file }: {
	prompts: readonly LabeledPrompt[];
	registry: ModelRegistry;
	settings: Settings;
	proxy: number;
	file: string;
}): Promise<void> {
	const coach = await englishCoachFixture();
	const ctx = Object.create(coach.ctx, {
		modelRegistry: { value: registry },
		models: { value: { resolve: (spec: string) => resolveModelOverride([spec], registry, settings).model } },
	}) as ExtensionContext;
	const complete = ai.completeSimple;
	const received = new Map<string, CheckedReply>();
	let id = "";
	let refused = false;
	/** omp still builds each request for the provider's own address. Only the way there changes. */
	const viaProxy = async (input: string | URL | Request, init?: RequestInit) => {
		const { pathname, search } = new URL(input instanceof Request ? input.url : input);
		const { method, headers, body, signal } = init ?? {};
		const answer = await fetch(`http://127.0.0.1:${proxy}${pathname}${search}`, { method, headers, body, signal, redirect: "error" });
		if (answer.headers.has(REFUSED)) refused = true;
		return answer;
	};
	const check = spyOn(ai, "completeSimple").mockImplementation(async (model, context, options) => {
		try {
			// Each try again is one more request, so the provider gets one try.
			const result = await complete(model, context, { ...options, maxHttpAttempts: 1, fetch: viaProxy });
			const { stopReason, errorMessage, usage, content, responseId } = result;
			received.set(id, stopReason === "error" || stopReason === "aborted"
				? { id, kind: "failed", error: errorMessage ?? stopReason }
				: { id, kind: "reply", response: responseId, model: `${model.provider}/${model.id}`, text: content.map(part => part.type === "text" ? part.text : "").join("").trim(), stopReason, output: usage.output, cap: options!.maxTokens! });
			return result;
		} catch (error) {
			received.set(id, { id, kind: "failed", error: String(error) });
			throw error;
		}
	});
	try {
		const done = new Set(readReplies(file).map(reply => reply.id));
		let failures = 0;
		for (const prompt of prompts) {
			if (done.has(prompt.id)) continue;
			id = prompt.id;
			const notices = coach.notices.length;
			pinHabit(prompt.habit);
			await coach.input(prompt.text, {}, ctx);
			// The coach also warns when no request leaves, such as without a login.
			await until(() => received.has(id) || coach.notices.length > notices, 120_000);
			const answer = received.get(id);
			if (refused && answer?.kind !== "reply") return;
			const reply = answer ?? { id, kind: "failed", error: coach.notices.at(-1)!.message } satisfies CheckedReply;
			appendFileSync(file, `${JSON.stringify(reply)}\n`);
			failures = reply.kind === "failed" ? failures + 1 : 0;
			if (failures === MAX_FAILURES) throw new Error(`${MAX_FAILURES} checks in a row failed: ${(reply as { error: string }).error}`);
		}
	} finally {
		check.mockRestore();
		await coach.dispose();
	}
}

/** One run of changed words, as a place in the prompt. */
interface Edit extends LabeledRange {
	after: string;
	fixes: readonly CoachFix[];
}

const touches = (a: LabeledRange, b: LabeledRange) => a.start <= b.end + 1 && b.start <= a.end + 1;
const overlaps = (a: LabeledRange, b: LabeledRange) => a.start < b.end && b.start < a.end;
/** Letter case, spaces and punctuation do not decide whether two wordings are the same. */
const plain = (text: string) => text.toLowerCase().replaceAll("’", "'").replace(/[.,;:!?]/g, "").replace(/\s+/g, " ").trim();

function editsOf(prompt: LabeledPrompt, correction: CoachCorrection): Edit[] {
	const hidden = [...coachProtectedText(prompt.text)];
	const edits = new Map<number, Edit>();
	let at = 0;
	const own = (text: string) => {
		const start = prompt.text.indexOf(text, at);
		// Only the blank lines that the correction leaves out can stand between.
		if (start < 0 || prompt.text.slice(at, start).trim()) throw new Error(`${prompt.id}: the correction does not hold the prompt at ${JSON.stringify(text)}`);
		at = start + text.length;
		return { start, end: at };
	};
	for (const segment of correction.lines.flat()) {
		if (segment.kind === "protected") {
			at = hidden.shift()!.end;
			continue;
		}
		if (segment.change === undefined) {
			own(segment.text);
			continue;
		}
		const edit = edits.get(segment.change) ?? { start: at, end: at, after: "", fixes: segment.fixes ?? [] };
		edits.set(segment.change, edit);
		if (segment.kind === "del") Object.assign(edit, own(segment.text));
		else if (segment.kind === "punct") Object.assign(edit, own(segment.was), { after: segment.text });
		else edit.after += segment.text;
	}
	return [...edits.values()];
}

/** A place that the check changed in a way that no label foresees, for a person to judge. */
interface Change {
	id: string;
	before: string;
	after: string;
	rule?: string;
}

/** What the coach made of one prompt, against its labels. */
export interface PromptScore {
	id: string;
	habit: ScoredCoachRuleId;
	/** Slips by how they ended. `other` ones were changed, but not into an accepted wording. */
	fixed: LabeledSlip[];
	missed: string[];
	other: Change[];
	/** Accepted fixes under a rule that does not fit. */
	misfiled: Change[];
	/** Words changed where nothing was wrong. */
	wrong: Change[];
	/** Changes of nothing but punctuation outside the labels. */
	punctuation: Change[];
	terms: Change[];
	/** Changes that no line of the reply explains. */
	silent: Change[];
	right: { labeled: number; counted: number; notListed: string[]; notConfirmed: string[]; wrong: string[]; list: boolean };
	/** Chances that enter the score, and the ones that the labels give. */
	slips: { counted: number; labeled: number };
	reasons: { missing: number; foreign: string[]; all: string[] };
	/** `caught` hints hold a hidden word, so the panel does not show them. */
	hints: { missing: number; caught: string[]; foreign: string[]; shown: string[] };
	phrase?: { words: string; phrase: string; wanted: boolean };
	/** A phrase in the reply that the coach refused. */
	refused?: string;
	wantedPhrase: boolean;
}

const VIETNAMESE = /[àáảãạăằắẳẵặâầấẩẫậèéẻẽẹêềếểễệìíỉĩịòóỏõọôồốổỗộơờớởỡợùúủũụưừứửữựỳýỷỹỵđ]/iu;

/** Splits the slips and edits of a prompt into groups that touch each other. */
function groups(slips: readonly LabeledSlip[], edits: readonly Edit[]): { slips: LabeledSlip[]; edits: Edit[]; start: number; end: number }[] {
	const found: { slips: LabeledSlip[]; edits: Edit[]; start: number; end: number }[] = [];
	const items = [...slips.map(slip => ({ slip, edit: undefined })), ...edits.map(edit => ({ slip: undefined, edit }))];
	for (const { slip, edit } of items) {
		const { start, end } = slip ?? edit!;
		const group = { slips: slip ? [slip] : [], edits: edit ? [edit] : [], start, end };
		for (const other of found.filter(other => other[slip ? "edits" : "slips"].some(item => touches(item, group)))) {
			found.splice(found.indexOf(other), 1);
			group.slips.push(...other.slips);
			group.edits.push(...other.edits);
			group.start = Math.min(group.start, other.start);
			group.end = Math.max(group.end, other.end);
		}
		found.push(group);
	}
	return found;
}

/** The text between `start` and `end` with each part replaced. */
function replaced(text: string, start: number, end: number, parts: readonly (LabeledRange & { after: string })[]): string {
	let result = "";
	let at = start;
	for (const part of [...parts].sort((a, b) => a.start - b.start || a.end - b.end)) {
		result += text.slice(at, part.start) + part.after;
		at = Math.max(at, part.end);
	}
	return result + text.slice(at, end);
}

/** The wording of each slip that together give `after`: an accepted one, or undefined for a slip that was left. */
function wordings(text: string, group: { slips: LabeledSlip[]; start: number; end: number }, after: string): (string | undefined)[] | undefined {
	const pick = (index: number, parts: (LabeledRange & { after: string })[], chosen: (string | undefined)[]): (string | undefined)[] | undefined => {
		const slip = group.slips[index];
		if (!slip) return plain(replaced(text, group.start, group.end, parts)) === plain(after) ? chosen : undefined;
		for (const wording of [...slip.accept, undefined]) {
			const found = pick(index + 1, [...parts, { ...slip, after: wording ?? text.slice(slip.start, slip.end) }], [...chosen, wording]);
			if (found) return found;
		}
		return undefined;
	};
	return pick(0, [], []);
}

export function scoreReply(prompt: LabeledPrompt, text: string): PromptScore {
	const prepared = prepareCoachPrompt(prompt.text, new Set())!;
	const reply = readCoachReply(text, prepared, prompt.habit);
	const correction = reply.kind === "correction" ? reply.correction : undefined;
	const score: PromptScore = {
		id: prompt.id, habit: prompt.habit, fixed: [], missed: [], other: [], misfiled: [], wrong: [], punctuation: [], terms: [], silent: [],
		right: rightUses(prompt, text, reply),
		slips: {
			counted: correction?.fixes.filter(fix => fix.place && classifyCoachRule(fix.rule) === prompt.habit).length ?? 0,
			labeled: prompt.slips.filter(slip => slip.rules[0] === prompt.habit).length,
		},
		reasons: { missing: 0, foreign: [], all: [] },
		hints: { missing: 0, caught: [], foreign: [], shown: [] },
		wantedPhrase: prompt.unnatural !== undefined,
	};
	const around = (start: number, end: number) => prompt.text.slice(prompt.text.lastIndexOf(" ", start - 2) + 1, prompt.text.indexOf(" ", end + 1) < 0 ? undefined : prompt.text.indexOf(" ", end + 1));
	const edits = correction ? editsOf(prompt, correction) : [];
	for (const group of groups(prompt.slips, edits)) {
		const after = replaced(prompt.text, group.start, group.end, group.edits);
		const change: Change = { id: prompt.id, before: around(group.start, group.end), after: after.trim(), rule: group.edits.flatMap(edit => edit.fixes)[0]?.rule };
		for (const edit of group.edits) {
			const before = prompt.text.slice(edit.start, edit.end);
			const kept = new Set(plain(edit.after).split(" "));
			const lost = before.split(/\s+/).filter(word => prompt.terms?.includes(plain(word)) || isTechnicalTerm(word, false)).filter(word => !kept.has(plain(word)));
			if (lost.length > 0) score.terms.push({ ...change, before, after: edit.after.trim() });
			if (edit.fixes.length === 0) score.silent.push({ ...change, before: around(edit.start, edit.end), after: edit.after.trim() });
		}
		if (group.slips.length === 0) {
			if (prompt.open.some(range => group.edits.every(edit => touches(edit, range)))) continue;
			const words = group.edits.some(edit => /[\p{L}\p{N}]/u.test(prompt.text.slice(edit.start, edit.end) + edit.after));
			(words ? score.wrong : score.punctuation).push(change);
			continue;
		}
		const chosen = group.edits.length > 0 ? wordings(prompt.text, group, after) : group.slips.map(() => undefined);
		if (!chosen) score.other.push(...group.slips.map((_, index) => index === 0 ? change : { ...change, after: "(same change)" }));
		else {
			for (const [index, slip] of group.slips.entries()) {
				if (chosen[index] === undefined) {
					score.missed.push(around(slip.start, slip.end));
					continue;
				}
				score.fixed.push(slip);
				const rules = group.edits.filter(edit => touches(edit, slip)).flatMap(edit => edit.fixes).map(fix => classifyCoachRule(fix.rule));
				if (rules.length > 0 && !rules.some(rule => (slip.rules as readonly string[]).includes(rule))) score.misfiled.push({ ...change, rule: rules.join(", ") });
			}
		}
	}
	for (const fix of correction?.fixes ?? []) {
		const line = (extra: string) => `${prompt.id}: ${fix.original} → ${fix.corrected} · ${extra}`;
		if (fix.reason === undefined) score.reasons.missing++;
		else (VIETNAMESE.test(fix.reason) ? score.reasons.all : score.reasons.foreign).push(line(fix.reason));
		if (fix.hint === undefined) score.hints.missing++;
		else if (!VIETNAMESE.test(fix.hint)) score.hints.foreign.push(line(fix.hint));
		else (fix.place && coachQuestion(correction!, [fix]).hint === undefined ? score.hints.caught : score.hints.shown).push(line(fix.hint));
	}
	const suggested = /^Natural: *(\[.+\])$/m.exec(text)?.[1];
	if (reply.kind === "correction" && reply.suggestion) {
		const { original, corrected } = reply.suggestion.phrase;
		score.phrase = { words: original, phrase: corrected, wanted: prompt.unnatural !== undefined && plain(prompt.text).includes(plain(original)) && (plain(original).includes(plain(prompt.unnatural)) || plain(prompt.unnatural).includes(plain(original))) };
	} else if (suggested && suggested !== "[]") score.refused = suggested;
	return score;
}

/** The right uses that the coach counts, one quote after another, against the labeled ones. */
function rightUses(prompt: LabeledPrompt, text: string, reply: CoachReply): PromptScore["right"] {
	const labels = prompt.right.map(range => ({ ...range, text: prompt.text.slice(range.start, range.end) }));
	const counted = reply.kind === "not-english" ? undefined : reply.rightUses;
	const result: PromptScore["right"] = { labeled: labels.length, counted: counted ?? 0, notListed: [], notConfirmed: [], wrong: [], list: counted !== undefined };
	if (counted === undefined) return result;
	const line = /^Right: *(.*)$/m.exec(text)!;
	const quotes = JSON.parse(line[1]!) as string[];
	const prepared = prepareCoachPrompt(prompt.text, new Set())!;
	const upTo = (count: number) => {
		const read = readCoachReply(text.replace(line[0], () => `Right: ${JSON.stringify(quotes.slice(0, count))}`), prepared, prompt.habit);
		return read.kind === "not-english" ? 0 : read.rightUses ?? 0;
	};
	const used: LabeledRange[] = [];
	const confirmed: LabeledRange[] = [];
	const doubtful: LabeledRange[] = [];
	for (const [index, quote] of quotes.entries()) {
		const literal = quote.trim().split(/\s+/).map(word => word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
		const places = [...prompt.text.matchAll(new RegExp(literal, "gi"))].map(match => ({ start: match.index, end: match.index + match[0].length }));
		const place = places.find(range => !used.some(other => other.start === range.start && other.end === range.end));
		const counts = upTo(index + 1) > upTo(index);
		if (place) {
			used.push(place);
			(counts ? confirmed : doubtful).push(place);
		}
		if (counts && !(place && [...labels, ...prompt.open].some(range => overlaps(range, place)))) result.wrong.push(quote);
	}
	for (const label of labels) {
		if (confirmed.some(range => overlaps(range, label))) continue;
		(doubtful.some(range => overlaps(range, label)) ? result.notConfirmed : result.notListed).push(label.text);
	}
	return result;
}

const percent = (part: number, whole: number) => whole === 0 ? "none" : `${part} of ${whole} (${Math.round(100 * part / whole)}%)`;

/** The results of one run as Markdown: counts first, then every place that a person has to judge. */
export function coachReport(prompts: readonly LabeledPrompt[], replies: readonly CheckedReply[]): string {
	const failed: string[] = [];
	const scored = prompts.flatMap(prompt => {
		const reply = replies.find(reply => reply.id === prompt.id);
		if (!reply) return [];
		if (reply.kind === "failed") {
			failed.push(`${prompt.id}: ${reply.error}`);
			return [];
		}
		try {
			return [{ prompt, reply, score: scoreReply(prompt, reply.text) }];
		} catch (error) {
			failed.push(`${prompt.id}: ${error instanceof Error ? error.message : error}${reply.stopReason === "length" ? ", cut off at the cap" : ""}`);
			return [];
		}
	});
	const notRun = prompts.filter(prompt => !replies.some(reply => reply.id === prompt.id)).map(prompt => prompt.id);
	const sets = [["tuned on", scored.filter(item => !item.prompt.held)], ["held back", scored.filter(item => item.prompt.held)]] as const;
	const count = <T>(items: typeof scored, of: (score: PromptScore) => readonly T[]) => items.reduce((total, item) => total + of(item.score).length, 0);
	const total = (items: typeof scored, of: (score: PromptScore) => number) => items.reduce((sum, item) => sum + of(item.score), 0);
	const row = (label: string, cell: (items: typeof scored) => string | number) => `| ${label} | ${sets.map(([, items]) => cell(items)).join(" | ")} |`;
	const clean = (items: typeof scored) => items.filter(item => item.prompt.slips.length === 0);
	const list = (title: string, of: (score: PromptScore) => readonly (Change | string)[]) => {
		const lines = scored.flatMap(({ prompt, score }) => of(score).map(item =>
			`- ${prompt.held ? "held · " : ""}${typeof item === "string" ? item : `${item.id}: ${item.before} → ${item.after}${item.rule ? ` [${item.rule}]` : ""}`}`));
		return lines.length > 0 ? ["", `## ${title}`, "", ...lines] : [];
	};
	const most = scored.toSorted((a, b) => b.prompt.slips.length - a.prompt.slips.length)[0];
	const shares = scored.map(({ reply }) => reply.output / reply.cap).sort((a, b) => a - b);
	const share = (value: number | undefined) => value === undefined ? "none" : `${Math.round(100 * value)}%`;
	const habits = [...new Set(prompts.map(prompt => prompt.habit))];
	return [
		`Model: ${[...new Set(scored.map(({ reply }) => reply.model))].join(", ") || "none"}. Prompts: ${prompts.length}, read ${scored.length}, failed ${failed.length}, not run ${notRun.length}${notRun.length > 0 ? ` (${notRun.join(", ")})` : ""}.`,
		"",
		`| Measure | ${sets.map(([name]) => name).join(" | ")} |`,
		"| --- | --- | --- |",
		row("Prompts read, clean ones", items => `${items.length}, ${clean(items).length}`),
		row("Clean prompts with a changed word", items => clean(items).filter(item => item.score.wrong.length > 0).length),
		row("Slips fixed", items => percent(count(items, score => score.fixed), items.reduce((sum, item) => sum + item.prompt.slips.length, 0))),
		row("Slips missed", items => count(items, score => score.missed)),
		row("Slips changed in another way, to judge", items => count(items, score => score.other)),
		row("Fixes under a rule that does not fit", items => count(items, score => score.misfiled)),
		row("Wrong fixes on right words", items => count(items, score => score.wrong)),
		row("Punctuation changes", items => count(items, score => score.punctuation)),
		row("Technical terms changed", items => count(items, score => score.terms)),
		row("Changes without a fix line", items => count(items, score => score.silent)),
		row("Right uses labeled", items => total(items, score => score.right.labeled)),
		row("Right uses counted", items => total(items, score => score.right.counted)),
		row("Right uses the model did not list", items => count(items, score => score.right.notListed)),
		row("Right uses the form test did not confirm", items => count(items, score => score.right.notConfirmed)),
		row("Right uses wrongly counted", items => count(items, score => score.right.wrong)),
		row("Replies without a readable list", items => items.filter(item => !item.score.right.list).length),
		row("Reasons missing, not in Vietnamese", items => `${total(items, score => score.reasons.missing)}, ${count(items, score => score.reasons.foreign)}`),
		row("Hints missing, not in Vietnamese", items => `${total(items, score => score.hints.missing)}, ${count(items, score => score.hints.foreign)}`),
		row("Hints with the answer, not shown", items => count(items, score => score.hints.caught)),
		row("Phrases shown, refused", items => `${items.filter(item => item.score.phrase).length}, ${items.filter(item => item.score.refused).length}`),
		row("Wanted phrases given", items => percent(items.filter(item => item.score.phrase?.wanted).length, items.filter(item => item.score.wantedPhrase).length)),
		"",
		`Share of the reply cap: median ${share(shares[Math.floor(shares.length / 2)])}, highest ${share(shares.at(-1))}. ${most ? `The prompt with the most slips (${most.prompt.slips.length}) used ${share(most.reply.output / most.reply.cap)}, ${most.reply.output} of ${most.reply.cap} tokens.` : ""} Cut off: ${scored.filter(({ reply }) => reply.stopReason === "length").length}.`,
		"",
		"| Habit | Score by the coach | Score by the labels | Right uses not listed | not confirmed | wrongly counted |",
		"| --- | --- | --- | --- | --- | --- |",
		...habits.map(habit => {
			// A prompt without a readable list stays out of the score, with its slips.
			const own = scored.filter(item => item.prompt.habit === habit && item.score.right.list).map(item => item.score);
			const sum = (of: (score: PromptScore) => number) => own.reduce((total, score) => total + of(score), 0);
			const [right, slips, labeledRight, labeledSlips] = [sum(score => score.right.counted), sum(score => score.slips.counted), sum(score => score.right.labeled), sum(score => score.slips.labeled)];
			return `| ${coachRuleLabel(habit)} (${habit}) | ${percent(right, right + slips)} | ${percent(labeledRight, labeledRight + labeledSlips)} | ${sum(score => score.right.notListed.length)} | ${sum(score => score.right.notConfirmed.length)} | ${sum(score => score.right.wrong.length)} |`;
		}),
		...(failed.length > 0 ? ["", "## Failed", "", ...failed.map(line => `- ${line}`)] : []),
		...list("Slips missed", score => score.missed.map(words => `${score.id}: ${words}`)),
		...list("Slips changed in another way", score => score.other),
		...list("Fixes under a rule that does not fit", score => score.misfiled),
		...list("Wrong fixes on right words", score => score.wrong),
		...list("Punctuation changes", score => score.punctuation),
		...list("Technical terms changed", score => score.terms),
		...list("Changes without a fix line", score => score.silent),
		...list("Right uses the model did not list", score => score.right.notListed.map(words => `${score.id}: ${words}`)),
		...list("Right uses the form test did not confirm", score => score.right.notConfirmed.map(words => `${score.id}: ${words}`)),
		...list("Right uses wrongly counted", score => score.right.wrong.map(words => `${score.id}: ${words}`)),
		...list("Phrases", score => score.phrase ? [`${score.id}: ${score.phrase.words} → ${score.phrase.phrase}${score.phrase.wanted ? " (wanted)" : ""}`] : []),
		...list("Phrases refused", score => score.refused ? [`${score.id}: ${score.refused}`] : []),
		...list("Hints with the answer, not shown", score => score.hints.caught),
		...list("Hints and reasons not in Vietnamese", score => [...score.hints.foreign, ...score.reasons.foreign]),
		...list("Hints shown", score => score.hints.shown),
		...list("Reasons", score => score.reasons.all),
		"",
	].join("\n");
}
