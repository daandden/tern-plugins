import { $ } from "bun";
import { afterEach, beforeAll, describe, expect, test } from "bun:test";
import { completeSimple } from "@oh-my-pi/pi-ai";
import { AuthStorage, initTheme, ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { resolveModelOverride } from "@oh-my-pi/pi-coding-agent/config/model-resolver";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { checkPrompts, coachReport, readReplies, scoreReply } from "./helpers/coach-check";
import { borrowLogin } from "./helpers/coach-login";
import { coachPrompts, labeled } from "./helpers/coach-prompts";
import { onlyPorts } from "./helpers/limited-run";
import { liveCoach } from "./helpers/live-coach";
import { readRequests, REFUSED, startRequestProxy } from "./helpers/request-proxy";

const cleanups: (() => unknown)[] = [];
beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});
afterEach(async () => {
	for (const cleanup of cleanups.splice(0).reverse()) await cleanup();
});

const MODEL = "anthropic/claude-opus-5-6:low";
/** omp tells a login from an API key by how it starts. */
const ACCESS = "sk-ant-oat01-made-up";
const CLEAN = 'No mistakes\nRight: ["open the file"]';
const prompt = (id: string, marked = "open «the file»") => labeled({ id, habit: "articles", marked });

function folder(): string {
	const dir = realpathSync(mkdtempSync(join(tmpdir(), "coach-check-")));
	cleanups.push(() => rmSync(dir, { recursive: true, force: true }));
	return dir;
}

async function makeCertificate(dir: string) {
	await $`openssl req -x509 -newkey rsa:2048 -nodes -days 2 -subj /CN=localhost -addext subjectAltName=DNS:localhost -keyout key.pem -out cert.pem`.cwd(dir).quiet();
	return { cert: readFileSync(join(dir, "cert.pem"), "utf8"), key: readFileSync(join(dir, "key.pem"), "utf8") };
}

