import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { appendFileSync, existsSync, readFileSync } from "node:fs";

const HOUR = 3_600_000;
const HOME = process.env.HOME!;
const jwt = `e30.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "codex" } })).toString("base64url")}.x`;
const accounts: Record<string, Record<string, string>> = {
	anthropic: { claude: "sk-ant-oat01-claude", "claude-2": "sk-ant-oat01-claude-2" },
	"openai-codex": { codex: jwt },
};
if (existsSync(`${HOME}/pools-single-claude`)) delete accounts.anthropic!["claude-2"];
const refusing = (): string[] => {
	try {
		return JSON.parse(readFileSync(`${HOME}/pools-refusing.json`, "utf8"));
	} catch {
		return [];
	}
};
type Usage = Record<string, { week: number; hours: number; short?: number; delayMs?: number }>;
const KINDS = new Set(["chat", "subagent", "advisor", "helper"]);

function toolCalls(kind: string, text: string) {
	const call = (id: string, name: string, args: Record<string, unknown>) => ({ type: "toolCall", id, name, arguments: args });
	if (kind === "subagent" && text.includes("read the pictures") && !text.includes("picture_1")) {
		return Array.from({ length: 10 }, (_, index) =>
			call(`picture_${index + 1}`, "read", { i: "Reading picture", path: `${HOME}/picture-${index + 1}.webp` }));
	}
	if (kind !== "chat") return [];
	if (text.includes("Revive One") && !text.includes("call_revive")) {
		return [call("call_revive", "write", { i: "Waking One", path: "agent://One", content: "Report the number of pictures." })];
	}
	if (text.includes("Delegate") && !text.includes("call_delegate")) {
		const pictures = text.includes("Delegate images");
		const wake = text.includes("Delegate wake");
		const names = ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"];
		const task = pictures ? "read the pictures" : wake ? "finish later" : "say ok";
		const tasks = names.slice(0, pictures || wake ? 1 : text.includes("Delegate a dozen") ? 12 : 4).map(name => ({
			name, task: `Subagent work: ${task}.`, solutionSpace: "one word",
		}));
		return [call("call_delegate", "task", { i: "Delegating", context: "# Goal\nSay ok.", tasks })];
	}
	const cycle = text.includes("Cycle during job");
	if (cycle && !text.includes("call_job")) {
		return [call("call_job", "bash", { i: "Starting job", command: "sleep 10", timeout: 20 })];
	}
	if ((cycle || text.includes("job-complete")) && !text.includes("call_next")) {
		return [call("call_next", "read", { i: "Reading usage", path: `${HOME}/pools-usage.json` })];
	}
	return [];
}

