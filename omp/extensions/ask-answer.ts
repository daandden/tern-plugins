import type { ImageContent, TextContent } from "@oh-my-pi/pi-ai";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import type { HtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { nativeRendering, UiNode } from "@oh-my-pi/pi-tui";
import { defineRolePainter } from "@oh-my-pi/pi-tui/term/paint";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { flattenLine } from "@oh-my-pi/pi-utils";
import type { CardOutcome } from "./ask-card";
import { type AskDetails, askResult, clean, noteRows } from "./ask-result";
import { installSheet } from "./tern-theme";

/** The session entry that holds the answers of a form opened after the reply. */
const ANSWER_TYPE = "omp-tools.ask-answer";
const ROLE = "omp-tools.ask-answer";
const LIST_ROLE = "omp-tools.ask-answer.list";

// The look of omp's own answered `ask` row in Tern: the rail stands under the middle of the icon.
installSheet("omp-tools-ask-answer", `
[data-role='${LIST_ROLE}'] { margin-left: 6px; padding-left: 15px; border-left: 1px solid rgb(from var(--t1) r g b/35%); }
`);

/** What the agent reads. Blank answers are named, because a submitted blank is an answer too. */
function answerText({ answers, notes = [], generalNote }: AskDetails): string {
	const lines = [
		...answers.filter(({ answer }) => answer.trim()).map(({ question, answer }) => `${question} → ${answer}`),
		...notes.map(note => `Note on ${note.question} [${note.option}${note.unchosen ? " (not chosen)" : ""}]: ${note.text}`),
		...(generalNote ? [`General note: ${generalNote}`] : []),
	];
	const blank = answers.filter(({ answer }) => !answer.trim()).map(({ question }) => question);
	return [
		...(lines.length > 1 ? lines.map(line => `- ${line.replaceAll("\n", "\n  ")}`) : lines.length ? lines : ["I submitted the form without an answer."]),
		...(blank.length ? [`Not answered: ${blank.join("; ")}`] : []),
	].join("\n");
}

// A plain terminal has no margins or borders, so the rail is painted.
defineRolePainter("col", LIST_ROLE, (node, cx) => {
	const rail = cx.theme.fg("dim", "│ ");
	return { rows: node.children().flatMap(child => cx.paint(child, Math.max(1, cx.width - 2)).rows).map(row => `${rail}${row}`) };
});

/** Tern draws its own icon by `name`; a plain terminal paints no `icon` node, so it gets the theme's `symbol`. */
function glyph(name: string, symbol: "tool.ask" | "status.success", tone: "muted" | "success"): UiNode {
	return nativeRendering()
		? new UiNode("icon", { name, tone })
		: new UiNode("text", { spans: [{ t: currentTheme().symbols.symbol(symbol), s: tone }] });
}

/** The answers as omp's own `ask` row shows them when open, with the question of a one-question form only in the head. */
function answerRow({ answers, notes = [], generalNote }: AskDetails): UiNode {
	const only = answers.length === 1 ? answers[0] : undefined;
	// A plain terminal draws any gap as an empty row.
	const gap = nativeRendering() ? "xs" : "none";
	return new UiNode("col", { role: ROLE, gap, children: [
		new UiNode("row", { key: "head", gap: "sm", align: "center", children: [
			glyph("message", "tool.ask", "muted"),
			new UiNode("text", { wrap: "word", spans: [
				{ t: "Ask", s: "muted" }, { t: ` ${only ? flattenLine(clean(only.question)) : `${answers.length} questions`}`, s: "dim" },
			] }),
		] }),
		new UiNode("col", { key: "answers", role: LIST_ROLE, gap: "sm", children: [
			...answers.map((answer, index) => new UiNode("col", { key: `a${index}`, gap, children: [
				!only && new UiNode("text", { wrap: "word", spans: [{ t: flattenLine(clean(answer.question)), s: "muted" }] }),
				answer.answer.trim()
					? new UiNode("row", { gap: "sm", align: "baseline", children: [
						glyph("check", "status.success", "success"),
						new UiNode("col", { children: clean(answer.answer).split("\n").map(line => new UiNode("text", { wrap: "word", text: line || " " })) }),
					] })
					: new UiNode("text", { spans: [{ t: "No answer", s: "dim" }] }),
				...notes.filter(note => note.name === answer.name && note.question === answer.question)
					.flatMap(note => noteRows(clean(note.text), clean(note.option))),
			] })),
			generalNote && new UiNode("col", { key: "general", gap, children: [
				new UiNode("text", { spans: [{ t: "General note", s: "muted" }] }),
				...noteRows(clean(generalNote)),
			] }),
		] }),
	] });
}

/**
 * Registers the answer row and returns its sender. A plain user message would show as a chat bubble, like text the
 * user typed, so the answers are a custom message that omp-tools draws.
 */
export function answerMessages(pi: ExtensionAPI): (form: HtmlForm, outcome: Exclude<CardOutcome, { kind: "cancelled" }>) => void {
	pi.registerMessageRenderer<AskDetails>(ANSWER_TYPE, ({ details }) => details && answerRow(details));
	// The reply and the answer row say it all; the call itself would be an empty row above the reply.
	pi.registerTranscriptPresenter(block => {
		if (block.type !== "toolCall" || block.toolName !== "ask" || block.isError) return undefined;
		const kept = block.result && !block.isPartial
			? (block.result.details as AskDetails | undefined)?.afterReply
			: (block.args as { after_reply?: unknown } | undefined)?.after_reply;
		return kept === true ? "hidden" : undefined;
	});
	// omp gives a custom message to the model with the developer role, but these are the user's own answers.
	pi.on("context", ({ messages }) => {
		if (!messages.some(message => message.role === "custom" && message.customType === ANSWER_TYPE)) return undefined;
		return { messages: messages.map(message => message.role === "custom" && message.customType === ANSWER_TYPE
			? { role: "user", content: message.content, attribution: "user", timestamp: message.timestamp }
			: message) };
	});
	return (form, outcome) => {
		const { content, details } = askResult(form, outcome);
		if (!details) return;
		const images = content.filter((part): part is ImageContent => part.type === "image");
		const text: TextContent = { type: "text", text: answerText(details) };
		pi.sendMessage<AskDetails>({ customType: ANSWER_TYPE, content: [text, ...images], display: true, details, attribution: "user" }, { triggerTurn: true });
	};
}
