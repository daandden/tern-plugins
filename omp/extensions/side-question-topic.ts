import { createAssistantMessageEventStream, type AssistantMessage, type Message } from "@oh-my-pi/pi-ai";
import type { AgentSession } from "@oh-my-pi/pi-coding-agent";
import { SideNoticeError, withSideNotice } from "./side-question-notice";
import { sideCommand } from "./side-question-command";

/** The mirror tool that answers a call the Side question may not make. */
export const DENIED = "denied";
const MAX_STEPS = 10;
const FINAL = "Answer in text using the results so far. No more tools are available.";
type Stream = AgentSession["agent"]["streamFn"];

function markFirst(messages: Message[], marker: string): Message[] {
	const first = messages[0];
	if (first?.role !== "user") throw new Error("Missing first Side question.");
	const content = typeof first.content === "string" ? [{ type: "text" as const, text: first.content }] : first.content;
	const [text, ...rest] = content;
	if (text?.type !== "text") throw new Error("Missing Side question text.");
	return [{ ...first, content: [{ ...text, text: marker + text.text }, ...rest] }, ...messages.slice(1)];
}

export class SideTopic {
	#key?: string;
	readonly #sessionId: string;
	readonly #continuations = new Map<string, Message>();
	#first?: number;
	readonly #main: AgentSession;
	/**
	 * Whether the latest request replayed the main conversation with no Side question history before it.
	 * A later request can read a cache entry of its own, so omp's own `/btw` marks only the first too.
	 */
	readsConversation = false;

	constructor(main: AgentSession) {
		this.#main = main;
		this.#sessionId = main.sessionId;
	}

	release(): void {
		if (!this.#key) return;
		const id = `${this.#sessionId}:side:conversation:${this.#key}`;
		this.#key = undefined;
		this.#main.releaseSideSession(id);
	}

	request(fallback: Stream, submittedAt: number, roster: string, tools: string[], signal: AbortSignal): Stream {
		this.#first ??= submittedAt;
		let recovering = false;
		let steps = 0;
		const restrict = (message: AssistantMessage) => {
			if (!message.content.some(block => block.type === "toolCall")) return;
			if (steps >= MAX_STEPS) {
				message.stopReason = "stop";
				message.content = message.content.filter(block => block.type !== "toolCall");
				if (!message.content.some(block => block.type === "text" && block.text.trim())) {
					message.content.push({ type: "text", text: "The model reached the ten-step limit without answering." });
				}
				return;
			}
			steps++;
			for (const call of message.content) {
				if (call.type !== "toolCall") continue;
				if (call.name === "bash" && typeof call.arguments.command === "string" &&
					Object.entries(call.arguments).every(([key, value]) => key === "command" || key === "i" || value === null)) {
					const operation = sideCommand(call.arguments.command);
					if (operation && tools.includes(operation.name)) {
						call.name = operation.name;
						call.arguments = operation.arguments;
					}
				}
				if (!tools.includes(call.name)) {
					call.name = DENIED;
					call.arguments = {};
				}
			}
		};
		return async (model, context, options) => {
			const main = this.#main;
			const start = context.messages.findIndex(item => item.role === "user" && item.timestamp === this.#first);
			const last = context.messages.at(-1);
			const current = last?.role === "user" && last.timestamp === submittedAt ? last : undefined;
			const history: Message[] = [];
			if (start >= 0) {
				for (let i = start; i < context.messages.length - (current ? 1 : 0); i++) {
					const item = context.messages[i];
					history.push(item);
					if (item.role !== "toolResult") continue;
					const prompt = this.#continuations.get(item.toolCallId);
					if (prompt) history.push(prompt);
				}
			}
			const content = current?.content;
			const continuation = steps >= MAX_STEPS ? FINAL : "Continue the Side question using the tool results.";
			const promptText = typeof content === "string" ? content : content?.filter(c => c.type === "text").map(c => c.text).join("\n") ?? continuation;
			const promptImages = typeof content === "string" ? undefined : content?.filter(c => c.type === "image");
			const abort = options?.signal ? AbortSignal.any([signal, options.signal]) : signal;
			const stream = createAssistantMessageEventStream();
			const partial: AssistantMessage = {
				role: "assistant", api: model.api, provider: model.provider, model: model.id, timestamp: Date.now(),
				stopReason: "stop", content: [],
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			};
			let billed: AssistantMessage | undefined;
			const recover = async () => {
				this.readsConversation = false;
				const request = {
					...context,
					// The mirror also holds the denied tool, and reads that the main session has off.
					tools: context.tools?.filter(tool => tools.includes(tool.name)),
					messages: steps < MAX_STEPS ? context.messages : [
						...context.messages, { role: "user" as const, content: FINAL, timestamp: Date.now() },
					],
				};
				const retry = await fallback(model, request, options);
				for await (const event of retry) {
					if (event.type === "toolcall_start" || event.type === "toolcall_delta" || event.type === "toolcall_end") continue;
					if (event.type === "done") {
						restrict(event.message);
						if (event.message.stopReason === "stop") event.reason = "stop";
					}
					stream.push(event);
				}
			};
			const send = async () => {
				if (recovering || model.id !== main.model?.id || model.provider !== main.model.provider || start < 0) return recover();
				this.readsConversation = history.length === 0;
				stream.push({ type: "start", partial });
				try {
					await withSideNotice(steps >= MAX_STEPS ? FINAL : roster, (marker, verified) => main.runEphemeralTurn({
						conversationKey: this.#key ??= crypto.randomUUID(), signal: abort, promptImages,
						promptText: history.length ? promptText : marker + promptText,
						history: history.length ? markFirst(history, marker) : undefined,
						onUsage: message => { billed = message; },
						onTextDelta: delta => {
							if (!verified()) return;
							let text = partial.content[0];
							if (!text) {
								text = { type: "text", text: "" };
								partial.content.push(text);
								stream.push({ type: "text_start", contentIndex: 0, partial });
							}
							if (text.type === "text") text.text += delta;
							stream.push({ type: "text_delta", contentIndex: 0, partial, delta });
						},
					}));
					abort.throwIfAborted();
					if (!billed || billed.stopReason === "error" || billed.stopReason === "aborted") throw new Error("Incomplete Side question response.");
					if (last?.role === "toolResult") {
						this.#continuations.set(last.toolCallId, { role: "user", content: promptText, timestamp: partial.timestamp });
					}
					restrict(billed);
					stream.push({ type: "done", reason: billed.stopReason, message: billed });
				} catch (error) {
					this.release();
					recovering = true;
					if (error instanceof SideNoticeError && !abort.aborted && !billed) {
						return recover();
					}
					const reason = abort.aborted ? "aborted" : "error";
					stream.push({ type: "error", reason, error: {
						...(billed ?? partial), content: partial.content, stopReason: reason,
						errorMessage: billed?.errorMessage ?? (error instanceof Error ? error.message : String(error)),
					} });
				}
			};
			void send().then(() => stream.end(), error => stream.fail(error));
			return stream;
		};
	}
}
