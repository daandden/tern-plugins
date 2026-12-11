import { afterEach, beforeEach, expect, test } from "bun:test";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { FakePane, FakeProcess, FakeWorld } from "./helpers/fake-host";

const SCRIPT = path.join(import.meta.dir, "..", "skills", "tern-latest", "scripts", "tern-latest.ts");
const FAKE = path.join(import.meta.dir, "helpers", "fake-host.ts");
const OMP_HELP = `FLAGS
      --model=<value>                   Model to use
      --session-dir=<value>             Directory for session storage and lookup
  -c, --continue                        Continue previous session
  -r, --resume=<value>                  Resume a session
      --restore=<value>                 Resume a session and go on
      --session-id=<value>              Open the session with this ID
      --no-session                      Don't save session
      --yolo                            Approve every tool call
`;

let dir: string;
let bin: string;
let installed: { tern: number; omp: number };

beforeEach(() => {
	dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "tern-latest-")));
	bin = path.join(dir, "bin");
	fs.mkdirSync(bin);
	for (const tool of ["tern", "ovnfs", "omp", "ps", "lsof"]) {
		fs.writeFileSync(path.join(bin, tool), `#!/bin/sh\nexec bun '${FAKE}' ${tool} "$@"\n`, { mode: 0o755 });
	}
	installed = { tern: fs.statSync(path.join(bin, "tern")).ino, omp: fs.statSync(path.join(bin, "omp")).ino };
	fs.mkdirSync(path.join(dir, "plugins"));
	fs.mkdirSync(path.join(dir, "tmp"));
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const OLD = 1;
const CURRENT = 2;
const OLD_TERN = 900_001;
const OLD_OMP = 900_002;

function daemon(pid: number, inode: number): FakeProcess {
	return { pid, ppid: 1, args: `/Applications/Tern.app/Contents/MacOS/tern daemon --socket ${path.join(dir, "daemon.sock")}`, inode };
}

function shellPane(pane: number, daemonPid: number, ompInode: number, argv?: string[]): FakePane {
	const shell = pane * 10;
	const sessionFile = `/sessions/${pane}.jsonl`;
	const ompArgv = argv ?? ["omp", "--resume", sessionFile];
	return {
		pane,
		title: `agent ${pane}`,
		cwd: `/work/${pane}`,
		sessionFile,
		working: false,
		child: { pid: shell, ppid: daemonPid, args: "/bin/zsh -l" },
		omp: { pid: shell + 1, ppid: shell, args: ompArgv.join(" "), argv: ompArgv, inode: ompInode },
	};
}

function agentPane(pane: number, daemonPid: number, ompInode: number): FakePane {
	const pid = pane * 10;
	const argv = ["/opt/homebrew/bin/omp", "--restore", `/sessions/${pane}.jsonl`, "--own-worktree", "c6d203b"];
	return {
		pane,
		title: `agent ${pane}`,
		cwd: `/work/${pane}`,
		sessionFile: `/sessions/${pane}.jsonl`,
		working: false,
		child: { pid, ppid: daemonPid, args: argv.join(" "), inode: ompInode },
		omp: { pid, ppid: daemonPid, args: argv.join(" "), argv, inode: ompInode },
	};
}

function world(overrides: Partial<FakeWorld>): FakeWorld {
	return {
		socket: path.join(dir, "daemon.sock"),
		daemons: [daemon(OLD, OLD_TERN), daemon(CURRENT, installed.tern)],
		panes: [],
		nextPane: 500,
		nextPid: 5000,
		ovnfs: { daemon: "v0.13.2", client: "v0.13.2" },
		pluginDir: path.join(dir, "plugins"),
		failingPlugins: [],
		ompHelp: OMP_HELP,
		...overrides,
	};
}

function report(pane: FakePane, busy: string[]) {
	const reports = path.join(dir, "tmp", "omp-tools", "busy");
	fs.mkdirSync(reports, { recursive: true });
	fs.writeFileSync(path.join(reports, `${pane.omp!.pid}.json`), JSON.stringify({ pid: pane.omp!.pid, sessionFile: pane.sessionFile, busy }));
}

function link(...ids: string[]) {
	for (const id of ids) fs.writeFileSync(path.join(dir, "plugins", `${id}.path`), `/checkout/tern/${id}\n`);
}

interface Pane {
	pane: number;
	action: string;
	stale?: string[];
	busy?: string[];
	checkedBy?: string;
	newPane?: number;
}

interface Report {
	ovnfs: { state: string; daemon?: string; client?: string; error?: string };
	stopped?: string;
	panes: Pane[];
	plugins: { id: string; status: string; detail?: string }[];
}

