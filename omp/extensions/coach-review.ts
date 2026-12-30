import type { CoachMemory, CoachReviewItem, CoachReviewNext, ReviewedSlip } from "./coach-memory";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { checkCoachAnswer, type CoachSlipResult } from "./english-coach-answer";
import { type CoachCorrection, type CoachFix, coachQuestion, phraseClue } from "./english-coach-diff";
import { readKeptSentence } from "./english-coach-keep";

interface ReviewQuestion {
	item: CoachReviewItem;
	kind: CoachReviewItem["kind"];
	id: number;
	at: number;
	sentence: string;
	hint?: string;
	correction: CoachCorrection;
	slips: readonly CoachFix[];
	ids: readonly number[];
}

export interface ReviewedQuestion {
	question: ReviewQuestion;
	results?: readonly CoachSlipResult[];
	next: CoachReviewNext;
}

export interface Review {
	generation: string;
	done: readonly ReviewedQuestion[];
	waiting: readonly ReviewQuestion[];
}

export const reviewLength = ({ done, waiting }: Review) => done.length + waiting.length;

function questionOf(item: CoachReviewItem): ReviewQuestion {
	const { correction, slips } = readKeptSentence(item);
	const { sentence, hint } = coachQuestion(correction, slips);
	const question = { item, id: item.sentence, at: item.at, sentence, correction, slips };
	return item.kind === "phrase"
		? { kind: "phrase", ...question, hint: phraseClue(slips[0]!.corrected, sentence), ids: [] }
		: { kind: "slips", ...question, hint: item.hint ? hint : undefined, ids: item.slips.map(slip => slip.id) };
}

export function startReview(memory: CoachMemory): Review | undefined {
	const { generation, items } = memory.review();
	return items.length === 0 ? undefined : { generation, done: [], waiting: items.map(questionOf) };
}

/** Leaves out what another pane marked or removed. The same review comes back when nothing changed. */
export function refreshReview(memory: CoachMemory, review: Review): Review {
	const waiting = review.waiting.flatMap(question => {
		const item = memory.refreshItem(question.item);
		return !item ? [] : Bun.deepEquals(item, question.item) ? [question] : [questionOf(item)];
	});
	return waiting.length === review.waiting.length && waiting.every((question, index) => question === review.waiting[index]) ? review : { ...review, waiting };
}

export function answerReview(memory: CoachMemory, review: Review, text: string | undefined): Review | undefined {
	const [question, ...waiting] = review.waiting as [ReviewQuestion, ...ReviewQuestion[]];
	const results = text === undefined ? undefined : checkCoachAnswer(question.correction, question.slips, text);
	const outcomeOf = (index: number) => results?.[index]!.kind ?? "shown";
	const next = question.kind === "phrase"
		? memory.recordPhraseReview(question.id, outcomeOf(0), review.generation)
		: memory.recordReview(question.id, question.ids.map((fix, index): ReviewedSlip => ({ fix, outcome: outcomeOf(index) })), review.generation);
	return next && { ...review, done: [...review.done, { question, results, next }], waiting };
}

export function isRight({ results }: ReviewedQuestion): boolean {
	return results !== undefined && results.every(result => result.kind === "right");
}

export function correctedSpans({ correction, slips }: Pick<ReviewQuestion, "correction" | "slips">, removed = false): TspSpan[] {
	const spans: TspSpan[] = [];
	let dropped = false;
	for (const segment of correction.lines.flat()) {
		const asked = segment.fixes?.some(fix => slips.includes(fix)) === true;
		if (segment.kind === "del" && !(asked && removed)) {
			dropped = true;
			continue;
		}
		let { text } = segment;
		const last = spans.at(-1);
		if (!last || (dropped && /\s$/.test(last.t))) text = text.trimStart();
		if (dropped && last && /^[,.;:!?…]/.test(text)) last.t = last.t.trimEnd();
		if (!text) continue;
		dropped = false;
		const s = asked && text.trim() ? segment.kind === "del" ? "del" : "ins" : undefined;
		if (last && last.s === s) last.t += text;
		else spans.push(s ? { t: text, s } : { t: text });
	}
	const last = spans.at(-1);
	if (last) last.t = last.t.trimEnd();
	return spans;
}
