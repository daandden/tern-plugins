import * as path from "node:path";

const run = process.argv[2];
if (!run) throw new Error("usage: bun tern-latest-provider.ts RUN");
const checkout = path.resolve(import.meta.dir, "../../../..");
const script = path.join(checkout, "omp/skills/tern-latest/scripts/tern-latest.ts");
const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
const commands: Record<string, { command: string; i: string }> = {
	"Start a background job": { command: "sleep 40 &", i: "Sleeping in background" },
	"Run tern-latest": {
		command: `PATH=${quote(`${run}/bin`)}:"$PATH" bun ${quote(script)} run > ${quote(`${run}/self-run.json`)} 2> ${quote(`${run}/self-run.err`)}`,
		i: "Running tern-latest",
	},
};

const server = Bun.serve({
	port: 0,
	async fetch(request) {
		const body = (await request.json()) as { messages: { role: string; content: unknown }[] };
		const id = crypto.randomUUID();
		const frame = (delta: Record<string, unknown>, finish: string | null = null) =>
			`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 1, model: "main", choices: [{ index: 0, delta, finish_reason: finish }] })}\n\n`;
		const headers = { "content-type": "text/event-stream" };
		const latest = body.messages.at(-1);
		const text = typeof latest?.content === "string"
			? latest.content
			: Array.isArray(latest?.content) ? latest.content.map(part => (part as { text?: string }).text ?? "").join("\n") : "";
		const call = latest?.role === "user" ? Object.entries(commands).find(([prompt]) => text.includes(prompt))?.[1] : undefined;
		if (call) {
			const tool = { index: 0, id: `call_${id}`, type: "function", function: { name: "bash", arguments: JSON.stringify(call) } };
			return new Response(frame({ role: "assistant", tool_calls: [tool] }) + frame({}, "tool_calls") + "data: [DONE]\n\n", { headers });
		}
		return new Response(frame({ role: "assistant", content: "ok" }) + frame({}, "stop") + "data: [DONE]\n\n", { headers });
	},
});
const models = [{ id: "main", name: "main", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }];
await Bun.write(
	`${run}/tern-latest-provider.ts`,
	`export default function(pi) { pi.registerProvider("vtl", { baseUrl: "http://127.0.0.1:${server.port}/v1", apiKey: "fixture-key", api: "openai-completions", models: ${JSON.stringify(models)} }); }\n`,
);
console.log(`ready: http://127.0.0.1:${server.port}`);
