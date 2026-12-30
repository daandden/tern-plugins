import { mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";

const here = import.meta.dir;

/** A macOS sandbox whose process, and every child of it, reaches nothing but `ports` on this machine. Name lookups go through a socket too. */
export const onlyPorts = (ports: readonly number[]) =>
	`(version 1)(allow default)(deny network-outbound)${ports.map(port => `(allow network-outbound (remote ip "localhost:${port}"))`).join("")}`;

/** What the check inside the sandbox gets. */
export interface LiveCoach {
	run: string;
	/** The folder with the login. */
	agentDir: string;
	proxy: number;
	/** A port that answers, but not to a process in the sandbox. */
	forbidden: number;
}

/**
 * Runs the live check of the coach once, in a sandbox whose only way out is the request proxy. `run` is the folder for
 * its results, and the approval's `requests.json` stands beside it. A rehearsal names its own `agentDir` and an
 * `upstream` on this machine, and its proxy reaches nothing else.
 */
export async function liveCoach({ run, agentDir = join(homedir(), ".omp", "agent"), upstream }: { run: string; agentDir?: string; upstream?: { url: string; ca?: string } }): Promise<number> {
	if (process.platform !== "darwin") throw new Error("The live check needs the sandbox of macOS");
	mkdirSync(run, { recursive: true });
	run = realpathSync(run);
	agentDir = realpathSync(agentDir);
	const file = join(dirname(run), "requests.json");
	const command = [process.execPath, join(here, "request-proxy.ts"), JSON.stringify({ file, run: basename(run), upstream })];
	const proxy = Bun.spawn(upstream ? ["/usr/bin/sandbox-exec", "-p", onlyPorts([Number(new URL(upstream.url).port)]), ...command] : command, {
		stdin: "pipe", stdout: "pipe", stderr: "inherit",
		// No proxy or debug setting of the shell applies to it.
		env: { PATH: process.env.PATH, HOME: process.env.HOME },
	});
	try {
		const { value } = await proxy.stdout.getReader().read();
		if (!value) throw new Error("The request proxy did not start, so nothing was sent");
		const { port, forbidden } = JSON.parse(new TextDecoder().decode(value)) as { port: number; forbidden: number };
		const live: LiveCoach = { run, agentDir, proxy: port, forbidden };
		// The check can change neither the login nor the count.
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
