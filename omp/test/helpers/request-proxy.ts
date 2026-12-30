import { Database } from "bun:sqlite";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

/** What one approval covers. A new approval starts a new file. */
const RUN_LIMIT = 60;
const TOTAL_LIMIT = 240;

const UPSTREAM = "https://api.anthropic.com";
/** The header of an answer that the proxy gave itself, because it did not forward the request. */
export const REFUSED = "x-request-refused";

/** The file that holds an approval and what was sent under it. */
interface RequestFile {
	/** The one model it covers, as `provider/id:level`. */
	model: string;
	/** How many runs may start. */
	maxRuns: number;
	/** Requests that left before this proxy counted them. They belong to no run, and count in the total. */
	earlier: { what: string; sent: number; estimate: boolean }[];
	runs: { id: string; sent: number }[];
}

const isCount = (value: unknown) => Number.isSafeInteger(value) && (value as number) >= 0;

/** Reads the file. A missing or broken one throws, because it cannot say that nothing was sent. */
export function readRequests(file: string): RequestFile {
	const state = JSON.parse(readFileSync(file, "utf8")) as RequestFile;
	const valid = typeof state?.model === "string" && isCount(state.maxRuns) &&
		Array.isArray(state.earlier) && state.earlier.every(item => isCount(item?.sent)) &&
		Array.isArray(state.runs) && state.runs.every(run => typeof run?.id === "string" && isCount(run.sent)) &&
		new Set(state.runs.map(run => run.id)).size === state.runs.length;
	if (!valid) throw new Error(`${file} does not hold a count of requests`);
	return state;
}

/** Counts one more request of `run` on disk, or throws. A run that starts again under its id goes on from its count. */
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

/** Headers of one connection, not of the request. `fetch` sets its own. */
const HOP_HEADERS = ["host", "connection", "content-length", "transfer-encoding", "keep-alive", "proxy-authorization", "proxy-connection"];

/**
 * The only way out for a live check. It takes model requests for the approved model, counts each one on disk before it
 * forwards it, and refuses everything else. It tries once, follows no redirect, and keeps or logs nothing of a request.
 * `upstream` stands in for the provider in a test.
 */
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
				// omp compresses a long body. The proxy reads a copy, and forwards what it got.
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
				// A connection of its own: Bun sends a request again when a kept connection turns out to be closed.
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

/** Holds the approval `file` for this process, or throws while another one does. The system ends the lock with the process, however it ends. */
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

// Its own process, outside the sandbox of the check. It ends with the process that started it, whose pipe is its input.
if (import.meta.main) {
	const options = JSON.parse(process.argv[2]!) as Parameters<typeof startRequestProxy>[0];
	const lock = lockRequests(options.file);
	const proxy = startRequestProxy(options);
	// The check must fail to reach this one. A check that reaches it runs outside the sandbox.
	const forbidden = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => new Response("reached") });
	console.log(JSON.stringify({ port: proxy.port, forbidden: forbidden.port }));
	for await (const _ of Bun.stdin.stream()) { /* Nothing is sent. The end of the input is the signal. */ }
	lock.close();
	process.exit(0);
}
