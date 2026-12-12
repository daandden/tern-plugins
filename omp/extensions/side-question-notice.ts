import { AsyncLocalStorage } from "node:async_hooks";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";

// omp 19.5.1 inserts this developer turn immediately before the detached history or prompt.
const hostNotice = `<system-reminder>
Ephemeral side-channel turn; reuses current conversation context.
Tool catalog attached only to keep prompt cache warm; tools NOT available this turn.
Do NOT emit tool calls; reply plain text only. Tool calls discarded without execution.
</system-reminder>
`;

type Request = { marker: string; notice: string; replaced: boolean };
const KEY = Symbol.for("omp-tools.side-question-notice");
const host = globalThis as unknown as Record<symbol, AsyncLocalStorage<Request> | undefined>;
const requests = host[KEY] ??= new AsyncLocalStorage<Request>();

export class SideNoticeError extends Error {}

export async function withSideNotice<T>(notice: string, run: (marker: string, verified: () => boolean) => Promise<T>): Promise<T> {
	const marker = `omp-side-${crypto.randomUUID()}:`;
	const request = { marker, notice, replaced: false };
	const result = await requests.run(request, () => run(marker, () => request.replaced));
	// omp catches extension hook exceptions, so authorize a result only after the turn returns.
	if (!request.replaced) throw new SideNoticeError("Could not replace the Side question's no-tools notice.");
	return result;
}

function textAt(content: unknown, type: string | undefined, index: number): string | undefined {
	if (typeof content === "string") return content;
	if (!Array.isArray(content)) return;
	const block = content[index];
	if (block && block.type === type && typeof block.text === "string") return block.text;
}

function replaceText(content: string | Record<string, unknown>[], index: number, text: string) {
	return typeof content === "string" ? text : content.with(index, { ...content[index], text });
}

export function registerSideNotice(pi: ExtensionAPI): void {
	pi.on("before_provider_request", ({ payload }) => {
		const request = requests.getStore();
		if (!request || !payload || typeof payload !== "object") return;
		const key = "messages" in payload ? "messages" : "contents" in payload ? "contents" : "input";
		const messages = (payload as Record<string, unknown>)[key];
		if (!Array.isArray(messages)) return;
		const field = key === "contents" ? "parts" : "content";
		const type = key === "contents" ? undefined : key === "messages" ? "text" : "input_text";
		let question = "";
		let index = -1;
		let block = 0;
		for (let i = 0; i < messages.length; i++) {
			const message = messages[i];
			if (message?.role !== "user") continue;
			const count = Array.isArray(message[field]) ? message[field].length : 1;
			for (let j = 0; j < count; j++) {
				const text = textAt(message[field], type, j);
				if (!text?.startsWith(request.marker)) continue;
				request.replaced = false;
				if (index !== -1) return;
				question = text.slice(request.marker.length);
				index = i;
				block = j;
			}
		}
		if (index < 1) return;
		const reminder = messages[index - 1];
		if (reminder?.role !== "user" && reminder?.role !== "developer") return;
		if (Array.isArray(reminder[field]) && reminder[field].length !== 1) return;
		if (textAt(reminder[field], type, 0) !== hostNotice) return;
		const prompt = messages[index];
		const result = messages.slice();
		result[index - 1] = { ...reminder, [field]: replaceText(reminder[field], 0, request.notice) };
		result[index] = { ...prompt, [field]: replaceText(prompt[field], block, question) };
		request.replaced = true;
		return { ...payload, [key]: result };
	});
}