async function run(command: "plan" | "run", setup: FakeWorld, env: Record<string, string> = {}) {
	fs.writeFileSync(path.join(dir, "world.json"), JSON.stringify(setup));
	fs.writeFileSync(path.join(dir, "calls.jsonl"), "");
	const proc = Bun.spawn(["bun", SCRIPT, command], {
		env: {
			PATH: `${bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
			HOME: dir,
			TMPDIR: path.join(dir, "tmp"),
			SHELL: "/bin/zsh",
			TERN_DAEMON_SOCKET: setup.socket,
			FAKE_WORLD: path.join(dir, "world.json"),
			FAKE_LOG: path.join(dir, "calls.jsonl"),
			...env,
		},
		stdout: "pipe",
		stderr: "pipe",
	});
	const [stdout, stderr, status] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text(), proc.exited]);
	if (status !== 0) throw new Error(`tern-latest ${command} exited ${status}: ${stderr}`);
	return JSON.parse(stdout) as Report;
}

function changes(): string[][] {
	const calls = fs.readFileSync(path.join(dir, "calls.jsonl"), "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as string[]);
	return calls.filter(([tool, verb, sub]) =>
		(tool === "tern" && ["split", "close"].includes(verb!)) ||
		(tool === "tern" && verb === "plugin" && sub === "reload") ||
		(tool === "ovnfs" && verb === "restart"));
}

function relaunch(split: string[]) {
	const argv = split.slice(split.indexOf("--") + 1);
	const [shell, login, flag, , name, oldPid, keepShell, ...omp] = argv;
	return { shell, login, flag, name, oldPid, keepShell, omp };
}

const paneOf = (result: Report, pane: number) => result.panes.find(p => p.pane === pane)!;

test("moves an idle pane under an old Tern daemon to a new pane that restores its session with the installed omp", async () => {
	const pane = shellPane(10, OLD, installed.omp, ["omp", "--model", "opus", "--resume", "/sessions/10.jsonl"]);
	report(pane, []);
	const result = await run("run", world({ panes: [pane] }));

	const [split, close, ...rest] = changes();
	expect(split!.slice(0, 5)).toEqual(["tern", "split", "10", "right", "--cwd"]);
	expect(split![5]).toBe("/work/10");
	expect(relaunch(split!)).toMatchObject({
		shell: "/bin/zsh",
		login: "-l",
		flag: "-c",
		oldPid: "101",
		keepShell: "1",
		omp: [path.join(bin, "omp"), "--model", "opus", "--restore", "/sessions/10.jsonl"],
	});
	expect(close).toEqual(["tern", "close", "10"]);
	expect(rest).toEqual([]);
	expect(paneOf(result, 10)).toMatchObject({ action: "moved", stale: ["tern-daemon"], checkedBy: "busy report", newPane: 500 });
});

test("a pane whose program is omp itself relaunches without a shell after omp ends, and an older omp build counts as stale", async () => {
	const pane = agentPane(20, CURRENT, OLD_OMP);
	report(pane, []);
	const result = await run("run", world({ panes: [pane] }));

	const [split] = changes();
	expect(relaunch(split!)).toMatchObject({
		oldPid: "200",
		keepShell: "",
		omp: [path.join(bin, "omp"), "--own-worktree", "c6d203b", "--restore", "/sessions/20.jsonl"],
	});
	expect(paneOf(result, 20)).toMatchObject({ action: "moved", stale: ["omp-build"] });
});

test("leaves a busy pane in place and names its work", async () => {
	const pane = shellPane(10, OLD, installed.omp);
	report(pane, ["bash job: sleep 40", "task job: Reviewer"]);
	const result = await run("run", world({ panes: [pane] }));

	expect(changes()).toEqual([]);
	expect(paneOf(result, 10)).toMatchObject({ action: "busy", busy: ["bash job: sleep 40", "task job: Reviewer"] });
});

test("without a busy report, Tern's working flag and omp's child processes decide, and the report says so", async () => {
	const working = { ...shellPane(10, OLD, installed.omp), working: true };
	const job = shellPane(11, OLD, installed.omp);
	job.others = [{ pid: 9001, ppid: job.omp!.pid, args: "sleep 40" }];
	const idle = shellPane(12, OLD, installed.omp);
	idle.others = [
		{ pid: 9002, ppid: idle.omp!.pid, args: "omp: idle interpreter" },
		{ pid: 9003, ppid: idle.omp!.pid, args: "/Users/me/.omp/python-env/bin/python -u /tmp/omp-python-runner-1/runner" },
		{ pid: 9004, ppid: idle.omp!.pid, args: "/Users/me/.config/tern/omp/versions/19.4.11 __omp_worker_js_eval_process" },
	];
	const result = await run("run", world({ panes: [working, job, idle] }));

	expect(changes().map(call => call.slice(0, 3))).toEqual([["tern", "split", "12"], ["tern", "close", "12"]]);
	expect(paneOf(result, 10)).toMatchObject({ action: "busy", checkedBy: "Tern and processes", busy: ["Tern reports the agent working"] });
	expect(paneOf(result, 11)).toMatchObject({ action: "busy", checkedBy: "Tern and processes", busy: ["child process: sleep 40"] });
	expect(paneOf(result, 12)).toMatchObject({ action: "moved", checkedBy: "Tern and processes" });
});

test("a fresh idle busy report wins over Tern's working flag, which stays on after an Esc cancel", async () => {
	const pane = { ...shellPane(10, OLD, installed.omp), working: true };
	report(pane, []);
	const result = await run("run", world({ panes: [pane] }));

	expect(changes().map(call => call.slice(0, 3))).toEqual([["tern", "split", "10"], ["tern", "close", "10"]]);
	expect(paneOf(result, 10)).toMatchObject({ action: "moved", checkedBy: "busy report" });
});

test("a busy report that stopped refreshing is ignored", async () => {
	const pane = { ...shellPane(10, OLD, installed.omp), working: true };
	report(pane, []);
	const file = path.join(dir, "tmp", "omp-tools", "busy", `${pane.omp!.pid}.json`);
	const old = new Date(Date.now() - 60_000);
	fs.utimesSync(file, old, old);
	const result = await run("run", world({ panes: [pane] }));

	expect(changes()).toEqual([]);
	expect(paneOf(result, 10)).toMatchObject({ action: "busy", checkedBy: "Tern and processes", busy: ["Tern reports the agent working"] });
});

test("restarts ovnfs before moving any pane when its daemon runs another build", async () => {
	const pane = shellPane(10, OLD, installed.omp);
	report(pane, []);
	const result = await run("run", world({ panes: [pane], ovnfs: { daemon: "v0.13.1", client: "v0.13.2" } }));

	expect(changes().map(call => call.slice(0, 2))).toEqual([["ovnfs", "restart"], ["tern", "split"], ["tern", "close"]]);
	expect(result.ovnfs).toEqual({ state: "restarted", daemon: "v0.13.2", client: "v0.13.2" });
});

test("moves nothing when the ovnfs restart fails", async () => {
	const pane = shellPane(10, OLD, installed.omp);
	report(pane, []);
	const result = await run("run", world({ panes: [pane], ovnfs: { daemon: "v0.13.1", client: "v0.13.2", restartFails: true } }));

	expect(changes()).toEqual([["ovnfs", "restart"]]);
	expect(result.ovnfs).toMatchObject({ state: "failed", error: "ovnfs: restart: mount busy" });
	expect(result.stopped).toContain("ovnfs");
	expect(paneOf(result, 10).action).toBe("move");
});

test("moves no pane when no session daemon runs the installed Tern, and still reloads the plugins", async () => {
	const pane = shellPane(10, OLD, installed.omp);
	report(pane, []);
	link("goto");
	const result = await run("run", world({ panes: [pane], daemons: [daemon(OLD, OLD_TERN)] }));

	expect(changes()).toEqual([["tern", "plugin", "reload", "goto"]]);
	expect(result.stopped).toContain("tern restart");
});

test("only an older omp version counts as stale; a newer build stays", async () => {
	const versions = path.join(dir, "omp", "versions");
	fs.mkdirSync(versions, { recursive: true });
	fs.renameSync(path.join(bin, "omp"), path.join(versions, "19.4.11"));
	fs.symlinkSync(path.join(versions, "19.4.11"), path.join(bin, "omp"));
	const older = shellPane(10, CURRENT, 1);
	older.omp!.exe = "/elsewhere/omp/versions/19.4.9";
	const newer = shellPane(11, CURRENT, 2);
	newer.omp!.exe = "/elsewhere/omp/versions/19.5.0";
	report(older, []);
	report(newer, []);
	const result = await run("run", world({ panes: [older, newer] }));

	expect(paneOf(result, 10)).toMatchObject({ action: "moved", stale: ["omp-build"] });
	expect(paneOf(result, 11).action).toBe("current");
});

test("with nothing stale, a run moves nothing and still reloads every linked Tern plugin", async () => {
	const pane = shellPane(10, CURRENT, installed.omp);
	report(pane, []);
	link("goto", "zellij-keys");
	const result = await run("run", world({ panes: [pane], failingPlugins: ["zellij-keys"] }));

	expect(changes()).toEqual([["tern", "plugin", "reload", "goto"], ["tern", "plugin", "reload", "zellij-keys"]]);
	expect(paneOf(result, 10).action).toBe("current");
	expect(result.plugins).toEqual([
		{ id: "goto", status: "reloaded" },
		{ id: "zellij-keys", status: "failed", detail: "zellij-keys 0.1.0 zellij-keys — window  failed: boom" },
	]);
});

test("plan reports what a run would do and changes nothing", async () => {
	const idle = shellPane(10, OLD, installed.omp);
	report(idle, []);
	const floating = { ...shellPane(11, OLD, installed.omp), floating: true };
	report(floating, []);
	const unknownSession = { ...shellPane(12, OLD, installed.omp), sessionFile: null };
	link("goto");
	const result = await run("plan", world({ panes: [idle, floating, unknownSession], ovnfs: { daemon: "v0.13.1", client: "v0.13.2" } }));

	expect(changes()).toEqual([]);
	expect(result.ovnfs).toEqual({ state: "mismatch", daemon: "v0.13.1", client: "v0.13.2" });
	expect(result.panes.map(p => [p.pane, p.action])).toEqual([[10, "move"], [11, "floating"], [12, "no-session"]]);
	expect(result.plugins).toEqual([{ id: "goto", status: "reload" }]);
});

test("drops the session choice and prompt from omp's arguments and keeps the rest", async () => {
	const argv = ["omp", "--own-worktree", "abc", "-c", "--model=opus", "--session-dir", "/d", "--yolo", "--session-id=x", "fix the bug"];
	const pane = shellPane(10, OLD, installed.omp, argv);
	report(pane, []);
	await run("run", world({ panes: [pane] }));

	expect(relaunch(changes()[0]!).omp).toEqual([path.join(bin, "omp"), "--own-worktree", "abc", "--model=opus", "--session-dir", "/d", "--yolo", "--restore", "/sessions/10.jsonl"]);
});

test("the pane running tern-latest moves last, once its turn has ended", async () => {
	const other = shellPane(10, OLD, installed.omp);
	report(other, []);
	const self = shellPane(11, OLD, installed.omp);
	report(self, ["a turn is running"]);
	link("goto");
	const result = await run("run", world({ panes: [other, self] }), { TERN_PANE: "11" });

	expect(changes().map(call => call.slice(0, 4))).toEqual([["tern", "split", "10", "right"], ["tern", "close", "10"], ["tern", "plugin", "reload", "goto"]]);
	expect(paneOf(result, 11).action).toBe("after-this-turn");

	report(self, []);
	for (let tries = 0; tries < 100 && changes().length < 5; tries++) await Bun.sleep(100);
	expect(changes().slice(3).map(call => call.slice(0, 3))).toEqual([["tern", "split", "11"], ["tern", "close", "11"]]);
});

test("a pane moved before is found through its shell and moved again with the same omp flags", async () => {
	const pane = shellPane(10, OLD, installed.omp, ["omp", "--model", "a b", "--resume", "/sessions/10.jsonl"]);
	report(pane, []);
	await run("run", world({ panes: [pane] }));
	const ompArgv = relaunch(changes()[0]!).omp;
	const after = JSON.parse(fs.readFileSync(path.join(dir, "world.json"), "utf8")) as FakeWorld;
	const moved = after.panes[0]!;
	moved.sessionFile = "/sessions/10.jsonl";
	moved.shellForeground = true;
	moved.omp = { pid: 7001, ppid: moved.child.pid, args: ompArgv.join(" "), argv: ompArgv, inode: OLD_OMP };
	report(moved, []);
	const result = await run("run", after);

	expect(relaunch(changes()[0]!)).toMatchObject({ oldPid: "7001", keepShell: "1", omp: ompArgv });
	expect(paneOf(result, 500)).toMatchObject({ action: "moved", stale: ["omp-build"] });
});

test("an omp started by hand in a moved pane's shell keeps its own flags", async () => {
	const pane = shellPane(10, OLD, installed.omp);
	report(pane, []);
	await run("run", world({ panes: [pane] }));
	const after = JSON.parse(fs.readFileSync(path.join(dir, "world.json"), "utf8")) as FakeWorld;
	const moved = after.panes[0]!;
	const ompArgv = ["omp", "--model", "haiku"];
	moved.sessionFile = "/sessions/11.jsonl";
	moved.shellForeground = true;
	moved.omp = { pid: 7002, ppid: moved.child.pid, args: ompArgv.join(" "), argv: ompArgv, inode: OLD_OMP };
	report(moved, []);
	await run("run", after);

	expect(relaunch(changes()[0]!).omp).toEqual([path.join(bin, "omp"), "--model", "haiku", "--restore", "/sessions/11.jsonl"]);
});
