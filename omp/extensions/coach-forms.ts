import type { ScoredCoachRuleId } from "./coach-rules";

export interface Range {
	start: number;
	end: number;
}

interface Word extends Range {
	text: string;
}

/**
 * Looks for a form of its rule at one word of a run, words with only spaces between them. Returns how many words a
 * right form takes there, 0 where it cannot tell, or `WRONG` for a form that is certainly wrong.
 */
type FormTest = (run: readonly string[], at: number) => number;

const WRONG = -1;
const WORD = /\[\[COACH_+\d+\]\]|\p{N}+(?::\p{N}+)?[\p{L}\p{N}_'’-]*|\p{L}[\p{L}\p{N}_'’-]*/giu;

const setOf = (text: string) => new Set(text.trim().split(/\s+/));

const MODALS = setOf("can could will would should must may might shall cannot can't couldn't won't wouldn't shouldn't mustn't");
/** Verbs whose form shows the number of their subject. */
const SINGULAR_VERBS = setOf("is was has does isn't wasn't hasn't doesn't");
const PLURAL_VERBS = setOf("are were have do aren't weren't haven't don't");
const BE = setOf("am is are was were be been being isn't aren't wasn't weren't i'm it's he's she's that's we're you're they're");
const HAVE = setOf("have has had haven't hasn't hadn't i've we've you've they've");
const DO = setOf("do does did don't doesn't didn't");
const SUBJECTS = setOf("i he she it we you they");
const CONTRACTIONS = setOf("i'm it's he's she's that's we're you're they're i've we've you've they've i'll it'll we'll you'll they'll he'll she'll");
const ADVERBS = setOf("not also always still never only just now already really often usually sometimes probably actually currently even then ever please");
const DETERMINERS = setOf("a an the this that these those my your his her its our their each every another");
const PREPOSITIONS = setOf("in on at to for with without from by about of into between before after during through under over as like than until");
const CONJUNCTIONS = setOf("and or but so because if when while although since that whether unless where once");
const QUESTIONS = setOf("what where why how when which who");
/** Words that end a noun phrase, and are never a base verb. */
const FUNCTION_WORDS = new Set([
	...MODALS, ...SINGULAR_VERBS, ...PLURAL_VERBS, ...BE, ...HAVE, ...DO, ...SUBJECTS, ...ADVERBS, ...DETERMINERS, ...PREPOSITIONS, ...CONJUNCTIONS, ...QUESTIONS,
	...setOf("me him us them there here no some any all both ago"),
]);
const COMMON_VERBS = setOf(`
	access add allow answer appear apply ask avoid build call cause change check clean clear click close collect commit compare contain convert copy
	count crash create debug delete deploy describe depend display download edit embed enable ensure exist expect explain export extract fail fetch
	fill filter fit fix focus follow format generate handle happen help hide ignore implement import improve include inspect install investigate
	keep like list load log look match mean measure merge migrate miss monitor move navigate need open optimize pass paste plan point prefer prevent
	print process produce push query receive record redirect reduce refactor register release reload remove rename render repeat replace reply
	reproduce request require resize resolve respond restart restore return reuse revert review save scroll search seem select share show simplify
	skip sort start stay stop store submit suggest support switch sync test touch translate trigger try turn type update upload use validate verify
	view wait want work wrap
`);
/** Base, past and participle of verbs whose past is not formed with -ed. */
const IRREGULAR = `
	be was been, become became become, begin began begun, break broke broken, bring brought brought, build built built, buy bought bought,
	choose chose chosen, come came come, cost cost cost, cut cut cut, do did done, draw drew drawn, drive drove driven, fall fell fallen,
	feel felt felt, find found found, forget forgot forgotten, get got gotten, give gave given, go went gone, grow grew grown, have had had,
	hear heard heard, hide hid hidden, hit hit hit, hold held held, keep kept kept, know knew known, lead led led, leave left left, let let let,
	lose lost lost, make made made, mean meant meant, meet met met, pay paid paid, put put put, read read read, run ran run, say said said,
	see saw seen, sell sold sold, send sent sent, set set set, shut shut shut, sit sat sat, speak spoke spoken, spend spent spent, split split split,
	stand stood stood, stick stuck stuck, take took taken, teach taught taught, tell told told, think thought thought, throw threw thrown,
	understand understood understood, write wrote written, win won won, get got got
`.trim().split(/\s*,\s*/).map(forms => forms.split(/\s+/) as [base: string, past: string, participle: string]);
const IRREGULAR_BASES = new Set(IRREGULAR.map(([base]) => base));
const IRREGULAR_PASTS = new Set(IRREGULAR.map(([, past]) => past));
const PARTICIPLES = new Set(IRREGULAR.map(([, , participle]) => participle));
const KNOWN_VERBS = new Set([...COMMON_VERBS, ...IRREGULAR_BASES]);
/** Base verbs that look like another form. */
const BASES_IN_ED = setOf("need feed speed embed seed proceed exceed succeed shed heed");
const BASES_IN_ING = setOf("bring ping sing ring swing cling string");
const NOUNS_IN_ING = setOf("thing nothing something anything everything string king ring spring morning evening ceiling");
const PLURALS = setOf("people children men women feet teeth mice criteria data media");
const MASS_NOUNS = setOf("information advice feedback software hardware equipment knowledge progress traffic documentation evidence furniture homework research");

