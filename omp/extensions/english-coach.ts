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
import { type CoachMemory, type CoachQuestionOutcome, isCoachMemoryBusy, openCoachMemory, peekGeneration, type RecordedCheck } from "./coach-memory";
import { coachRule, coachRuleIds, isScoredRule } from "./coach-rules";
import { prepareCoachPrompt, type PreparedCoachPrompt, technicalTerms } from "./english-coach-prompt";
import { type CoachReply, plainText, readCoachReply } from "./english-coach-reply";
import { forwardCoachInput, observeCoachInput } from "./english-coach-input";
import { keptSlips, suggestedPhrase } from "./english-coach-keep";
import { dialogWaits, panelInterrupt, trackHostDialogs } from "./panel-layout";

const WIDGET_KEY = "omp-tools.english-coach";
const STORE_WAIT_MS = 2000;
const STORE_RETRY_MS = 50;
const ANSWER_SECONDS = 10;

const REPLY_TOKENS_PER_PROMPT_TOKEN = 6;
const REPLY_TOKENS = 200;

type AskedQuestion = Omit<NonNullable<RecordedCheck["question"]>, "slips"> & { slips: readonly { fix: CoachFix; id: number }[] };

interface OpenQuestion {
	write(): Promise<void>;
	reveal(outcome: CoachQuestionOutcome): void;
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
	/** SQLite's own wait for a lock would hold the thread, and with it the user's typing. */
	const readStore = <T>(read: () => T): StoreResult<T> => {
		try {
			return { kind: "done", value: read() };
		} catch (error) {
			if (isCoachMemoryBusy(error)) return { kind: "busy" };
			memory?.close();
			memory = undefined;
			return { kind: "unavailable" };
		}
	};
	const useStore = <T>(work: (memory: CoachMemory) => T) => readStore(() => work(memory ??= openCoachMemory({ busyTimeout: 0 })));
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
	const withoutFixes = (state: CoachCorrectionState, fixes: readonly CoachFix[]): CoachCorrectionState => ({
		...state,
		correction: fixes.reduce(withoutFix, state.correction),
		suggestion: state.suggestion && { ...state.suggestion, correction: fixes.reduce(withoutFix, state.suggestion.correction) },
	});
	const ask = (ctx: ExtensionContext, { id, rule, hint, slips }: AskedQuestion, generation: string, correction: CoachCorrectionState) => {
		const seconds = signal(ANSWER_SECONDS);
		const fixes = () => slips.map(slip => slip.fix);
		const asking = (): Extract<CoachPanelState, { kind: "question" }> => {
			const asked = coachQuestion(correction.correction, fixes());
			return {
				kind: "question",
				question: hint ? asked : { ...asked, hint: undefined },
				seconds: () => seconds(),
				opener: pi.getShortcutConflict(FIX_KEY) ? FIX_COMMAND : FIX_KEY,
			};
		};
		let field: AbortController | undefined;
		show(ctx, asking());
		/** Takes over a reset or a mark from another pane. False when the question ended with it. */
		const refresh = (): boolean => {
			const { record } = correction;
			const now = useStore(memory => ({
				reset: memory.beginCheck() !== generation,
				gone: correction.correction.fixes.filter(fix => record.kind === "recorded" && record.ids.has(fix) && memory.isNotMistake(record.ids.get(fix)!)),
			}));
			if (now.kind !== "done") return true;
			const { reset, gone } = now.value;
			if (reset) clear(ctx);
			if (reset || gone.length === 0) return !reset;
			correction = withoutFixes(correction, gone);
			slips = slips.filter(slip => !gone.includes(slip.fix));
			if (slips.length > 0) {
				if (!field) show(ctx, asking());
				return true;
			}
			stop();
			if (correction.correction.fixes.length > 0) show(ctx, correction);
			else hide(ctx);
			return false;
		};
		const timer = ctx.setInterval(() => {
			if (!refresh() || field) return;
			if (seconds.peek() > 1) seconds.set(seconds.peek() - 1);
			else reveal("ignored");
		}, 1000);
		const stop = () => {
			ctx.clearTimer(timer);
			question = undefined;
			field?.abort();
		};
		const end = <T>(save: (memory: CoachMemory) => T | false, answer: (saved?: T) => CoachAnswer) => {
			const saved = useStore(save);
			if (saved.kind === "done" && saved.value === false) return clear(ctx);
			if (saved.kind === "busy") void retryStore(save);
			stop();
			show(ctx, { ...correction, answer: answer(saved.kind === "done" && saved.value !== false ? saved.value : undefined) });
		};
		const reveal = (outcome: CoachQuestionOutcome) => {
			if (refresh()) end(memory => memory.recordOutcome(id, outcome, generation), () => ({ kind: "revealed", slips: fixes() }));
		};
		const write = async () => {
			if (field) return;
			if (dialogWaits(ctx, dialogOpen)) return ctx.ui.notify("English coach: Answer the open dialog first, then write the fix.", "info");
			if (!refresh()) return;
			const own = field = new AbortController();
			hide(ctx);
			let result: CoachFieldResult;
			try {
				result = await writeCoachFix(ctx, asking().question.sentence, own.signal);
			} catch (error) {
				if (own.signal.aborted) return;
				warn(ctx, `English coach: The fix field did not open: ${error instanceof Error ? error.message : String(error)}`);
				result = { kind: "back" };
			}
			if (own.signal.aborted) return;
			field = undefined;
			if (result.kind === "back") return show(ctx, asking());
			if (result.kind === "answer") return reveal("shown");
			if (!refresh()) return;
			const results = checkCoachAnswer(correction.correction, fixes(), result.text);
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
		const state = panel.peek();
		if (state.kind !== "correction") return;
		const rest = withoutFixes(state, [fix]);
		const answer = state.answer?.kind === "checked" && state.answer.score && marked.value
			? { ...state.answer, score: { ...state.answer.score, week: marked.value } }
			: state.answer;
		if (rest.correction.fixes.length > 0) panel.set({ ...rest, answer, open: undefined });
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
		// Another pane can reset the store at any await below, and a prompt from before a reset must not be written after it.
		const submitted = readStore(() => memory ? memory.beginCheck() : peekGeneration());
		const created = submitted.kind === "done" && submitted.value === undefined
			? Bun.sleep(0).then(() => signal.aborted ? undefined : useStore(memory => memory.beginCheck()))
			: undefined;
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
		await Bun.sleep(0);
		if (signal.aborted) return;
		const current = useStore(memory => memory.currentHabit());
		const habit = current.kind === "done" && isScoredRule(current.value) ? current.value : undefined;
		const from = await created ?? submitted;
		const generation = current.kind === "done" && from.kind === "done" ? from.value : undefined;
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
		if (generation !== undefined) {
			const check = {
				id: crypto.randomUUID(),
				generation,
				at,
				...(reply.kind === "correction" ? keptSlips(reply.correction, placed, input) : { fixes: [] }),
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
			if (saved.kind === "busy") void retryStore(memory => memory.recordCheck({ ...check, skipQuestion: true }));
		}
		if (reply.kind === "correction" && reply.correction.lines.some(line => line.some(part => part.change !== undefined))) {
			const { correction, suggestion } = reply;
			const answer: CoachCorrectionState = {
				kind: "correction", correction, record,
				suggestion: record.kind === "recorded" && suggestion ? { ...suggestion, toKeep: suggestedPhrase(suggestion, placed, input), kept: false } : undefined,
			};
			if (asked && generation !== undefined) ask(ctx, asked, generation, answer);
			else show(ctx, answer);
		}
	};

	const observe: Parameters<typeof observeCoachInput>[1] = (event, ctx) => {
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
