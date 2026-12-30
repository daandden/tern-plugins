import { askedSentence, type CoachCorrection, type CoachFix, type CoachSegment, tokens } from "./english-coach-diff";

export type CoachSlipResult = { fix: CoachFix } & ({ kind: "right" | "still" } | { kind: "different"; wrote: string });

type Step = { kind: "word"; word: string; kept: boolean } | { kind: "change"; before: string[]; after: string[]; fixes: readonly CoachFix[] };

type Match = { how: "same" | "before" | "after" | "other"; from: number; to: number };

interface Way {
	cost: number;
	index: number;
	at: number;
	match?: Match;
}

interface Word {
	text: string;
	start: number;
	end: number;
}

const SENTENCE_MARK = /^[.!?…]$/;
const DIFFERENT = 10;
const AT_CHANGE = 9;
const MAX_AT_CHANGE = 30;

function plain(token: string): string {
	return token.normalize("NFC").toLowerCase().replaceAll("’", "'");
}

function wordsOf(text: string): string[] {
	return tokens(text).filter(token => token.trim()).map(plain);
}

function typedWords(text: string): Word[] {
	let start = 0;
	return tokens(text).flatMap(token => {
		const word = { text: plain(token), start, end: start + token.length };
		start = word.end;
		return token.trim() ? [word] : [];
	});
}

function stepsOf(sentence: readonly CoachSegment[]): Step[] {
	const steps: Step[] = [];
	let id: number | undefined;
	for (const segment of sentence) {
		if (segment.change === undefined) {
			steps.push(...wordsOf(segment.text).map((word): Step => ({ kind: "word", word, kept: segment.kind === "same" && /[\p{L}\p{N}]/u.test(word) })));
			id = undefined;
			continue;
		}
		let step = steps.at(-1);
		if (segment.change !== id || step?.kind !== "change") steps.push(step = { kind: "change", before: [], after: [], fixes: segment.fixes ?? [] });
		id = segment.change;
		if (segment.kind === "ins" || segment.kind === "punct") step.after.push(...wordsOf(segment.text));
		if (segment.kind === "del") step.before.push(...wordsOf(segment.text));
		if (segment.kind === "punct") step.before.push(...wordsOf(segment.was));
	}
	return steps;
}

function align(steps: readonly Step[], words: readonly Word[]): (Match | undefined)[] {
	const typedEnd = words.findLastIndex(word => !SENTENCE_MARK.test(word.text)) + 1;
	const stepsEnd = steps.findLastIndex(step => step.kind === "change" || !SENTENCE_MARK.test(step.word)) + 1;
	const extra = (at: number) => at >= typedEnd ? 0 : DIFFERENT;
	const width = words.length + 1;
	const costs = new Uint32Array((steps.length + 1) * width);
	const starts = (at: number, wanted: readonly string[]) => wanted.every((word, index) => words[at + index]?.text === word);

	function* ways(index: number, at: number): Generator<Way> {
		const cost = (nextIndex: number, nextAt: number) => costs[nextIndex * width + nextAt]!;
		const step = steps[index];
		const match = (how: Match["how"], to: number, own: number): Way => ({ cost: own + cost(index + 1, to), index: index + 1, at: to, match: { how, from: at, to } });
		if (step?.kind === "word") {
			if (words[at]?.text === step.word) yield match("same", at + 1, 0);
			if (at < words.length) yield match("other", at + 1, DIFFERENT);
			yield { cost: (index >= stepsEnd ? 0 : DIFFERENT) + cost(index + 1, at), index: index + 1, at };
		} else if (step) {
			if (starts(at, step.after)) yield match("after", at + step.after.length, 0);
			if (starts(at, step.before)) yield match("before", at + step.before.length, 0);
			yield match("other", at, DIFFERENT);
			for (let to = at + 1; to <= Math.min(words.length, at + MAX_AT_CHANGE); to++) yield match("other", to, AT_CHANGE * (to - at));
		}
		if (at < words.length) yield { cost: extra(at) + cost(index, at + 1), index, at: at + 1 };
	}
	const best = (index: number, at: number): Way | undefined => {
		let found: Way | undefined;
		for (const way of ways(index, at)) if (!found || way.cost < found.cost) found = way;
		return found;
	};
	for (let index = steps.length; index >= 0; index--) {
		for (let at = words.length; at >= 0; at--) costs[index * width + at] = best(index, at)?.cost ?? 0;
	}
	const matches: (Match | undefined)[] = steps.map(() => undefined);
	for (let index = 0, at = 0; index < steps.length;) {
		const way = best(index, at)!;
		if (way.match) matches[index] = way.match;
		({ index, at } = way);
	}
	return matches;
}

function placeOf(steps: readonly Step[], own: readonly number[], quote: readonly string[]): { first: number; last: number } {
	const around = { first: Math.max(0, own[0]! - 1), last: Math.min(steps.length - 1, own.at(-1)! + 1) };
	const old = steps.flatMap((step, index) => (step.kind === "word" ? [step.word] : step.before).map(word => ({ word, index })));
	for (let at = 0; at + quote.length <= old.length; at++) {
		const first = old[at]?.index;
		const last = old[at + quote.length - 1]?.index;
		if (first === undefined || last === undefined || first > around.last || last < around.first) continue;
		if (quote.every((word, index) => old[at + index]!.word === word)) return { first: Math.min(first, around.first), last: Math.max(last, around.last) };
	}
	return around;
}

/** The nearest words on each side of a slip that nobody changes: without them, the right words can stand in any other sentence. */
function keptAround(steps: readonly Step[], own: readonly number[]): number[] {
	const kept = (step: Step) => step.kind === "word" && step.kept;
	const before = steps.slice(0, own[0]).findLastIndex(kept);
	const after = steps.findIndex((step, index) => index > own.at(-1)! && kept(step));
	return [before, after].filter(index => index >= 0);
}

export function checkCoachAnswer(correction: CoachCorrection, slips: readonly CoachFix[], typed: string): CoachSlipResult[] {
	const steps = stepsOf(askedSentence(correction, slips));
	const words = typedWords(typed);
	const matches = align(steps, words);
	const stands = (step: Step, match: Match | undefined) =>
		(step.kind === "word" && SENTENCE_MARK.test(step.word)) || (match !== undefined && match.how !== "other");
	return slips.map((fix): CoachSlipResult => {
		const own = [...steps.keys()].filter(index => {
			const step = steps[index]!;
			return step.kind === "change" && step.fixes.includes(fix);
		});
		const fixed = own.every(index => matches[index]?.how === "after");
		const around = keptAround(steps, own);
		const adds = own.some(index => (steps[index] as Step & { kind: "change" }).after.length > 0);
		if (fixed && (around.length > 0 || adds) && around.every(index => matches[index]?.how === "same")) return { fix, kind: "right" };
		const { first, last } = placeOf(steps, own, wordsOf(fix.original));
		const place = matches.slice(first, last + 1);
		if (own.every(index => matches[index]?.how === "before") && place.every((match, index) => stands(steps[first + index]!, match))) {
			return { fix, kind: "still" };
		}
		if (fixed) return { fix, kind: "different", wrote: typed.trim() };
		const wrote = place.filter(match => match && match.to > match.from);
		if (wrote.length === 0) wrote.push(matches.slice(0, first).findLast(match => match && match.to > match.from));
		return { fix, kind: "different", wrote: typed.slice(words[wrote[0]?.from ?? 0]?.start ?? 0, words[(wrote.at(-1)?.to ?? 0) - 1]?.end ?? 0) };
	});
}
