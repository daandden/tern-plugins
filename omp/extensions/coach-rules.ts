interface CoachRule {
	/** The plain name of the rule as a habit. */
	label: string;
	/** What to ask at each place of the habit. `**` marks the words to learn. */
	explanation: {
		/** Why the habit is hard for a speaker of Vietnamese. */
		vietnamese: string;
		lead: string;
		steps: readonly string[];
	};
	/** What a place of this habit needs, as in "4 places seen that need a, an or the". */
	needs?: string;
	/** What the model lists as a right use of the habit. */
	rightUse?: string;
}

interface ScoredCoachRule extends CoachRule {
	needs: string;
	rightUse: string;
}

/** The rules whose right uses the coach can count. Each has a form test in `coach-forms.ts`. */
const scoredRules = {
	articles: {
		label: "a, an, the",
		explanation: {
			vietnamese: "Vietnamese has no word for this, so nothing feels missing.",
			lead: "Ask two questions before a noun:",
			steps: [
				"Can you count it, and is it one? Then it needs a word in front.",
				"Does the reader know which one? **the**. \u00a0Not yet? **a** or **an**.",
			],
		},
		needs: "a, an or the",
		rightUse: "`a`, `an` or `the` with the words up to its noun, such as `open the file`",
	},
	"subject-verb-agreement": {
		label: "he / it + s",
		explanation: {
			vietnamese: "Vietnamese verbs look the same for every subject.",
			lead: "Find the subject, then check its verb:",
			steps: [
				"Is it he, she, it or one thing? The verb takes **s**: the test **fails**.",
				"Is it I, you, we, they or more than one? No **s**: the tests **fail**.",
				"Is there a noun in between? Skip it: the list of files **is** long.",
			],
		},
		needs: "a verb that matches",
		rightUse: "a subject with the verb that agrees with it, such as `the test fails` or `they are`",
	},
	"verb-tense": {
		label: "Past or present",
		explanation: {
			vietnamese: "Vietnamese shows time with words such as “đã” and “sẽ”, so the verb never changes.",
			lead: "Ask when it happens:",
			steps: [
				"At a finished time, such as yesterday? I **fixed** it yesterday.",
				"Before now, and the result matters now? I **have fixed** it.",
				"Always or usually? The test **fails** on macOS.",
			],
		},
		needs: "the right tense",
		rightUse: "a subject with its verb in the tense that the time needs, and the time word if it is next to them, such as `I fixed it yesterday`",
	},
	"verb-form": {
		label: "Verb endings",
		explanation: {
			vietnamese: "Vietnamese verbs have no endings, so a missing one is hard to see.",
			lead: "Look at the word before the verb:",
			steps: [
				"After can, should, will, to or did, use the plain verb: it should **update**.",
				"After have or has, use the third form: it has **broken**.",
				"After a word like without or before, add **ing**: without **breaking** it.",
			],
		},
		needs: "a verb ending",
		rightUse: "a verb in the form that the word before it needs, with that word, such as `should update`, `has failed` or `without breaking`",
	},
	"noun-number": {
		label: "One or many",
		explanation: {
			vietnamese: "Vietnamese nouns look the same for one and for many.",
			lead: "Ask how many there are:",
			steps: [
				"More than one? Add **s**: two **files**.",
				"After every or each? Keep it single: every **update**.",
				"Can you not count it? Never add **s**: more **information**.",
			],
		},
		needs: "one or many",
		rightUse: "a noun with the word that says one or many, such as `two files` or `every update`, or a mass noun such as `more information`",
	},
	prepositions: {
		label: "in, on, at",
		explanation: {
			vietnamese: "Vietnamese often says “ở” where English chooses between in, on and at.",
			lead: "Ask what comes after the word:",
			steps: [
				"A time? **at** 9 am, **on** Monday, **in** May.",
				"A place? **in** the file, **on** the page, **at** the top.",
				"Does it belong to a verb? Learn the two together: depend **on**, wait **for**, listen **to**.",
			],
		},
		needs: "a word like in, on or at",
		rightUse: "a preposition with the verb, adjective or noun that decides it, such as `depends on`, `at 9 am` or `on the page`",
	},
	"word-order": {
		label: "Word order",
		explanation: {
			vietnamese: "Vietnamese puts an adjective after its noun, and a question keeps the order of a statement.",
			lead: "Ask what kind of sentence it is:",
			steps: [
				"A direct question? The helper verb comes first: why **does it** fail?",
				"A question inside a sentence? The subject comes first: explain why **it fails**.",
				"An adjective? Put it before its noun: the **red button**.",
			],
		},
		needs: "the right word order",
		rightUse: "the start of a direct question, such as `why does it`, or a question inside a sentence, always quoted from the verb before it, such as `explain how the cache works` and never only `how the cache works`",
	},
	pronouns: {
		label: "I or me",
		explanation: {
			vietnamese: "In Vietnamese, “tôi” is both I and me.",
			lead: "Ask where the word stands:",
			steps: [
				"Before its verb? **I**, **he**, **she**, **we** or **they**.",
				"After a verb, or after a word like for or with? **me**, **him**, **her**, **us** or **them**.",
				"Before a noun? **my**, **his**, **her**, **our** or **their**.",
			],
		},
		needs: "a word like I or me",
		rightUse: "a pronoun with the word that decides its form, such as `we need`, `tell me` or `their settings`",
	},
	"sentence-structure": {
		label: "Missing words",
		explanation: {
			vietnamese: "Vietnamese can leave out the subject, and needs no “is” before an adjective.",
			lead: "Ask two questions about each sentence:",
			steps: [
				"Who or what is it about? Name it: **it** fails.",
				"What does it do, or how is it? Add the verb: there **are** no tests.",
			],
		},
		needs: "a subject and a verb",
		rightUse: "a subject with its verb where one of them is easy to leave out, such as `there are no tests` or `because it is slow`",
	},
} satisfies Record<string, ScoredCoachRule>;

