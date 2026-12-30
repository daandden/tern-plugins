import type { CoachMemory, CoachReviewNext, ReviewedSlip } from "./coach-memory";
import type { TspSpan } from "@oh-my-pi/pi-wire";
import { checkCoachAnswer, type CoachSlipResult } from "./english-coach-answer";
import { type CoachCorrection, type CoachFix, coachQuestion } from "./english-coach-diff";
import { readKeptSentence } from "./english-coach-keep";

/** One kept sentence to write the right way. */
interface ReviewQuestion {
	/** Its id in Coach memory. */
	id: number;
	/** When the user wrote it. */
	at: number;
	/** As the user wrote it. */
	sentence: string;
	hint?: string;
	correction: CoachCorrection;
	/** The due slips, and their ids in Coach memory in the same order. */
	slips: readonly CoachFix[];
	ids: readonly number[];
}

export interface ReviewedQuestion {
	question: ReviewQuestion;
	/** How each slip ended. Missing when the user asked for the answer. */
	results?: readonly CoachSlipResult[];
	next: CoachReviewNext;
}

/** A review: the next question is the one after those in `done`. */
export interface Review {
	generation: string;
	questions: readonly ReviewQuestion[];
	done: readonly ReviewedQuestion[];
}

/** The review that is due now, or nothing. */
export function startReview(memory: CoachMemory): Review | undefined {
	const { generation, items } = memory.review();
	const questions = items.map((item): ReviewQuestion => {
		const { correction, slips } = readKeptSentence(item);
		const { sentence, hint } = coachQuestion(correction, slips);
		return { id: item.sentence, at: item.at, sentence, hint: item.hint ? hint : undefined, correction, slips, ids: item.slips.map(slip => slip.id) };
	});
	return questions.length === 0 ? undefined : { generation, questions, done: [] };
}

/** The review after its next question, answered with `text`, or without a try when that is missing. Undefined after a reset. */
export function answerReview(memory: CoachMemory, review: Review, text: string | undefined): Review | undefined {
	const question = review.questions[review.done.length]!;
	const results = text === undefined ? undefined : checkCoachAnswer(question.correction, question.slips, text);
	const slips = question.ids.map((fix, index): ReviewedSlip => ({ fix, outcome: results?.[index]!.kind ?? "shown" }));
	const next = memory.recordReview(question.id, slips, review.generation);
	return next && { ...review, done: [...review.done, { question, results, next }] };
}

export function isRight({ results }: ReviewedQuestion): boolean {
	return results !== undefined && results.every(result => result.kind === "right");
}

/**
 * The whole sentence as it should be, with what changed at its due slips as `ins`. With `removed`, the words that a
 * due slip lost stand before that as `del`.
 */
export function correctedSpans({ correction, slips }: ReviewQuestion, removed = false): TspSpan[] {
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
		// Words that are left out leave their spaces on both sides.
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
