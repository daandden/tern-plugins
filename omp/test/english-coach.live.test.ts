import { beforeAll, describe, expect, test } from "bun:test";
import { initTheme, ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { checkPrompts, coachReport, readReplies } from "./helpers/coach-check";
import { borrowLogin } from "./helpers/coach-login";
import { coachPrompts } from "./helpers/coach-prompts";
import { type LimitedRun, requireSandbox } from "./helpers/limited-run";
import { readRequests } from "./helpers/request-proxy";

const live = process.env.OMP_TOOLS_LIVE_COACH;

describe.skipIf(!live)("the coach's judgment with the real model, live", () => {
	beforeAll(async () => {
		await Settings.init({ inMemory: true });
		initTheme();
	});

	test("checks the labeled prompts within the approved requests", async () => {
		const limited = JSON.parse(live!) as LimitedRun;
		await requireSandbox(limited);
		const { run, agentDir, proxy } = limited;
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