const isAdverb = (word: string | undefined) => word !== undefined && (ADVERBS.has(word) || /..ly$/.test(word));
const isPlural = (noun: string) => PLURALS.has(noun) || (/s$/.test(noun) && !/(?:ss|is|status|focus|bus|campus|virus|canvas|alias|bias|atlas|lens|news)$/.test(noun));
const isIng = (word: string | undefined) => word !== undefined && /..ing$/.test(word) && !NOUNS_IN_ING.has(word);
const isRegularPast = (word: string) => /..ed$/.test(word) && !BASES_IN_ED.has(word);
const isParticiple = (word: string | undefined) => word !== undefined && (PARTICIPLES.has(word) || isRegularPast(word));

/** A word where only a verb fits: whether it is in its base form. */
function isBase(word: string): boolean {
	if (KNOWN_VERBS.has(word)) return true;
	return !isRegularPast(word) && !IRREGULAR_PASTS.has(word) && !PARTICIPLES.has(word) && !(/ing$/.test(word) && !BASES_IN_ING.has(word)) &&
		(!/s$/.test(word) || /(?:ss|us)$/.test(word));
}

/** A common verb in the present: the form for "it", the form for "they", or neither. */
function presentForm(word: string): "singular" | "plural" | undefined {
	if (SINGULAR_VERBS.has(word)) return "singular";
	if (PLURAL_VERBS.has(word) || KNOWN_VERBS.has(word)) return "plural";
	const base = /..ies$/.test(word) ? `${word.slice(0, -3)}y` : /(?:ss|sh|ch|x|o)es$/.test(word) ? word.slice(0, -2) : word.replace(/s$/, "");
	return base !== word && KNOWN_VERBS.has(base) ? "singular" : undefined;
}

function skipAdverbs(run: readonly string[], at: number): number {
	while (isAdverb(run[at])) at++;
	return at;
}

/**
 * The noun phrase after a determiner or a number: the words up to the next function word or verb, at most four. Many
 * words are a noun and a verb, so one counts as the verb only where it agrees with the noun before it, or with `number`,
 * and does not have a verb of its own: "the page loads", "two new tests", "the new tests fail".
 */
function nounPhrase(run: readonly string[], at: number, number?: "singular" | "plural"): { head: string; end: number } | undefined {
	const numberOf = (noun: string) => isPlural(noun) ? "plural" : "singular";
	let end = at;
	for (; end < at + 4 && run[end] !== undefined && !FUNCTION_WORDS.has(run[end]!); end++) {
		if (end === at) continue;
		const word = run[end]!;
		if (isRegularPast(word) || (IRREGULAR_PASTS.has(word) && !IRREGULAR_BASES.has(word))) break;
		if (presentForm(word) === (number ?? numberOf(run[end - 1]!)) && presentForm(run[end + 1] ?? "") !== numberOf(word)) break;
	}
	return end === at ? undefined : { head: run[end - 1]!, end };
}

