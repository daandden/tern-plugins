interface CoachRule {
	/** The plain name of the rule as a habit. */
	label: string;
	explanation: string;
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
		explanation: "Use a or an with a singular count noun when you introduce one of many. Use the when the reader knows which one you mean. Use a before a consonant sound and an before a vowel sound.",
		needs: "a, an or the",
		rightUse: "`a`, `an` or `the` with the words up to its noun, such as `open the file`",
	},
	"subject-verb-agreement": {
		label: "he / it + s",
		explanation: "Match the verb to the subject, not to a nearby noun. In the present tense, a singular third-person subject usually takes a verb ending in -s.",
		needs: "a verb that matches",
		rightUse: "a subject with the verb that agrees with it, such as `the test fails` or `they are`",
	},
	"verb-tense": {
		label: "Past or present",
		explanation: "Use the simple past for a completed action at a finished time. Use the present perfect for a past action when the period continues or the present result matters, without naming a finished time.",
		needs: "the right tense",
		rightUse: "a subject with its verb in the tense that the time needs, and the time word if it is next to them, such as `I fixed it yesterday`",
	},
	"verb-form": {
		label: "Verb endings",
		explanation: "Use the base form after a modal like can or should. Use a past participle after have in a perfect tense. Some verbs and prepositions require an -ing form.",
		needs: "a verb ending",
		rightUse: "a verb in the form that the word before it needs, with that word, such as `should update`, `has failed` or `without breaking`",
	},
	"noun-number": {
		label: "One or many",
		explanation: "Use the plural for more than one countable thing. Mass nouns like information and advice do not normally take a plural ending. To count them, add a unit such as a piece of.",
		needs: "one or many",
		rightUse: "a noun with the word that says one or many, such as `two files` or `every update`, or a mass noun such as `more information`",
	},
	prepositions: {
		label: "in, on, at",
		explanation: "Learn which preposition goes with a particular noun, verb, or adjective. For times, use at for a clock time, on for a day, and in for a month, year, or longer period.",
		needs: "a word like in, on or at",
		rightUse: "a preposition with the verb, adjective or noun that decides it, such as `depends on`, `at 9 am` or `on the page`",
	},
	"word-order": {
		label: "Word order",
		explanation: "A direct question often puts an auxiliary before the subject. A question embedded in a larger sentence keeps statement order. Put an adjective before the noun it modifies or after a linking verb.",
		needs: "the right word order",
		rightUse: "the start of a direct question, such as `why does it`, or a question inside a sentence from the verb before it to its own verb, such as `explain how the cache works`",
	},
	pronouns: {
		label: "I or me",
		explanation: "Use subject forms like I and we before a verb they govern. Use object forms like me and us after a verb or preposition. Make sure the reader knows what a pronoun refers to.",
		needs: "a word like I or me",
		rightUse: "a pronoun with the word that decides its form, such as `we need`, `tell me` or `their settings`",
	},
	"word-choice": {
		label: "Word choice",
		explanation: "Choose the word that expresses the intended meaning and pairs naturally with the surrounding words. Learn frequent combinations, such as make a change and run a test, together.",
		needs: "the right word",
		rightUse: "words that belong together, such as `make a change`, `run the tests` or `faster than`",
	},
	"sentence-structure": {
		label: "Missing words",
		explanation: "A dependent clause needs a main clause. When two clauses can stand alone, join them with a conjunction or separate them with a period or semicolon, not a comma alone.",
		needs: "a subject and a verb",
		rightUse: "a subject with its verb where one of them is easy to leave out, such as `there are no tests` or `because it is slow`",
	},
} satisfies Record<string, ScoredCoachRule>;

const rules = {
	...scoredRules,
	punctuation: {
		label: "Punctuation",
		explanation: "Use punctuation to show how a sentence fits together. An apostrophe can mark a contraction or possession, but does not form an ordinary plural.",
	},
	spelling: {
		label: "Spelling",
		explanation: "Check the spelling of ordinary English words separately from names or code. Valid regional spellings, such as colour and color, do not need correction.",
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
 * punctuation slips are typing slips, and nearly every word would be a right use.
 */
export function isScoredRule(rule: RecordedCoachRule | undefined): rule is ScoredCoachRuleId {
	return rule !== undefined && Object.hasOwn(scoredRules, rule);
}

export function coachRule(id: ScoredCoachRuleId): ScoredCoachRule;
export function coachRule(id: CoachRuleId): CoachRule;
export function coachRule(id: CoachRuleId): CoachRule {
	return rules[id];
}

export function coachRuleLabel(id: RecordedCoachRule): string {
	return id === unclassified ? "Unclassified" : coachRule(id).label;
}
