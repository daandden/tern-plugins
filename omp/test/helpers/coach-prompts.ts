import { type CoachRuleId, coachRuleIds, type ScoredCoachRuleId } from "../../extensions/coach-rules";

/**
 * A prompt with what a careful teacher would say about it, marked in the text:
 *
 * - `{wrong|right|also right#rule,other rule}` is a slip with the fixes to accept, and the rules that fit it. An empty
 *   part stands for no words, so `{|a #articles}` is a missing "a".
 * - `«the file»` is a right use of the habit.
 * - `⟨like now⟩` can stay or change, and can count as a right use or not.
 *
 * Every other word is right. A change there is a wrong fix.
 */
interface MarkedPrompt {
	id: string;
	/** The habit that the check asks about. */
	habit: ScoredCoachRuleId;
	marked: string;
	/** Kept out of every decision about the instructions, and reported apart. */
	held?: true;
	/** Technical terms that only their meaning shows. The coach finds others by their shape. */
	terms?: readonly string[];
	/** The words that a teammate would say in another way. */
	unnatural?: string;
}

export interface LabeledRange {
	start: number;
	end: number;
}

export interface LabeledSlip extends LabeledRange {
	accept: readonly string[];
	rules: readonly CoachRuleId[];
}

export interface LabeledPrompt extends Omit<MarkedPrompt, "marked"> {
	/** The prompt as the user sends it. Every range is a place in it. */
	text: string;
	slips: readonly LabeledSlip[];
	right: readonly LabeledRange[];
	open: readonly LabeledRange[];
}

