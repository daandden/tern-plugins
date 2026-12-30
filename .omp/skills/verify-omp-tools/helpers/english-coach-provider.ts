/// <reference types="bun" />
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { seedOmp } from "./seed-omp";

const dir = resolve(process.argv[2] ?? (() => { throw new Error("Usage: bun english-coach-provider.ts RUN_DIR"); })());
const scenario = process.argv[3];
if (scenario) {
	const prompts = JSON.parse(readFileSync(`${dir}/prompts.json`, "utf8"));
	if (!(scenario in prompts)) throw new Error(`Unknown smoke scenario: ${scenario}`);
	const launcher = resolve(import.meta.dir, "../../verify-tern-plugins/scripts/tern-verify");
	const value = prompts[scenario].replaceAll("\\", "\\\\").replaceAll('"', '\\"').replaceAll("\n", "\\n");
	const result = Bun.spawnSync([launcher, "ctl", dir, "type", `"\x1b[200~${value}\x1b[201~"`]);
	process.stdout.write(result.stdout);
	process.stderr.write(result.stderr);
	process.exit(result.exitCode);
}
mkdirSync(`${dir}/data/agent`, { recursive: true });
mkdirSync(`${dir}/data/project`, { recursive: true });
type Fix = [rule: string, original: string, corrected: string, reason?: string, hint?: string];
const correction = (rewrite: string, fixes: Fix[], right: string[] | null = [], natural: string[] = []) => [
	`Better: ${rewrite}`,
	...fixes.map(([rule, original, corrected], index) => `Fix ${index + 1} [${rule}]: ${original} → ${corrected}`),
	...(right ? [`Right: ${JSON.stringify(right)}`] : []),
	...fixes.flatMap(([, , , reason], index) => reason ? [`Why ${index + 1}: ${reason}`] : []),
	...fixes.flatMap(([, , , , hint], index) => hint ? [`Hint ${index + 1}: ${hint}`] : []),
	`Natural: ${JSON.stringify(natural)}`,
].join("\n");
const negation: Fix = ["verb-form", "it not work", "It doesn't work", "Câu phủ định cần trợ động từ “does”."];
const mistakes = [
	["it not work in login page", "It doesn't work on the login page", "Auxiliary verb, preposition, missing article"],
	["user input wrong password", "A user enters the wrong password", "Missing article, subject-verb agreement"],
	["yesterday I find issue", "Yesterday I found an issue", "Past tense, missing article"],
	["she have same problem", "She has the same problem", "Subject-verb agreement, missing article"],
	["we needs more informations", "We need more information", "Subject-verb agreement, uncountable noun"],
	["please explain me error", "Please explain the error to me", "Verb construction, missing article"],
	["I am agree with solution", "I agree with the solution", "Unnecessary auxiliary verb, missing article"],
	["can you helps us", "Can you help us", "Base verb after modal"],
	["there is two buttons", "There are two buttons", "Plural subject-verb agreement"],
	["he didn't changed anything", "He didn't change anything", "Base verb after auxiliary"],
	["this are better then before", "This is better than before", "Demonstrative agreement, comparison"],
	["I look forward to hear", "I look forward to hearing", "Gerund after preposition"],
];
const server = Bun.serve({
	hostname: "127.0.0.1",
	port: 0,
	async fetch(request) {
		if (request.method !== "POST" || new URL(request.url).pathname !== "/v1/chat/completions") {
			return new Response("Not found", { status: 404 });
		}
		const body = await request.json() as Record<string, any>;
		appendFileSync(`${dir}/requests.jsonl`, `${JSON.stringify({ at: Date.now(), ...body })}\n`);
		const prompt = body.messages.findLast((message: any) => message.role === "user")?.content ?? "";
		let finish = "stop";
		let reply = body.model === "side" || JSON.stringify(prompt).includes("<btw>") ? "Local Side question answer." : "Local main answer.";
		// The smol role also serves omp's auxiliary requests; only the coach's own get a correction.
		if (body.model === "coach" && JSON.stringify(body.messages).includes("English teacher")) {
			await Bun.sleep(1200);
			if (prompt.includes("login page")) {
				reply = correction(`${mistakes.map(([, corrected]) => corrected).join(". ")}.`, mistakes.map(([original, corrected, reason]) => ["unclassified", original!, corrected!, reason]));
			} else if (prompt.includes("dashboard to settings page")) {
				const hint = prompt.includes("by month") ? "Thêm “a” hoặc “the”." : "Danh từ đếm được số ít cần một từ đứng trước. Bạn chọn từ nào?";
				reply = correction(prompt.replace("add dashboard", "add a dashboard").replace("settings page", "the settings page").replace("shows usage", "show usage"), [
					["articles", "add dashboard", "add a dashboard", "nhắc lần đầu, chưa rõ cái nào", hint],
					["articles", "settings page", "the settings page", "chỉ có một trang, agent biết trang nào", "Người đọc biết trang nào không?"],
					["verb-form", "should shows", "should show", "Sau “should” dùng động từ nguyên mẫu.", "Động từ nào đứng sau “should”?"],
				], [], prompt.includes("by year") ? ["shows usage by year", "give a yearly breakdown"] : []);
			} else if (prompt.includes("migrate big table")) {
				reply = correction(prompt.replace("migrate big table", "migrate the big table").replace("it take", "it takes").replace("without break", "without breaking"), [
					["articles", "migrate big table", "migrate the big table", "Cả hai đều biết đang nói đến bảng nào, vì bảng này đã được nhắc đến trong cuộc trò chuyện trước, nên trước danh từ phải có một từ cho biết đó là cái đã xác định chứ không phải một cái bất kỳ.", "Người đọc đã biết bạn đang nói đến bảng nào chưa? Nếu đã biết rồi thì danh từ đếm được số ít này cần một từ đứng ngay trước tính từ để chỉ ra điều đó, còn nếu chưa biết thì cần một từ khác."],
					["subject-verb-agreement", "it take", "it takes", "Chủ ngữ “it” là ngôi thứ ba số ít ở thì hiện tại đơn, nên động từ đi sau nó phải thêm s, kể cả khi câu rất dài và chủ ngữ đứng xa động từ."],
					["verb-form", "without break", "without breaking", "Sau giới từ “without” phải dùng danh động từ, tức là động từ thêm ing."],
				], [], ["so nobody have to wait for it", "so that nobody is left waiting for it to finish"]);
			} else if (prompt.includes("explain me how the cache work")) {
				const fixes: Fix[] = [
					["prepositions", "explain me", "explain to me", "“Explain” cần “to” trước người nghe."],
					["subject-verb-agreement", "cache work", "cache works", "Chủ ngữ “the cache” là số ít, nên động từ thêm s."],
				];
				if (prompt.includes("before friday")) fixes[1]!.pop();
				reply = correction(prompt.replace("explain me", "explain to me").replace("cache work", "cache works"), fixes, [],
					["explain me", prompt.includes("before noon") ? "explain to me" : "walk me through"]);
				if (prompt.includes("before lunch")) {
					reply = `${reply.slice(0, reply.indexOf("\nNatural:") - 12)}`;
					finish = "length";
				}
			} else if (prompt.includes("these file is ready")) {
				reply = correction(prompt.replace("file is", "files are"), [
					["noun-number", "these file", "these files", "“These” đi với danh từ số nhiều.", "Có bao nhiêu tệp?"],
					["subject-verb-agreement", "file is", "files are", "Chủ ngữ số nhiều dùng “are”.", "Chủ ngữ là một hay nhiều?"],
				]);
			} else if (prompt.includes("discuss about the plan")) {
				reply = correction(prompt.replace("discuss about", "discuss"), [["prepositions", "discuss about", "discuss", "“Discuss” không cần giới từ.", "Động từ này có cần giới từ không?"]]);
			} else if (prompt.includes("explain me this")) {
				reply = correction(prompt.replace("explain me this", "explain this to me"), [["prepositions", "explain me this", "explain this to me", "“Explain” cần “to” trước người nghe."]], [], ["explain me", "walk me through"]);
			} else if (prompt.includes("please add zebra page")) {
				reply = correction(prompt.replace("add zebra page", "add a zebra page"), [["articles", "is private. please add zebra page", "is private. please add a zebra page", "Nhắc lần đầu.", "Trang này đã được nhắc đến chưa?"]]);
			} else if (prompt.includes("she have same problem")) {
				reply = correction("It doesn't work.\n\nShe has the same problem.\n", [negation, ["subject-verb-agreement", "she have", "She has", "“She” là ngôi thứ ba số ít.", "Chủ ngữ là ngôi nào?"]]);
			} else if (prompt.includes("[[COACH_")) {
				reply = correction(`It doesn't work. ${prompt.match(/\[\[COACH_+\d+\]\]/g)?.join(" ") ?? ""}`, [negation]);
			} else if (/Please add (?:dashboard|report|button) before Monday\./.test(prompt)) {
				const noun = prompt.match(/add (\w+) before Monday/)![1];
				reply = correction(`Please add the ${noun} before Monday.`, [["articles", `add ${noun}`, `add the ${noun}`, "Cả hai đều biết đang nói đến cái nào.", "Người đọc biết cái nào không?"]]);
			} else if (prompt.includes("add chart to the page")) {
				const uses = ["to the page", "read the log", "the moon"];
				reply = correction(prompt.replace("add chart", "add a chart"), [["articles", "add chart", "add a chart", "Nhắc lần đầu.", "Người đọc biết biểu đồ nào chưa?"]], prompt.includes("today") ? null : uses);
				if (prompt.includes("tonight")) {
					reply = reply.slice(0, reply.lastIndexOf("read the log"));
					finish = "length";
				}
			} else if (prompt.includes("open the file")) {
				reply = `No mistakes\nRight: ${JSON.stringify(["open the file", "an error", "a hour"])}`;
			} else reply = prompt.includes("it not work") ? correction("It doesn't work.", [negation]) : "No mistakes\nRight: []";
		}
		const chunk = (delta: Record<string, unknown>, finish_reason: string | null = null) =>
			`data: ${JSON.stringify({ id: "coach-smoke", object: "chat.completion.chunk", created: 1, model: body.model, choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
		const done = `${chunk({}, finish)}data: ${JSON.stringify({ id: "coach-smoke", choices: [], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } })}\n\ndata: [DONE]\n\n`;
		const headers = { "content-type": "text/event-stream" };
		const asked = body.model === "main" && body.messages.at(-1)?.role === "user" ? JSON.stringify(prompt) : "";
		if (asked.includes("usage by day") || asked.includes("usage by hour")) {
			const asks = asked.includes("usage by hour");
			return new Response(async function* () {
				for (let second = 1; second <= (asks ? 15 : 60); second++) {
					yield chunk({ role: "assistant", content: `step ${second}, ` });
					await Bun.sleep(1000);
				}
				if (asks) {
					yield chunk({ tool_calls: [{ index: 0, id: `ask-${Date.now()}`, type: "function", function: {
						name: "ask",
						arguments: JSON.stringify({ html: `<form><fieldset><legend>Which page?</legend><label><input type="radio" name="page" value="home">Home</label><label><input type="radio" name="page" value="about">About</label></fieldset></form>` }),
					} }] });
					yield done.replace('"finish_reason":"stop"', '"finish_reason":"tool_calls"');
				} else yield done;
			}(), { headers });
		}
		return new Response(chunk({ role: "assistant", content: reply }) + done, { headers });
	},
});
const models = ["main", "coach", "side"].map(id => ({
	id, name: id, reasoning: false, input: ["text"],
	cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096,
}));
await Bun.write(`${dir}/provider.ts`, `export default function(pi) {
	pi.registerProvider("coach-smoke", { baseUrl: "http://127.0.0.1:${server.port}/v1", apiKey: "local-only", api: "openai-completions", models: ${JSON.stringify(models)} });
}`);
const config = `advisor:\n  enabled: false\nmarketplace:\n  autoUpdate: off\ncompaction:\n  enabled: false\nretry:\n  enabled: false\n  modelFallback: false\nmodelRoles:\n  default: coach-smoke/main\n  smol: coach-smoke/coach\n  tiny: coach-smoke/side\n  slow: coach-smoke/main\n  plan: coach-smoke/main\n`;
await Bun.write(`${dir}/smoke-config.yml`, config);
await seedOmp(dir, config);
await Bun.write(`${dir}/prompts.json`, JSON.stringify({
	mistakes: mistakes.map(([original]) => original).join("; "),
	question: "please add dashboard to settings page. it should shows usage by week",
	working: "please add dashboard to settings page. it should shows usage by day",
	asks: "please add dashboard to settings page. it should shows usage by hour",
	leak: "please add dashboard to settings page. it should shows usage by month",
	long: `please add dashboard to settings page ${"and check it again ".repeat(15)}`.trim(),
	explain: "can you explain me how the cache work? i want to be sure before i merge",
	noreason: "can you explain me how the cache work? i want to be sure before friday",
	natural: "please add dashboard to settings page. it should shows usage by year",
	repeat: "can you explain me how the cache work? i want to be sure before noon",
	longphrase: `can you explain me how the cache work ${"and check it again ".repeat(15)}`.trim(),
	say: "walk me through the new cache",
	cut: "can you explain me how the cache work? i want to be sure before lunch",
	wordy: "please migrate big table called customer_subscription_invoice_line_item_adjustments_2026_archive to the new cluster tonight because it take four hours and everything else in the release is waiting for it, without break the nightly export, so nobody have to wait for it",
	neighbours: "these file is ready to merge",
	about: "we discuss about the plan today",
	moved: "please explain me this",
	span: "the giraffe budget is private. please add zebra page",
	correct: "This works correctly.",
	uses: "open the file, find an error, and wait a hour",
	listed: "please add chart to the page, then read the log",
	unlisted: "please add chart to the page, then read the log today",
	cutlist: "please add chart to the page, then read the log tonight",
	paragraphs: "it not work.\n\nshe have same problem.",
	dashboard: "Please add dashboard before Monday.",
	report: "Please add report before Monday.",
	button: "Please add button before Monday.",
	over: "Please check this sentence. ".repeat(400),
	fence: `it not work\n\`\`\`ts\n${Array.from({ length: 500 }, (_, i) => `const value${i} = ${i};`).join("\n")}\n\`\`\``,
	btw: "/btw why it not work?",
	model: "/model coach-smoke/main",
}, null, 2));
console.log(`ready: http://127.0.0.1:${server.port} run ${dir}`);
