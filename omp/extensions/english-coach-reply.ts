import type { ScoredCoachRuleId } from "./coach-rules";
import { type CoachCorrection, coachCorrection, coachSuggestion, type CoachSuggestion, countRightUses, type ReportedCoachFix } from "./english-coach-diff";
import { keepsCoachPlaceholders, namesCoachPlaceholders, type PreparedCoachPrompt } from "./english-coach-prompt";

/** `rightUses` counts the right uses of the habit. Without it the prompt has no place in the score. */
export type CoachReply =
	| { kind: "clean"; rightUses?: number }
	| { kind: "not-english" }
	| { kind: "correction"; correction: CoachCorrection; rightUses?: number; suggestion?: CoachSuggestion };

const FIX = /^Fix (\d+)(?: \[([^\]]*)\])?: (.+) → (.+)$/;
const RIGHT = /^Right: *(.*)$/;
const NATURAL = /^Natural: *(.*)$/;
const EXTRA = /^(Why|Hint) (\d+): (.+)$/;

export function plainText(text: string): string {
	return text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\u20E3]/gu, "");
}

/** The texts of the reply's one list with this label. Nothing when the list is missing, broken or cut off. An empty list is one. */
function readList(lines: readonly string[], label: RegExp): string[] | undefined {
	const [list, ...others] = lines.flatMap(line => label.exec(line)?.[1] ?? []);
	if (list === undefined || others.length > 0) return undefined;
	try {
		const quotes: unknown = JSON.parse(list);
		return Array.isArray(quotes) && quotes.every(quote => typeof quote === "string") ? quotes : undefined;
	} catch {
		return undefined;
	}
}

/** The words to replace and the phrase to say instead. An empty list, a list of another length, or an emoji gives none. */
function readSuggestion(lines: readonly string[]): { words: string; phrase: string } | undefined {
	const [words, phrase, ...others] = readList(lines, NATURAL) ?? [];
	if (words === undefined || phrase === undefined || others.length > 0) return undefined;
	return plainText(words + phrase) === words + phrase ? { words, phrase } : undefined;
}

/**
 * Reads the model's reply to `prompt`. Throws when it holds no usable
 * correction. The rewrite and its fixes come first. Every line after them is
 * an extra: one that is missing, broken, cut off or unknown is left out, and
 * never costs the correction.
 */
export function readCoachReply(reply: string, prompt: PreparedCoachPrompt, habit?: ScoredCoachRuleId): CoachReply {
	const lines = reply.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
	const countRight = (extras: readonly string[], rewrite: string) => {
		const quotes = habit && readList(extras, RIGHT);
		return quotes && countRightUses(prompt, rewrite, quotes, habit);
	};
	if (lines[0] === "No mistakes") return { kind: "clean", rightUses: countRight(lines, prompt.text) };
	if (lines[0] === "Not English") return { kind: "not-english" };
	// The model can keep the prompt's paragraph breaks in the rewrite, so it runs until the first line of another kind.
	const firstExtra = lines.findIndex((line, index) => index > 0 && (FIX.test(line) || RIGHT.test(line)));
	if (!/^Better: \S/.test(lines[0] ?? "") || !lines.some(line => FIX.test(line))) throw new Error("unreadable reply");
	const rewrite = lines.slice(0, firstExtra).join("\n").slice("Better: ".length);
	const extras = { Why: new Map<string, string>(), Hint: new Map<string, string>() };
	const reported: (ReportedCoachFix & { number: string })[] = [];
	for (const line of lines.slice(firstExtra)) {
		const fix = FIX.exec(line);
		if (fix) {
			if (plainText(line) !== line || !namesCoachPlaceholders(line, prompt)) throw new Error("unreadable reply");
			reported.push({ number: fix[1]!, rule: fix[2], original: fix[3]!, corrected: fix[4]! });
			continue;
		}
		const extra = EXTRA.exec(line);
		const text = plainText(extra?.[3] ?? "").trim();
		if (text && namesCoachPlaceholders(text, prompt)) extras[extra![1] as keyof typeof extras].set(extra![2]!, text);
	}
	if (plainText(rewrite) !== rewrite || !keepsCoachPlaceholders(rewrite, prompt)) throw new Error("unreadable reply");
	// Capitalization is never corrected: a case-only fix is no fix.
	const fixes = reported.filter(fix => fix.original.trim().toLowerCase() !== fix.corrected.trim().toLowerCase());
	const rightUses = countRight(lines.slice(firstExtra), rewrite);
	if (fixes.length === 0) return { kind: "clean", rightUses };
	const correction = coachCorrection(prompt, rewrite, fixes.map(({ number, ...fix }) => ({
		...fix,
		reason: extras.Why.get(number),
		hint: extras.Hint.get(number),
	})));
	for (const part of correction.lines.flat()) part.text = plainText(part.text);
	for (const fix of correction.fixes) {
		fix.original = plainText(fix.original);
		fix.corrected = plainText(fix.corrected);
	}
	const suggested = readSuggestion(lines.slice(firstExtra));
	return { kind: "correction", correction, rightUses, suggestion: suggested && coachSuggestion(correction, suggested) };
}
