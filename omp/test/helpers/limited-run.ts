import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { type AllowanceName, REFUSED } from "./request-proxy";

/** macOS looks names up through a system socket, so a rule that denies only IP addresses would let lookups out. */
export const onlyPorts = (ports: readonly number[]) =>
	`(version 1)(allow default)(deny network-outbound)${ports.map(port => `(allow network-outbound (remote ip "localhost:${port}"))`).join("")}`;

export interface LimitedRun {
	run: string;
	agentDir: string;
	proxy: number;
	blockedProbePort: number;
}

export interface LimitedRunOptions {
	/** The run folder. The approval's `requests.json` stands beside it. */
	run: string;
	agentDir?: string;
	upstream?: { url: string; ca?: string };
}

/** Runs `command` in a sandbox whose only way out is the proxy that counts requests. It gets its `LimitedRun`, and the fields of `extra`, as JSON in `variable`. */
export async function limitedRun({ run, agentDir = join(homedir(), ".omp", "agent"), upstream }: LimitedRunOptions, { allowance, command, variable, extra }: { allowance: AllowanceName; command: string[]; variable: string; extra?: object }): Promise<number> {
	if (process.platform !== "darwin") throw new Error("The live check needs the sandbox of macOS");
	mkdirSync(run, { recursive: true });
	run = realpathSync(run);
	agentDir = realpathSync(agentDir);
	const file = join(dirname(run), "requests.json");
	const proxyCommand = [process.execPath, join(import.meta.dir, "request-proxy.ts"), JSON.stringify({ file, run: basename(run), upstream, allowance })];
	const proxy = Bun.spawn(upstream ? ["/usr/bin/sandbox-exec", "-p", onlyPorts([Number(new URL(upstream.url).port)]), ...proxyCommand] : proxyCommand, {
		stdin: "pipe", stdout: "pipe", stderr: "inherit",
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
	});
	try {
		const { value } = await proxy.stdout.getReader().read();
		if (!value) throw new Error("The request proxy did not start, so nothing was sent");
		const { port, blockedProbePort } = JSON.parse(new TextDecoder().decode(value)) as { port: number; blockedProbePort: number };
		const live: LimitedRun = { run, agentDir, proxy: port, blockedProbePort };
		const sandbox = `${onlyPorts([port])}(deny file-write* (subpath ${JSON.stringify(dirname(agentDir))}) (literal ${JSON.stringify(file)}) (literal ${JSON.stringify(`${file}.new`)}))`;
		const check = Bun.spawn(["/usr/bin/sandbox-exec", "-p", sandbox, ...command], {
			cwd: join(import.meta.dir, "../.."), stdin: "ignore", stdout: "inherit", stderr: "inherit",
			env: { ...process.env, [variable]: JSON.stringify({ ...extra, ...live }) },
		});
		return await check.exited;
	} finally {
		proxy.stdin.end();
		await proxy.exited;
	}
}

/** Fails when this process is outside the sandbox of `limitedRun`, where nothing would hold its requests back. */
export async function requireSandbox({ proxy, blockedProbePort }: LimitedRun): Promise<void> {
	if ((await fetch(`http://127.0.0.1:${proxy}/`)).status !== 403) throw new Error("The request proxy does not answer");
	const outside = await fetch(`http://127.0.0.1:${blockedProbePort}/`).then(() => true, () => false);
	if (outside) throw new Error("This check runs outside its sandbox, so nothing would hold its requests back");
}

/**
 * A fetch for omp that sends its provider requests to the proxy. `check` sees a request before it leaves and can stop it
 * with an error, and `received` sees the answer and whether the proxy refused the request.
 */
export const viaProxy = (proxy: number, { check, received }: {
	check?: (request: { headers: Headers; body: ArrayBuffer }) => unknown;
	received?: (answer: Response, refused: boolean) => unknown;
}) => async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
	const { pathname, search } = new URL(input instanceof Request ? input.url : input);
	const { method, headers, body, signal } = init ?? {};
	await check?.({ headers: new Headers(headers), body: await new Response(body).arrayBuffer() });
	const answer = await fetch(`http://127.0.0.1:${proxy}${pathname}${search}`, { method, headers, body, signal, redirect: "error" });
	received?.(answer, answer.headers.has(REFUSED));
	return answer;
};
