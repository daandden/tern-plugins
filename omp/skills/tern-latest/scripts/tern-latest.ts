#!/usr/bin/env bun
/**
 * tern-latest plan|run
 *
 * After a Tern, ovnfs or omp update, finds the omp panes that still run on an old Tern session
 * daemon or an old omp build, and with `run` moves each idle one to a new pane in the same place
 * that restores its session. Prints one JSON report on stdout.
 *
 * `run` changes things in this order: restart a mismatched ovnfs daemon, move idle panes, reload
 * the linked Tern plugins, then hand the pane running this command to a detached waiter that moves
 * it once its turn ends.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { readBusyReport } from "../../../extensions/busy-report-file";

type Stale = "tern-daemon" | "omp-build";
type Action =
	| "current" // runs the installed Tern daemon and omp build
	| "move" // stale and idle; `run` moves it
	| "moved"
	| "busy" // stale, with work that a move would end
	| "floating" // stale, but a floating pane has no place in the split tree to keep
	| "no-session" // stale, but Tern names no session file to restore
	| "after-this-turn" // the pane running tern-latest; it moves once its turn ends
	| "failed";

interface PaneResult {
	pane: number;
	title: string;
	action: Action;
	stale?: Stale[];
	busy?: string[];
	checkedBy?: "busy report" | "Tern and processes";
	newPane?: number;
	detail?: string;
	log?: string;
}

interface Report {
	ovnfs: { state: "current" | "mismatch" | "restarted" | "failed" | "missing" | "unknown"; daemon?: string; client?: string; error?: string };
	stopped?: string;
	panes: PaneResult[];
	plugins: { id: string; status: "reload" | "reloaded" | "failed"; detail?: string }[];
}

interface Proc {
	pid: number;
	ppid: number;
	args: string;
}

interface ProcArgv {
	pid: number;
	argv: string[];
}

/** omp's flags by long name and short alias, and whether each takes a value. */
type OmpFlags = Map<string, { long: string; value: boolean }>;

interface OmpPane {
	pane: number;
	title: string;
	cwd: string;
	sessionFile: string | null;
	working: boolean;
	childPid: number;
	ompPid: number;
	ompArgv: string[];
	floating: boolean;
}

interface Ran {
	status: number;
	stdout: string;
	stderr: string;
}

function exec(argv: string[]): Ran {
	const result = Bun.spawnSync(argv, { stdout: "pipe", stderr: "pipe", env: process.env });
	return { status: result.exitCode ?? 1, stdout: result.stdout.toString(), stderr: result.stderr.toString() };
}

function firstLine(text: string): string | undefined {
	return text.split("\n").map(line => line.trim()).find(Boolean);
}

function why(ran: Ran): string {
	return firstLine(ran.stderr) ?? firstLine(ran.stdout) ?? `exit ${ran.status}`;
}

function required(name: string): string {
	const found = Bun.which(name);
	if (!found) throw new Error(`${name} is not on PATH`);
	return found;
}

function json<T>(ran: Ran, what: string): T {
	if (ran.status !== 0) throw new Error(`${what} failed: ${why(ran)}`);
	return JSON.parse(ran.stdout) as T;
}

const tern = (...args: string[]) => exec([required("tern"), ...args]);

function processes(): Proc[] {
	const ran = exec(["ps", "-axo", "pid=,ppid=,args="]);
	if (ran.status !== 0) throw new Error(`ps failed: ${why(ran)}`);
	return ran.stdout.split("\n").flatMap(line => {
		const match = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
		return match ? [{ pid: Number(match[1]), ppid: Number(match[2]), args: match[3]! }] : [];
	});
}

interface Executable {
	inode: number;
	path?: string;
}