function provider(answer: (request: { prompt: string; count: number }) => string | number | Response = () => CLEAN, tls?: { cert: string; key: string }) {
	const dir = folder();
	const file = join(dir, "requests.json");
	const arrived: { counted: number; authorization: string | null }[] = [];
	const sent = () => {
		const { earlier, runs } = readRequests(file);
		return [...earlier, ...runs].reduce((total, item) => total + item.sent, 0);
	};
	const server = Bun.serve({
		port: 0, hostname: "localhost", tls,
		async fetch(request) {
			arrived.push({ counted: sent(), authorization: request.headers.get("authorization") });
			const bytes = await request.arrayBuffer();
			const body = JSON.parse(new TextDecoder().decode(request.headers.has("content-encoding") ? Bun.gunzipSync(bytes) : bytes)) as { model: string; messages?: { content: unknown }[] };
			const last = body.messages?.at(-1)?.content ?? "";
			const reply = answer({ prompt: typeof last === "string" ? last : (last as { text: string }[]).map(part => part.text).join(""), count: arrived.length });
			if (reply instanceof Response) return reply;
			if (typeof reply === "number") return Response.json({ type: "error", error: { type: "api_error", message: "busy" } }, { status: reply, headers: { "retry-after-ms": "1" } });
			return new Response([
				{ type: "message_start", message: { id: `local-${arrived.length}`, type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1 } } },
				{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
				{ type: "content_block_delta", index: 0, delta: { type: "text_delta", text: reply } },
				{ type: "content_block_stop", index: 0 },
				{ type: "message_delta", delta: { stop_reason: "end_turn" }, usage: { output_tokens: 200 } },
				{ type: "message_stop" },
			].map(event => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(""), { headers: { "content-type": "text/event-stream" } });
		},
	});
	cleanups.push(() => server.stop(true));
	const upstream = { url: `${tls ? "https" : "http"}://localhost:${server.port}`, ca: tls?.cert };
	const before = (runs: Record<string, number> = {}, { model = MODEL, maxRuns = 4, earlier = 0 } = {}) => writeFileSync(file, JSON.stringify({
		model, maxRuns, earlier: earlier ? [{ what: "before", sent: earlier, estimate: true }] : [], runs: Object.entries(runs).map(([id, sent]) => ({ id, sent })),
	}));
	before();
	return {
		dir, file, arrived, sent, before, upstream,
		start: (run: string, to = upstream) => {
			const proxy = startRequestProxy({ file, run, upstream: to });
			cleanups.push(() => proxy.stop(true));
			return proxy.port!;
		},
		replies: () => readReplies(join(dir, "replies.jsonl")),
	};
}

async function send(port: number, { method = "POST", path = "/v1/messages", body = { model: "claude-opus-5-6" } as unknown } = {}) {
	const answer = await fetch(`http://127.0.0.1:${port}${path}`, { method, ...(method === "POST" && { body: typeof body === "string" ? body : JSON.stringify(body) }) });
	return { status: answer.status, refused: answer.headers.has(REFUSED), text: await answer.text() };
}

async function client(dir: string, model = MODEL) {
	writeFileSync(join(dir, "models.yml"), JSON.stringify({ providers: {
		local: { baseUrl: "http://localhost:1", apiKey: "made-up", api: "anthropic-messages", models: [{ id: "looping", name: "looping", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 100000, maxTokens: 4096 }] },
	} }));
	const login = await AuthStorage.create(":memory:");
	await login.credentials.set("anthropic", { type: "api_key", key: "made-up" });
	cleanups.push(() => login.close());
	const registry = new ModelRegistry(login, join(dir, "models.yml"));
	const settings = Settings.isolated();
	settings.setModelRole("smol", model);
	return {
		registry,
		check: (prompts: Parameters<typeof checkPrompts>[0]["prompts"], proxy: number) => checkPrompts({ prompts, registry, settings, proxy, file: join(dir, "replies.jsonl") }),
	};
}

describe("the request proxy of the live coach check", () => {
	test("each request is on disk before it leaves, and the coach's check goes through", async () => {
		const local = provider();
		const omp = await client(local.dir);
		await omp.check([prompt("a"), prompt("b")], local.start("run-1"));
		expect(local.arrived.map(request => request.counted)).toEqual([1, 2]);
		expect(local.replies()).toMatchObject([
			{ id: "a", kind: "reply", response: "local-1", model: "anthropic/claude-opus-5-6", text: CLEAN, output: 200, cap: 2000 },
			{ id: "b", kind: "reply", response: "local-2" },
		]);
	});

	test("omp's follow-up to a repeated reply counts as one more request", async () => {
		const asked: string[] = [];
		const local = provider(({ prompt }) => {
			asked.push(prompt);
			return prompt === "open the file" ? "Better: the same sentence comes back again and again, with nothing new in it at all. ".repeat(40) : CLEAN;
		});
		local.before({}, { model: "local/looping" });
		const omp = await client(local.dir, "local/looping");
		await omp.check([prompt("a")], local.start("run-1"));
		expect(asked).toEqual(["open the file", expect.stringContaining("repeat")]);
		expect(local.sent()).toBe(2);
	});

	test("every try after an error counts, and the check itself tries once", async () => {
		const local = provider(({ count }) => count < 3 ? 529 : CLEAN);
		const port = local.start("run-1");
		const omp = await client(local.dir);
		const { model } = resolveModelOverride([MODEL], omp.registry);
		const tried = await completeSimple(model!, { messages: [{ role: "user", content: "hi", timestamp: 0 }] }, {
			apiKey: "made-up", maxTokens: 100,
			fetch: (input, init) => fetch(`http://127.0.0.1:${port}${new URL(String(input)).pathname}`, { method: "POST", headers: init?.headers, body: init?.body }),
		});
		expect(tried.stopReason).toBe("stop");
		expect(local.sent()).toBe(3);

		const failing = provider(() => 529);
		await (await client(failing.dir)).check([prompt("a")], failing.start("run-1"));
		expect(failing.arrived).toHaveLength(1);
		expect(failing.replies()).toMatchObject([{ id: "a", kind: "failed" }]);
	});

	test("parallel requests cannot pass 60 in a run together", async () => {
		const local = provider();
		local.before({ "run-1": 57 });
		const port = local.start("run-1");
		const answers = await Promise.all(Array.from({ length: 12 }, () => send(port)));
		expect(answers.filter(answer => answer.status === 200)).toHaveLength(3);
		expect(answers.filter(answer => answer.refused && answer.text.includes("60"))).toHaveLength(9);
		expect(local.arrived).toHaveLength(3);
		expect(local.sent()).toBe(60);
	});

	test("a run that starts again goes on from its count and leaves out what it has", async () => {
		const local = provider();
		local.before({ "run-1": 58 });
		const omp = await client(local.dir);
		await omp.check([prompt("a")], local.start("run-1"));
		await omp.check([prompt("a"), prompt("b"), prompt("c"), prompt("d")], local.start("run-1"));
		expect(local.arrived.map(request => request.counted)).toEqual([59, 60]);
		expect(local.replies().map(reply => reply.id)).toEqual(["a", "b"]);
		expect(coachReport([prompt("a"), prompt("b"), prompt("c"), prompt("d")], local.replies())).toContain("read 2, failed 0, not run 2 (c, d)");
	});

	test("240 in total and the number of runs hold, with what left before", async () => {
		const local = provider();
		local.before({ "run-1": 60, "run-2": 60, "run-3": 50 }, { earlier: 69 });
		const third = local.start("run-3");
		expect(await send(third)).toMatchObject({ status: 200 });
		expect(await send(third)).toMatchObject({ refused: true, text: expect.stringContaining("240") });
		local.before({ "run-1": 1, "run-2": 1 }, { maxRuns: 2 });
		expect(await send(local.start("run-3"))).toMatchObject({ refused: true, text: expect.stringContaining("2 runs") });
		expect(local.arrived).toHaveLength(1);
	});

	test.each([["missing", undefined], ["cut off", '{"model": "anthropic/claude-opus-5-6:low", "maxRuns": 4, "ru'], ["of another shape", `{"model": "${MODEL}", "maxRuns": 4, "earlier": [], "runs": [{"id": "run-1", "sent": "3"}]}`]])(
		"a count that is %s stops every request",
		async (_name, content) => {
			const local = provider();
			if (content === undefined) rmSync(local.file);
			else writeFileSync(local.file, content);
			expect(await send(local.start("run-1"))).toMatchObject({ status: 403, refused: true });
			expect(local.arrived).toEqual([]);
			expect(existsSync(local.file) ? readFileSync(local.file, "utf8") : undefined).toBe(content);
		},
	);

	test("anything but a request to the approved model is refused and not counted", async () => {
		const local = provider();
		const port = local.start("run-1");
		for (const request of [
			{ method: "GET" }, { method: "PUT" }, { path: "/v1/messages/count_tokens" }, { path: "/v1/oauth/token" }, { path: "/v1/messages?to=else" },
			{ body: { model: "claude-opus-5-6-fast" } }, { body: {} }, { body: "not json" },
		]) expect(await send(port, request)).toMatchObject({ status: 403, refused: true });
		expect(local.arrived).toEqual([]);
		expect(local.sent()).toBe(0);
	});

	test("a redirect is not followed, and a certificate that nobody signed ends the request", async () => {
		const elsewhere = provider();
		const local = provider(() => new Response(null, { status: 307, headers: { location: `${elsewhere.upstream.url}/v1/messages` } }));
		expect(await send(local.start("run-1"))).toMatchObject({ status: 502 });
		expect(local.arrived).toHaveLength(1);
		expect(elsewhere.arrived).toEqual([]);

		const secure = provider(undefined, await makeCertificate(folder()));
		expect(await send(secure.start("run-1", { url: secure.upstream.url, ca: undefined }))).toMatchObject({ status: 502 });
		expect(secure.arrived).toEqual([]);
		expect(await send(secure.start("run-1"))).toMatchObject({ status: 200 });
	});
});

test("a counted request is not lost on a kept connection that the provider closes", async () => {
	const dir = folder();
	const certificate = await makeCertificate(dir);
	writeFileSync(join(dir, "requests.json"), JSON.stringify({ model: MODEL, maxRuns: 1, earlier: [], runs: [] }));
	const arrived: string[] = [];
	const server = Bun.listen<{ text: string; answered: boolean }>({ hostname: "localhost", port: 0, tls: certificate, socket: {
		open(socket) { socket.data = { text: "", answered: false }; },
		data(socket, data) {
			socket.data.text += data.toString();
			const id = /"id":"(\w+)"/.exec(socket.data.text)?.[1];
			if (!id) return;
			arrived.push(id);
			if (socket.data.answered) return void socket.end();
			socket.data = { text: "", answered: true };
			socket.write("HTTP/1.1 200 OK\r\ncontent-length: 2\r\n\r\nok");
		},
	} });
	cleanups.push(() => server.stop(true));
	const proxy = startRequestProxy({ file: join(dir, "requests.json"), run: "run-1", upstream: { url: `https://localhost:${server.port}`, ca: certificate.cert } });
	cleanups.push(() => proxy.stop(true));
	const body = (id: string) => ({ body: { model: "claude-opus-5-6", id } });
	expect(await send(proxy.port!, body("one"))).toMatchObject({ status: 200 });
	expect(await send(proxy.port!, body("two"))).toMatchObject({ status: 200 });
	expect(arrived).toEqual(["one", "two"]);
});

async function madeUpLogin(minutes: number) {
	const agentDir = join(folder(), ".omp", "agent");
	mkdirSync(agentDir, { recursive: true });
	writeFileSync(join(agentDir, "config.yml"), `modelRoles:\n  smol: ${MODEL}\n`);
	const store = await AuthStorage.create(join(agentDir, "agent.db"));
	await store.credentials.set("anthropic", { type: "oauth", access: ACCESS, refresh: "made-up-refresh", expires: Date.now() + minutes * 60_000 });
	store.close();
	const rows = async () => {
		const opened = await AuthStorage.create(join(agentDir, "agent.db"));
		try {
			await opened.credentials.reload();
			return JSON.stringify(opened.credentials.list("anthropic"));
		} finally {
			opened.close();
		}
	};
	return { agentDir, rows };
}

describe("the login of the live coach check", () => {
	test("a login that the provider rejects, and one that cannot be renewed, stay as they are in the store", async () => {
		const { agentDir, rows } = await madeUpLogin(600);
		const before = await rows();
		expect(before).toContain("made-up-refresh");
		const local = provider(() => Response.json({ type: "error", error: { type: "authentication_error", message: "OAuth token has been revoked" } }, { status: 401 }));
		const login = await borrowLogin(agentDir, "anthropic");
		cleanups.push(() => login.close());
		expect(JSON.stringify(login.credentials.list("anthropic"))).not.toContain("made-up-refresh");
		const registry = new ModelRegistry(login, join(local.dir, "models.yml"));
		const settings = Settings.isolated();
		settings.setModelRole("smol", MODEL);
		await checkPrompts({ prompts: [prompt("a")], registry, settings, proxy: local.start("run-1"), file: join(local.dir, "replies.jsonl") });
		expect(local.replies()).toMatchObject([{ kind: "failed" }]);
		await expect(login.oauth.refresh(login.credentials.list("anthropic")[0]!.id)).rejects.toThrow("never renews");
		expect(await rows()).toBe(before);
	});

	test("a login that ends within the run is not used", async () => {
		const { agentDir } = await madeUpLogin(50);
		await expect(borrowLogin(agentDir, "anthropic")).rejects.toThrow("ends too soon");
	});
});

describe.skipIf(process.platform !== "darwin")("the sandbox of the live coach check", () => {
	test("nothing gets out but through the one port, also not from a child process", async () => {
		const dir = folder();
		let reached = 0;
		const listen = () => Bun.listen({ port: 0, hostname: "127.0.0.1", socket: { open(socket) { reached++; socket.end("HTTP/1.1 200 OK\r\ncontent-length: 2\r\nconnection: close\r\n\r\nok"); }, data() {} } });
		const [open, shut] = [listen(), listen()];
		cleanups.push(() => open.stop(true), () => shut.stop(true));
		writeFileSync(join(dir, "exits.ts"), `
			import * as http from "node:http"; import * as https from "node:https"; import * as http2 from "node:http2"; import * as net from "node:net";
			const [open, shut] = process.argv.slice(2);
			const settle = emitter => new Promise(done => { for (const name of ["connect", "response"]) emitter.on(name, () => done(true)); emitter.on("error", () => done(false)); });
			const results = {
				allowed: await fetch("http://127.0.0.1:" + open).then(() => true, () => false),
				fetch: await fetch("http://127.0.0.1:" + shut).then(() => true, () => false),
				http: await settle(http.get("http://127.0.0.1:" + shut)),
				https: await settle(https.get("https://127.0.0.1:" + shut)),
				http2: await settle(http2.connect("http://127.0.0.1:" + shut)),
				socket: await settle(net.connect(Number(shut), "127.0.0.1")),
				websocket: await new Promise(done => { const socket = new WebSocket("ws://127.0.0.1:" + shut); socket.onopen = () => done(true); socket.onerror = () => done(false); }),
				child: await Bun.spawn(["/usr/bin/curl", "-s", "-m", "5", "http://127.0.0.1:" + shut]).exited === 0,
				names: await settle(net.connect("/var/run/mDNSResponder")),
			};
			console.log(JSON.stringify(results));
			process.exit(0);
		`);
		const run = Bun.spawn(["/usr/bin/sandbox-exec", "-p", onlyPorts([open.port]), process.execPath, join(dir, "exits.ts"), String(open.port), String(shut.port)], { stdout: "pipe", stderr: "inherit" });
		expect(JSON.parse(await new Response(run.stdout).text())).toEqual({
			allowed: true, fetch: false, http: false, https: false, http2: false, socket: false, websocket: false, child: false, names: false,
		});
		expect(reached).toBe(1);
	});

	test("a whole rehearsal checks every prompt, and leaves the login and the count's limits alone", async () => {
		const { agentDir, rows } = await madeUpLogin(600);
		const before = await rows();
		const local = provider(() => 'No mistakes\nRight: []');
		expect(await liveCoach({ run: join(local.dir, "run-1"), agentDir, upstream: local.upstream })).toBe(0);
		expect(local.arrived.map(request => request.counted)).toEqual(coachPrompts.map((_, index) => index + 1));
		expect(new Set(local.arrived.map(request => request.authorization))).toEqual(new Set([`Bearer ${ACCESS}`]));
		expect(readReplies(join(local.dir, "run-1", "replies.jsonl")).map(reply => reply.id)).toEqual(coachPrompts.map(prompt => prompt.id));
		expect(readFileSync(join(local.dir, "run-1", "report.md"), "utf8")).toContain("failed 0, not run 0");
		expect(await rows()).toBe(before);
	}, 60_000);

	test("two launchers on one approval: one runs and the other sends nothing", async () => {
		const { agentDir } = await madeUpLogin(600);
		const local = provider(() => 'No mistakes\nRight: []');
		const ended = await Promise.allSettled(["run-1", "run-2"].map(run => liveCoach({ run: join(local.dir, run), agentDir, upstream: local.upstream })));
		expect(ended.map(end => end.status).toSorted()).toEqual(["fulfilled", "rejected"]);
		expect(ended.find(end => end.status === "rejected")).toMatchObject({ reason: { message: expect.stringContaining("nothing was sent") } });
		expect(readRequests(local.file).runs).toMatchObject([{ sent: coachPrompts.length }]);
		expect(local.arrived).toHaveLength(coachPrompts.length);
	}, 60_000);

	test("a killed proxy frees the approval, and a new launcher goes on from the count", async () => {
		const { agentDir } = await madeUpLogin(600);
		const local = provider(({ count }) => {
			if (count === 5) Bun.spawnSync(["/usr/bin/pkill", "-9", "-f", `request-proxy.ts.*${local.file}`]);
			return 'No mistakes\nRight: []';
		});
		const again = () => liveCoach({ run: join(local.dir, "run-1"), agentDir, upstream: local.upstream });
		expect(await again()).not.toBe(0);
		expect(local.arrived).toHaveLength(5);
		expect(local.sent()).toBe(5);
		expect(await again()).toBe(0);
		expect(local.arrived.map(request => request.counted)).toEqual(local.arrived.map((_, index) => index + 1));
		expect(local.arrived.length).toBeGreaterThan(5);
		expect(local.sent()).toBe(local.arrived.length);
	}, 60_000);

	test("the live check refuses to start outside the sandbox", async () => {
		const { agentDir } = await madeUpLogin(600);
		const local = provider();
		const blocked = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") });
		cleanups.push(() => blocked.stop(true));
		const live = JSON.stringify({ run: join(local.dir, "run-1"), agentDir, proxy: local.start("run-1"), blockedProbePort: blocked.port });
		const check = Bun.spawn([process.execPath, "test", "test/english-coach.live.test.ts"], { cwd: join(import.meta.dir, ".."), env: { ...process.env, OMP_TOOLS_LIVE_COACH: live }, stdout: "pipe", stderr: "pipe" });
		expect(await new Response(check.stderr).text()).toContain("outside its sandbox");
		expect(await check.exited).not.toBe(0);
		expect(local.arrived).toEqual([]);
	}, 30_000);
});

describe("the score of a reply against its labels", () => {
	const mixed = labeled({
		id: "mixed", habit: "articles", terms: ["lint"], unnatural: "like now",
		marked: "add {|a |the #articles}test for «the parser» in `src/a.ts`. it {fail|fails#subject-verb-agreement} on lint, and «an old test» stays ⟨like now⟩",
	});

	test("accepted fixes, right uses, a hint that gives the answer away and a wanted phrase", () => {
		const score = scoreReply(mixed, [
			"Better: add a test for the parser in [[COACH_1]]. it fails on lint, and an old test stays like now",
			"Fix 1 [articles]: add test → add a test", "Fix 2 [verb-form]: it fail → it fails",
			'Right: ["the parser", "an old test", "it"]',
			"Why 1: “test” đếm được", "Why 2: Agreement", "Hint 1: thêm a", 'Natural: ["like now", "as they are"]',
		].join("\n"));
		expect(score).toMatchObject({
			fixed: [{ accept: ["a ", "the "] }, { accept: ["fails"] }], missed: [], other: [], wrong: [], terms: [], silent: [],
			misfiled: [{ rule: "verb-form" }],
			right: { labeled: 2, counted: 2, notListed: [], notConfirmed: [], wrong: [], list: true },
			slips: { counted: 1, labeled: 1 },
			hints: { missing: 1, caught: [expect.stringContaining("thêm a")], shown: [] },
			phrase: { words: "like now", phrase: "as they are", wanted: true },
		});
		expect(score.reasons.foreign).toEqual([expect.stringContaining("Agreement")]);
	});

	test("missed slips, other wordings, changed right words and terms, and a cut-off list", () => {
		const score = scoreReply(mixed, [
			"Better: add test for a parser in [[COACH_1]], it failed on linting, and an old test stays like now",
			"Fix 1 [articles]: for the parser → for a parser", "Fix 2 [verb-tense]: it fail → it failed", "Fix 3 [word-choice]: on lint → on linting",
			'Right: ["an old',
		].join("\n"));
		expect(score.missed).toEqual([expect.stringContaining("test")]);
		expect(score.other).toMatchObject([{ after: "failed" }]);
		expect(score.wrong).toMatchObject([{ after: "a" }, { after: "linting" }]);
		expect(score.terms).toMatchObject([{ before: "lint", after: "linting" }]);
		expect(score.punctuation).toHaveLength(1);
		expect(score.right.list).toBe(false);
	});

	test("a right use that the coach counts at a place that is wrong", () => {
		const wrong = labeled({ id: "wrong", habit: "articles", marked: "i like {the |#articles}coffee and «the tea»" });
		const score = scoreReply(wrong, 'No mistakes\nRight: ["the coffee"]');
		expect(score.right).toMatchObject({ counted: 1, notListed: ["the tea"], wrong: ["the coffee"] });
		expect(score.missed).toHaveLength(1);
	});
});