export function labeled({ marked, ...prompt }: MarkedPrompt): LabeledPrompt {
	const slips: LabeledSlip[] = [];
	const right: LabeledRange[] = [];
	const open: LabeledRange[] = [];
	let text = "";
	let from = 0;
	for (const match of marked.matchAll(/\{([^{}]*)#([a-z,-]+)\}|«([^«»]*)»|⟨([^⟨⟩]*)⟩/g)) {
		text += marked.slice(from, match.index);
		from = match.index + match[0].length;
		const [wrong, ...accept] = (match[1] ?? "").split("|") as [string, ...string[]];
		const own = match[3] ?? match[4] ?? wrong;
		const range = { start: text.length, end: text.length + own.length };
		text += own;
		if (match[2] === undefined) (match[3] === undefined ? open : right).push(range);
		else {
			const rules = match[2].split(",") as CoachRuleId[];
			if (accept.length === 0 || !rules.every(rule => coachRuleIds.includes(rule))) throw new Error(`${prompt.id}: broken label ${match[0]}`);
			slips.push({ ...range, accept, rules });
		}
	}
	text += marked.slice(from);
	if (/[{}«»⟨⟩]/.test(text)) throw new Error(`${prompt.id}: broken label in ${text}`);
	return { ...prompt, text, slips, right, open };
}

/** Invented for this check. None comes from a user's record. */
const marked: readonly MarkedPrompt[] = [
	{
		id: "articles-1", habit: "articles", terms: ["lint", "config"],
		marked: "open «the config file» and add {|a #articles}new option for dark mode, then run lint and «the tests» again",
	},
	{
		id: "articles-2", habit: "articles", terms: ["commit"],
		marked: "i want to improve english in my commit messages. but fix bugs in «the parser» first and deploy to production after that",
	},
	{
		id: "articles-3", habit: "articles",
		marked: "there is {|a #articles}memory leak in {|the |a #articles}worker when {|the |its #articles,pronouns}queue is empty. i think it comes from «an event listener» that we never remove",
	},
	{
		id: "articles-4", habit: "articles", terms: ["cache"],
		marked: "what is «the best way» to cache «the api response» in `src/cache.ts`? right now it sends «a request» each time i open «the page»",
	},
	{
		id: "articles-5", habit: "articles", held: true, unnatural: "like now",
		marked: "write {unit test|a unit test|unit tests#articles,noun-number} for «the date helper». use bun test, not jest, and keep «the old tests» ⟨like now⟩",
	},
	{
		id: "articles-6", habit: "articles", held: true, terms: ["lock"],
		marked: "we run jobs in parallel by default, so don't add «a lock» here. «the queue» already handles that, see https://docs.example.com/queue#order",
	},
	{
		id: "articles-long", habit: "articles", terms: ["backend", "frontend", "prs"],
		marked: "i am building {|a #articles}small tool that {help|helps#subject-verb-agreement} me to review prs. {|the #articles}backend {are|is#subject-verb-agreement} written in go and {|the #articles}frontend {use|uses#subject-verb-agreement} react. yesterday i {try|tried#verb-tense} to add {|a #articles}search box but it {don't|doesn't#subject-verb-agreement,verb-form} work. when i {typing|type|am typing#verb-form,verb-tense}, «the list» {update|updates#subject-verb-agreement} too {slow|slowly#word-choice,verb-form} and sometimes {show|shows|it shows#subject-verb-agreement} ⟨⟩old results. i think «the problem» {come|comes#subject-verb-agreement} from {|the #articles}cache, because every {requests|request#noun-number} {have|has#subject-verb-agreement} {|the #articles}same key. can you look at «the code», tell me «the reason» and {suggest me|suggest#word-choice,sentence-structure,pronouns,prepositions} two {way|ways#noun-number} to fix it? don't {changing|change#verb-form} «the api» because {other team is|other teams are|another team is#noun-number,subject-verb-agreement,word-choice} using it. after that please write {|a #articles}test for this case and {updating|update#verb-form} «the docs»",
	},

	{
		id: "agreement-1", habit: "subject-verb-agreement", terms: ["ci"],
		marked: "the test {fail|fails#subject-verb-agreement} on ci but «it passes» on my machine. can you check why?",
	},
	{
		id: "agreement-2", habit: "subject-verb-agreement",
		marked: "«the logs show» two errors and «the server restarts» every hour. check `src/server.ts` and tell me what «you find»",
	},
	{
		id: "agreement-3", habit: "subject-verb-agreement",
		marked: "each of the workers {have|has#subject-verb-agreement} its own queue, and they {doesn't|don't#subject-verb-agreement,verb-form} share memory. «that is» why «the second job waits»",
	},
	{
		id: "agreement-4", habit: "subject-verb-agreement",
		marked: "the list of files {are|is#subject-verb-agreement} too long, so «the panel scrolls» now. {does|do#subject-verb-agreement} the users need all of them?",
	},
	{
		id: "agreement-5", habit: "subject-verb-agreement", held: true, terms: ["merge", "pr"], unnatural: "support him to do that",
		marked: "my teammate {want|wants#subject-verb-agreement} to merge this pr today, please ⟨support him to do that⟩. «the checks are» green and «the branch has» no conflicts",
	},
	{
		id: "agreement-6", habit: "subject-verb-agreement", held: true,
		marked: "«the api returns» 200 but «the body is» empty. «these requests come» from `curl`, so «the browser cache is» not the reason",
	},

	{
		id: "tense-1", habit: "verb-tense", terms: ["merge", "pr"],
		marked: "yesterday i {merge|merged#verb-tense} the pr and now «the build is» broken. can you find what {change|changed|has changed#verb-tense,subject-verb-agreement,verb-form}?",
	},
	{
		id: "tense-2", habit: "verb-tense", terms: ["deploy"],
		marked: "«i fixed» the login bug yesterday, but «it came» back after the last deploy. «we have seen» this twice before",
	},
	{
		id: "tense-3", habit: "verb-tense", unnatural: "on our side",
		marked: "last week a client {tell|told#verb-tense} us about this crash. we {try|tried#verb-tense} to reproduce it but it {work|works|worked#verb-tense,subject-verb-agreement} fine ⟨on our side⟩",
	},
	{
		id: "tense-4", habit: "verb-tense",
		marked: "«the job runs» every night at 2 am. last night «it stopped» after ten minutes and «nobody noticed». «i will add» an alert tomorrow, see https://status.example.com/jobs/42",
	},
	{
		id: "tense-5", habit: "verb-tense", held: true, terms: ["push"],
		marked: "i {already push|already pushed|have already pushed|'ve already pushed#verb-tense,verb-form} the fix. «the review is» still open, and yesterday «my teammate asked» for one more test",
	},
	{
		id: "tense-6", habit: "verb-tense", held: true,
		marked: "«we moved» to bun two months ago and «the tests have been» faster since then. «do you see» any node code left?",
	},

	{
		id: "form-1", habit: "verb-form", terms: ["build", "config"],
		marked: "can you {to check|check#verb-form} why the build «is failing»? it should {works|work#verb-form} without {change|changing#verb-form} the config",
	},
	{
		id: "form-2", habit: "verb-form", terms: ["readme", "push", "lock"],
		marked: "«let me know» before «pushing» the branch. i «have updated» the readme and it «should be» fine now. «don't touch» the lock file",
	},
	{
		id: "form-3", habit: "verb-form",
		marked: "i want {add|to add#verb-form} a retry button. when the user {click|clicks#subject-verb-agreement,verb-form} it, the form «will send» the data again instead of {show|showing#verb-form} an error",
	},
	{
		id: "form-4", habit: "verb-form",
		marked: "the script «has finished» but it didn't {wrote|write#verb-form} the file. try «to run» it with `--verbose`, and {give|let#word-choice} me know the result",
	},
	{
		id: "form-5", habit: "verb-form", held: true, terms: ["regex"],
		marked: "please help me {understanding|understand|to understand#verb-form} this regex. i «have tried» «to read» it many times but i still can't {explained|explain#verb-form} it",
	},
	{
		id: "form-6", habit: "verb-form", held: true, terms: ["refactor", "cache", "flag"],
		marked: "«after merging» this refactor, we «can remove» the old flag. «did you test» it «without clearing» the cache?",
	},

	{
		id: "number-1", habit: "noun-number",
		marked: "there are three {bug|bugs#noun-number} in «this file». fix «two bugs» now and leave the last one for tomorrow",
	},
	{
		id: "number-2", habit: "noun-number",
		marked: "rename «all the files» in `docs/` and give me «more information» about «each file». «these changes» are for «two new teammates»",
	},
	{
		id: "number-3", habit: "noun-number",
		marked: "the docs have {many informations|a lot of information|lots of information|much information|plenty of information#noun-number,word-choice} but few {example|examples#noun-number}. add «two examples» for «every command»",
	},
	{
		id: "number-4", habit: "noun-number",
		marked: "every {settings|setting#noun-number} needs a default value. i found «five settings» without one, and one of the {test|tests#noun-number} fails with this:\n```\nerror: missing default\n    at load (config.ts:12)\n```\ncan you fix it?",
	},
	{
		id: "number-5", habit: "noun-number", held: true, terms: ["pr"],
		marked: "we need two {approval|approvals#noun-number} for «this pr», and i only have «one approval». can you ask both {reviewer|reviewers#noun-number}?",
	},
	{
		id: "number-6", habit: "noun-number", held: true,
		marked: "show «some feedback» after «each upload», and keep the last «ten uploads» in the list. «three retries» are enough",
	},

	{
		id: "prepositions-1", habit: "prepositions", terms: ["locale"],
		marked: "the result depends {of|on#prepositions} the user's locale. «look at» `src/date.ts`{,|;|.|, and#punctuation} it was written «in may»",
	},
	{
		id: "prepositions-2", habit: "prepositions",
		marked: "«wait for» the server to start, then run the tests «in parallel». the report is «at the top»⟨ of the page⟩",
	},
	{
		id: "prepositions-3", habit: "prepositions", terms: ["hook", "react"], unnatural: "explain me",
		marked: "please explain {me|to me#prepositions,word-choice,pronouns,sentence-structure} how this hook works, i am not familiar {to|with#prepositions} react. we can discuss {about |#prepositions,word-choice}it «on friday»",
	},
	{
		id: "prepositions-4", habit: "prepositions", terms: ["module", "readme"],
		marked: "i am «responsible for» this module, so please «reply to» me here. the setup steps are «in the readme»",
	},
	{
		id: "prepositions-5", habit: "prepositions", held: true, terms: ["docs"],
		marked: "the meeting is {in|on#prepositions} monday {on|at#prepositions} 9 am. can you prepare a summary «of the changes»? put it «in the docs folder»",
	},
	{
		id: "prepositions-6", habit: "prepositions", held: true, terms: ["migration", "schema"],
		marked: "i'm worried «about the migration». it relies «on the old schema», and we have to finish «before friday»",
	},

	{
		id: "order-1", habit: "word-order", terms: ["ci"],
		marked: "explain why {does this test fail|this test fails#word-order,subject-verb-agreement,verb-form} only on ci. and why {the panel is|is the panel#word-order} empty after a reload?",
	},
	{
		id: "order-2", habit: "word-order", terms: ["cache", "token"],
		marked: "«how does this» cache work? tell me «where the token is» stored and «if it changes»",
	},
	{
		id: "order-3", habit: "word-order", terms: ["header"],
		marked: "i don't know how {can i|i can#word-order} test this locally. use the {button blue|blue button#word-order} in the header, and «can you» check «how the form looks» on mobile?",
	},
	{
		id: "order-4", habit: "word-order", terms: ["flag", "repo"],
		marked: "«do we» still need this flag? check «where it is» used in the repo and tell me «what we can» remove",
	},
	{
		id: "order-5", habit: "word-order", held: true,
		marked: "show me what {did the script change|the script changed#word-order,verb-form,verb-tense}. also, how long {it should|should it#word-order} take?",
	},
	{
		id: "order-6", habit: "word-order", held: true, terms: ["router"],
		marked: "«why is the» first load so slow? i want to understand «how the router loads» a page and «when it sends» the data",
	},

	{
		id: "pronouns-1", habit: "pronouns", terms: ["parser"],
		marked: "«my teammate» and {me|i#pronouns} found a bug. can you help {we|us#pronouns} fix it? «he thinks» it is in «our parser»",
	},
	{
		id: "pronouns-2", habit: "pronouns", terms: ["logs"],
		marked: "«they asked» ⟨me⟩ for the logs. can you send «them» «our report» too? «we need» «their answer» today",
	},
	{
		id: "pronouns-3", habit: "pronouns", terms: ["logs"],
		marked: "the users lost {they|their#pronouns} settings after the update. tell {they|them#pronouns} «we are» sorry and ask for «their logs»",
	},
	{
		id: "pronouns-4", habit: "pronouns",
		marked: "«she sent» the file to {i|me#pronouns}. compare it with «my version» and tell «me» if {her|hers|her version|her file#pronouns} is newer",
	},
	{
		id: "pronouns-5", habit: "pronouns", held: true,
		marked: "between you and {i|me#pronouns}, this code is messy. {him|he#pronouns} wrote it last year and «we» never touched it",
	},
	{
		id: "pronouns-6", habit: "pronouns", held: true, terms: ["pr", "diff", "ship"],
		marked: "«i reviewed» «their pr» and left two comments on the diff. «she wants» «us» to ship it tomorrow, so remind «him»",
	},

	{
		id: "structure-1", habit: "sentence-structure",
		marked: "«the page is» slow because {|it #sentence-structure,pronouns}loads every image. {is|is it#sentence-structure,pronouns,word-order} possible to load them later?",
	},
	{
		id: "structure-2", habit: "sentence-structure", terms: ["build"],
		marked: "«there are» no tests for this file because «it is» generated. «the script runs» before each build",
	},
	{
		id: "structure-3", habit: "sentence-structure",
		marked: "this function {|is #sentence-structure,verb-form}too long. {have|there are|we have|it has#sentence-structure,word-choice} three callers and «they use» different arguments",
	},
	{
		id: "structure-4", habit: "sentence-structure", terms: ["css", "console"],
		marked: "after the update «the button is» not visible on mobile. «i think» «the css has» a bug, but «there are» no errors in the console",
	},
	{
		id: "structure-5", habit: "sentence-structure", held: true, terms: ["cache"],
		marked: "{|it #sentence-structure,pronouns}seems the cache {|is #sentence-structure,verb-form}empty after each restart. «the server starts» fine, so check the disk path",
	},
	{
		id: "structure-6", habit: "sentence-structure", held: true, terms: ["query"],
		marked: "«the query is» fast but «the page feels» slow. «there is» one big image on top",
	},
];

export const coachPrompts: readonly LabeledPrompt[] = marked.map(labeled);
