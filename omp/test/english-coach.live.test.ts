import { beforeAll, describe, expect, test } from "bun:test";
import { initTheme, ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkPrompts, coachReport, readReplies } from "./helpers/coach-check";
import { borrowLogin } from "./helpers/coach-login";
import { coachPrompts } from "./helpers/coach-prompts";
import type { LiveCoach } from "./helpers/live-coach";
import { readRequests } from "./helpers/request-proxy";

const live = process.env.OMP_TOOLS_LIVE_COACH;

describe.skipIf(!live)("the coach's judgment with the real model, live", () => {
	beforeAll(async () => {
		await Settings.init({ inMemory: true });
		initTheme();
	});

	test("checks the labeled prompts within the approved requests", async () => {
		const { run, agentDir, proxy, blockedProbePort } = JSON.parse(live!) as LiveCoach;
		expect((await fetch(`http://127.0.0.1:${proxy}/`)).status).toBe(403);
		const outside = await fetch(`http://127.0.0.1:${blockedProbePort}/`).then(() => true, () => false);
		if (outside) throw new Error("This check runs outside its sandbox, so nothing would hold its requests back");
		const { model } = readRequests(join(dirname(run), "requests.json"));
		const file = join(run, "replies.jsonl");
		const dir = mkdtempSync(join(tmpdir(), "coach-live-"));
		try {
			const settings = await Settings.loadReadOnly({ cwd: dir, agentDir });
			expect(settings.getModelRole("smol")).toBe(model);
			const login = await borrowLogin(agentDir, model.slice(0, model.indexOf("/")));
			try {
				await checkPrompts({ prompts: coachPrompts, registry: new ModelRegistry(login, join(dir, "models.yml")), settings, proxy, file });
			} finally {
				login.close();
			}
		} finally {
			rmSync(dir, { recursive: true, force: true });
			writeFileSync(join(run, "report.md"), coachReport(coachPrompts, readReplies(file)));
		}
		console.log(`Results: ${join(run, "report.md")}`);
	}, 30 * 60 * 1000);
});
