import { appendFileSync } from "node:fs";
import { resolve } from "node:path";

if (!process.argv[2]) throw new Error("Usage: bun native-ask-provider.ts RUN");
const run = resolve(process.argv[2]);
const html = `<form><fieldset><legend>Pick a color</legend><label><input type="radio" name="color" value="red">Red</label><label><input type="radio" name="color" value="blue">Blue</label></fieldset></form>`;
const sideQuestionForm = `<form>
	<fieldset><legend>Pick a color</legend><label><input type="radio" name="color" value="red">Red</label><label><input type="radio" name="color" value="blue">Blue</label></fieldset>
	<fieldset><legend>Pick a shape</legend><label><input type="radio" name="shape" value="square">Square</label><label><input type="radio" name="shape" value="circle">Circle</label></fieldset>
	<label>Label <input type="text" name="label"></label>
</form>`;
const recommendedForm = `<form>
	<fieldset><legend>Pick a color</legend><label><input type="radio" name="color" value="red">Red</label><label><input type="radio" name="color" value="blue" checked>Blue</label></fieldset>
	<fieldset><legend>Pick toppings</legend><label><input type="checkbox" name="top" value="ham" checked>Ham</label><label><input type="checkbox" name="top" value="egg">Egg</label></fieldset>
</form>`;
const checksForm = `<form>
	<fieldset><legend>Which checks should run?</legend>${["Unit tests", "Type check", "Live run in Tern", "Live run in a terminal", "Load test"].map((label, i) => `<label><input type="checkbox" name="checks" value="check${i + 1}">${label}</label>`).join("")}</fieldset>
	<fieldset><legend>Ship when?</legend><label><input type="radio" name="when" value="now">Now</label><label><input type="radio" name="when" value="later">Later</label></fieldset>
</form>`;
const deckForm = `<form><p>Release checks</p><booldeck>
	<card name="ship"><p>Ship the release today?</p></card>
	<card name="notes"><p>Publish the release notes?</p></card>
</booldeck></form>`;
const options = (name: string, count: number) => Array.from({ length: count }, (_, i) =>
	`<label><input type="radio" name="${name}" value="${name}${i + 1}">${name} option ${i + 1}</label>`).join("");
const diagramForm = `<form>
	<p>The release flow:</p>
	<pre class="mermaid">flowchart LR
  build --> test
  test --> ship</pre>
	<fieldset><legend>Pick a stage</legend>${options("stage", 8)}</fieldset>
	<fieldset><legend>Pick a target</legend>${options("target", 8)}</fieldset>
	<p>${"Read this closing paragraph before you submit. ".repeat(12)}</p>
</form>`;

const tableForm = `<form>
	<p>Type <code>/update-media</code> in a new session to refresh every pick.</p>
	<h3>What else the pass gives you</h3>
	<table>
		<thead><tr><th>Feature</th><th>What it does</th><th>Where it is on</th></tr></thead>
		<tbody>
			<tr><td>Spotlight<br><code>find</code>, <code>omp spot FILE QUESTION</code></td><td>Reads a long file and returns only the lines that answer your question, so the agent spends less context on it.</td><td>Every session since today, with the time limit raised from 5 to 10 seconds.</td></tr>
			<tr><td><code>/live</code></td><td>Talks to the agent by voice.</td><td>Off until you type it.</td></tr>
			<tr><td><strong>21 chat models</strong></td><td>Cost &lt; $5 | no *extra* key.</td><td><code>/Users/someone/a/very/long/path/without/any/spaces/settings.json</code></td></tr>
		</tbody>
	</table>
	<fieldset><legend>Keep these settings?</legend><label><input type="radio" name="keep" value="yes">Keep them</label><label><input type="radio" name="keep" value="no">Undo them</label></fieldset>
</form>`;

