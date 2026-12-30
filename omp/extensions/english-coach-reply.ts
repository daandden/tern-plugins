import { type CoachCorrection, coachCorrection, type ReportedCoachFix } from "./english-coach-diff";
import { keepsCoachPlaceholders, namesCoachPlaceholders, type PreparedCoachPrompt } from "./english-coach-prompt";

export type CoachReply = { kind: "clean" } | { kind: "not-english" } | { kind: "correction"; correction: CoachCorrection };

const FIX = /^Fix (\d+)(?: \[([^\]]*)\])?: (.+) → (.+)$/;
const EXTRA = /^(Why|Hint) (\d+): (.+)$/;

export function plainText(text: string): string {
	return text.replace(/[\p{Extended_Pictographic}\p{Regional_Indicator}\uFE0F\u200D\u20E3]/gu, "");
}

/**
 * Reads the model's reply to `prompt`. Throws when it holds no usable
 * correction. The rewrite and its fixes come first. Every line after them is
 * an extra: one that is missing, broken, cut off or unknown is left out, and
 * never costs the correction.
 */
export function readCoachReply(reply: string, prompt: PreparedCoachPrompt): CoachReply {
	if (reply === "No mistakes") return { kind: "clean" };
	if (reply === "Not English") return { kind: "not-english" };
	const lines = reply.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
	// The model can keep the prompt's paragraph breaks in the rewrite, so it runs until the first fix.
	const firstFix = lines.findIndex((line, index) => index > 0 && FIX.test(line));
	if (!/^Better: \S/.test(lines[0] ?? "") || firstFix === -1) throw new Error("unreadable reply");
	const rewrite = lines.slice(0, firstFix).join("\n").slice("Better: ".length);
	const extras = { Why: new Map<string, string>(), Hint: new Map<string, string>() };
	const reported: (ReportedCoachFix & { number: string })[] = [];
	for (const line of lines.slice(firstFix)) {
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
	if (fixes.length === 0) return { kind: "clean" };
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
	return { kind: "correction", correction };
}
