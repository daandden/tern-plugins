import { AuthStorage } from "@oh-my-pi/pi-coding-agent";
import { afterEach, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readRequests } from "./helpers/request-proxy";
import { MODELS, PASSES, readReplies } from "./image-formats/ask-models";
import { liveImages } from "./image-formats/live-images";
import { choose, isRight, readAnswers, type Score } from "./image-formats/score";
import { TESTED } from "./image-formats/versions";

const cleanups: (() => unknown)[] = [];
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const QUESTIONS = [{ id: "T1", about: "text", ask: "Which code?", answer: "AB12" }];
const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const events = (list: ({ type: string } & Record<string, unknown>)[]) => new Response(list.map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });

/** One test image in every version, made-up logins, and a server that stands in for both providers. */
async function rehearsal({ sent = 0, allowance = "images" } = {}) {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "image-formats-")));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	const images = join(dir, "images");
	mkdirSync(join(images, "versions", "one"), { recursive: true });
	const png = await new Bun.Image(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64")).resize(32, 20).png().bytes();
	const encoded = await Promise.all(TESTED.map(async (version, at) => {
		const bytes = await new Bun.Image(png).resize(32 + at, 20).webp({ quality: 80 }).bytes();
		writeFileSync(join(images, "versions", "one", `${version}.webp`), bytes);
		return { image: "one", version, bytes: bytes.length, ms: 1, sha256: sha256(bytes) };
	}));
	writeFileSync(join(images, "cases.json"), JSON.stringify([{ id: "one", kind: "ui", sha256: "", questions: QUESTIONS }]));
	writeFileSync(join(images, "versions.json"), JSON.stringify(encoded));

	const agentDir = join(dir, ".omp", "agent");
	mkdirSync(agentDir, { recursive: true });
	const store = await AuthStorage.create(join(agentDir, "agent.db"));
	const expires = Date.now() + 10 * 60 * 60_000;
	const claims = Buffer.from(JSON.stringify({ "https://api.openai.com/auth": { chatgpt_account_id: "made-up" } })).toString("base64url");
	await store.credentials.set("anthropic", { type: "oauth", access: "sk-ant-oat01-made-up", refresh: "made-up", expires });
	await store.credentials.set("openai-codex", { type: "oauth", access: `e30.${claims}.made-up`, refresh: "made-up", expires, accountId: "made-up" });
	store.close();

	const arrived: { path: string; sha256: string }[] = [];
	const server = Bun.serve({
		port: 0, hostname: "localhost",
		async fetch(request) {
			const { pathname } = new URL(request.url);
			const bytes = await request.arrayBuffer();
			const encoding = request.headers.get("content-encoding");
			const body = new TextDecoder().decode(encoding === "zstd" ? Bun.zstdDecompressSync(bytes) : encoding === "gzip" ? Bun.gunzipSync(bytes) : bytes);
			const image = /"data":"([A-Za-z0-9+/=]{40,})"|data:image\/webp;base64,([A-Za-z0-9+/=]+)/.exec(body)!;
			arrived.push({ path: pathname, sha256: sha256(Buffer.from(image[1] ?? image[2]!, "base64")) });
			const text = '{"T1": "AB12"}';
			if (pathname === "/v1/messages") return events([
				{ type: "message_start", message: { id: "local", type: "message", role: "assistant", model: "claude-opus-5-6", content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } },
				{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
				{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
				{ type: "content_block_stop", index: 0 },
				{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 9 } },
				{ type: "message_stop" },
			]);
			const item = { type: "message", id: "msg_1", role: "assistant", status: "completed", content: [{ type: "output_text", text, annotations: [] }] };
			return events([
				{ type: "response.created", response: { id: "resp_1", status: "in_progress" } },
				{ type: "response.output_item.added", output_index: 0, item: { ...item, status: "in_progress", content: [] } },
				{ type: "response.content_part.added", output_index: 0, content_index: 0, item_id: "msg_1", part: { type: "output_text", text: "", annotations: [] } },
				{ type: "response.output_text.delta", output_index: 0, content_index: 0, item_id: "msg_1", delta: text },
				{ type: "response.output_item.done", output_index: 0, item },
				{ type: "response.completed", response: { id: "resp_1", status: "completed", output: [item], usage: { input_tokens: 90, output_tokens: 9, total_tokens: 99 } } },
			]);
		},
	});
	cleanups.push(() => server.stop(true));
	const file = join(dir, "requests.json");
	writeFileSync(file, JSON.stringify({ allowance, model: "images", maxRuns: 9, earlier: sent ? [{ what: "before", sent, estimate: false }] : [], runs: [] }));
	const run = join(dir, "run-1");
	return {
		arrived, encoded, file,
		replies: () => readReplies(join(run, "replies.jsonl")),
		start: (most = Number.MAX_SAFE_INTEGER) => liveImages({ images, run, agentDir, most, upstream: { url: `http://localhost:${server.port}` } }),
	};
}

const ALL = TESTED.length * PASSES * MODELS.length;

// The sandbox that holds the requests back is a macOS program.
const onMac = test.skipIf(process.platform !== "darwin");

onMac("each version reaches each model unchanged, and a run that starts again sends only what is missing", async () => {
	const { arrived, encoded, file, replies, start } = await rehearsal();
	expect(await start(5)).toBe(0);
	expect(replies()).toHaveLength(5);
	expect(await start()).toBe(0);
	expect(readRequests(file).runs).toEqual([{ id: "run-1", sent: ALL }]);
	for (const path of ["/v1/messages", "/backend-api/codex/responses"]) {
		expect(arrived.filter(one => one.path === path).map(one => one.sha256).sort()).toEqual(encoded.flatMap(one => Array(PASSES).fill(one.sha256)).sort());
	}
	expect(replies().map(reply => reply.text)).toEqual(Array(ALL).fill('{"T1": "AB12"}'));
}, 60_000);

onMac("no request leaves past the 1,200 approved ones", async () => {
	const { arrived, file, start } = await rehearsal({ sent: 1197 });
	expect(await start()).not.toBe(0);
	expect(arrived).toHaveLength(3);
	expect(readRequests(file).runs).toEqual([{ id: "run-1", sent: 3 }]);
}, 60_000);

onMac("an approval for the coach pays for no image request", async () => {
	const { arrived, start } = await rehearsal({ allowance: "coach" });
	expect(await start()).not.toBe(0);
	expect(arrived).toEqual([]);
}, 60_000);

test("an answer counts in any of its right forms, and text around the JSON does not matter", () => {
	const question = { id: "T2", about: "text", ask: "", answer: "Position & Homing Indicator", accept: ["4th"] } as const;
	expect(readAnswers('Here:\n```json\n{"T2": "position & homing indicator"}\n```').T2).toBe("position & homing indicator");
	expect(isRight({ ...question, accept: ["4th"] }, "POSITION & HOMING INDICATOR")).toBe(true);
	expect(isRight({ ...question, accept: ["4th"] }, "4TH")).toBe(true);
	expect(isRight({ ...question, accept: ["4th"] }, "Position Indicator")).toBe(false);
	expect(readAnswers("I cannot see it")).toEqual({});
});

test("an image kind takes the smallest version that loses no answer on either model", () => {
	const score = (right: number): Score => ({ passes: [], right, asked: 72 });
	const pick = (rows: Record<string, [number, number]>) => choose({
		baseline: "lossless-full", models: ["a", "b"],
		scores: new Map(Object.entries(rows).map(([version, [a, b]]) => [version, new Map([["a", score(a)], ["b", score(b)]])])),
		bytes: new Map([["lossless-full", 900], ["q90-full", 200], ["q60-full", 100]]),
	}).version;
	expect(pick({ "lossless-full": [70, 60], "q90-full": [70, 61], "q60-full": [72, 59] })).toBe("q90-full");
	expect(pick({ "lossless-full": [70, 60], "q90-full": [69, 60], "q60-full": [50, 50] })).toBe("lossless-full");
	expect(pick({ "lossless-full": [70, 35], "q90-full": [70, 40], "q60-full": [70, 40] })).toBe("lossless-full");
});
