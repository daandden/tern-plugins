import { completeSimple } from "@oh-my-pi/pi-ai";
import { Tokenizer } from "@oh-my-pi/pi-agent-core";
import { AgentRegistry, AgentSession, discoverSlashCommands, type ExtensionAPI, type ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { resolveConfiguredModelPatterns } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { getPluginSettings } from "@oh-my-pi/pi-coding-agent/extensibility/plugins/loader";
import { type Signal, signal } from "@oh-my-pi/pi-tui";
import instructions from "./english-coach.md" with { type: "text" };
import { checkCoachAnswer } from "./english-coach-answer";
import { type CoachFix, coachQuestion, placedFixes, saysPhrase, withoutFix } from "./english-coach-diff";
import { type CoachFieldResult, writeCoachFix } from "./english-coach-field";
import { type CoachAnswer, type CoachCorrectionState, type CoachPanelAction, type CoachPanelState, type CoachRecord, englishCoachPanel, FIX_COMMAND, FIX_KEY, KEEP_COMMAND } from "./english-coach-panel";
import { registerCoachDashboard } from "./coach-dashboard";
import { type CoachMemory, type CoachQuestionOutcome, isCoachMemoryBusy, openCoachMemory, type RecordedCheck } from "./coach-memory";
import { coachRule, coachRuleIds, isScoredRule } from "./coach-rules";
import { prepareCoachPrompt, type PreparedCoachPrompt, technicalTerms } from "./english-coach-prompt";
import { type CoachReply, plainText, readCoachReply } from "./english-coach-reply";
import { forwardCoachInput, observeCoachInput } from "./english-coach-input";
import { keptSentences, suggestedPhrase } from "./english-coach-keep";
import { dialogWaits, panelInterrupt, trackHostDialogs } from "./panel-layout";

const WIDGET_KEY = "omp-tools.english-coach";
/** How long store work is tried again while another pane has the store locked, and how often. */
const STORE_WAIT_MS = 2000;
const STORE_RETRY_MS = 50;
/** How long a question waits before its answer shows. */
const ANSWER_SECONDS = 10;

/**
 * The size of a reply at most. Each slip takes about 60 tokens for its fix, its reason and its hint, on top of the
 * rewrite. This leaves room for a slip in every 15 tokens of the longest prompt, and for the two lists.
 */
const REPLY_TOKENS_PER_PROMPT_TOKEN = 6;
const REPLY_TOKENS = 200;

/** What Coach memory decided to ask about a checked prompt, with the fix behind each slip. */
type AskedQuestion = Omit<NonNullable<RecordedCheck["question"]>, "slips"> & { slips: readonly { fix: CoachFix; id: number }[] };

/** The question the panel asks, until its answer shows. */
interface OpenQuestion {
	/** Opens the fix field in the composer's place, in the panel's stead. */
	write(): Promise<void>;
	/** Shows the answer without a try. */
	reveal(outcome: CoachQuestionOutcome): void;
	/** Ends the question and closes its fix field. */
	stop(): void;
}

type StoreResult<T> = { kind: "done"; value: T } | { kind: "busy" } | { kind: "unavailable" };

export default function englishCoach(pi: ExtensionAPI) {
	const fix = (ctx: ExtensionContext) => {
		if (question) void question.write();
		else ctx.ui.notify("English coach: No question waits for a fix.", "info");
	};
	const keepShown = (ctx: ExtensionContext) => {
		const state = shown?.peek();
		if (shown && state?.kind === "correction" && state.suggestion) void keep(ctx, shown);
		else ctx.ui.notify("English coach: The panel shows no phrase to keep.", "info");
	};
	registerCoachDashboard(pi, { fix, keep: keepShown }, () => language);
	pi.registerShortcut(FIX_KEY, { description: "Write the fix for the English coach's question", handler: fix });
	let memory: CoachMemory | undefined;
	let ended = new AbortController();
	/** Runs store work once. SQLite's own wait for a lock would hold the thread, and with it the user's typing. */
	const useStore = <T>(work: (memory: CoachMemory) => T): StoreResult<T> => {
		try {
			memory ??= openCoachMemory({ busyTimeout: 0 });
			return { kind: "done", value: work(memory) };
		} catch (error) {
			if (isCoachMemoryBusy(error)) return { kind: "busy" };
			memory?.close();
			memory = undefined;
			return { kind: "unavailable" };
		}
	};
	/** Tries store work again between other events until the lock is gone. */
	const retryStore = async <T>(work: (memory: CoachMemory) => T): Promise<StoreResult<T>> => {
		const { signal } = ended;
		const end = performance.now() + STORE_WAIT_MS;
		while (true) {
			await Bun.sleep(STORE_RETRY_MS);
			if (signal.aborted) return { kind: "unavailable" };
			const result = useStore(work);
			if (result.kind !== "busy" || performance.now() > end) return result;
		}
	};
	let enabled = true;
	let disabled = false;
	let maxTokens = 300;
	let language = "Vietnamese";
	let pending: AbortController | undefined;
	let promptCommandNames: ReadonlySet<string> = new Set();
	let stopForwarding: (() => void) | undefined;
	let stopKeys: (() => void) | undefined;
	const configure = async (_event: unknown, ctx: ExtensionContext) => {
		clear(ctx);
		stopForwarding?.();
		stopForwarding = observeCoachInput(ctx, observe);
		// omp 19.4.10 drops every extension's terminal input listener when the session moves to another conversation (new, resume, switch); branches and forks keep them.
		stopKeys?.();
		stopKeys = ctx.mode === "tui" && ctx.hasUI && ctx.agent.kind === "main"
			? ctx.ui.onTerminalInput(data => closeOnInterrupt(ctx, data))
			: undefined;
		promptCommandNames = new Set();
		const settings = await getPluginSettings("omp-tools", ctx.cwd);
		enabled = settings.englishCoach !== false;
		disabled = false;
		const limit = settings.englishCoachMaxTokens === undefined ? 300 : settings.englishCoachMaxTokens;
		const named = settings.englishCoachLanguage === undefined ? "Vietnamese" : settings.englishCoachLanguage;
		const problem = typeof limit !== "number" || !Number.isFinite(limit) || limit <= 0
			? "englishCoachMaxTokens must be a positive number"
			: typeof named !== "string" || !named.trim()
				? "englishCoachLanguage must name a language"
				: undefined;
		if (problem) {
			disabled = true;
			if (enabled && ctx.mode === "tui" && ctx.hasUI && ctx.agent.kind === "main") {
				warn(ctx, `${problem}. Coaching is off for this session.`);
			}
			return;
		}
		maxTokens = limit as number;
		language = (named as string).trim();
		if (enabled && ctx.mode === "tui" && ctx.hasUI && ctx.agent.kind === "main") {
			try {
				// omp 19.4.0 marks discovered prompt files with _source; bundled templates have none.
				const commands = await discoverSlashCommands({ cwd: ctx.cwd });
				promptCommandNames = new Set(commands.filter(command => command._source !== undefined).map(command => command.name));
			} catch (error) {
				disabled = true;
				reportFailure(ctx, error);
			}
		}
	};
	pi.on("session_start", configure);
	pi.on("session_switch", configure);
	const dialogOpen = trackHostDialogs(pi);
	let shown: Signal<CoachPanelState> | undefined;
	let question: OpenQuestion | undefined;
	const warn = (ctx: ExtensionContext, text: string) => ctx.ui.notify(plainText(text), "warning");
	const show = (ctx: ExtensionContext, state: CoachPanelState) => {
		const panel = signal(state);
		ctx.ui.setWidget(WIDGET_KEY, ui => englishCoachPanel(ui, () => panel(), action => act(ctx, panel, action)), { placement: "aboveEditor" });
		shown = panel;
	};
	const hide = (ctx: ExtensionContext) => {
		if (!shown) return;
		ctx.ui.setWidget(WIDGET_KEY, undefined);
		shown = undefined;
	};
	const ask = (ctx: ExtensionContext, { id, rule, hint, slips }: AskedQuestion, generation: string, correction: CoachCorrectionState) => {
		const fixes = slips.map(slip => slip.fix);
		const seconds = signal(ANSWER_SECONDS);
		const asked = coachQuestion(correction.correction, fixes);
		const asking: CoachPanelState = {
			kind: "question",
			question: hint ? asked : { ...asked, hint: undefined },
			seconds: () => seconds(),
			opener: pi.getShortcutConflict(FIX_KEY) ? FIX_COMMAND : FIX_KEY,
		};
		/** Closes the fix field while it is open. */
		let field: AbortController | undefined;
		show(ctx, asking);
		const timer = ctx.setInterval(() => {
			// No event says that another pane reset the store.
			const now = useStore(memory => memory.beginCheck());
			if (now.kind === "done" && now.value !== generation) return clear(ctx);
			if (field) return;
			if (seconds.peek() > 1) seconds.set(seconds.peek() - 1);
			else reveal("ignored");
		}, 1000);
		const stop = () => {
			ctx.clearTimer(timer);
			question = undefined;
			field?.abort();
		};
		/** Saves how the question ended, and shows its answer with what `save` returned: false after a reset. */
		const end = <T>(save: (memory: CoachMemory) => T | false, answer: (saved?: T) => CoachAnswer) => {
			const saved = useStore(save);
			// Only a reset deletes a question that waits.
			if (saved.kind === "done" && saved.value === false) return clear(ctx);
			if (saved.kind === "busy") void retryStore(save);
			stop();
			show(ctx, { ...correction, answer: answer(saved.kind === "done" && saved.value !== false ? saved.value : undefined) });
		};
		const reveal = (outcome: CoachQuestionOutcome) =>
			end(memory => memory.recordOutcome(id, outcome, generation), () => ({ kind: "revealed", slips: fixes }));
		const write = async () => {
			if (field) return;
			if (dialogWaits(ctx, dialogOpen)) return ctx.ui.notify("English coach: Answer the open dialog first, then write the fix.", "info");
			const own = field = new AbortController();
			hide(ctx);
			let result: CoachFieldResult;
			try {
				result = await writeCoachFix(ctx, asking.question.sentence, own.signal);
			} catch (error) {
				if (own.signal.aborted) return;
				warn(ctx, `English coach: The fix field did not open: ${error instanceof Error ? error.message : String(error)}`);
				result = { kind: "back" };
			}
			// Something else ended the question as the field closed.
			if (own.signal.aborted) return;
			field = undefined;
			if (result.kind === "back") return show(ctx, asking);
			if (result.kind === "answer") return reveal("shown");
			const results = checkCoachAnswer(correction.correction, fixes, result.text);
			const outcomes = slips.map((slip, index) => ({ fix: slip.id, outcome: results[index]!.kind }));
			end(
				memory => memory.recordAnswer(id, outcomes, generation) && { rule, week: memory.thisWeek(rule) },
				score => ({ kind: "checked", results, score }),
			);
		};
		question = { write, reveal, stop };
	};
	const act = (ctx: ExtensionContext, panel: Signal<CoachPanelState>, action: CoachPanelAction) => {
		switch (action.kind) {
			case "close": return clear(ctx);
			case "answer": return question?.reveal("shown");
			case "fix": return void question?.write();
			case "keep": return void keep(ctx, panel);
			case "toggle": {
				const state = panel.peek();
				if (state.kind === "correction") panel.set({ ...state, open: state.open === action.change ? undefined : action.change });
				return;
			}
			case "reject": return void reject(ctx, panel, action.fix);
		}
	};
	const keep = async (ctx: ExtensionContext, panel: Signal<CoachPanelState>) => {
		const before = panel.peek();
		if (before.kind !== "correction" || before.record.kind !== "recorded" || !before.suggestion || before.suggestion.kept) return;
		const { record: { check, generation }, suggestion: { toKeep } } = before;
		const save = (memory: CoachMemory) => memory.keepPhrase(check, toKeep, generation);
		let saved = useStore(save);
		if (saved.kind === "busy") saved = await retryStore(save);
		if (saved.kind !== "done" || !saved.value) {
			if (shown === panel) warn(ctx, `English coach: Coach memory ${saved.kind === "done" ? "was reset" : `is ${saved.kind}`}, so this phrase is not kept.`);
			return;
		}
		const state = panel.peek();
		if (state.kind === "correction" && state.suggestion) panel.set({ ...state, suggestion: { ...state.suggestion, kept: true } });
	};
	const reject = async (ctx: ExtensionContext, panel: Signal<CoachPanelState>, fix: CoachFix) => {
		const before = panel.peek();
		if (before.kind !== "correction" || before.record.kind !== "recorded") return;
		const { record } = before;
		const id = record.ids.get(fix);
		if (id === undefined) return;
		const scored = before.answer?.kind === "checked" ? before.answer.score?.rule : undefined;
		const mark = (memory: CoachMemory) => {
			memory.markNotMistake(id, record.generation);
			return scored && memory.thisWeek(scored);
		};
		let marked = useStore(mark);
		if (marked.kind === "busy") marked = await retryStore(mark);
		if (marked.kind !== "done") {
			if (shown === panel) warn(ctx, `English coach: Coach memory is ${marked.kind}, so this fix is still counted.`);
			return;
		}
		// A mark that changed nothing means another pane marked the fix or reset the store, so no count holds it either.
		const state = panel.peek();
		if (state.kind !== "correction") return;
		const correction = withoutFix(state.correction, fix);
		const answer = state.answer?.kind === "checked" && state.answer.score && marked.value
			? { ...state.answer, score: { ...state.answer.score, week: marked.value } }
			: state.answer;
		const suggestion = state.suggestion && { ...state.suggestion, correction: withoutFix(state.suggestion.correction, fix) };
		if (correction.fixes.length > 0) panel.set({ ...state, correction, answer, suggestion, open: undefined });
		else if (shown === panel) clear(ctx);
	};
	const closeOnInterrupt = (ctx: ExtensionContext, data: string) => {
		if (!shown || !panelInterrupt(ctx, dialogOpen, data)) return undefined;
		clear(ctx);
		return { consume: true };
	};
	const reportFailure = (ctx: ExtensionContext, error: unknown) => {
		warn(ctx, `English coach: Check failed: ${error instanceof Error ? error.message : String(error)}`);
	};
	const clear = (ctx: ExtensionContext) => {
		pending?.abort();
		pending = undefined;
		question?.stop();
		hide(ctx);
	};
	const end = (_event: unknown, ctx: ExtensionContext) => clear(ctx);
	pi.on("session_before_switch", end);
	pi.on("session_before_branch", end);
	pi.on("session_tree", end);
	pi.on("session_shutdown", (event, ctx) => {
		stopForwarding?.();
		stopForwarding = undefined;
		stopKeys?.();
		stopKeys = undefined;
		end(event, ctx);
		ended.abort();
		ended = new AbortController();
		memory?.close();
		memory = undefined;
	});

	const check = async (ctx: ExtensionContext, input: PreparedCoachPrompt, signal: AbortSignal) => {
		if (!/[\p{L}\p{N}]/u.test(input.englishText)) return;
		const at = Date.now();
		const session = AgentRegistry.global().get(ctx.agent.id)?.session;
		if (!(session instanceof AgentSession)) return;
		const ledger = session.sessionManager;
		const owner = { sessionId: ledger.getSessionId(), parentId: ledger.getLeafId() };
		let model = ctx.models.resolve("@smol");
		const patterns = resolveConfiguredModelPatterns("@smol", session.settings);
		if (!model) {
			const providers = patterns.flatMap(pattern => pattern.includes("/") ? [pattern.slice(0, pattern.indexOf("/"))] : []);
			await ctx.modelRegistry.refreshDiscoverableProviders(providers, "online").catch(() => undefined);
			if (signal.aborted) return;
			model = ctx.models.resolve("@smol");
			if (!model) {
				disabled = true;
				warn(ctx, `@smol has no model (${patterns.join(", ")}). Coaching is off for this session.`);
				return;
			}
		}
		if (!new Tokenizer(model).checkTokenBudget(input.englishText, maxTokens).fits) return;
		const apiKey = await ctx.modelRegistry.getApiKey(model, owner.sessionId, { signal });
		if (signal.aborted) return;
		if (!apiKey) {
			disabled = true;
			warn(ctx, `@smol has no credential (${model.provider}/${model.id}). Coaching is off for this session.`);
			return;
		}
		// A new task, so the prompt is dispatched before the store is touched. The generation is the one from
		// before the reply, or a reset in between would not hold: a store that is busy now leaves the prompt uncounted.
		await Bun.sleep(0);
		if (signal.aborted) return;
		const begun = useStore(memory => ({ generation: memory.beginCheck(), habit: memory.currentHabit() }));
		const current = begun.kind === "done" ? begun.value.habit : undefined;
		const habit = isScoredRule(current) ? current : undefined;
		const result = await completeSimple(model, {
			systemPrompt: [instructions
				.replaceAll("{{language}}", language)
				.replace("{{terms}}", technicalTerms.map(term => `\`${term}\``).join(", "))
				.replace("{{rules}}", coachRuleIds.join(", "))
				.replace("{{habit}}", habit ? `\`${habit}\`. A right use of it is ${coachRule(habit).rightUse}` : "none")],
			messages: [{ role: "user", content: input.text, timestamp: Date.now() }],
		}, { apiKey, maxTokens: REPLY_TOKENS_PER_PROMPT_TOKEN * maxTokens + REPLY_TOKENS, disableReasoning: true, signal });
		if (AgentRegistry.global().get(ctx.agent.id)?.session === session) {
			const { api, provider, model, usage, stopReason, errorMessage } = result;
			ledger.appendModelUsage({ purpose: "english-coach", api, provider, model, usage, stopReason, errorMessage }, owner);
		}
		if (
			signal.aborted || AgentRegistry.global().get(ctx.agent.id)?.session !== session ||
			ledger.getSessionId() !== owner.sessionId
		) return;
		if (result.stopReason === "error" || result.stopReason === "aborted") {
			throw new Error(result.errorMessage || "model call failed");
		}
		const text = result.content.filter(part => part.type === "text").map(part => part.text).join("").trim();
		let reply: CoachReply;
		try {
			reply = readCoachReply(text, input, habit);
		} catch (error) {
			throw result.stopReason === "length" ? new Error("reply exceeded its token limit") : error;
		}
		if (reply.kind === "not-english") return;
		const placed = reply.kind === "correction" ? placedFixes(reply.correction) : [];
		let record: CoachRecord = { kind: "unrecorded" };
		let asked: AskedQuestion | undefined;
		if (begun.kind === "done") {
			const { generation } = begun.value;
			const check = {
				id: crypto.randomUUID(),
				generation,
				at,
				fixes: placed.map(({ fix, sentence }) => ({ rule: fix.rule, example: fix.place?.example, sentence })),
				sentences: reply.kind === "correction" ? keptSentences(reply.correction, placed, input) : [],
				score: habit && reply.rightUses !== undefined
					? { rule: habit, rightUses: reply.rightUses, model: model.id }
					: undefined,
				says: (phrase: string) => saysPhrase(input, phrase),
			};
			const saved = useStore(memory => memory.recordCheck(check));
			if (saved.kind === "done" && saved.value) {
				const { ids, kept, question } = saved.value;
				record = { kind: "recorded", check: check.id, generation, ids: new Map(placed.map(({ fix }, index) => [fix, ids[index]!])), kept: new Set(kept) };
				asked = question && { ...question, slips: question.slips.map(index => ({ fix: placed[index]!.fix, id: ids[index]! })) };
			}
			// The panel does not wait for the lock. It shows the plain correction, and the prompt is counted later.
			if (saved.kind === "busy") void retryStore(memory => memory.recordCheck({ ...check, late: true }));
		}
		if (reply.kind === "correction" && reply.correction.lines.some(line => line.some(part => part.change !== undefined))) {
			const { correction, suggestion } = reply;
			const answer: CoachCorrectionState = {
				kind: "correction", correction, record,
				suggestion: record.kind === "recorded" && suggestion ? { ...suggestion, toKeep: suggestedPhrase(suggestion, placed, input), kept: false } : undefined,
			};
			if (asked && begun.kind === "done") ask(ctx, asked, begun.value.generation, answer);
			else show(ctx, answer);
		}
	};

	const observe: Parameters<typeof observeCoachInput>[1] = (event, ctx) => {
		// The panel they act on stays open.
		if ([FIX_COMMAND, KEEP_COMMAND].includes(event.text.trim())) return undefined;
		try {
			if (event.source !== "interactive" || ctx.mode !== "tui" || !ctx.hasUI || ctx.agent.kind !== "main") return undefined;
			if (!enabled || disabled) {
				clear(ctx);
				return undefined;
			}
			const input = prepareCoachPrompt(event.text, promptCommandNames);
			if (!input) {
				clear(ctx);
				return undefined;
			}
			clear(ctx);
			const abort = new AbortController();
			pending = abort;
			void check(ctx, input, abort.signal).catch(error => {
				if (!abort.signal.aborted) reportFailure(ctx, error);
			}).finally(() => {
				if (pending === abort) pending = undefined;
			});
		} catch (error) {
			reportFailure(ctx, error);
		}
		return undefined;
	};
	pi.on("input", forwardCoachInput);
}