function executables(pids: number[]): Map<number, Executable> {
	const found = new Map<number, Executable>();
	if (pids.length === 0) return found;
	// lsof exits 1 when one of the pids is gone; what it printed for the others still holds.
	const ran = exec(["lsof", "-a", "-p", pids.join(","), "-d", "txt", "-F", "in"]);
	let pid: number | undefined;
	for (const line of ran.stdout.split("\n")) {
		if (line.startsWith("p")) pid = Number(line.slice(1));
		else if (pid === undefined) continue;
		else if (line.startsWith("i") && !found.has(pid)) found.set(pid, { inode: Number(line.slice(1)) });
		else if (line.startsWith("n")) {
			const exe = found.get(pid);
			if (exe && exe.path === undefined) exe.path = line.slice(1);
		}
	}
	return found;
}

function installed(program: string): Executable {
	const real = fs.realpathSync(required(program));
	return { inode: fs.statSync(real).ino, path: real };
}

/** The version in an omp build's path, `.../omp/versions/19.4.11`, as numbers. */
function ompVersion(exe: Executable | undefined): number[] | undefined {
	const match = exe?.path && /^(\d+)\.(\d+)\.(\d+)/.exec(path.basename(exe.path));
	return match ? match.slice(1).map(Number) : undefined;
}

/** An omp build is older when both paths name versions and its version is lower; otherwise when it is another file. */
function olderOmp(running: Executable | undefined, current: Executable): boolean {
	const [have, want] = [ompVersion(running), ompVersion(current)];
	if (!have || !want) return running?.inode !== current.inode;
	const differs = have.findIndex((part, i) => part !== want[i]);
	return differs !== -1 && have[differs]! < want[differs]!;
}

function isOmp(argv0: string | undefined): boolean {
	if (!argv0) return false;
	return path.basename(argv0) === "omp" || argv0.includes("/omp/versions/");
}

function leaves(splits: unknown): number[] {
	if (!splits || typeof splits !== "object") return [];
	const node = splits as { Leaf?: number; Split?: { a: unknown; b: unknown } };
	if (node.Leaf !== undefined) return [node.Leaf];
	return node.Split ? [...leaves(node.Split.a), ...leaves(node.Split.b)] : [];
}

/** shell, -l, -c, RELAUNCH, $0, old omp pid, keep shell: the omp argv starts after these. */
const RELAUNCH_FIXED_ARGS = 7;

/**
 * The omp process of a pane, with its argv. In a pane tern-latest made, omp runs as a child of the
 * `sh -c` that waited for the old omp, and Tern names that shell as the foreground; the exact omp
 * argv is then the tail of the shell's own argv, while that omp still runs with it.
 */
function findOmp(child: ProcArgv, foreground: ProcArgv, procs: Proc[]): ProcArgv | undefined {
	if (isOmp(foreground.argv[0])) return foreground;
	const queue = [foreground.pid];
	for (let pid = queue.shift(); pid !== undefined; pid = queue.shift()) {
		for (const proc of procs.filter(p => p.ppid === pid)) {
			if (!isOmp(proc.args.split(" ")[0])) {
				queue.push(proc.pid);
				continue;
			}
			const relaunched = child.argv[3] === RELAUNCH ? child.argv.slice(RELAUNCH_FIXED_ARGS) : undefined;
			const argv = relaunched?.join(" ") === proc.args ? relaunched : proc.args.split(" ");
			return { pid: proc.pid, argv };
		}
	}
	return undefined;
}

function ompPanes(procs: Proc[]): OmpPane[] {
	const inspect = json<{ panes: { pane: number; title: string; cwd: string; omp_session_file: string | null; working: boolean }[] }>(
		tern("inspect", "--json"),
		"tern inspect",
	);
	const ls = json<{ sessions: { tabs: { splits: unknown }[] }[] }>(tern("ls", "--json"), "tern ls");
	const tiled = new Set(ls.sessions.flatMap(session => session.tabs.flatMap(tab => leaves(tab.splits))));
	const found: OmpPane[] = [];
	for (const pane of inspect.panes) {
		const ran = tern("process", String(pane.pane), "--json");
		if (ran.status !== 0) continue;
		const proc = JSON.parse(ran.stdout) as { child: { pid: number; argv: string[] }; foreground?: { pid: number; argv: string[] } };
		const omp = proc.foreground && findOmp(proc.child, proc.foreground, procs);
		if (!omp) continue;
		found.push({
			pane: pane.pane,
			title: pane.title,
			cwd: pane.cwd,
			sessionFile: pane.omp_session_file,
			working: pane.working,
			childPid: proc.child.pid,
			ompPid: omp.pid,
			ompArgv: omp.argv,
			floating: !tiled.has(pane.pane),
		});
	}
	return found;
}

