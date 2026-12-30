import { FUNCTION_WORDS } from "./coach-forms";
import type { CoachCheck, CoachReviewItem, KeptSentence, SuggestedPhrase } from "./coach-memory";
import { type CoachCorrection, type CoachFix, type CoachSegment, type CoachSuggestion, latinWords, typedSentence, wholeSentences, withoutFix } from "./english-coach-diff";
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

function correctedSentence(sentence: readonly CoachSegment[]): string {
	return sentence.map(segment => segment.kind === "del" ? "" : segment.text).join("").replace(/\s+/g, " ").replace(/ (?=[,.;:!?…])/g, "").trim();
}

function holds(sentence: string, quote: string): boolean {
	const bare = (text: string) => text.replace(/\s+/g, "").toLowerCase();
	return bare(sentence).includes(bare(quote));
}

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
		const [typed, corrected] = [typedSentence(segments), correctedSentence(segments)];
		const own = new Set(latinWords(`${typed} ${corrected}`));
		const elsewhere = new Set(latinWords(prompt.text).filter(word => !own.has(word) && !FUNCTION_WORDS.has(word)));
		const explain = (text: string | undefined) => text && !latinWords(text).some(word => elsewhere.has(word)) ? hide(text) : undefined;
		const quotes = (fix: CoachFix) => {
			const [original, replacement] = [hide(fix.original), hide(fix.corrected)];
			return holds(typed, original) && holds(corrected, replacement) ? { original, corrected: replacement } : { original: typed, corrected };
		};
		const kept: KeptCorrection = {
			segments: segments.map(segment => ({ ...segment, fixes: segment.fixes?.map(fix => indices.get(fix)!) })),
			fixes: Array.from(fixes, fix => [indices.get(fix)!, {
				...quotes(fix),
				reason: explain(fix.reason),
				hint: explain(fix.hint),
			}]),
		};
		return { text: typed, correction: JSON.stringify(kept) };
	};
}

const fixIndices = (placed: PlacedFixes) => new Map(placed.map(({ fix }, index) => [fix, index]));

/** What Coach memory may store of a correction: only words of the sentences that the fixes are in. */
export function keptSlips(correction: CoachCorrection, placed: PlacedFixes, prompt: PreparedCoachPrompt): Required<Pick<CoachCheck, "fixes" | "sentences">> {
	const keep = sentenceKeeper(prompt, fixIndices(placed));
	const all = wholeSentences(correction);
	return {
		fixes: placed.map(({ fix, sentence }) => {
			const own = all[sentence];
			const example = fix.place?.example;
			const kept = own && example && holds(typedSentence(own), example.before) && holds(correctedSentence(own), example.after);
			return { rule: fix.rule, example: kept ? example : undefined, sentence };
		}),
		sentences: [...new Set(placed.map(({ sentence }) => sentence))].flatMap((sentence): KeptSentence[] => {
			const own = all[sentence];
			return own ? [{ sentence, ...keep(own) }] : [];
		}),
	};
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
