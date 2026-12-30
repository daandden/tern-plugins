import { type Range, rightForms } from "./coach-forms";
import type { ScoredCoachRuleId } from "./coach-rules";
import { coachProtectedText, isTechnicalTerm, type PreparedCoachPrompt } from "./english-coach-prompt";

export interface ReportedCoachFix {
	original: string;
	corrected: string;
	rule?: string;
	reason?: string;
	hint?: string;
}

export interface CoachFix extends ReportedCoachFix {
	place?: { example?: { before: string; after: string } };
}

export type CoachSegment = { text: string; change?: number; fixes?: readonly CoachFix[] } & (
	| { kind: "same" | "del" | "ins" | "protected" }
	| { kind: "punct"; was: string }
);

export interface CoachCorrection {
	/** The prompt as the user wrote it, changed words marked in place, split at line breaks. */
	lines: CoachSegment[][];
	fixes: CoachFix[];
}

/** Product of the two token counts above which the changed middle shows as one removal and one addition. */
const MAX_DIFF_CELLS = 4_000_000;
const TOKEN = /[\p{L}\p{N}_'’]+|\s+|[^\s\p{L}\p{N}_'’]/gu;
const PLACEHOLDER = /^\[\[COACH_+\d+\]\]$/;
/** Splits a text into prose and the placeholders between it (odd indices). */
const SPLIT = /(\[\[COACH_+\d+\]\])/;
const WORD = /[\p{L}\p{N}]/u;
const WORDS = /[\p{L}\p{N}_'’]+/gu;

export function tokens(text: string): string[] {
	return text.match(TOKEN) ?? [];
}

/**
 * Whitespace of any kind matches: the rewrite may join lines the prompt
 * breaks, or keep its breaks with blank lines dropped. Case never counts:
 * the coach does not correct capitalization, so a word that differs only in
 * case is kept as the user wrote it.
 */
function same(a: string, b: string): boolean {
	return a === b || a.toLowerCase() === b.toLowerCase() || (/^\s+$/.test(a) && /^\s+$/.test(b));
}

type Op = { kind: "same"; a: string; b: string } | { kind: "del"; a: string } | { kind: "ins"; b: string };

/** Token edit script from `a` to `b`: common ends trimmed, then a longest common subsequence. */
function diff(a: string[], b: string[]): Op[] {
	let start = 0;
	while (start < a.length && start < b.length && same(a[start]!, b[start]!)) start++;
	let endA = a.length;
	let endB = b.length;
	while (endA > start && endB > start && same(a[endA - 1]!, b[endB - 1]!)) {
		endA--;
		endB--;
	}
	const head: Op[] = a.slice(0, start).map((token, index) => ({ kind: "same", a: token, b: b[index]! }));
	const tail: Op[] = a.slice(endA).map((token, index) => ({ kind: "same", a: token, b: b[endB + index]! }));
	const midA = a.slice(start, endA);
	const midB = b.slice(start, endB);
	const n = midA.length;
	const m = midB.length;
	if (n * m > MAX_DIFF_CELLS) {
		return [...head, ...midA.map(token => ({ kind: "del", a: token }) as Op), ...midB.map(token => ({ kind: "ins", b: token }) as Op), ...tail];
	}
	// lengths[i * (m + 1) + j]: the LCS length of midA[i..] and midB[j..].
	const lengths = new Uint32Array((n + 1) * (m + 1));
	for (let i = n - 1; i >= 0; i--) {
		for (let j = m - 1; j >= 0; j--) {
			lengths[i * (m + 1) + j] = same(midA[i]!, midB[j]!)
				? lengths[(i + 1) * (m + 1) + j + 1]! + 1
				: Math.max(lengths[(i + 1) * (m + 1) + j]!, lengths[i * (m + 1) + j + 1]!);
		}
	}
	const middle: Op[] = [];
	let i = 0;
	let j = 0;
	while (i < n || j < m) {
		if (i < n && j < m && same(midA[i]!, midB[j]!)) middle.push({ kind: "same", a: midA[i++]!, b: midB[j++]! });
		else if (j < m && (i === n || lengths[i * (m + 1) + j + 1]! >= lengths[(i + 1) * (m + 1) + j]!)) middle.push({ kind: "ins", b: midB[j++]! });
		else middle.push({ kind: "del", a: midA[i++]! });
	}
	return [...head, ...middle, ...tail];
}

type Change = { id: number; before: Range; after: Range; fixes: CoachFix[] };

function quotedRanges(text: string, quote: string): Range[] {
	const parts = quote.trim().split(/\s+/).filter(Boolean);
	if (parts.length === 0) return [];
	const literal = parts.map(part => part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+");
	const word = "[\\p{L}\\p{N}_'’]";
	const start = /^[\p{L}\p{N}_'’]/u.test(parts[0]!) ? `(?<!${word})` : "";
	const end = /[\p{L}\p{N}_'’]$/u.test(parts.at(-1)!) ? `(?!${word})` : "";
	// The lookahead also finds overlapping occurrences.
	return Array.from(text.matchAll(new RegExp(`(?=(${start}${literal}${end}))`, "giu")), match => ({
		start: match.index!,
		end: match.index! + match[1]!.length,
	}));
}

function editRange(offset: number, text: string): Range {
	const start = offset + text.length - text.trimStart().length;
	const end = offset + text.trimEnd().length;
	return end <= start ? { start: offset, end: offset } : { start, end };
}

function overlaps(a: Range, b: Range): boolean {
	return a.start < b.end && b.start < a.end;
}

function quoteAt(ranges: readonly Range[], edit: Range, text: string): Range | false | undefined {
	let { start, end } = edit;
	const insertion = start === end;
	if (insertion) {
		while (start > 0 && /\s/.test(text[start - 1]!)) start--;
		while (end < text.length && /\s/.test(text[end]!)) end++;
	}
	let found: Range | undefined;
	for (const range of ranges) {
		if (range.start > end) break;
		const touches = insertion ? range.start <= end && start <= range.end : overlaps(range, edit);
		if (!touches) continue;
		if (found) return false;
		found = range;
	}
	return found;
}

function groundFixes(
	before: string,
	after: string,
	reported: readonly ReportedCoachFix[],
	changes: readonly Change[],
	display: (text: string) => string,
): CoachFix[] {
	const protectedBefore = [...coachProtectedText(before)];
	const protectedAfter = [...coachProtectedText(after)];
	const fullBefore = before.trim();
	const fullAfter = after.trim();
	const fixes: CoachFix[] = [];
	const seen = new Set<string>();
	for (const { original, corrected, rule, reason, hint } of reported) {
		const originals = quotedRanges(before, original);
		const corrections = quotedRanges(after, corrected);
		let pair: { before: Range; after: Range } | undefined;
		let ambiguous = false;
		const related: Change[] = [];
		for (const change of changes) {
			const left = quoteAt(originals, change.before, before);
			if (left === undefined) continue;
			const right = quoteAt(corrections, change.after, after);
			if (right === undefined) continue;
			if (!left || !right || (pair && (pair.before !== left || pair.after !== right))) {
				ambiguous = true;
				break;
			}
			pair ??= { before: left, after: right };
			related.push(change);
		}
		if (!ambiguous && !pair) continue;
		const fix: CoachFix = {
			original: display(original),
			corrected: display(corrected),
			rule,
			reason: reason === undefined ? undefined : display(reason),
			hint: hint === undefined ? undefined : display(hint),
		};
		// A quote must identify one pair of spans, even if it explains more than one change.
		if (ambiguous || !pair) {
			fixes.push(fix);
			continue;
		}
		const { before: a, after: b } = pair;
		const key = `${a.start}:${a.end}:${b.start}:${b.end}`;
		if (seen.has(key)) continue;
		seen.add(key);
		const exampleBefore = before.slice(a.start, a.end);
		const exampleAfter = after.slice(b.start, b.end);
		const canKeep = exampleBefore !== fullBefore && exampleAfter !== fullAfter &&
			!protectedBefore.some(range => overlaps(a, range)) && !protectedAfter.some(range => overlaps(b, range)) &&
			shortExample(exampleBefore, exampleAfter);
		fix.place = { example: canKeep ? { before: exampleBefore, after: exampleAfter } : undefined };
		for (const change of related) change.fixes.push(fix);
		fixes.push(fix);
	}
	return fixes;
}

function shortExample(before: string, after: string): boolean {
	const a = before.match(WORDS) ?? [];
	const b = after.match(WORDS) ?? [];
	let head = 0;
	while (head < a.length && head < b.length && same(a[head]!, b[head]!)) head++;
	let tail = 0;
	while (
		tail < a.length - head && tail < b.length - head &&
		same(a[a.length - tail - 1]!, b[b.length - tail - 1]!)
	) tail++;
	return head <= 1 && tail <= 1 && before.length <= 160 && after.length <= 160;
}

function rewriteOps(prompt: PreparedCoachPrompt, rewrite: string): Op[] {
	const before = prompt.text.split(SPLIT);
	const after = rewrite.split(SPLIT);
	if (before.length !== after.length || before.some((part, index) => index % 2 === 1 && part !== after[index])) {
		throw new Error("unreadable reply");
	}
	return before.flatMap((part, index): Op[] =>
		index % 2 === 1 ? [{ kind: "same", a: part, b: part }] : diff(tokens(part), tokens(after[index]!)));
}

export function coachCorrection(prompt: PreparedCoachPrompt, rewrite: string, reported: readonly ReportedCoachFix[]): CoachCorrection {
	const shown = new Map(prompt.placeholders.map(item => [item.token, item.display.trim()]));
	const display = (text: string) => text.replace(/\[\[COACH_+\d+\]\]/g, token => shown.get(token) ?? token);
	const ops = rewriteOps(prompt, rewrite);
	const segments: CoachSegment[] = [];
	const push = (kind: Exclude<CoachSegment["kind"], "punct">, text: string, change?: Change) => {
		if (!text) return;
		const last = segments.at(-1);
		if (last?.kind === kind && last.change === change?.id) last.text += text;
		else segments.push(change === undefined ? { kind, text } : { kind, text, change: change.id, fixes: change.fixes });
	};
	const changes: Change[] = [];
	let at = 0;
	let rewrittenAt = 0;
	for (let index = 0; index < ops.length;) {
		const op = ops[index]!;
		if (op.kind === "same") {
			if (PLACEHOLDER.test(op.a)) push("protected", shown.get(op.a) ?? op.a);
			else push("same", op.a);
			at += op.a.length;
			rewrittenAt += op.b.length;
			index++;
			continue;
		}
		// One changed run: word changes joined across the whitespace between them; a punctuation change stands alone.
		let removed = "";
		let added = "";
		let end = index;
		for (; end < ops.length; end++) {
			const next = ops[end]!;
			if (next.kind === "del") removed += next.a;
			else if (next.kind === "ins") added += next.b;
			else if (/^\s+$/.test(next.a) && ops[end + 1] !== undefined && ops[end + 1]!.kind !== "same" && WORD.test(removed + added)) {
				removed += next.a;
				added += next.b;
			} else break;
		}
		index = end;
		const originalRange = editRange(at, removed);
		const correctedRange = editRange(rewrittenAt, added);
		at += removed.length;
		rewrittenAt += added.length;
		const del = removed.trim();
		const ins = added.trim();
		if (!del && !ins) {
			push("same", removed || added);
			continue;
		}
		const change: Change = { id: changes.length, before: originalRange, after: correctedRange, fixes: [] };
		changes.push(change);
		const outer = del ? removed : added;
		const owner = del ? undefined : change;
		push("same", outer.match(/^\s*/)![0], owner);
		if (del && ins && !WORD.test(del + ins)) {
			// Punctuation swapped for punctuation reads best as the new mark alone.
			segments.push({ kind: "punct", text: ins, was: del, change: change.id, fixes: change.fixes });
		} else {
			push("del", del, change);
			// A space keeps replaced words apart.
			if (del && ins) push("same", " ", change);
			push("ins", ins, change);
		}
		push("same", outer.match(/\s*$/)![0], owner);
	}
	const fixes = groundFixes(prompt.text, rewrite, reported, changes, display);
	const lines: CoachSegment[][] = [[]];
	for (const segment of segments) {
		segment.text.split(/\r?\n/).forEach((part, index) => {
			if (index > 0) lines.push([]);
			if (part) lines.at(-1)!.push({ ...segment, text: part });
		});
	}
	return {
		lines: lines.filter(line => line.some(part => part.text.trim())),
		fixes,
	};
}

export function countRightUses(prompt: PreparedCoachPrompt, rewrite: string, quotes: readonly string[], rule: ScoredCoachRuleId): number {
	const edits: Range[] = [];
	let at = 0;
	for (const op of rewriteOps(prompt, rewrite)) {
		const end = op.kind === "ins" ? at : at + op.a.length;
		if (op.kind !== "same") edits.push({ start: at, end });
		at = end;
	}
	const stands = (range: Range) => !edits.some(edit => overlaps(range, edit));
	const counted: Range[] = [];
	for (const quote of quotes) {
		const use = quotedRanges(prompt.text, quote).filter(stands)
			.flatMap(({ start, end }) => rightForms(rule, prompt.text.slice(start, end)).map(form => ({ start: start + form.start, end: start + form.end })))
			.find(form => !counted.some(other => overlaps(form, other)));
		if (use) counted.push(use);
	}
	return counted.length;
}

export function withoutFix({ lines, fixes }: CoachCorrection, fix: CoachFix): CoachCorrection {
	return {
		fixes: fixes.filter(item => item !== fix),
		lines: lines.map(line => line.flatMap((segment): CoachSegment[] => {
			if (!segment.fixes?.includes(fix)) return [segment];
			const others = segment.fixes.filter(item => item !== fix);
			if (others.length > 0) return [{ ...segment, fixes: others }];
			if (segment.kind === "del") return [{ kind: "same", text: segment.text }];
			if (segment.kind === "punct") return [{ kind: "same", text: segment.was }];
			return [];
		})),
	};
}

function wordsIn(text: string): string[] {
	return text.match(WORDS) ?? [];
}

const straight = (text: string) => text.replaceAll("’", "'");

export function saysPhrase(prompt: PreparedCoachPrompt, phrase: string): boolean {
	const words = straight(phrase).replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");
	return quotedRanges(straight(prompt.text), words).length > 0;
}

const SENTENCE_END = /(?<!\b(?:e\.g|i\.e|vs))[.!?…]+["'”’)\]]*\s+/giu;

function promptText(segment: CoachSegment): string {
	switch (segment.kind) {
		case "ins": return "";
		case "del": return segment.text;
		case "punct": return segment.was;
		case "protected": return segment.text.replace(/\s/g, "_");
		case "same": return segment.change === undefined ? segment.text : "";
	}
}

export function sentences({ lines }: CoachCorrection): CoachSegment[][] {
	return lines.flatMap(line => {
		const starts = [0, ...Array.from(line.map(promptText).join("").matchAll(SENTENCE_END), match => match.index + match[0].length)];
		const found: CoachSegment[][] = starts.map(() => []);
		let at = 0;
		for (const segment of line) {
			const { length } = promptText(segment);
			let index = starts.findLastIndex(start => start <= at);
			if (segment.kind !== "same" || length === 0) found[index]!.push(segment);
			else {
				for (let from = 0; from < length; index++) {
					const to = Math.min(length, (starts[index + 1] ?? Infinity) - at);
					found[index]!.push({ ...segment, text: segment.text.slice(from, to) });
					from = to;
				}
			}
			at += length;
		}
		return found;
	});
}

export function typedSentence(sentence: readonly CoachSegment[]): string {
	return sentence.map(segment => segment.kind === "protected" ? segment.text : promptText(segment)).join("").trim();
}

export function placedFixes(correction: CoachCorrection): { fix: CoachFix; sentence: number }[] {
	const found = new Map<CoachFix, number>();
	for (const [index, sentence] of sentences(correction).entries()) {
		for (const fix of sentence.flatMap(segment => segment.fixes ?? [])) if (!found.has(fix)) found.set(fix, index);
	}
	return Array.from(found, ([fix, sentence]) => ({ fix, sentence }));
}

export type CoachQuestionPart = { kind: "text" | "protected" | "mark"; text: string } | { kind: "gap"; words: number };

export interface CoachQuestion {
	sentence: string;
	parts: CoachQuestionPart[];
	hint?: string;
}

function latinWords(text: string): string[] {
	return text.normalize("NFC").toLowerCase().replaceAll("’", "'").match(/[\p{Script=Latin}\p{M}\p{N}]+(?:'[\p{Script=Latin}\p{M}\p{N}]+)*/gu) ?? [];
}

function explains(slips: readonly CoachFix[], segment: CoachSegment): boolean {
	return segment.fixes?.some(fix => slips.includes(fix)) === true;
}

export function askedSentence(correction: CoachCorrection, slips: readonly CoachFix[]): CoachSegment[] {
	return sentences(correction).find(segments => segments.some(segment => explains(slips, segment))) ?? [];
}

export function phraseClue(phrase: string, sentence: string): string {
	const known = new Set(wordsIn(sentence).map(word => straight(word).toLowerCase()));
	return phrase.replace(WORDS, word => known.has(straight(word).toLowerCase()) ? word : [...word].map((letter, index) => index === 0 ? letter : "_").join(""));
}

export function coachQuestion(correction: CoachCorrection, slips: readonly CoachFix[]): CoachQuestion {
	const asked = (segment: CoachSegment) => explains(slips, segment);
	const sentence = askedSentence(correction, slips);
	const marked = new Set(sentence.flatMap(segment => segment.kind === "del" || segment.kind === "punct" ? [segment.change] : []));
	const parts: CoachQuestionPart[] = [];
	const hidden: string[] = [];
	const text = (value: string) => {
		const last = parts.at(-1);
		if (last?.kind === "text") last.text += value;
		else parts.push({ kind: "text", text: value });
	};
	for (const segment of sentence) {
		if (!asked(segment)) {
			if (segment.kind === "protected") parts.push({ kind: "protected", text: segment.text });
			else text(promptText(segment));
			continue;
		}
		if (segment.kind === "ins") {
			const words = latinWords(segment.text);
			hidden.push(...words);
			if (!marked.has(segment.change)) parts.push({ kind: "gap", words: words.length });
		} else if (segment.kind === "same") {
			if (!marked.has(segment.change)) text(segment.text);
		} else parts.push({ kind: "mark", text: segment.kind === "punct" ? segment.was : segment.text });
	}
	const first = parts[0];
	const last = parts.at(-1);
	if (first?.kind === "text") first.text = first.text.trimStart();
	if (last?.kind === "text") last.text = last.text.trimEnd();
	const hint = slips[0]?.hint;
	const givesAway = hint !== undefined && latinWords(hint).some(word => hidden.includes(word));
	return {
		sentence: typedSentence(sentence),
		parts: parts.filter(part => part.kind === "gap" || part.text),
		hint: givesAway ? undefined : hint,
	};
}

export interface CoachSuggestion {
	phrase: CoachFix;
	correction: CoachCorrection;
}

const MAX_PHRASE_WORDS = 10;
const PHRASE_CHANGE = -1;

function isPhrase(words: string, phrase: string, startsSentence: boolean): boolean {
	return [words, phrase].every((text, index) => {
		const own = wordsIn(text);
		return own.length > 0 && own.length <= MAX_PHRASE_WORDS && coachProtectedText(text).next().done === true &&
			!own.some((word, at) => isTechnicalTerm(word, at === 0 && (index === 1 || startsSentence)));
	});
}

function withPhrase(sentence: readonly CoachSegment[], typed: string, range: Range, phrase: CoachFix): CoachSegment[] | undefined {
	const places = new Map<number, Range>();
	let at = 0;
	for (const segment of sentence) {
		const end = at + promptText(segment).length;
		if (segment.change !== undefined) places.set(segment.change, { start: places.get(segment.change)?.start ?? at, end });
		at = end;
	}
	const said = wordsIn(phrase.corrected).join(" ").toLowerCase();
	const replaced = new Set<number>();
	for (const [change, place] of places) {
		if (place.start < place.end ? overlaps(place, range) : range.start < place.start && place.start < range.end) {
			if (place.start < range.start || place.end > range.end) return undefined;
			replaced.add(change);
			continue;
		}
		const added = wordsIn(sentence.map(segment => segment.change === change && segment.kind === "ins" ? segment.text : "").join("")).join(" ").toLowerCase();
		if (!added || place.start !== place.end) continue;
		const [side, opens] = place.start <= range.start
			? [typed.slice(place.start, range.start), said.startsWith(`${added} `)]
			: [typed.slice(range.end, place.start), said.endsWith(` ${added}`)];
		if (opens && !side.trim()) replaced.add(change);
	}
	const before: CoachSegment[] = [];
	const after: CoachSegment[] = [];
	at = 0;
	for (const segment of sentence) {
		const { length } = promptText(segment);
		if (segment.change !== undefined && replaced.has(segment.change)) {
			at += length;
			continue;
		}
		if (length === 0) (at <= range.start ? before : after).push(segment);
		else if (segment.kind !== "same") (at < range.start ? before : after).push(segment);
		else {
			const head = segment.text.slice(0, Math.max(0, range.start - at));
			const tail = segment.text.slice(Math.max(0, range.end - at));
			if (head) before.push({ ...segment, text: head });
			if (tail) after.push({ ...segment, text: tail });
		}
		at += length;
	}
	const own = { change: PHRASE_CHANGE, fixes: [phrase] };
	return [...before, { kind: "del", text: phrase.original, ...own }, { kind: "same", text: " ", ...own }, { kind: "ins", text: phrase.corrected, ...own }, ...after];
}

export function coachSuggestion(correction: CoachCorrection, suggested: { words: string; phrase: string }): CoachSuggestion | undefined {
	const [words, phrase] = [suggested.words, suggested.phrase].map(text => text.replace(/[\s.,;:!?…]+$/, "").trimStart()) as [string, string];
	for (const sentence of sentences(correction)) {
		const typed = sentence.map(segment => segment.kind === "protected" ? "\uFFFC".repeat(promptText(segment).length) : promptText(segment)).join("");
		const known = new Set(sentence.flatMap(segment => [...wordsIn(promptText(segment)), ...wordsIn(segment.text)]).map(word => straight(word).toLowerCase()));
		if (!wordsIn(phrase).some(word => !known.has(straight(word).toLowerCase()))) continue;
		for (const range of quotedRanges(typed, words)) {
			const original = typed.slice(range.start, range.end);
			if (!isPhrase(original, phrase, !typed.slice(0, range.start).trim())) continue;
			const fix: CoachFix = { original, corrected: phrase };
			const line = withPhrase(sentence, typed, range, fix);
			if (line) return { phrase: fix, correction: { lines: [line], fixes: [...new Set(line.flatMap(segment => segment.fixes ?? []))] } };
		}
	}
	return undefined;
}