/** Interpreters omp keeps for later eval cells; they run while the session is idle. */
const IDLE_HELPERS = [/^omp: idle interpreter/, /omp-python-runner/, /__omp_worker_js_eval_process/];

/**
 * The work a move would end. The busy report of omp-tools sees turns, asks, queued messages,
 * background jobs and subagents, so it alone decides; Tern's working flag stays on after an Esc
 * cancel. Without a fresh report (an omp started before omp-tools wrote one), only Tern's working
 * flag and omp's child processes are seen, so a background subagent there looks idle.
 */
function busyWork(pane: OmpPane, procs: Proc[]): { busy: string[]; checkedBy: PaneResult["checkedBy"] } {
	const report = readBusyReport(pane.ompPid);
	if (report && (report.sessionFile === null || pane.sessionFile === null || report.sessionFile === pane.sessionFile)) {
		return { busy: report.busy, checkedBy: "busy report" };
	}
	const busy = pane.working ? ["Tern reports the agent working"] : [];
	const children = procs.filter(p => p.ppid === pane.ompPid && !IDLE_HELPERS.some(helper => helper.test(p.args)));
	return { busy: [...busy, ...children.map(child => `child process: ${child.args}`)], checkedBy: "Tern and processes" };
}

function ompFlags(omp: string): OmpFlags {
	const flags: OmpFlags = new Map();
	for (const line of exec([omp, "--help"]).stdout.split("\n")) {
		const match = /^\s+(?:-(\w), )?--([\w-]+)(=<value>)?/.exec(line);
		if (!match) continue;
		const flag = { long: match[2]!, value: Boolean(match[3]) };
		flags.set(`--${flag.long}`, flag);
		if (match[1]) flags.set(`-${match[1]}`, flag);
	}
	return flags;
}

const SESSION_CHOICE = new Set(["continue", "resume", "restore", "fork", "session-id", "no-session", "goal"]);

function relaunchArgv(oldArgv: string[], sessionFile: string, omp: string, flags: OmpFlags, reopen: string): string[] {
	const kept: string[] = [];
	const words = oldArgv.slice(1);
	for (let i = 0; i < words.length; i++) {
		const word = words[i]!;
		if (!word.startsWith("-")) continue;
		const [name, inline] = word.split(/=(.*)/s, 2) as [string, string | undefined];
		const flag = flags.get(name);
		const next = words[i + 1];
		const takesNext = inline === undefined && next !== undefined && !next.startsWith("-") && (flag ? flag.value : true);
		const group = takesNext ? [word, next] : [word];
		if (takesNext) i++;
		if (!flag || !SESSION_CHOICE.has(flag.long)) kept.push(...group);
	}
	return [omp, ...kept, reopen, sessionFile];
}

const RELAUNCH = [
	"old_omp=$1 keep_shell=$2",
	"shift 2",
	'while kill -0 "$old_omp" 2>/dev/null; do sleep 0.1; done',
	'if [ -n "$keep_shell" ]; then "$@"; exec "$SHELL" -l; fi',
	'exec "$@"',
].join("\n");

