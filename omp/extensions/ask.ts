import {
	type AgentToolResult,
	type ExtensionAPI,
	type ExtensionContext,
	getKeybindings,
	logger,
	settings,
	type ToolDefinition,
} from "@oh-my-pi/pi-coding-agent";
import { AskTool, recoverAskHtml } from "@oh-my-pi/pi-coding-agent/tools/ask";
import type { HtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { ToolAbortError } from "@oh-my-pi/pi-coding-agent/tools/tool-errors";
import { cfgAskEnabled } from "@oh-my-pi/pi-coding-agent/tools/settings";
import type { ExtensionUIDialogOptions } from "@oh-my-pi/pi-coding-agent";
import { holdBlockedStatus } from "@oh-my-pi/pi-coding-agent/utils/run-status";
import { createRoot, effect, onCleanup } from "@oh-my-pi/pi-tui";
import { AskCard, type CardOutcome } from "./ask-card";
import { formQuestions, parseCardForm } from "./ask-form";
import askGuidance from "./ask-guidance.md" with { type: "text" };
import { holdNotePasteTarget } from "./ask-paste";
import { type AskDetails, askResult, renderAskResult } from "./ask-result";
import { takeOverAutomaticForms } from "./ask-takeover";
import { holdAskBtwFocus } from "./btw";
import { askCardView } from "./ask-view";

const FLOW_ASK_DIALOG = Symbol.for("vstack.flow-page.ask-dialog");
const FLOW_ASK_MOVE = Symbol.for("vstack.flow-page.ask-move");

interface FlowAskDialog {
	html: string;
	toolCallId: string;
	signal: AbortSignal;
}

function registerFlowDialog(ui: ExtensionContext["ui"], open: FlowAskDialog): (() => void) | undefined {
	const hook: unknown = Reflect.get(ui, FLOW_ASK_DIALOG);
	if (typeof hook !== "function") return;
	try {
		const dispose: unknown = hook.call(ui, open);
		if (typeof dispose === "function") return () => {
			try {
				dispose();
			} catch (error) {
				logger.warn("Ask card: Flow page hook failed to settle", { error: String(error) });
			}
		};
	} catch (error) {
		logger.warn("Ask card: Flow page hook failed to open", { error: String(error) });
	}
}

function followQuestion(ui: ExtensionContext["ui"], toolCallId: string, card: AskCard): void {
	const report: unknown = Reflect.get(ui, FLOW_ASK_MOVE);
	if (typeof report !== "function") return;
	let previous: string | undefined;
	let sequence = 0;
	effect(() => {
		const active = card.active();
		if (active === "submit") return;
		const question = card.field(active).name;
		if (!question || question === previous) return;
		previous = question;
		try {
			report.call(ui, { toolCallId, question, sequence: ++sequence });
		} catch (error) {
			logger.warn("Ask card: Flow page move failed", { error: String(error) });
		}
	});
}

function nativeAsk(ctx: ExtensionContext): AskTool {
	const plan = ctx.sessionModes?.getState().plan;
	return new AskTool({
		cwd: ctx.cwd,
		hasUI: ctx.hasUI,
		settings,
		getSessionFile: () => ctx.sessionManager.getSessionFile?.() ?? null,
		getSessionSpawns: () => null,
		getPlanModeState: () => plan?.status === "active"
			? { enabled: true, planFilePath: plan.planFilePath ?? "" }
			: undefined,
	});
}

async function showAsk(ctx: ExtensionContext, form: HtmlForm, dialog: ExtensionUIDialogOptions | undefined, flowDialog?: FlowAskDialog): Promise<CardOutcome> {
	const first = form.fields.find(field => field.name);
	const question = first && (formQuestions(form).get(first) ?? first.name);
	let card: AskCard | undefined;
	let disposeView: (() => void) | undefined;
	let releaseBtwFocus: (() => void) | undefined;
	let releaseStatus: (() => void) | undefined;
	let disposeFlow: (() => void) | undefined;
	const customOptions = { signal: dialog?.signal ?? flowDialog?.signal, timeout: dialog?.timeout };
	try {
		return await ctx.ui.custom<CardOutcome>((ui, _theme, keybindings, done) => {
			const terminalRows = () => ui.size().rows;
			const bindings = keybindings ?? getKeybindings();
			const model = card = new AskCard(form, { ctx, keybindings: bindings, terminalRows, timeout: dialog?.timeout, done });
			const view = createRoot(dispose => {
				disposeView = dispose;
				const node = askCardView(model, ctx.cwd, terminalRows, bindings);
				effect(() => {
					const target = model.pasteTarget(node);
					if (target) onCleanup(holdNotePasteTarget(target));
				});
				if (flowDialog) {
					disposeFlow = registerFlowDialog(ctx.ui, flowDialog);
					if (first) followQuestion(ctx.ui, flowDialog.toolCallId, model);
				}
				return node;
			});
			releaseBtwFocus = holdAskBtwFocus(ctx);
			releaseStatus = holdBlockedStatus({ state: "blocked", kind: "question", msg: question });
			return view;
		}, customOptions);
	} finally {
		try {
			card?.dispose();
			disposeView?.();
		} finally {
			try {
				disposeFlow?.();
				releaseBtwFocus?.();
			} finally {
				releaseStatus?.();
			}
		}
	}
}

async function executeCard(
	native: AskTool, ctx: ExtensionContext, toolCallId: string, params: { html: string }, signal: AbortSignal | undefined,
): Promise<AgentToolResult<AskDetails>> {
	const lifecycleSignal = signal ?? new AbortController().signal;
	let answered: { form: HtmlForm; outcome: Exclude<CardOutcome, { kind: "cancelled" }> } | undefined;
	// The native ask waits for every earlier call of its batch through `toolCall`, so concurrent asks never share the dialog.
	const result = await native.execute(toolCallId, params, signal, undefined, {
		...ctx,
		toolCall: ctx.toolContext?.toolCall,
		ui: {
			...ctx.ui,
			formDialog: async (html: string, dialog?: ExtensionUIDialogOptions) => {
				const form = parseCardForm(html);
				if (!form) return ctx.ui.formDialog?.(html, dialog);
				const outcome = await showAsk(ctx, form, dialog, { html, toolCallId, signal: lifecycleSignal });
				if (outcome.kind === "cancelled") return undefined;
				answered = { form, outcome };
				return { data: outcome.data, timedOut: outcome.kind === "expired" };
			},
		},
	} as Parameters<AskTool["execute"]>[4]);
	return answered ? askResult(answered.form, answered.outcome) : result;
}

export default function ask(pi: ExtensionAPI): void {
	const type = pi.arktype;
	const parameters = type({ html: type("string").describe("one HTML <form>") });
	const tool: ToolDefinition<typeof parameters, AskDetails> = {
		name: "ask",
		label: "Ask",
		parameters,
		approval: "read",
		strict: true,
		description: `${new AskTool({ cwd: "", hasUI: true, getSessionFile: () => null, getSessionSpawns: () => null, settings }).description.trimEnd()}

Notes and the General note preserve line breaks. Attached images follow numbered markers. Automatic timeout values are not user consent.`,
		renderCall: () => undefined,
		renderResult: (result, options, _theme, args) => renderAskResult(result, options, args),
		async execute(toolCallId, params, signal, onUpdate, ctx) {
			if (ctx.mode !== "tui" || !ctx.hasUI) {
				if (!ctx.invokeTool) throw new ToolAbortError("Native ask tool unavailable for delegation");
				return ctx.invokeTool<AskDetails>(params, { signal, onUpdate });
			}
			if (!cfgAskEnabled.get(settings)) throw new ToolAbortError("Ask is disabled in omp's tool settings");
			const html = recoverAskHtml(params);
			return executeCard(nativeAsk(ctx), ctx, toolCallId, html === undefined ? params : { html }, signal);
		},
	};
	// The model ignores this instruction in the tool description, so it goes in the system prompt.
	pi.on("before_agent_start", (event, ctx) => {
		if (ctx.mode !== "tui" || !ctx.hasUI || !pi.getActiveTools().includes("ask")) return;
		return { systemPrompt: [...event.systemPrompt, askGuidance.trimEnd()] };
	});
	let stopTakeover: (() => void) | undefined;
	pi.on("session_shutdown", () => stopTakeover?.());
	pi.on("session_start", (_event, ctx) => {
		if (ctx.mode !== "tui" || !ctx.hasUI) return;
		// After omp's `/reload`, the registry still holds this card from the previous load, with no path.
		// It was registered only because native `ask` was on.
		if (!pi.getAllTools().some(({ name, sourceInfo }) =>
			name === "ask" && (sourceInfo.source === "builtin" || sourceInfo.path === "<extension:ask>"))) return;
		pi.registerTool(Object.assign(tool, { lenientArgValidation: true, mergeCallAndResult: true }));
		// This context outlives a `/move` or `/wt`, and `ctx.cwd` keeps the folder it was made in.
		const live: ExtensionContext = Object.create(ctx, { cwd: { get: () => ctx.sessionManager.getCwd() } });
		// omp 19.9.0 sends no event when `/extensions` suspends this extension, but lists its own `ask` again.
		const cardRegistered = () => pi.getAllTools().some(info => info.name === "ask" && info.parameters === parameters);
		stopTakeover = takeOverAutomaticForms(live, cardRegistered, (form, dialog) => showAsk(live, form, dialog));
	});
}