export default async function poolsProvider(pi: any) {
	// omp asks the real providers for models with the made-up tokens, before extensions load. A closed proxy port stops that.
	if (process.env.HTTPS_PROXY !== "http://127.0.0.1:9") throw new Error("Start omp with HTTPS_PROXY=http://127.0.0.1:9");
	const usage = (): Usage => JSON.parse(readFileSync(`${HOME}/pools-usage.json`, "utf8"));
	if (existsSync(`${HOME}/pools-trace`)) {
		pi.on("context", (_event: unknown, ctx: any) => {
			if (ctx.model) pi.appendEntry("verify.pool-model", { model: `${ctx.model.provider}/${ctx.model.id}` });
		});
	}
	for (const [provider, tokens] of Object.entries(accounts)) {
		pi.registerProvider(provider, {
			usage: {
				id: provider,
				async fetchUsage({ credential }: any) {
					const name = String(credential.email).split("@")[0]!;
					const plan = usage()[name];
					if (!plan) return null;
					if (plan.delayMs) await Bun.sleep(plan.delayMs);
					const now = Date.now();
					const limit = (id: string, windowId: string, hours: number, left: number, resetsAt: number) => ({
						id, label: id, window: { id: windowId, label: windowId, durationMs: hours * HOUR, resetsAt },
						scope: { provider, windowId, shared: true },
						amount: { usedFraction: 1 - left, remainingFraction: left, unit: "percent" }, status: left <= 0 ? "exhausted" : "ok",
					});
					const week = limit(provider === "anthropic" ? "anthropic:7d" : "openai-codex:primary", "7d", 168, plan.week, now + plan.hours * HOUR);
					return {
						provider, fetchedAt: now, metadata: { email: credential.email },
						limits: provider === "anthropic" ? [limit("anthropic:5h", "5h", 5, plan.short ?? 1, now + 2 * HOUR), week] : [week],
					};
				},
			},
			stream(model: any, context: any, options: any) {
				const images: number[] = [];
				const text = JSON.stringify(context.messages, (_key, value) => {
					if (value?.type !== "image") return value;
					images.push(value.data.length);
					return undefined;
				});
				const account = Object.entries(tokens).find(([, token]) => token === options.apiKey)?.[0] ?? "unknown";
				const tools = (context.tools ?? []).map((tool: any) => tool.name);
				const kind = tools.includes("advise") ? "advisor" : tools.length === 0 ? "helper" : text.includes("Subagent work") && !text.includes("Delegate") ? "subagent" : "chat";
				const now = refusing();
				const refused = now.includes(account) || (now.includes(model.id) && (!now.some(name => KINDS.has(name)) || now.includes(kind)));
				const retry = now.find(entry => /^retry-after-ms=\d+$/.test(entry));
				const abort = kind === "chat" && now.includes("abort-chat");
				appendFileSync(`${HOME}/pools-requests.jsonl`, `${JSON.stringify({ kind, model: `${provider}/${model.id}`, account, effort: options.effort ?? options.reasoning, forwarded: String(options.sessionId).includes(":pool/"), refused, images })}\n`);
				const calls = refused || abort ? [] : toolCalls(kind, text);
				const delayed = kind === "subagent" && text.includes("finish later");
				const reply = delayed ? "job-complete" : `answered by ${model.name} on ${account}`;
				const content = refused || abort ? [] : calls.length ? calls : [{ type: "text", text: reply }];
				const message: any = {
					role: "assistant", content, api: model.api, provider, model: model.id, stopReason: refused ? "error" : calls.length ? "toolUse" : "stop",
					...(refused && { errorStatus: 429, errorMessage: `usage_limit_reached: You have hit your usage limit.${retry ? ` ${retry}` : ""}` }),
					usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 10, totalTokens: 125, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, ...(provider === "anthropic" && { cttl: { ephemeral1h: 10 } }) },
					timestamp: Date.now() - (kind === "chat" && text.includes("long ago") ? 2 * HOUR : 0),
				};
				const events = new AssistantMessageEventStream();
				if (abort) {
					const stop = () => {
						message.stopReason = "aborted";
						message.errorMessage = "Interrupted by user";
						message.timestamp = Date.now();
						message.usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: message.usage.cost };
						events.push({ type: "error", reason: "aborted", error: message });
					};
					if (options.signal.aborted) stop();
					else options.signal.addEventListener("abort", stop, { once: true });
					return events;
				}
				queueMicrotask(async () => {
					if (delayed) await Bun.sleep(8_000);
					events.push({ type: "start", partial: message });
					for (const [contentIndex, toolCall] of calls.entries()) {
						events.push({ type: "toolcall_start", contentIndex, partial: message });
						events.push({ type: "toolcall_end", contentIndex, toolCall, partial: message });
					}
					if (refused) events.push({ type: "error", reason: "error", error: message });
					else events.push({ type: "done", reason: message.stopReason, message });
				});
				return events;
			},
		});
	}
	pi.on("session_start", async (_event: unknown, ctx: any) => {
		if (ctx.agent.kind !== "main") return;
		const { credentials } = ctx.modelRegistry.authStorage;
		for (const [provider, tokens] of Object.entries(accounts)) {
			if (credentials.hasOAuth(provider)) continue;
			await credentials.set(provider, Object.entries(tokens).map(([name, access]) => ({
				type: "oauth", access, refresh: `refresh-${name}`, expires: Date.now() + 1000 * HOUR,
				email: `${name}@example.com`, accountId: name, orgId: `org-${name}`,
			})));
		}
	});
	// omp keeps usage for five minutes; a drive changes the file between two prompts.
	pi.on("input", async (_event: unknown, ctx: any) => { await ctx.modelRegistry.authStorage.usage.invalidate(); });
}
