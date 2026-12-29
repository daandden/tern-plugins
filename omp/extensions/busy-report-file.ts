import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * What one omp process says about its main session, for tern-latest. `busy` names the work in
 * progress: a turn, queued messages, background jobs and subagents. An empty list means idle.
 */
export interface BusyReport {
	pid: number;
	sessionFile: string | null;
	busy: string[];
}

/** The writer rewrites its report at least this often, so a report older than BUSY_REPORT_MAX_AGE_MS is not trusted. */
export const BUSY_REPORT_HEARTBEAT_MS = 2_000;
export const BUSY_REPORT_MAX_AGE_MS = 10_000;

function reportPath(pid: number): string {
	return path.join(os.tmpdir(), "omp-tools", "busy", `${pid}.json`);
}

/** Off the main thread: while macOS clones a repo for a worktree, a write can wait for seconds. */
export async function writeBusyReport(pid: number, text: string): Promise<void> {
	const file = reportPath(pid);
	await fs.promises.mkdir(path.dirname(file), { recursive: true });
	const temp = `${file}.${process.pid}.tmp`;
	await fs.promises.writeFile(temp, text);
	await fs.promises.rename(temp, file);
}

export async function removeBusyReport(pid: number): Promise<void> {
	await fs.promises.rm(reportPath(pid), { force: true });
}

/** The report of `pid`, or undefined when there is none, it is malformed, or its writer stopped refreshing it. */
export function readBusyReport(pid: number): BusyReport | undefined {
	try {
		const file = reportPath(pid);
		if (Date.now() - fs.statSync(file).mtimeMs > BUSY_REPORT_MAX_AGE_MS) return undefined;
		const report = JSON.parse(fs.readFileSync(file, "utf8")) as Partial<BusyReport>;
		if (report.pid !== pid || !Array.isArray(report.busy)) return undefined;
		return { pid, sessionFile: typeof report.sessionFile === "string" ? report.sessionFile : null, busy: report.busy.map(String) };
	} catch {
		return undefined;
	}
}
