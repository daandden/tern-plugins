import { describe, expect, test } from "bun:test";
import { checkCoachAnswer } from "../extensions/english-coach-answer";
import { type CoachCorrection, coachQuestion } from "../extensions/english-coach-diff";
import { prepareCoachPrompt } from "../extensions/english-coach-prompt";
import { readCoachReply } from "../extensions/english-coach-reply";

function correct(prompt: string, ...reply: readonly string[]): CoachCorrection {
	const read = readCoachReply(reply.join("\n"), prepareCoachPrompt(prompt, new Set())!);
	if (read.kind !== "correction") throw new Error("Expected a correction");
	return read.correction;
}
const slipsOf = ({ fixes }: CoachCorrection, slips: readonly number[]) => slips.map(index => fixes[index]!);
function graded(correction: CoachCorrection, slips: readonly number[], typed: string): string[] {
	return checkCoachAnswer(correction, slipsOf(correction, slips), typed).map(result => result.kind === "different" ? `different: ${result.wrote}` : result.kind);
}

const PROMPT = "it work now. please add dashboard to settings page! then open note";
const REPLY = [
	"Better: it works now. please add a dashboard to the settings page! then open the note",
	"Fix 1 [subject-verb-agreement]: it work → it works",
	"Fix 2 [articles]: add dashboard → add a dashboard",
	"Fix 3 [articles]: settings page → the settings page",
	"Fix 4 [articles]: open note → open the note",
];
const UPDATE = [
	"Better: we should update the page in [[COACH_1]] today.",
	"Fix 1 [verb-form]: should updated → should update",
	"Fix 2 [articles]: page → the page",
	"Fix 3 [prepositions]: on [[COACH_1]] → in [[COACH_1]]",
];

describe("a review answer is checked slip by slip", () => {
	test.each<[string, string, string[]]>([
		["both fixed, whatever the case, spaces and end punctuation", "Please  add A dashboard to the settings page.", ["right", "right"]],
		["one left as it was", "please add a dashboard to settings page!", ["right", "still"]],
		["nothing changed", "please add dashboard to settings page!", ["still", "still"]],
		["another word in a gap", "please add this dashboard to the settings page", ["different: add this dashboard", "right"]],
		["words beside a gap that make the slip go away", "please add dashboards to our settings page", ["different: add dashboards", "different: to our settings page"]],
		["a later word that makes the slip go away", "please add a dashboard to settings pages", ["right", "different: to settings pages"]],
		["a word more in the right place", "please add a big dashboard to the settings page", ["right", "right"]],
		["a rewritten sentence", "could you put a new chart on the settings page?",
			["different: could you put a new chart on the settings page?", "different: could you put a new chart on the settings page?"]],
		["the place taken out", "please add a dashboard", ["right", "different: dashboard"]],
	])("%s", (_case, typed, results) => {
		expect(graded(correct(PROMPT, ...REPLY), [1, 2], typed)).toEqual(results);
	});

	test.each<[string, string]>([
		["we should update the page on src/app.ts today", "right"],
		["we should updated the page on src/app.ts today", "still"],
		["we must have updated page on src/app.ts today", "different"],
		["we should be updating page on src/app.ts today", "different"],
	])("a word that must change: %s", (typed, kind) => {
		expect(graded(correct("we should updated page on src/app.ts today.", ...UPDATE), [0], typed)[0]).toStartWith(kind);
	});

	test.each<[string, string]>([
		["we discuss the plan today", "right"],
		["We discuss the new plan today.", "right"],
		["we discuss about the plan today", "still"],
		["foo", "different"],
		["we discuss", "different"],
		["the plan today", "different"],
		["we talk the plan today", "different"],
	])("a word that must go: %s", (typed, kind) => {
		const correction = correct("we discuss about the plan today", "Better: we discuss the plan today", "Fix 1 [prepositions]: discuss about → discuss");
		expect(graded(correction, [0], typed)[0]).toStartWith(kind);
	});

	test("a sentence of changed words alone needs only the right words", () => {
		const correction = correct("informations. then stop", "Better: information. then stop", "Fix 1 [noun-number]: informations → information");
		expect(graded(correction, [0], "information")).toEqual(["right"]);
	});

	test.each<[string, string[]]>([
		["their own words", ["Fix 1 [noun-number]: file → files", "Fix 2 [noun-number]: is → are"]],
		["a neighbouring word, the changed one too", ["Fix 1 [noun-number]: These file → These files", "Fix 2 [noun-number]: file is → files are"]],
	])("two slips next to each other that quote %s end apart", (_case, fixes) => {
		const correction = correct("These file is ready", "Better: These files are ready", ...fixes);
		const results = (typed: string) => graded(correction, [0, 1], typed).map(result => result.replace(/:.*/, ""));
		expect(results("These files is ready")).toEqual(["right", "still"]);
		expect(results("These file are ready")).toEqual(["still", "right"]);
		expect(results("These files were ready")).toEqual(["right", "different"]);
		expect(results("These files are ready")).toEqual(["right", "right"]);
		expect(results("These file is ready")).toEqual(["still", "still"]);
	});
});

describe("a review question", () => {
	test("is the first sentence with an asked slip, as the user wrote it, with its code and paths", () => {
		const correction = correct(
			"it is late. we should updated page on src/app.ts or its tests, e.g. today. then merge",
			"Better: it is late. we should update the page in [[COACH_1]] or its tests, [[COACH_2]]. today. then merge", ...UPDATE.slice(1),
		);
		expect(coachQuestion(correction, slipsOf(correction, [0])).sentence).toBe("we should updated page on src/app.ts or its tests, e.g. today.");
	});

	test.each<[string, string[], string | undefined]>([
		["is missing", [], undefined],
		["is broken", ["Hint 2 Danh từ", "Hint 2: 😀"], undefined],
		["holds a word of the answer", ["Hint 2: Dùng A hay an?"], undefined],
		["holds a word of the other asked fix", ["Hint 2: Một từ như 'the'."], undefined],
		["holds such a word inside another word", ["Hint 2: Danh từ nào? Then thế nào?"], "Danh từ nào? Then thế nào?"],
		["writes its accents apart", ["Hint 2: Ba\u0323n cho\u0323n tu\u031b\u0300 na\u0300o?"], "Ba\u0323n cho\u0323n tu\u031b\u0300 na\u0300o?"],
	])("has only a safe hint when the hint of its first slip %s", (_case, hints, shown) => {
		const correction = correct(PROMPT, ...REPLY, ...hints);
		expect(coachQuestion(correction, slipsOf(correction, [1, 2])).hint).toBe(shown);
	});
});