const rules = {
	...scoredRules,
	"word-choice": {
		label: "Word choice",
		explanation: {
			vietnamese: "Vietnamese puts other words together: “mở đèn” is “open the light” word for word.",
			lead: "Learn words in pairs:",
			steps: [
				"Which verb goes with the noun? **make** a change, **run** a test, **turn on** the light.",
				"Do you compare two things? Use **than**: faster **than** before.",
			],
		},
	},
	punctuation: {
		label: "Punctuation",
		explanation: {
			vietnamese: "Vietnamese does not use the apostrophe.",
			lead: "Ask two questions about the marks:",
			steps: [
				"Did you leave letters out? Add an apostrophe: **don’t**. More than one thing takes none: two **files**.",
				"Can both halves stand alone? Join them with a period or a word like and, not with a comma alone.",
			],
		},
	},
	spelling: {
		label: "Spelling",
		explanation: {
			vietnamese: "Vietnamese is written much as it sounds. English is not.",
			lead: "Most of these are typing slips:",
			steps: [
				"Read the word again, letter by letter.",
				"Colour and color are both right, so the coach leaves them alone.",
			],
		},
	},
} satisfies Record<string, CoachRule>;

export type CoachRuleId = keyof typeof rules;
export type ScoredCoachRuleId = keyof typeof scoredRules;
export const unclassified = "unclassified";
export type RecordedCoachRule = CoachRuleId | typeof unclassified;
export const coachRuleIds: readonly string[] = Object.keys(rules);

function isCoachRuleId(id: string): id is CoachRuleId {
	return Object.hasOwn(rules, id);
}

export function classifyCoachRule(value: string | undefined): RecordedCoachRule {
	const id = value?.trim().toLowerCase();
	return id && isCoachRuleId(id) ? id : unclassified;
}

/**
 * Whether the coach can count right uses of the rule, and so may choose it as a habit by itself. Most spelling and
 * punctuation slips are typing slips, and nearly every word would be a right use. Most right uses of word choice
 * are doubtful, so its score could never reach the one that moves the coach on.
 */
export function isScoredRule(rule: RecordedCoachRule | undefined): rule is ScoredCoachRuleId {
	return rule !== undefined && Object.hasOwn(scoredRules, rule);
}

/** Whether slips of the rule come back in review. Spelling and punctuation do not, because most of those are typing slips. */
export function isReviewedRule(rule: RecordedCoachRule): boolean {
	return rule !== "spelling" && rule !== "punctuation";
}

export function coachRule(id: ScoredCoachRuleId): ScoredCoachRule;
export function coachRule(id: CoachRuleId): CoachRule;
export function coachRule(id: CoachRuleId): CoachRule {
	return rules[id];
}

export function coachRuleLabel(id: RecordedCoachRule): string {
	return id === unclassified ? "Unclassified" : coachRule(id).label;
}