const chatContext = `**The Stats fan helper is not running**, so your fan settings never reach the fans.

| Checked | Found |
|---|---|
| Saved in Stats 3.1.6 | Both fans manual, 7826 rpm, the maximum that this Mac allows |
| Actual fans | Both automatic, about 6300 and 6800 rpm |
| launchd | The helper does not exist. The connection failed at 00:45:03 with "No such process" |

:::warning Why it stays broken
Stats only asks macOS whether the helper is enabled. macOS says yes, so Stats drops each fan command.
:::

\`\`\`mermaid
flowchart LR
  Stats --> macOS --> Helper
\`\`\`

## Proposed fix

1. Uninstall the fan helper in Stats Settings.
2. Install it again from the Sensors popup.
3. Check that the fans follow a manual speed.`;
const contextForm = `<form><fieldset><legend>Reinstall the fan helper?</legend><label><input type="radio" name="fix" value="yes" checked>Reinstall it</label><label><input type="radio" name="fix" value="no">Leave it</label></fieldset></form>`;

const longForm = `<form>
	<p>The old exporter is gone from this machine: the app, the packages and the proxy entry. I can now remove the skill from the project too. Three things there are your call.</p>
	<fieldset><legend>How should the check compare the page without the old exporter?</legend>
		<p>Today the check redraws 38 approved frames with the exporter and compares them with the live page. Finished pictures of all 38 already exist from earlier runs.</p>
		<label><input type="radio" name="check" value="saved" checked> Compare against the saved pictures (recommended). The check survives, but the frames can't be redrawn.</label>
		<label><input type="radio" name="check" value="drop"> Drop the picture comparison. Less to maintain, but nothing catches the page drifting from its design.</label></fieldset>
	<fieldset><legend>What should happen to the 9 open exporter tickets?</legend>
		<p>#673 to #676 and #705 to #709 all build features for the skill being removed.</p>
		<label><input type="radio" name="tickets" value="close" checked> Close them as not planned, with a short note (recommended). Clean tracker, and you can reopen any of them.</label>
		<label><input type="radio" name="tickets" value="leave"> Leave them open. Nothing changes on GitHub, but an agent may pick one up.</label></fieldset>
	<fieldset><legend>How should the change land?</legend>
		<label><input type="radio" name="landing" value="pr" checked> Open a pull request (recommended). You review it first, but the skill stays until you merge.</label>
		<label><input type="radio" name="landing" value="local"> Commit to local main without pushing. The skill goes now, but main is ahead of GitHub.</label></fieldset>
</form>`;

const automatic: Record<string, unknown> = {
	"I can repair login or logout. Which fix should I apply?": { kind: "form", fields: [{
		name: "fix", legend: "Which fix should I apply?", multi: false,
		options: [{ value: "login", label: "Repair login", checked: true }, { value: "logout", label: "Repair logout" }],
	}] },
	"I can ship the release and publish the notes. Which of these should I do?": { kind: "booldeck", cards: [
		{ name: "ship", text: "Ship the release today?" }, { name: "notes", text: "Publish the release notes?" },
	] },
};
const [closingQuestion, closingDeck] = Object.keys(automatic);

