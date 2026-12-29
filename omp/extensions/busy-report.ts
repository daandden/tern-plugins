import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { BUSY_REPORT_HEARTBEAT_MS, type BusyReport, removeBusyReport, writeBusyReport } from "./busy-report-file";

const POLL_MS = 500;

function busyReasons(ctx: ExtensionContext): string[] {
	const busy: string[] = [];
	if (!ctx.isIdle()) busy.push("a turn is running");
	if (ctx.hasPendingMessages()) busy.push("messages are queued");
	for (const job of ctx.getAsyncJobSnapshot()?.running ?? []) busy.push(`${job.type} job: ${job.label}`);
	return busy;
}

/** Tern's working flag misses background jobs and subagents that run after a turn ends. */
export default function busyReport(pi: ExtensionAPI) {
	let main: ExtensionContext | undefined;
	let timer: ReturnType<ExtensionContext["setInterval"]> | undefined;
	let written: string | undefined;
	let writtenAt = 0;
	let writing: Promise<void> | undefined;

	/** Writes the current state unless a write is under way, which checks again when it ends. */
	const refresh = () => {
		if (!main || writing) return;
		const report: BusyReport = { pid: process.pid, sessionFile: main.sessionManager.getSessionFile() ?? null, busy: busyReasons(main) };
		const text = JSON.stringify(report);
		if (text === written && Date.now() - writtenAt < BUSY_REPORT_HEARTBEAT_MS) return;
		writing = writeBusyReport(process.pid, text).then(() => {
			written = text;
			writtenAt = Date.now();
			return true;
		}, () => {
			// A report that stops refreshing goes stale, and tern-latest then ignores it. The timer tries again.
			written = undefined;
			return false;
		}).then(saved => {
			writing = undefined;
			if (saved) refresh();
		});
	};
	const follow = (_event: unknown, ctx: ExtensionContext) => {
		if (ctx.agent.kind !== "main") return;
		if (timer) main?.clearTimer(timer);
		main = ctx;
		refresh();
		timer = ctx.setInterval(refresh, POLL_MS);
	};
	const onMainEvent = (_event: unknown, ctx: ExtensionContext) => {
		if (ctx.agent.kind === "main") refresh();
	};

	pi.on("session_start", follow);
	pi.on("session_switch", follow);
	pi.on("agent_start", onMainEvent);
	pi.on("agent_end", onMainEvent);
	pi.on("tool_execution_start", onMainEvent);
	pi.on("tool_execution_end", onMainEvent);
	pi.on("session_shutdown", async (_event, ctx) => {
		if (ctx.agent.kind !== "main") return;
		if (timer) ctx.clearTimer(timer);
		timer = undefined;
		main = undefined;
		await writing;
		written = undefined;
		await removeBusyReport(process.pid);
	});
}
