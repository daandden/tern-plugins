import type { ImageContent, TextContent } from "@oh-my-pi/pi-ai";
import { type ExtensionAPI, type ExtensionContext, type ExtensionUIDialogOptions, logger, settings } from "@oh-my-pi/pi-coding-agent";
import { cfgAskNotify } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { formatYieldAskAnswer } from "@oh-my-pi/pi-coding-agent/session/yield-to-ask";
import { type HtmlForm, parseHtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { formAnswers } from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import { notifyTerminal } from "@oh-my-pi/pi-tui/driver/session";
import type { CardOutcome } from "./ask-card";
import { parseCardForm } from "./ask-form";
import { formResult } from "./ask-takeover";

export const KEPT_FORM = "The form is ready and opens when your reply ends. The user has not seen it yet. Now write that reply: everything they need to decide, as normal chat Markdown. Leave the questions and options to the form. Their answers come as the next user message.";

/**
 * The form of an `ask` with `after_reply`. A long answer belongs in the chat, but Claude shortens text written before
 * a tool call, and Tern folds tool rows. So the agent gives the form first, then ends its turn with the reply.
 */
export interface AfterReplyForm {
	/** Keep `html` for the end of the reply. A later form replaces one that has not opened. */
	keep(html: string): void;
	waiting(): boolean;
	/** Close a form that is open, so another can take the composer. */
	close(): void;
}

/** The user's message to the agent. omp's text leaves out blank answers, but a submitted blank is an answer too. */
function answerMessage(form: HtmlForm, answered: NonNullable<ReturnType<typeof formResult>>): (TextContent | ImageContent)[] {
	const given = formatYieldAskAnswer(form, answered);
	const blank = formAnswers(form, answered.data).filter(({ answer }) => !answer.trim()).map(({ question }) => question);
	const text = [
		given?.text ?? "I submitted the form without an answer.",
		blank.length ? `Not answered: ${blank.join("; ")}` : "",
	].filter(Boolean).join("\n");
	return [{ type: "text", text }, ...given?.images ?? []];
}

export function afterReplyForm(
	pi: ExtensionAPI,
	context: () => ExtensionContext | undefined,
	showCard: (ctx: ExtensionContext, form: HtmlForm, dialog: ExtensionUIDialogOptions) => Promise<CardOutcome>,
): AfterReplyForm {
	let kept: string | undefined;
	let open: AbortController | undefined;
	const close = () => {
		open?.abort();
		open = undefined;
	};
	const drop = () => {
		kept = undefined;
		close();
	};
	const show = async (ctx: ExtensionContext, html: string) => {
		close();
		const closing = open = new AbortController();
		const { signal } = closing;
		try {
			const form = parseCardForm(html);
			// Native `ask` sends this as its dialog opens; this form opens without it.
			if (cfgAskNotify.get(settings) !== "off") {
				notifyTerminal({ title: "omp", body: "Waiting for input", type: "ask", urgency: "normal", actions: "focus" });
			}
			const answered = form
				? formResult(await showCard(ctx, form, { signal }))
				: await ctx.ui.formDialog?.(html, { signal, acceptImages: true });
			if (answered && !signal.aborted) await pi.sendUserMessage(answerMessage(form ?? parseHtmlForm(html), answered));
		} catch (error) {
			if (signal.aborted) return;
			logger.warn("Ask card: the form after the reply failed", { error: String(error) });
			ctx.ui.notify(`The agent did not get your answers: ${error instanceof Error ? error.message : String(error)}`, "error");
		} finally {
			if (open === closing) open = undefined;
		}
	};
	pi.on("agent_end", event => {
		// A run that only waits for background work has ended its reply.
		if (kept === undefined || (event.willContinue && !event.awaitingAsyncWork)) return;
		const html = kept;
		kept = undefined;
		const ctx = context();
		const reply = event.messages.findLast(message => message.role === "assistant");
		if (!ctx || !reply || reply.stopReason === "aborted" || reply.stopReason === "error") return;
		// omp waits for event handlers, but not for the user.
		void show(ctx, html);
	});
	pi.on("session_switch", drop);
	pi.on("session_branch", drop);
	pi.on("session_tree", drop);
	pi.on("session_shutdown", drop);
	return {
		keep(html) { kept = html; },
		waiting: () => kept !== undefined,
		close,
	};
}