/** A subject at `at`, with the number its verb must have, up to `end`. */
function subjectAt(run: readonly string[], at: number): { number: "singular" | "plural" | "i"; end: number } | undefined {
	const word = run[at]!;
	if (word === "i") return { number: "i", end: at + 1 };
	if (SUBJECTS.has(word)) return { number: /^(?:he|she|it)$/.test(word) ? "singular" : "plural", end: at + 1 };
	if (/^(?:everything|something|nothing|anything|everyone|someone|nobody)$/.test(word)) return { number: "singular", end: at + 1 };
	// "The list of the files is": the noun before the verb is not the subject. "The page and the test are": nor is one of two.
	if (!DETERMINERS.has(word) || PREPOSITIONS.has(run[at - 1] ?? "") || /^(?:and|or)$/.test(run[at - 1] ?? "")) return undefined;
	const next = presentForm(run[skipAdverbs(run, at + 1)] ?? "");
	if (/^(?:this|that)$/.test(word) && next === "singular") return { number: "singular", end: at + 1 };
	if (/^(?:these|those)$/.test(word) && next === "plural") return { number: "plural", end: at + 1 };
	const phrase = nounPhrase(run, at + 1);
	// "The data is" and "the data are" are both right.
	if (!phrase || /^(?:data|media)$/.test(phrase.head)) return undefined;
	const plural = isPlural(phrase.head);
	if (/^(?:a|an|this|that|each|every|another)$/.test(word) ? plural : /^(?:these|those)$/.test(word) && !plural) return undefined;
	return { number: plural ? "plural" : "singular", end: phrase.end };
}

type Sound = "vowel" | "consonant" | undefined;

