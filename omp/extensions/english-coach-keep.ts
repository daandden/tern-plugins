import type { CoachReviewItem, KeptSentence, SuggestedPhrase } from "./coach-memory";
import { type CoachCorrection, type CoachFix, type CoachSegment, type CoachSuggestion, sentences, typedSentence, withoutFix } from "./english-coach-diff";
import { type PreparedCoachPrompt, protectedStandIn } from "./english-coach-prompt";
import { plainText } from "./english-coach-reply";

interface KeptSegment {
	kind: CoachSegment["kind"];
	text: string;
	was?: string;
	change?: number;
	fixes?: number[];
}

type KeptFix = Pick<CoachFix, "original" | "corrected" | "reason" | "hint">;

interface KeptCorrection {
	segments: KeptSegment[];
	fixes: [index: number, fix: KeptFix][];
}

type PlacedFixes = readonly { fix: CoachFix; sentence: number }[];

const PHRASE = -1;

function sentenceKeeper(prompt: PreparedCoachPrompt, indices: ReadonlyMap<CoachFix, number>) {
	const secrets = prompt.placeholders.flatMap(({ display }) => {
		const shown = display.trim();
		return [shown, plainText(shown)].filter(Boolean).map(text => ({ text, standIn: protectedStandIn(shown) }));
	}).sort((a, b) => b.text.length - a.text.length);
	const hide = (text: string) => secrets.reduce((result, secret) => result.replaceAll(secret.text, secret.standIn), text);
	return (sentence: readonly CoachSegment[]): Omit<KeptSentence, "sentence"> => {
		const segments = sentence.map((segment): CoachSegment =>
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
		return { text: typedSentence(segments), correction: JSON.stringify(kept) };
	};
}

const fixIndices = (placed: PlacedFixes) => new Map(placed.map(({ fix }, index) => [fix, index]));

export function keptSentences(correction: CoachCorrection, placed: PlacedFixes, prompt: PreparedCoachPrompt): KeptSentence[] {
	const keep = sentenceKeeper(prompt, fixIndices(placed));
	const all = sentences(correction);
	return [...new Set(placed.map(({ sentence }) => sentence))].map(sentence => ({ sentence, ...keep(all[sentence]!) }));
}

export function suggestedPhrase({ phrase, correction }: CoachSuggestion, placed: PlacedFixes, prompt: PreparedCoachPrompt): SuggestedPhrase {
	const keep = sentenceKeeper(prompt, fixIndices(placed).set(phrase, PHRASE));
	return { words: phrase.original, phrase: phrase.corrected, sentence: keep(correction.lines.flat()) };
}

export function readKeptSentence(item: CoachReviewItem): { correction: CoachCorrection; slips: CoachFix[] } {
	const kept = JSON.parse(item.correction) as KeptCorrection;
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
		correction: item.rejected.flatMap(index => fixes.get(index) ?? []).reduce(withoutFix, whole),
		slips: (item.kind === "phrase" ? [PHRASE] : item.slips.map(({ index }) => index)).map(fixAt),
	};
}
