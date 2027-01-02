import { Database } from "bun:sqlite";
import { readFileSync, renameSync, writeFileSync } from "node:fs";

/** What the user approved for one kind of live check. A route without a model takes the one in the request file. */
interface Allowance {
	perRun: number;
	total: number;
	routes: Readonly<Record<string, { origin: string; model?: string }>>;
}

const ALLOWANCES = {
	coach: { perRun: 60, total: 240, routes: { "/v1/messages": { origin: "https://api.anthropic.com" } } },
	images: {
		perRun: 1200, total: 1200, routes: {
			"/v1/messages": { origin: "https://api.anthropic.com", model: "claude-opus-5-6" },
			"/backend-api/codex/responses": { origin: "https://chatgpt.com", model: "gpt-6.3-astra" },
		},
	},
} satisfies Record<string, Allowance>;
export type AllowanceName = keyof typeof ALLOWANCES;

export const REFUSED = "x-request-refused";

interface RequestFile {
	/** The check that the approval is for. An approval without it is for the coach. */
	allowance?: AllowanceName;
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

function countRequest(file: string, id: string, name: AllowanceName): void {
	const { perRun, total: limit } = ALLOWANCES[name];
	const state = readRequests(file);
	if ((state.allowance ?? "coach") !== name) throw new Error(`${file} approves another live check`);
	let run = state.runs.find(run => run.id === id);
	if (!run) {
		if (state.runs.length >= state.maxRuns) throw new Error(`${state.maxRuns} runs are allowed, and all of them started`);
		state.runs.push(run = { id, sent: 0 });
	}
	if (run.sent >= perRun) throw new Error(`this run sent its ${perRun} requests`);
	if ([...state.earlier, ...state.runs].reduce((total, item) => total + item.sent, 0) >= limit) {
		throw new Error(`the ${limit} approved requests are sent`);
	}
	run.sent++;
	writeFileSync(`${file}.new`, JSON.stringify(state, null, "\t"));
	renameSync(`${file}.new`, file);
}

const HOP_HEADERS = ["host", "connection", "content-length", "transfer-encoding", "keep-alive", "proxy-authorization", "proxy-connection"];

const DECODERS: Record<string, (body: ArrayBuffer) => Uint8Array | Promise<Uint8Array>> = { gzip: body => Bun.gunzipSync(body), zstd: body => Bun.zstdDecompress(body) };

/** The JSON of a request body. omp 19.9.1 compresses most of them, with gzip for Anthropic and zstd for Codex. */
export async function readBody(body: ArrayBuffer, encoding: string | null): Promise<unknown> {
	if (encoding === null) return JSON.parse(new TextDecoder().decode(body));
	if (!Object.hasOwn(DECODERS, encoding)) throw new Error("the body has an unknown encoding");
	return JSON.parse(new TextDecoder().decode(await DECODERS[encoding]!(body)));
}

export function startRequestProxy({ file, run, upstream, allowance: name = "coach" }: { file: string; run: string; upstream?: { url: string; ca?: string }; allowance?: AllowanceName }) {
	const allowance: Allowance = ALLOWANCES[name];
	const refuse = (status: number, message: string) =>
		Response.json({ type: "error", error: { type: "invalid_request_error", message: `Not sent: ${message}` } }, { status, headers: { [REFUSED]: "1" } });
	return Bun.serve({
		port: 0,
		hostname: "127.0.0.1",
		idleTimeout: 0,
		async fetch(request) {
			const { pathname, search } = new URL(request.url);
			const route = Object.hasOwn(allowance.routes, pathname) ? allowance.routes[pathname] : undefined;
			if (request.method !== "POST" || !route || !["", "?beta=true"].includes(search)) {
				return refuse(403, `only POST ${Object.keys(allowance.routes).join(" or ")} is allowed`);
			}
			const body = await request.arrayBuffer();
			try {
				const { model } = await readBody(body, request.headers.get("content-encoding")) as { model?: unknown };
				if (model !== (route.model ?? /^[^/]+\/(.+?)(?::[a-z]+)?$/.exec(readRequests(file).model)?.[1])) return refuse(403, "only the approved model is allowed");
				countRequest(file, run, name);
			} catch (error) {
				return refuse(403, error instanceof Error ? error.message : String(error));
			}
			const headers = new Headers(request.headers);
			for (const name of HOP_HEADERS) headers.delete(name);
			try {
				// Bun 1.4.4 does not resend a POST, so on a kept connection that the provider closes a counted request would fail.
				const answer = await fetch(`${upstream?.url ?? route.origin}${pathname}${search}`, {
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
