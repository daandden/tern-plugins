import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import type { ExtensionAPI, ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import busyReport from "../extensions/busy-report";
import { readBusyReport } from "../extensions/busy-report-file";

let tmp: string;
const savedTmp = process.env.TMPDIR;
beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), "busy-report-"));
	process.env.TMPDIR = tmp;
});
afterEach(() => {
	process.env.TMPDIR = savedTmp;
	fs.rmSync(tmp, { recursive: true, force: true });
});

interface Job {
	id: string;
	type: string;
	label: string;
}

class Session {
	idle = true;
	queued = false;
	jobs: Job[] = [];
	file: string | undefined = "/sessions/one.jsonl";
	readonly ctx: ExtensionContext;
	constructor(kind: "main" | "sub") {
		this.ctx = {
			agent: { kind, id: `${kind}-agent` },
			isIdle: () => this.idle,
			hasPendingMessages: () => this.queued,
			getAsyncJobSnapshot: () => ({ running: this.jobs, recent: [], delivery: {} }),
			sessionManager: { getSessionFile: () => this.file },
			setInterval: (callback: () => void, ms: number) => setInterval(callback, ms),
			clearTimer: (timer: ReturnType<typeof setInterval>) => clearInterval(timer),
		} as unknown as ExtensionContext;
	}
}

function load() {
	const handlers = new Map<string, ((event: unknown, ctx: ExtensionContext) => unknown)[]>();
	busyReport({
		on: (event: string, handler: (event: unknown, ctx: ExtensionContext) => unknown) => {
			handlers.set(event, [...(handlers.get(event) ?? []), handler]);
		},
	} as unknown as ExtensionAPI);
	return async (type: string, session: Session) => {
		for (const handler of handlers.get(type) ?? []) await handler({ type }, session.ctx);
	};
}

const reportFile = () => path.join(tmp, "omp-tools", "busy", `${process.pid}.json`);
const readReport = () => JSON.parse(fs.readFileSync(reportFile(), "utf8"));

async function reportBecomes(check: (report: { sessionFile: string; busy: string[] }) => boolean) {
	for (let tries = 0; tries < 40; tries++) {
		if (fs.existsSync(reportFile()) && check(readReport())) return readReport();
		await Bun.sleep(50);
	}
	throw new Error(`report never matched: ${fs.existsSync(reportFile()) ? fs.readFileSync(reportFile(), "utf8") : "no file"}`);
}

test("an idle main session reports its process, its session file, and no work", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	try {
		expect(await reportBecomes(() => true)).toEqual({ pid: process.pid, sessionFile: "/sessions/one.jsonl", busy: [] });
	} finally {
		await emit("session_shutdown", main);
	}
});

test("a background job keeps the session busy after its turn ends, then the report goes back to idle", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	try {
		main.idle = false;
		await emit("agent_start", main);
		expect((await reportBecomes(report => report.busy.length === 1)).busy).toEqual(["a turn is running"]);
		main.jobs = [{ id: "sleep-2", type: "bash", label: "sleep 40" }];
		main.idle = true;
		await emit("agent_end", main);
		expect((await reportBecomes(report => report.busy[0] !== "a turn is running")).busy).toEqual(["bash job: sleep 40"]);
		main.jobs = [];
		const report = await reportBecomes(report => report.busy.length === 0);
		expect(report.busy).toEqual([]);
	} finally {
		await emit("session_shutdown", main);
	}
});

test("queued messages and running subagents count as work", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	try {
		main.queued = true;
		main.jobs = [{ id: "Reviewer", type: "task", label: "Reviewer" }];
		const report = await reportBecomes(report => report.busy.length === 2);
		expect(report.busy).toEqual(["messages are queued", "task job: Reviewer"]);
	} finally {
		await emit("session_shutdown", main);
	}
});

test("a session switch reports the new session file", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	try {
		main.file = "/sessions/two.jsonl";
		await emit("session_switch", main);
		expect((await reportBecomes(report => report.sessionFile !== "/sessions/one.jsonl")).sessionFile).toBe("/sessions/two.jsonl");
	} finally {
		await emit("session_shutdown", main);
	}
});

test("subagent sessions in the same process leave the main session's report alone", async () => {
	const emit = load();
	const main = new Session("main");
	const sub = new Session("sub");
	sub.idle = false;
	await emit("session_start", main);
	await reportBecomes(() => true);
	try {
		await emit("session_start", sub);
		await emit("agent_start", sub);
		await emit("session_shutdown", sub);
		await Bun.sleep(50);
		expect(readReport()).toEqual({ pid: process.pid, sessionFile: "/sessions/one.jsonl", busy: [] });
	} finally {
		await emit("session_shutdown", main);
	}
});

test("shutdown removes the report", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	await emit("session_shutdown", main);
	expect(fs.existsSync(reportFile())).toBe(false);
});

test("when the report can no longer be written, the session keeps running and the old report goes stale", async () => {
	const emit = load();
	const main = new Session("main");
	await emit("session_start", main);
	await reportBecomes(() => true);
	const dir = path.dirname(reportFile());
	try {
		fs.chmodSync(dir, 0o500);
		const old = new Date(Date.now() - 60_000);
		fs.utimesSync(reportFile(), old, old);
		main.idle = false;
		await Bun.sleep(700);
		expect(readReport().busy).toEqual([]);
		expect(readBusyReport(process.pid)).toBeUndefined();
	} finally {
		fs.chmodSync(dir, 0o700);
		await emit("session_shutdown", main);
	}
});

test("writing the report never uses the main thread, where a slow disk would freeze typing", async () => {
	const write = spyOn(fs, "writeFileSync");
	const rename = spyOn(fs, "renameSync");
	const mkdir = spyOn(fs, "mkdirSync");
	const emit = load();
	const main = new Session("main");
	try {
		await emit("session_start", main);
		await reportBecomes(() => true);
		expect([write, rename, mkdir].map(spy => spy.mock.calls.length)).toEqual([0, 0, 0]);
	} finally {
		write.mockRestore();
		rename.mockRestore();
		mkdir.mockRestore();
		await emit("session_shutdown", main);
	}
});