function move(pane: OmpPane, argv: string[]): { newPane?: number; error?: string } {
	// RELAUNCH is POSIX sh; a login shell of another family (fish, nu) would not parse it.
	const userShell = process.env.SHELL || "/bin/zsh";
	const shell = /^(ba|z|k|da)?sh$/.test(path.basename(userShell)) ? userShell : "/bin/sh";
	const keepShell = pane.childPid === pane.ompPid ? "" : "1";
	const split = tern("split", String(pane.pane), "right", "--cwd", pane.cwd, "--json", "--", shell, "-l", "-c", RELAUNCH, "tern-latest", String(pane.ompPid), keepShell, ...argv);
	if (split.status !== 0) return { error: `tern split failed: ${why(split)}` };
	const newPane = (JSON.parse(split.stdout) as { block: number }).block;
	const close = tern("close", String(pane.pane));
	if (close.status !== 0) {
		tern("close", String(newPane));
		return { error: `tern close failed: ${why(close)}` };
	}
	return { newPane };
}

function ovnfsState(): Report["ovnfs"] {
	const ovnfs = Bun.which("ovnfs");
	if (!ovnfs) return { state: "missing" };
	const client = exec([ovnfs, "version"]).stdout.split(/\s+/)[1];
	const status = exec([ovnfs, "status", "--json"]);
	if (status.status !== 0) return { state: "unknown", client, error: why(status) };
	const daemon = (JSON.parse(status.stdout) as { build_version: string }).build_version;
	return { state: daemon === client ? "current" : "mismatch", daemon, client };
}

function linkedPlugins(): string[] {
	const dir = firstLine(tern("plugin", "dir").stdout);
	if (!dir || !fs.existsSync(dir)) return [];
	return fs.readdirSync(dir).filter(name => name.endsWith(".path")).map(name => name.slice(0, -".path".length)).sort();
}

function survey() {
	const procs = processes();
	const panes = ompPanes(procs);
	const byPid = new Map(procs.map(p => [p.pid, p]));
	const daemons = procs.filter(p => /(^|\/)tern daemon( |$)/.test(p.args)).map(p => p.pid);
	const daemonOf = (pane: OmpPane) => byPid.get(pane.childPid)?.ppid ?? 0;
	const exes = executables([...new Set([...daemons, ...panes.map(daemonOf), ...panes.map(p => p.ompPid)])]);
	const ternBuild = installed("tern");
	const ompBuild = installed("omp");
	const currentDaemon = daemons.some(pid => exes.get(pid)?.inode === ternBuild.inode);
	const staleOf = (pane: OmpPane): Stale[] => [
		...(exes.get(daemonOf(pane))?.inode === ternBuild.inode ? [] : ["tern-daemon" as const]),
		...(olderOmp(exes.get(pane.ompPid), ompBuild) ? ["omp-build" as const] : []),
	];
	return { procs, panes, staleOf, currentDaemon };
}

function planPane(pane: OmpPane, stale: Stale[], procs: Proc[]): PaneResult {
	const base = { pane: pane.pane, title: pane.title };
	if (stale.length === 0) return { ...base, action: "current" };
	if (pane.floating) return { ...base, action: "floating", stale };
	if (!pane.sessionFile) return { ...base, action: "no-session", stale };
	if (process.env.TERN_PANE === String(pane.pane)) return { ...base, action: "after-this-turn", stale };
	const { busy, checkedBy } = busyWork(pane, procs);
	return busy.length > 0 ? { ...base, action: "busy", stale, busy, checkedBy } : { ...base, action: "move", stale, checkedBy };
}

function moveIfIdle(result: PaneResult, omp: string, flags: OmpFlags, reopen: string): void {
	const procs = processes();
	const pane = ompPanes(procs).find(p => p.pane === result.pane);
	if (!pane?.sessionFile) {
		result.action = "failed";
		result.detail = "the pane or its session is gone";
		return;
	}
	const { busy, checkedBy } = busyWork(pane, procs);
	result.checkedBy = checkedBy;
	if (busy.length > 0) {
		result.action = "busy";
		result.busy = busy;
		return;
	}
	const moved = move(pane, relaunchArgv(pane.ompArgv, pane.sessionFile, omp, flags, reopen));
	if (moved.error) {
		result.action = "failed";
		result.detail = moved.error;
	} else {
		result.action = "moved";
		result.newPane = moved.newPane;
	}
}

function reopenFlag(flags: OmpFlags): string {
	return flags.has("--restore") ? "--restore" : "--resume";
}

