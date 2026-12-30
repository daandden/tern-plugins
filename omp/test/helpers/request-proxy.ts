import { Database } from "bun:sqlite";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

const RUN_LIMIT = 60;
const TOTAL_LIMIT = 240;

const UPSTREAM = "https://api.anthropic.com";
export const REFUSED = "x-request-refused";

interface RequestFile {
	model: string;
	maxRuns: number;
	earlier: { what: string; sent: number; estimate: boolean }[];
	runs: { id: string; sent: number }[];
}

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

export function readRequests(file: string): RequestFile {
	const state = JSON.parse(readFileSync(file, "utf8")) as RequestFile;
	const valid = typeof state?.model === "string" && isCount(state.maxRuns) &&
		Array.isArray(state.earlier) && state.earlier.every(item => isCount(item?.sent)) &&
		Array.isArray(state.runs) && state.runs.every(run => typeof run?.id === "string" && isCount(run.sent)) &&
		new Set(state.runs.map(run => run.id)).size === state.runs.length;
	if (!valid) throw new Error(`${file} does not hold a count of requests`);
	return state;
}

function countRequest(file: string, id: string): void {
	const state = readRequests(file);
	let run = state.runs.find(run => run.id === id);
	if (!run) {
		if (state.runs.length >= state.maxRuns) throw new Error(`${state.maxRuns} runs are allowed, and all of them started`);
		state.runs.push(run = { id, sent: 0 });
	}
	if (run.sent >= RUN_LIMIT) throw new Error(`this run sent its ${RUN_LIMIT} requests`);
	if ([...state.earlier, ...state.runs].reduce((total, item) => total + item.sent, 0) >= TOTAL_LIMIT) {
		throw new Error(`the ${TOTAL_LIMIT} approved requests are sent`);
	}
	run.sent++;
	writeFileSync(`${file}.new`, JSON.stringify(state, null, "\t"));
	renameSync(`${file}.new`, file);
}

const HOP_HEADERS = ["host", "connection", "content-length", "transfer-encoding", "keep-alive", "proxy-authorization", "proxy-connection"];

export function startRequestProxy({ file, run, upstream }: { file: string; run: string; upstream?: { url: string; ca?: string } }) {
	const refuse = (status: number, message: string) =>
		Response.json({ type: "error", error: { type: "invalid_request_error", message: `Not sent: ${message}` } }, { status, headers: { [REFUSED]: "1" } });
	return Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		idleTimeout: 0,
		async fetch(request) {
			const { pathname, search } = new URL(request.url);
			if (request.method !== "POST" || pathname !== "/v1/messages" || !["", "?beta=true"].includes(search)) {
				return refuse(403, "only POST /v1/messages is allowed");
			}
			const body = await request.arrayBuffer();
			try {
				// omp gzips an Anthropic body of 1 KiB or more.
				const encoding = request.headers.get("content-encoding");
				if (encoding !== null && encoding !== "gzip") return refuse(403, "the body has an unknown encoding");
				const { model } = JSON.parse(new TextDecoder().decode(encoding ? Bun.gunzipSync(body) : body)) as { model?: unknown };
				if (model !== /^[^/]+\/(.+?)(?::[a-z]+)?$/.exec(readRequests(file).model)?.[1]) return refuse(403, "only the approved model is allowed");
				countRequest(file, run);
			} catch (error) {
				return refuse(403, error instanceof Error ? error.message : String(error));
			}
			const headers = new Headers(request.headers);
			for (const name of HOP_HEADERS) headers.delete(name);
			try {
				// Bun 1.4.4 does not resend a POST, so on a kept connection that the provider closes a counted request would fail.
				const answer = await fetch(`${upstream?.url ?? UPSTREAM}${pathname}${search}`, {
					method: "POST", headers, body, redirect: "manual", keepalive: false, decompress: false, timeout: false, signal: request.signal,
					...(upstream?.ca && { tls: { ca: upstream.ca } }),
				} as RequestInit);
				if (answer.status >= 300 && answer.status < 400) return Response.json({ error: { message: "The provider answered with a redirect" } }, { status: 502 });
				return new Response(answer.body, { status: answer.status, headers: answer.headers });
			} catch (error) {
				return Response.json({ error: { message: `The provider did not answer: ${(error as { code?: string }).code ?? "failed"}` } }, { status: 502 });
			}
		},
	});
}

function lockRequests(file: string): Database {
	const lock = new Database(`${file}.lock`);
	lock.run("PRAGMA busy_timeout = 0");
	try {
		// Only one process gets the write lock. An exclusive one can fail for both when two start at once.
		lock.run("BEGIN IMMEDIATE");
	} catch {
		throw new Error(`Another live check uses ${file}`);
	}
	return lock;
}

if (import.meta.main) {
	const options = JSON.parse(process.argv[2]!) as Parameters<typeof startRequestProxy>[0];
	const lock = lockRequests(options.file);
	const proxy = startRequestProxy(options);
	const blocked = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") });
	console.log(JSON.stringify({ port: proxy.port, blockedProbePort: blocked.port }));
	for await (const _ of Bun.stdin.stream()) { }
	lock.close();
	process.exit(0);
}