const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(request) {
		if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions") {
			return new Response("Not found", { status: 404 });
		}
		const body = await request.json() as { model: string; messages: { role: string; content: unknown }[] };
		if (body.model !== "main" && body.model !== "side") return new Response("Unknown model", { status: 400 });
		appendFileSync(`${run}/requests.jsonl`, `${JSON.stringify(body)}\n`);
		const id = crypto.randomUUID();
		const frame = (delta: Record<string, unknown>, finishReason: string | null = null) =>
			`data: ${JSON.stringify({ id, object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason: finishReason }] })}\n\n`;
		const headers = { "content-type": "text/event-stream" };
		const latest = body.messages.at(-1);
		const text = Array.isArray(latest?.content)
			? latest.content.filter(part => part.type === "text").map(part => part.text).join("\n")
			: typeof latest?.content === "string" ? latest.content : "";
		const answer = (content: string) =>
			new Response(frame({ role: "assistant", content }) + frame({}, "stop") + "data: [DONE]\n\n", { headers });
		const call = (name: string, args: Record<string, unknown>) => new Response(frame({
			role: "assistant",
			tool_calls: [{ index: 0, id: `call_${id}`, type: "function", function: { name, arguments: JSON.stringify(args) } }],
		}) + frame({}, "tool_calls") + "data: [DONE]\n\n", { headers });
		const transcript = JSON.stringify(body.messages);
		const judging = transcript.includes("asks_greenlight");
		if (judging || transcript.includes("Extract a succinct interactive")) {
			const reply = Object.keys(automatic).find(question => transcript.includes(question));
			return answer(judging
				? `asks_greenlight: ${reply ? "YES" : "NO"}\naction_kind: ${reply ? "decision" : "none"}\nend_of_work_wrapup: NO\ntrigger_phrase: NO\nmultiple_items: NO\nneeds_user_prereq: NO`
				: JSON.stringify(reply ? automatic[reply] : { kind: "none" }));
		}
		if (body.model === "side" || text.includes("<btw>") || text.startsWith("Continue the Side question")) {
			if (latest?.role === "user" && text.includes("Read the local fixture")) {
				return call("read", { path: "side-fixture.txt" });
			}
			const result = latest?.role === "tool" ? latest : body.messages.at(-2);
			if (result?.role === "tool" && JSON.stringify(result.content).includes("Local fixture contents.")) return answer("Local Side read answer.");
			if (latest?.role === "user" && text.includes("Check the follow-up")) return answer("Local Side follow-up answer.");
			return new Response((async function* () {
				yield frame({ role: "assistant", content: "Local Side answer. " });
				for (let i = 1; i <= 25; i++) {
					await Bun.sleep(800);
					yield frame({ content: `Part ${i}. ` });
				}
				yield frame({}, "stop") + "data: [DONE]\n\n";
			})(), { headers });
		}
		if (latest?.role === "user") {
			if (text.includes("Call the ask tool for Side questions")) return call("ask", { html: sideQuestionForm });
			if (text.includes("Call the ask tool with a deck")) return call("ask", { html: deckForm });
			if (text.includes("Call the ask tool with five checks")) return call("ask", { html: checksForm });
			if (text.includes("Call the ask tool with a recommendation")) return call("ask", { html: recommendedForm });
			if (text.includes("Call the ask tool with long text")) return call("ask", { html: longForm });
			if (text.includes("Call the ask tool with a diagram")) return call("ask", { html: diagramForm });
			if (text.includes("Call the ask tool with a table")) return call("ask", { html: tableForm });
			if (text.includes("Call the ask tool after the reply")) return call("ask", { after_reply: true, html: contextForm });
			if (text.split("\n").some(line => line.startsWith("Call the ask tool"))) return call("ask", { html });
			if (text.includes("End the reply with a question")) return answer(closingQuestion!);
			if (text.includes("End the reply with two yes/no questions")) return answer(closingDeck!);
			if (text.includes("Continue with the ordinary message")) return answer("Local main received the ordinary message.");
		}
		if (latest?.role === "tool" && text.includes("opens when your reply ends")) return answer(chatContext);
		const result = latest?.role === "user" && text === "Attached image(s) from tool result:"
			? body.messages.at(-2) : latest;
		const content = result?.role === "tool" && typeof result.content === "string"
			? /^\s*"color":\s*"(red|blue)"/m.exec(result.content)?.[1] ?? "ok" : "ok";
		return answer(content);
	},
});
const models = ["main", "side"].map(id => ({
	id, name: id, reasoning: false, input: ["text", "image"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096,
}));
await Bun.write(`${run}/provider.ts`, `export default function(pi) {
	pi.registerProvider("vfix", { baseUrl: "http://127.0.0.1:${server.port}/v1", apiKey: "fixture-key", api: "openai-completions", models: ${JSON.stringify(models)} });
}`);
console.log(`ready: http://127.0.0.1:${server.port}`);
