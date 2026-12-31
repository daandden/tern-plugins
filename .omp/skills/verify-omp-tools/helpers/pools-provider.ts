import { AssistantMessageEventStream } from "@oh-my-pi/pi-ai";
import { appendFileSync, readFileSync } from "node:fs";

const HOUR = 3_600_000;
const HOME = process.env.HOME!;
const jwt = `e30.${Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "codex" } })).toString("base64url")}.x`;
const accounts: Record<string, Record<string, string>> = {
	anthropic: { claude: "sk-ant-oat01-claude", "claude-2": "sk-ant-oat01-claude-2" },
	"openai-codex": { codex: jwt },
};
const refusing = (): string[] => {
	try {
		return JSON.parse(readFileSync(`${HOME}/pools-refusing.json`, "utf8"));
	} catch {
		return [];
	}
};
type Usage = Record<string, { week: number; hours: number; short?: number }>;
const KINDS = new Set(["chat", "subagent", "advisor", "helper"]);
let delegated = false;

export default async function poolsProvider(pi: any) {
	// omp asks the real providers for models with the made-up tokens, before extensions load. A closed proxy port stops that.
	if (process.env.HTTPS_PROXY !== "http://127.0.0.1:9") throw new Error("Start omp with HTTPS_PROXY=http://127.0.0.1:9");
	const usage = (): Usage => JSON.parse(readFileSync(`${HOME}/pools-usage.json`, "utf8"));
	for (const [provider, tokens] of Object.entries(accounts)) {
		pi.registerProvider(provider, {
			usage: {
				id: provider,
				async fetchUsage({ credential }: any) {
					const name = String(credential.email).split("@")[0]!;
					const plan = usage()[name];
					if (!plan) return null;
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
				const text = JSON.stringify(context.messages);
				const account = Object.entries(tokens).find(([, token]) => token === options.apiKey)?.[0] ?? "unknown";
				const tools = (context.tools ?? []).map((tool: any) => tool.name);
				const kind = tools.includes("advise") ? "advisor" : tools.length === 0 ? "helper" : text.includes("Subagent work") && !text.includes("Delegate") ? "subagent" : "chat";
				const now = refusing();
				const refused = now.includes(account) || (now.includes(model.id) && (!now.some(name => KINDS.has(name)) || now.includes(kind)));
				appendFileSync(`${HOME}/pools-requests.jsonl`, `${JSON.stringify({ kind, model: `${provider}/${model.id}`, account, effort: options.effort ?? options.reasoning, forwarded: String(options.sessionId).includes(":pool/"), refused })}\n`);
				const call = !refused && kind === "chat" && text.includes("Delegate") && !delegated;
				if (call) delegated = true;
				const content: any[] = refused ? [] : call
					? [{ type: "toolCall", id: "call_1", name: "task", arguments: { i: "Delegating", context: "# Goal\nSay ok.", tasks: ["One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve"].slice(0, text.includes("Delegate a dozen") ? 12 : 4).map(name => ({ name, task: "Subagent work: say ok.", solutionSpace: "one word" })) } }]
					: [{ type: "text", text: `answered by ${model.name} on ${account}` }];
				const message: any = {
					role: "assistant", content, api: model.api, provider, model: model.id, stopReason: refused ? "error" : call ? "toolUse" : "stop",
					...(refused && { errorStatus: 429, errorMessage: "usage_limit_reached: You have hit your usage limit." }),
					usage: { input: 10, output: 5, cacheRead: 100, cacheWrite: 10, totalTokens: 125, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 }, ...(provider === "anthropic" && { cttl: { ephemeral1h: 10 } }) },
					timestamp: Date.now() - (kind === "chat" && text.includes("long ago") ? 2 * HOUR : 0),
				};
				const events = new AssistantMessageEventStream();
				queueMicrotask(() => {
					events.push({ type: "start", partial: message });
					if (call) {
						events.push({ type: "toolcall_start", contentIndex: 0, partial: message });
						events.push({ type: "toolcall_end", contentIndex: 0, toolCall: content[0], partial: message });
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