/** The first sound of a word, or of its letters when it can only be spelled out. */
function firstSound(word: string): Sound {
	if (word.startsWith("[[")) return undefined;
	if (/^\d/.test(word)) return /^(?:8|1[18](?!\d))/.test(word) ? "vowel" : "consonant";
	const [part = ""] = word.split(/[-']/);
	if (/^[^aeiouy]+$/.test(part)) return /^[fhlmnrsx]/.test(part) ? "vowel" : "consonant";
	if (/^(?:sso|seo|rsa|faq|mri)$/.test(part)) return "vowel";
	if (/^(?:hour|honest|honou?r|heir)/.test(part)) return "vowel";
	if (/^(?:uni(?!n|m|d)|us[aeu]|util|ut[cf]|ubi|ur[il]$|ui$|ux$|usb$|uuid|eu|ewe|one$|once$|one-)/.test(word)) return "consonant";
	return /^[aeiou]/.test(part) ? "vowel" : "consonant";
}

const articles: FormTest = (run, at) => {
	const next = run[at + 1];
	if (next === undefined) return 0;
	if (run[at] === "the") return 2;
	if (run[at] !== "a" && run[at] !== "an") return 0;
	const sound = firstSound(next);
	return sound === undefined ? 0 : (run[at] === "an") === (sound === "vowel") ? 2 : WRONG;
};

const agreement: FormTest = (run, at) => {
	const word = run[at]!;
	if (CONTRACTIONS.has(word)) return 1;
	const next = run[at + 1];
	if (word === "there" && next !== undefined && /^(?:is|was|are|were)$/.test(next)) {
		const what = run[at + 2];
		if (what === undefined) return 0;
		if (/^(?:a|an|one|another)$/.test(what)) return presentForm(next) === "singular" ? 3 : WRONG;
		return /^(?:two|three|four|five|many|several|some)$/.test(what) ? presentForm(next) === "plural" ? 3 : WRONG : 0;
	}
	const fits = (number: "singular" | "plural" | "i", verb: string) => {
		if (number !== "i") return presentForm(verb) === number;
		return verb === "am" || verb === "was" || (presentForm(verb) === "plural" && !/^(?:are|were)/.test(verb));
	};
	// "does it", "are the tests"
	if ((SINGULAR_VERBS.has(word) || PLURAL_VERBS.has(word)) && next !== undefined) {
		const asked = subjectAt(run, at + 1);
		if (asked) return fits(asked.number, word) ? asked.end - at : WRONG;
	}
	const subject = subjectAt(run, at);
	if (!subject) return 0;
	const end = skipAdverbs(run, subject.end);
	const verb = run[end];
	if (verb === undefined || (presentForm(verb) === undefined && verb !== "am")) return 0;
	return fits(subject.number, verb) ? end + 1 - at : WRONG;
};

const FINISHED_TIME = /\b(?:yesterday|ago|last (?:night|week|month|year|time|sprint|monday|tuesday|wednesday|thursday|friday))\b/;
const COMING_TIME = /\b(?:tomorrow|next (?:week|month|year|time|sprint|monday|tuesday|wednesday|thursday|friday))\b/;

/** The tense of the verb after a subject at `at`, up to `end`. */
function tenseAt(run: readonly string[], at: number): { tense: "past" | "present" | "perfect" | "future"; end: number } | undefined {
	// "did it", "have you checked"
	const asked = SUBJECTS.has(run[at + 1] ?? "") ? run[at]! : "";
	const checked = skipAdverbs(run, at + 2);
	if (/^(?:has|have)$/.test(asked) && isParticiple(run[checked])) return { tense: "perfect", end: checked + 1 };
	if (/^(?:did|was|were)$/.test(asked)) return { tense: "past", end: at + 2 };
	if (/^(?:do|does|am|is|are)$/.test(asked)) return { tense: "present", end: at + 2 };
	if (asked === "will") return { tense: "future", end: at + 2 };
	const contraction = CONTRACTIONS.has(run[at]!);
	const start = contraction ? at + 1 : subjectAt(run, at)?.end;
	if (start === undefined) return undefined;
	const first = skipAdverbs(run, start);
	const verb = contraction ? /'(ve|ll)$/.exec(run[at]!)?.[1] ?? "is" : run[first];
	if (verb === undefined) return undefined;
	const end = contraction ? at + 1 : first + 1;
	const next = skipAdverbs(run, end);
	if (/^(?:will|won't|ll)$/.test(verb)) return run[next] !== undefined && isBase(run[next]!) ? { tense: "future", end: next + 1 } : undefined;
	if (/^(?:has|have|hasn't|haven't|ve)$/.test(verb) && isParticiple(run[next])) return { tense: "perfect", end: next + 1 };
	if (/^(?:am|is|are)$/.test(verb) && run[next] === "going" && run[next + 1] === "to") return { tense: "future", end: next + 2 };
	if (/^(?:was|were|had|did|wasn't|weren't|hadn't|didn't)$/.test(verb) || isRegularPast(verb)) return { tense: "past", end };
	if (IRREGULAR_PASTS.has(verb) && !IRREGULAR_BASES.has(verb)) return { tense: "past", end };
	return verb === "am" || presentForm(verb) !== undefined ? { tense: "present", end } : undefined;
}

const tense: FormTest = (run, at) => {
	const found = tenseAt(run, at);
	if (!found) return 0;
	const text = run.join(" ");
	if (FINISHED_TIME.test(text) && found.tense !== "past") return WRONG;
	if (COMING_TIME.test(text) && (found.tense === "past" || found.tense === "perfect")) return WRONG;
	return found.end - at;
};

const verbForm: FormTest = (run, at) => {
	const word = run[at]!;
	const after = (from: number, skipSubject = false) => {
		const next = skipAdverbs(run, from);
		return skipSubject && SUBJECTS.has(run[next] ?? "") ? skipAdverbs(run, next + 1) : next;
	};
	/** The words up to a base verb at `slot`, where no other word than a verb fits. */
	const base = (slot: number) => {
		const verb = run[slot];
		if (verb === "to") return WRONG;
		if (verb === undefined || (FUNCTION_WORDS.has(verb) && !/^(?:be|have|do|like)$/.test(verb) && !PARTICIPLES.has(verb))) return 0;
		return isBase(verb) || /^(?:be|have|do)$/.test(verb) ? slot + 1 - at : WRONG;
	};
	if (MODALS.has(word) || /^(?:don't|doesn't|didn't|let's)$/.test(word) || /'ll$/.test(word)) return base(after(at + 1, true));
	// "do" and "did" can be the verb itself: only "did it work" has a second verb.
	if (/^(?:do|does|did)$/.test(word)) {
		const subject = run[at + 1] === undefined ? undefined : subjectAt(run, at + 1);
		return subject ? base(after(subject.end)) : 0;
	}
	if (word === "let" && /^(?:me|us|it|them)$/.test(run[at + 1] ?? "")) return base(after(at + 2));
	if (word === "to" && KNOWN_VERBS.has(run[at + 1] ?? "")) return run[at - 1] === "forward" ? WRONG : 2;
	if (HAVE.has(word)) {
		const next = after(at + 1, true);
		const verb = run[next];
		if (isParticiple(verb)) return next + 1 - at;
		return verb !== undefined && IRREGULAR_PASTS.has(verb) ? WRONG : 0;
	}
	if (BE.has(word)) {
		const next = after(at + 1, true);
		return isIng(run[next]) || isParticiple(run[next]) ? next + 1 - at : 0;
	}
	return /^(?:by|without|after|before|for|of|from|about|when|while|instead)$/.test(word) && isIng(run[at + 1]) ? 2 : 0;
};

const nounNumber: FormTest = (run, at) => {
	const word = run[at]!;
	if (MASS_NOUNS.has(word)) return 1;
	if (MASS_NOUNS.has(word.replace(/s$/, ""))) return WRONG;
	const many = /^(?:two|three|four|five|six|seven|eight|nine|ten|both|several|many|few|these|those|multiple|various|all|\d+)$/.test(word) && !/^0*1$/.test(word);
	if (!many && !/^(?:one|1|each|every|another|this)$/.test(word)) return 0;
	let from = at + 1;
	// "one of the files" and "all the files" name several.
	const several = run[from] === "of";
	if (several) from++;
	if (several && /^(?:them|these|those)$/.test(run[from] ?? "") && run[from + 1] === undefined) return from + 1 - at;
	if ((several || many) && DETERMINERS.has(run[from] ?? "")) from++;
	const plural = several || many;
	const phrase = nounPhrase(run, from, plural ? "plural" : "singular");
	if (!phrase) return 0;
	const countable = !MASS_NOUNS.has(phrase.head.replace(/s$/, ""));
	return countable && isPlural(phrase.head) === plural ? phrase.end - at : WRONG;
};

/** Compares the words from `at` on with fixed wordings. `wrong` holds those that are never right. */
function wordings(right: string, wrong?: string): FormTest {
	const whole = (source: string) => new RegExp(`^(?:${source.trim().split(/\s*\n\s*/).join("|")})(?= |$)`);
	const good = whole(right);
	const bad = wrong === undefined ? undefined : whole(wrong);
	return (run, at) => {
		const text = run.slice(at).join(" ");
		if (bad?.test(text)) return WRONG;
		return good.exec(text)?.[0].split(" ").length ?? 0;
	};
}

const DAY = "(?:mon|tues|wednes|thurs|fri|satur|sun)days?";
const MONTH = "(?:january|february|march|april|may|june|july|august|september|october|november|december)";
const CLOCK = "\\d{1,2}(?::\\d\\d)?(?: ?(?:am|pm|o'clock))?";
const NAMED = "(?:the|this|that|my|your|our|each|every)(?: \\S+)?";

const prepositions = wordings(`
	at (?:${CLOCK}|noon|midnight|night|once|least|most|first|all|runtime|startup|the (?:moment|end|start|beginning|top|bottom|same time))
	on (?:${DAY}|${MONTH} \\d+|\\d+ ${MONTH}|line \\d+|github|macos|linux|windows|${NAMED} (?:page|screen|server|machine|branch|left|right|side|website|site|line))
	in (?:${MONTH}|\\d{4}|production|general|parallel|english|vietnamese|order to|${NAMED} (?:morning|afternoon|evening|background|case|way|file|files|folder|directory|repo|code|terminal|browser|editor|config|database|test|tests|app|list|table|docs|readme|panel|popup|window|sidebar|section|header|footer|prompt|message|log|logs|output|session|function|class|module))
	for (?:example|now)
	by default
	(?:depend|rely|focus|click|agree|comment)(?:s|ed|ing)? on
	(?:based|working|works?|worked) on
	(?:look|point)(?:s|ed|ing)? (?:at|for|into|to)
	(?:wait|ask|search|check|care|apply)(?:s|ed|ing)? for
	(?:listen|belong|connect|switch|refer|reply|respond|lead)(?:s|ed|ing)? to
	(?:deal|agree|start|help|compare)(?:s|ed|ing)? with
	(?:explain|happen)(?:s|ed|ing)? to
	(?:consist|think|get rid|take care|take advantage)(?:s|ed|ing)? of
	(?:instead|because|part|kind|type|list|number|one|some|most|all|out|version|copy|name|end|top|lack) of
	(?:similar|related|according|due|equal|thanks|next|close|access|changes?) to
	(?:different|separate|away) from
	(?:responsible|ready|reason|need|useful|good|support|request) for
	(?:interested|difference) in
	(?:problem|issue|wrong|familiar|compatible) with
	(?:sure|worried|question|questions|more|information) about
`, `
	depend(?:s|ed|ing)? (?:of|in|from|to)
	(?:at|in) ${DAY}
	(?:on|in) \\d{1,2} ?(?:am|pm)
	at ${MONTH}
	discuss(?:es|ed|ing)? about
	explain(?:s|ed|ing)? me
	listen(?:s|ed|ing)? (?:music|the|me)
	according with
	different with
	interested (?:on|at|with)
	responsible of
`);

const EMBEDDING = setOf("know tell explain show see understand wonder ask check describe learn remember decide idea sure");

const wordOrder: FormTest = (run, at) => {
	const word = run[at]!;
	const auxiliary = (value: string | undefined) => value !== undefined && (MODALS.has(value) || SINGULAR_VERBS.has(value) || PLURAL_VERBS.has(value) || value === "did" || value === "am");
	const subject = (value: string | undefined) => value !== undefined && (SUBJECTS.has(value) || DETERMINERS.has(value) || value === "there");
	const embedded = run.slice(0, at).some(earlier => EMBEDDING.has(earlier));
	if (QUESTIONS.has(word) || (embedded && /^(?:if|whether)$/.test(word))) {
		if (auxiliary(run[at + 1]) && subject(run[at + 2])) return embedded ? WRONG : 3;
		if (!embedded) return 0;
		if (run[at + 1] === "to") return 2;
		// "explain how the cache works": the subject, then its verb.
		const found = run[at + 1] === undefined ? undefined : subjectAt(run, at + 1);
		const verb = found && run[skipAdverbs(run, found.end)];
		return found && verb !== undefined && (auxiliary(verb) || presentForm(verb) !== undefined || isRegularPast(verb)) ? skipAdverbs(run, found.end) + 1 - at : 0;
	}
	const opens = at === 0 || /^(?:and|or|but|so|then|also)$/.test(run[at - 1]!);
	if (!opens || !auxiliary(word)) return 0;
	if (SUBJECTS.has(run[at + 1] ?? "") || run[at + 1] === "there") return 2;
	return DETERMINERS.has(run[at + 1] ?? "") && run[at + 2] !== undefined ? 3 : 0;
};

const takesVerb = (word: string | undefined) => word !== undefined &&
	(MODALS.has(word) || presentForm(word) !== undefined || word === "am" || word === "had" || word === "did" || isRegularPast(word) || IRREGULAR_PASTS.has(word));

const pronouns: FormTest = (run, at) => {
	const word = run[at]!;
	const before = run[at - 1];
	if (CONTRACTIONS.has(word) && !/^(?:it|that)/.test(word)) return 1;
	const next = skipAdverbs(run, at + 1);
	if (/^(?:i|he|she|we|they)$/.test(word)) {
		if (before !== undefined && /^(?:to|for|with|from|of|by|about|between)$/.test(before)) return WRONG;
		return takesVerb(run[next]) ? next + 1 - at : 0;
	}
	if (/^(?:me|him|us|them)$/.test(word)) {
		if (before !== undefined && (PREPOSITIONS.has(before) || before === "let" || presentForm(before) !== undefined)) return 1;
		return before === undefined && takesVerb(run[next]) ? WRONG : 0;
	}
	if (!/^(?:my|your|our|their|his|its)$/.test(word) || run[at + 1] === undefined) return 0;
	return FUNCTION_WORDS.has(run[at + 1]!) ? WRONG : 2;
};

const THING = "(?:(?:a|an|the|this|that|these|those|my|your|our|some|any|all|all the|another|more|new)(?: new| small| quick| full)? )?";

const wordChoice = wordings(`
	(?:make|makes|made|making) (?:sure|sense|${THING}(?:changes?|mistakes?|decisions?|progress|difference|copy|list|plan|commit))
	(?:do|does|did|doing) ${THING}(?:work|research|same)
	(?:run|runs|ran|running) ${THING}(?:tests?|command|commands|script|scripts|build|server|migration|migrations|benchmark)
	(?:fix|fixes|fixed|fixing|find|found|report|reported) ${THING}(?:bugs?|issues?|errors?|problems?|typos?)
	(?:solve|solves|solved|solving) ${THING}(?:problems?|issues?|conflicts?)
	(?:open|opened|close|closed|reopen|review|merge|merged) ${THING}(?:pr|prs|issues?|pull requests?|tickets?|branch)
	(?:take|takes|took|taking) (?:a look|a screenshot|screenshots|care|notes|time|into account)
	(?:write|wrote|writing|add|added) ${THING}(?:tests?|code|docs|documentation|comments?)
	(?:give|gave|show) (?:me |us )?${THING}(?:examples?|list|summary|overview|details)
	(?:ask|asked|answer|answered) (?:me |us )?${THING}questions?
	(?:commit|committed|push|pushed|revert|apply) ${THING}(?:changes?|commits?|patch)
	(?:affect|affects|affected) (?:the|this|our|my|your|other)
	side effects?
	(?:better|worse|faster|slower|smaller|larger|bigger|easier|harder|cleaner|simpler|more|less|fewer|other|rather|longer|shorter|higher|lower) than
	(?:instead|because) of
	such as
	(?:as well|as soon|as long) as
	(?:look|looks|looking|looked) (?:like|good|right|wrong)
	used to
`, `
	(?:better|worse|faster|slower|more|less|fewer|other|rather|easier) then
	(?:do|did|doing) (?:a |the |some )?(?:mistakes?|decisions?)
	(?:make|made|making) (?:a |the |some )?(?:homework|research)
`);

const sentence: FormTest = (run, at) => {
	const word = run[at]!;
	const next = run[at + 1];
	if (word === "there") return next !== undefined && /^(?:is|are|was|were|isn't|aren't|wasn't|weren't)$/.test(next) ? 2 : 0;
	if (CONTRACTIONS.has(word)) return 1;
	const subject = subjectAt(run, at);
	const verb = subject && skipAdverbs(run, subject.end);
	return verb !== undefined && takesVerb(run[verb]) ? verb + 1 - at : 0;
};

const FORMS: Record<ScoredCoachRuleId, FormTest> = {
	articles,
	"subject-verb-agreement": agreement,
	"verb-tense": tense,
	"verb-form": verbForm,
	"noun-number": nounNumber,
	prepositions,
	"word-order": wordOrder,
	pronouns,
	"word-choice": wordChoice,
	"sentence-structure": sentence,
};

/** The words of a text in runs, split where more than a space stands between two of them. */
function runsOf(text: string): Word[][] {
	const runs: Word[][] = [];
	let end = 0;
	for (const match of text.matchAll(WORD)) {
		const word = { text: match[0].toLowerCase().replaceAll("’", "'"), start: match.index, end: match.index + match[0].length };
		if (runs.length === 0 || /\S/.test(text.slice(end, word.start))) runs.push([]);
		runs.at(-1)!.push(word);
		end = word.end;
	}
	return runs;
}

/** Where `quote` uses the rule in a form that is right on its face. None when it also holds a wrong form, or when the test cannot tell. */
export function rightForms(rule: ScoredCoachRuleId, quote: string): Range[] {
	const found: Range[] = [];
	for (const words of runsOf(quote)) {
		const run = words.map(word => word.text);
		for (let at = 0; at < run.length;) {
			const length = FORMS[rule](run, at);
			if (length === WRONG) return [];
			if (length > 0) found.push({ start: words[at]!.start, end: words[at + length - 1]!.end });
			at += Math.max(1, length);
		}
	}
	return found;
}
