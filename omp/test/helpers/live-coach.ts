import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const here = import.meta.dir;

/** macOS looks names up through a system socket, so a rule that denies only IP addresses would let lookups out. */
export const onlyPorts = (ports: readonly number[]) =>
	`(version 1)(allow default)(deny network-outbound)${ports.map(port => `(allow network-outbound (remote ip "localhost:${port}"))`).join("")}`;

export interface LiveCoach {
	run: string;
	agentDir: string;
	proxy: number;
	blockedProbePort: number;
}

export async function liveCoach({ run, agentDir = join(homedir(), ".omp", "agent"), upstream }: { run: string; agentDir?: string; upstream?: { url: string; ca?: string } }): Promise<number> {
	if (process.platform !== "darwin") throw new Error("The live check needs the sandbox of macOS");
	mkdirSync(run, { recursive: true });
	run = realpathSync(run);
	agentDir = realpathSync(agentDir);
	const file = join(dirname(run), "requests.json");
	const command = [process.execPath, join(here, "request-proxy.ts"), JSON.stringify({ file, run: basename(run), upstream })];
	const proxy = Bun.spawn(upstream ? ["/usr/bin/sandbox-exec", "-p", onlyPorts([Number(new URL(upstream.url).port)]), ...command] : command, {
		stdin: "pipe", stdout: "pipe", stderr: "inherit",
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
	});
	try {
		const { value } = await proxy.stdout.getReader().read();
		if (!value) throw new Error("The request proxy did not start, so nothing was sent");
		const { port, blockedProbePort } = JSON.parse(new TextDecoder().decode(value)) as { port: number; blockedProbePort: number };
		const live: LiveCoach = { run, agentDir, proxy: port, blockedProbePort };
		const sandbox = `${onlyPorts([port])}(deny file-write* (subpath ${JSON.stringify(dirname(agentDir))}) (literal ${JSON.stringify(file)}) (literal ${JSON.stringify(`${file}.new`)}))`;
		const check = Bun.spawn(["/usr/bin/sandbox-exec", "-p", sandbox, process.execPath, "test", "test/english-coach.live.test.ts"], {
			cwd: join(here, "../.."), stdin: "ignore", stdout: "inherit", stderr: "inherit",
			env: { ...process.env, OMP_TOOLS_LIVE_COACH: JSON.stringify(live) },
		});
		return await check.exited;
	} finally {
		proxy.stdin.end();
		await proxy.exited;
	}
}

if (import.meta.main) {
	const run = process.argv[2];
	if (!run) throw new Error("Name the folder of this run. The approval's requests.json stands beside it.");
	process.exit(await liveCoach({ run }));
}
