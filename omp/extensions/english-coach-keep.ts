import type { CoachReviewItem, KeptSentence } from "./coach-memory";
import { type CoachCorrection, type CoachFix, type CoachSegment, sentences, typedSentence, withoutFix } from "./english-coach-diff";
import { type PreparedCoachPrompt, protectedStandIn } from "./english-coach-prompt";
import { plainText } from "./english-coach-reply";

/** A segment as it is kept: it names its fixes by their index in the check. */
interface KeptSegment {
	kind: CoachSegment["kind"];
	text: string;
	was?: string;
	change?: number;
	fixes?: number[];
}

type KeptFix = Pick<CoachFix, "original" | "corrected" | "reason" | "hint">;

/** The `correction` of a kept sentence, as JSON. */
interface KeptCorrection {
	segments: KeptSegment[];
	/** The fixes that the segments name, each with its index. */
	fixes: [index: number, fix: KeptFix][];
}

/** The sentences that hold `placed`, the fixes of the check, with stand-ins for the prompt's protected text. */
export function keptSentences(correction: CoachCorrection, placed: readonly { fix: CoachFix; sentence: number }[], prompt: PreparedCoachPrompt): KeptSentence[] {
	const secrets = prompt.placeholders.flatMap(({ display }) => {
		const shown = display.trim();
		return [shown, plainText(shown)].filter(Boolean).map(text => ({ text, standIn: protectedStandIn(shown) }));
	}).sort((a, b) => b.text.length - a.text.length);
	// The model quotes placeholders, which its fixes show as the text they stand for.
	const hide = (text: string) => secrets.reduce((result, secret) => result.replaceAll(secret.text, secret.standIn), text);
	const indices = new Map(placed.map(({ fix }, index) => [fix, index]));
	const all = sentences(correction);
	return [...new Set(placed.map(({ sentence }) => sentence))].map(sentence => {
		const segments = all[sentence]!.map((segment): CoachSegment =>
			segment.kind === "protected" ? { ...segment, text: protectedStandIn(segment.text) } : segment);
		const fixes = new Set(segments.flatMap(segment => segment.fixes ?? []));
		const kept: KeptCorrection = {
			segments: segments.map(segment => ({ ...segment, fixes: segment.fixes?.map(fix => indices.get(fix)!) })),
			fixes: Array.from(fixes, fix => [indices.get(fix)!, {
				original: hide(fix.original),
				corrected: hide(fix.corrected),
				reason: fix.reason && hide(fix.reason),
				hint: fix.hint && hide(fix.hint),
			}]),
		};
		return { sentence, text: typedSentence(segments), correction: JSON.stringify(kept) };
	});
}

/** A reviewed sentence with its corrections, without the fixes marked "not a mistake", and its due slips in order. */
export function readKeptSentence({ correction, slips, rejected }: CoachReviewItem): { correction: CoachCorrection; slips: CoachFix[] } {
	const kept = JSON.parse(correction) as KeptCorrection;
	const fixes = new Map<number, CoachFix>(kept.fixes);
	const fixAt = (index: number) => {
		const fix = fixes.get(index);
		if (!fix) throw new Error("Coach memory holds an unreadable sentence");
		return fix;
	};
	const whole: CoachCorrection = {
		lines: [kept.segments.map(segment => ({ ...segment, fixes: segment.fixes?.map(fixAt) }) as CoachSegment)],
		fixes: [...fixes.values()],
	};
	return {
		correction: rejected.flatMap(index => fixes.get(index) ?? []).reduce(withoutFix, whole),
		slips: slips.map(({ index }) => fixAt(index)),
	};
}