const SELF_WAIT_MS = 15 * 60_000;

async function awaitSelf(paneId: number): Promise<void> {
	const omp = required("omp");
	const flags = ompFlags(omp);
	const deadline = Date.now() + SELF_WAIT_MS;
	while (Date.now() < deadline) {
		const procs = processes();
		const pane = ompPanes(procs).find(p => p.pane === paneId);
		if (!pane) return console.log(`pane ${paneId} is gone`);
		if (busyWork(pane, procs).busy.length === 0) {
			const result: PaneResult = { pane: paneId, title: pane.title, action: "move" };
			moveIfIdle(result, omp, flags, reopenFlag(flags));
			return console.log(JSON.stringify(result));
		}
		await Bun.sleep(500);
	}
	console.log(`pane ${paneId} stayed busy for ${SELF_WAIT_MS / 60_000} minutes; run /skill:tern-latest again`);
}

function startSelfWaiter(result: PaneResult): void {
	const dir = path.join(os.tmpdir(), "omp-tools");
	fs.mkdirSync(dir, { recursive: true });
	result.log = path.join(dir, `tern-latest-${result.pane}.log`);
	const log = fs.openSync(result.log, "w");
	spawn(process.execPath, [import.meta.path, "await-self", String(result.pane)], { detached: true, stdio: ["ignore", log, log], env: process.env }).unref();
	fs.closeSync(log);
}

const NO_CURRENT_DAEMON = "No Tern session daemon runs the installed Tern, so no pane was moved. Run `tern restart`, then tern-latest again.";

function main(command: string, args: string[]): Promise<void> | Report {
	if (command === "await-self") return awaitSelf(Number(args[0]));
	if (command !== "plan" && command !== "run") throw new Error("usage: tern-latest plan|run");
	const running = command === "run";
	const { procs, panes, staleOf, currentDaemon } = survey();
	const report: Report = {
		ovnfs: ovnfsState(),
		panes: panes.map(pane => planPane(pane, staleOf(pane), procs)),
		plugins: linkedPlugins().map(id => ({ id, status: "reload" })),
	};
	if (!running) {
		if (!currentDaemon) report.stopped = NO_CURRENT_DAEMON;
		return report;
	}

	if (report.ovnfs.state === "mismatch") {
		const restart = exec([required("ovnfs"), "restart"]);
		const after = restart.status === 0 ? ovnfsState() : undefined;
		if (after?.state === "current") report.ovnfs = { ...after, state: "restarted" };
		else {
			report.ovnfs = { ...(after ?? report.ovnfs), state: "failed", error: after ? "the daemon still runs another build after the restart" : why(restart) };
			report.stopped = "The ovnfs restart failed, so no pane was moved: a moved pane needs a working ovnfs mount.";
		}
	}
	if (!currentDaemon) report.stopped ??= NO_CURRENT_DAEMON;

	if (!report.stopped) {
		const omp = required("omp");
		const flags = ompFlags(omp);
		const reopen = reopenFlag(flags);
		for (const result of report.panes) if (result.action === "move") moveIfIdle(result, omp, flags, reopen);
	}
	for (const plugin of report.plugins) {
		const reload = tern("plugin", "reload", plugin.id);
		if (reload.status === 0) plugin.status = "reloaded";
		else {
			plugin.status = "failed";
			const lines = `${reload.stdout}\n${reload.stderr}`.split("\n").map(line => line.trim());
			plugin.detail = lines.find(line => line.startsWith(`${plugin.id} `)) ?? why(reload);
		}
	}
	if (!report.stopped) for (const result of report.panes) if (result.action === "after-this-turn") startSelfWaiter(result);
	return report;
}

try {
	const result = await main(process.argv[2] ?? "", process.argv.slice(3));
	if (result) console.log(JSON.stringify(result, null, "\t"));
} catch (error) {
	console.error(`tern-latest: ${error instanceof Error ? error.message : String(error)}`);
	process.exit(1);
}
