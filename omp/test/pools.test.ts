import { afterEach, beforeAll, describe, expect, setSystemTime, test } from "bun:test";
import { completeSimple } from "@oh-my-pi/pi-ai";
import { getBundledModels } from "@oh-my-pi/pi-catalog";
import { applyModelPreset } from "@oh-my-pi/pi-coding-agent/config/model-presets";
import { initTheme, Settings } from "@oh-my-pi/pi-coding-agent";
import { cacheLifetimeMs } from "../extensions/pool-chat";
import { ASTRA, OPUS, type PoolsFixture, poolsFixture, STRONG, until } from "./helpers/pools-session";

beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});

const open: PoolsFixture[] = [];
async function start(options: Parameters<typeof poolsFixture>[0]): Promise<PoolsFixture> {
	const fixture = await poolsFixture(options);
	open.push(fixture);
	return fixture;
}
afterEach(async () => {
	setSystemTime();
	const errors = open.flatMap(fixture => fixture.errors);
	for (const fixture of open.splice(0)) await fixture.dispose();
	expect(errors).toEqual([]);
});

async function help(fixture: PoolsFixture, role = "pool/strong", sessionId = "helper", options: { disableReasoning?: boolean } = {}) {
	const model = fixture.modelRegistry.getAvailable().find(entry => `${entry.provider}/${entry.id}` === role);
	if (!model) throw new Error(`${role} is not in the model list`);
	return completeSimple(model, { messages: [{ role: "user", content: "title?", timestamp: Date.now() }] }, {
		apiKey: fixture.modelRegistry.resolver(model, sessionId),
		sessionId,
		...options,
	});
}

describe("choosing a Plan", () => {
	test.each([
		["the most quota left per hour, not the earliest reset", { claude: { week: 0.1, hours: 1 }, codex: { week: 0.8, hours: 4 } }, ASTRA, "codex"],
		["the Claude account at risk of waste", { claude: { week: 0.45, hours: 94 }, "claude-2": { week: 0.8, hours: 2 }, codex: { week: 0.33, hours: 160 } }, OPUS, "claude-2"],
		["no Plan with a used-up 5-hour window", { claude: { week: 0.9, hours: 2, short: 0 }, codex: { week: 0.3, hours: 160 } }, ASTRA, "codex"],
		["a cooler Plan over one with a nearly used 5-hour window", { claude: { week: 0.9, hours: 2, short: 0.1 }, codex: { week: 0.3, hours: 160 } }, ASTRA, "codex"],
		["measured usage over unknown usage", { claude: null, codex: { week: 0.1, hours: 160 } }, ASTRA, "codex"],
		["the Pool's first model when no usage is known", { claude: null, codex: null }, OPUS, "claude"],
	] as const)("uses %s", async (_name, usage, model, account) => {
		const fixture = await start({ pools: STRONG, usage });
		await fixture.ask();
		expect(fixture.served()).toMatchObject({ model, account });
	});

	test("counts a pick against usage that was fetched while it was choosing", async () => {
		const fixture = await start({ pools: STRONG, usage: { claude: { week: 0.9, hours: 5 }, codex: { week: 0.8, hours: 5 } } });
		await help(fixture, "pool/strong", "one");
		await help(fixture, "pool/strong", "two");
		expect(fixture.requests.map(request => request.account)).toEqual(["claude", "codex"]);
	});

	test("skips a model that is not signed in", async () => {
		const fixture = await start({ pools: STRONG, usage: { codex: { week: 0.1, hours: 160 } } });
		await fixture.ask();
		expect(fixture.served()).toMatchObject({ model: ASTRA });
	});

	test("gives each model the thinking level of its Pool entry and leaves saved roles alone", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.1, hours: 160 }, codex: { week: 0.9, hours: 10 } },
			roles: { default: "pool/strong" },
		});
		await fixture.ask();
		expect(fixture.served()).toEqual({ model: ASTRA, account: "codex", effort: "medium" });
		expect(fixture.settings.getModelRole("default")).toBe("pool/strong");
	});

	test("lets omp's fallback take over when every Plan is empty", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0, hours: 9 }, codex: { week: 0, hours: 9 } },
			settings: { "retry.fallbackChains": { default: ["anthropic/claude-sonnet-5-6"] }, "retry.modelFallback": true },
		});
		await fixture.ask();
		expect(fixture.chat().map(request => request.model)).toEqual(["anthropic/claude-sonnet-5-6"]);
	});
});

const HOUR = 3_600_000;
const later = (hours: number) => setSystemTime(new Date(Date.now() + hours * HOUR));
const CLAUDE_FIRST = { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } };
const CODEX_FIRST = { claude: { week: 0.1, hours: 160 }, codex: { week: 0.9, hours: 5 } };

function compact(fixture: PoolsFixture, provider?: string) {
	const { sessionManager } = fixture.session;
	const kept = sessionManager.getBranch().findLast(entry => entry.type === "message")!.id;
	sessionManager.appendCompaction("what happened so far", undefined, kept, 1000, provider ? {
		preserveData: { openaiRemoteCompaction: { provider, replacementHistory: [{ type: "compaction", encrypted_content: "x" }] } },
	} : {});
}

describe("a running chat", () => {
	test("keeps its model and account while its cache is live", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		await fixture.setUsage(CODEX_FIRST);
		later(0.5);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS, account: "claude" });
		expect(fixture.notices).toEqual([]);
	});

	test("moves once Claude's cache has expired, and says so", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		later(1.1);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toEqual({ model: ASTRA, account: "codex", effort: "medium" });
		expect(fixture.notices).toHaveLength(1);
		expect(fixture.notices[0]).toMatch(/Opus 5\.6.*Astra.*90% of its week left/);
	});

	test("may move after a shake, which rewrites the history that was cached", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		fixture.session.sessionManager.appendCustomEntry("shake-delta-v1", { at: Date.now(), ops: [] });
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: ASTRA, account: "codex" });
	});

	test.each([
		["keeps its model after a side request that read its cache", 1000, OPUS],
		["moves on time after a side request that missed its cache", 0, ASTRA],
	])("%s", async (_name, cacheRead, model) => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		later(0.9);
		const { sessionManager } = fixture.session;
		const [provider, id] = OPUS.split("/") as [string, string];
		sessionManager.appendModelUsage({
			provider, model: id, role: "smol", conversationReadAt: Date.now(),
			usage: { input: 1, output: 1, cacheRead, cacheWrite: 0, totalTokens: 2 + cacheRead, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
		} as Parameters<typeof sessionManager.appendModelUsage>[0], { sessionId: sessionManager.getSessionId(), parentId: sessionManager.getLeafId() });
		later(0.2);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model });
	});

	test("counts five minutes for a provider whose cache lifetime omp does not know", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		const [google] = getBundledModels("google");
		expect(cacheLifetimeMs(google!, fixture.modelRegistry)).toBe(300_000);
		expect(cacheLifetimeMs(getBundledModels("openai-codex").find(model => ASTRA.endsWith(`/${model.id}`))!, fixture.modelRegistry)).toBe(Number.POSITIVE_INFINITY);
	});

	test("stays on Codex after three idle hours and a resume, although Claude ranks first", async () => {
		const first = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		await first.ask();
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		later(3);
		const resumed = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, resume: file, dir: first.dir });
		await resumed.ask("back");
		expect(resumed.served()).toMatchObject({ model: ASTRA, account: "codex" });
	});

	test("remembers its Pool when it is resumed", async () => {
		const first = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await first.ask();
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		later(3);
		const resumed = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, resume: file, dir: first.dir });
		await resumed.ask("back");
		expect(resumed.served()).toMatchObject({ model: ASTRA, account: "codex" });
	});

	test("passes its Pool on to a new chat started right after a resume", async () => {
		const first = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await first.ask();
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		const resumed = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, resume: file, dir: first.dir });
		await resumed.session.newSession();
		await resumed.ask("something else");
		expect(resumed.served()).toMatchObject({ model: ASTRA });
	});

	test("may leave Codex after a compaction that Claude can read", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		await fixture.ask();
		compact(fixture);
		await fixture.setUsage(CLAUDE_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS, account: "claude" });
	});

	test("stays on Codex after a compaction that only Codex can read", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		await fixture.ask();
		compact(fixture, "openai-codex");
		await fixture.setUsage(CLAUDE_FIRST);
		await fixture.ask("again");
		later(30);
		await fixture.ask("and again");
		expect(fixture.chat().map(request => request.model)).toEqual([ASTRA, ASTRA, ASTRA]);
	});

	test("does not move to a model that is too small for it", async () => {
		// The bundled catalog gives Astra 272,000 tokens and Opus a million.
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, reply: () => ({ contextTokens: 300_000 }) });
		await fixture.ask();
		later(2);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS });
	});

	test("stays on a real model picked by hand", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		await fixture.session.setModel(fixture.modelRegistry.find("anthropic", "claude-sonnet-5-6")!);
		await fixture.ask("by hand");
		await fixture.session.setModel(fixture.modelRegistry.find("anthropic", "claude-opus-5-6")!);
		later(3);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("still by hand");
		expect(fixture.chat().map(request => request.model)).toEqual([OPUS, "anthropic/claude-sonnet-5-6", OPUS]);
	});

	test.each([
		["the model it already runs on", [OPUS]],
		["another model and then the first again", ["anthropic/claude-sonnet-5-6", OPUS]],
	])("stays where the user put it after picking %s", async (_name, picks) => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		for (const pick of picks) {
			const [provider, id] = pick.split("/") as [string, string];
			await fixture.session.setModel(fixture.modelRegistry.find(provider, id)!);
		}
		later(3);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS });
		await fixture.session.newSession();
		await fixture.ask("a new chat");
		expect(fixture.served()).toMatchObject({ model: OPUS });
	});

	test("stops when its Pool got a mistake since, also while its cache is live", async () => {
		const first = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await first.ask();
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		const resumed = await start({ pools: "strong: [anthropic/no-such-model:high]\n", usage: { ...CLAUDE_FIRST }, resume: file, dir: first.dir });
		await resumed.ask("back");
		await until("the notice", () => resumed.notices.some(notice => notice.includes("no-such-model")));
		expect(resumed.requests).toEqual([]);
	});

	test("goes on where it is when its Pool was removed from the file", async () => {
		const first = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await first.ask();
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		later(3);
		const resumed = await start({ pools: `other: [${ASTRA}]\n`, usage: { ...CODEX_FIRST }, resume: file, dir: first.dir });
		await resumed.ask("back");
		expect(resumed.served()).toMatchObject({ model: OPUS });
		expect(resumed.notices).toEqual([]);
	});

	test("keeps a live cache when the Pool is picked again", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, model: OPUS });
		await fixture.ask();
		await fixture.session.setModel(fixture.modelRegistry.find("pool", "strong")!);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS });
		later(2);
		await fixture.ask("later");
		expect(fixture.served()).toMatchObject({ model: ASTRA });
	});

	test("gets a new choice in a new chat", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		await fixture.setUsage(CODEX_FIRST);
		await fixture.session.newSession();
		await fixture.ask("something else");
		expect(fixture.served()).toMatchObject({ model: ASTRA });
	});

	test("lets omp leave the chosen account when it hits its limit", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.9, hours: 5 }, "claude-2": { week: 0.2, hours: 100 }, codex: { week: 0.1, hours: 160 } },
			reply: request => request.account === "claude" ? { limit: true } : "ok",
		});
		await fixture.ask();
		expect(fixture.chat().map(request => request.account)).toEqual(["claude", "claude-2"]);
	});
});

describe("the pool file", () => {
	test("is read again on /reload, and the chat keeps its Pool and its model", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.ask();
		await fixture.writePools(`${STRONG}light: [${ASTRA}:low]\n`);
		await fixture.session.reloadSources(true);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS, account: "claude" });
		expect(fixture.modelRegistry.getAvailable().filter(model => model.provider === "pool").map(model => model.id).sort()).toEqual(["light", "strong"]);
	});

	test("offers every Pool as a model, and none without a file", async () => {
		const pools = (fixture: PoolsFixture) => fixture.modelRegistry.getAvailable().filter(model => model.provider === "pool").map(model => model.id);
		const usage = { claude: null, codex: null };
		const withFile = await start({ pools: `${STRONG}light: [${OPUS}:low]\n`, usage });
		expect(pools(withFile)).toEqual(["strong", "light"]);
		await withFile.dispose();
		open.pop();
		expect(pools(await start({ usage, model: OPUS }))).toEqual([]);
	});

	test.each([
		["an unknown model", "strong: [anthropic/no-such-model]\n", "anthropic/no-such-model"],
		["a thinking level with a typo", `strong: [${OPUS}:hihg, ${ASTRA}:medium]\n`, `${OPUS}:hihg`],
		["a value that is not a list", `strong: ${OPUS}\n`, "list"],
		["text that is not YAML", "strong: [anthropic/claude\n", "pools.yml"],
	])("fails work on a Pool with %s, names the mistake, and does not fall back", async (_name, pools, mistake) => {
		const fixture = await start({
			pools,
			usage: { claude: null, codex: null },
			settings: { "retry.fallbackChains": { default: [ASTRA] }, "retry.modelFallback": true },
		});
		const before = fixture.notices.length;
		await fixture.ask();
		await until("the notice", () => fixture.notices.length > before);
		expect(fixture.requests).toEqual([]);
		expect(fixture.notices.at(-1)).toContain("strong");
		expect(fixture.notices.at(-1)).toContain(mistake);
	});

	test("names the mistake after omp hands the prompt back, because that clears earlier notices", async () => {
		const fixture = await start({ pools: `broken: 5\n${STRONG}`, usage: { claude: null, codex: null }, model: "pool/broken" });
		let atDrop: number | undefined;
		fixture.session.setPromptDropped(() => { atDrop = fixture.notices.length; });
		await fixture.ask();
		await until("the notice", () => atDrop !== undefined && fixture.notices.length > atDrop);
		expect(fixture.notices.slice(atDrop)).toEqual(["Pool broken: its value must be a list of models"]);
		expect(fixture.requests).toEqual([]);
	});

	test("keeps other Pools working beside one with a mistake", async () => {
		const fixture = await start({ pools: `broken: 5\n${STRONG}`, usage: { claude: null, codex: null } });
		await fixture.ask();
		expect(fixture.served()).toMatchObject({ model: OPUS });
	});
});

function spawning(tasks: Record<string, unknown>[]): NonNullable<Parameters<typeof poolsFixture>[0]["reply"]> {
	let started = false;
	return ({ text }) => {
		if (started || !text.includes("delegate")) return "ok";
		started = true;
		return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks: tasks.map(task => ({ task: "Subagent work: say ok.", solutionSpace: "one word", ...task })) } };
	};
}
const subagents = (fixture: PoolsFixture) => fixture.requests.filter(request => request.text.includes("Subagent work") && !request.text.includes("delegate"));

describe("subagents", () => {
	test("started together are shared across Plans, both Claude accounts included", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.4, hours: 10 }, "claude-2": { week: 0.2, hours: 10 }, codex: { week: 0.2, hours: 10 } },
			// omp holds a subagent to the effort of its parent.
			model: "anthropic/claude-sonnet-5-6:high",
			roles: { task: "pool/strong" },
			tools: ["task"],
			reply: spawning(["One", "Two", "Three", "Four"].map(name => ({ name }))),
		});
		await fixture.ask("delegate");
		await until("four subagents", () => subagents(fixture).length >= 4);
		const served = subagents(fixture).slice(0, 4);
		expect(served.map(request => request.account).sort()).toEqual(["claude", "claude", "claude-2", "codex"]);
		for (const request of served) {
			expect(request).toMatchObject(request.account === "codex" ? { model: ASTRA, effort: "medium" } : { model: OPUS, effort: "high" });
		}
	});

	test("on a real model keep it", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } },
			roles: { task: "anthropic/claude-sonnet-5-6" },
			tools: ["task"],
			reply: spawning([{ name: "Fixed" }]),
		});
		await fixture.ask("delegate");
		await until("the subagent", () => subagents(fixture).length >= 1);
		expect(subagents(fixture)[0]).toMatchObject({ model: "anthropic/claude-sonnet-5-6" });
	});

	test("show the reason for the choice beside their model", async () => {
		const fixture = await start({
			pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: { task: "pool/strong" }, tools: ["task"], reply: spawning([{ name: "Why" }]),
		});
		const routes: unknown[] = [];
		fixture.session.subscribe(event => {
			if (event.type === "tool_execution_update" || event.type === "tool_execution_end") routes.push(JSON.stringify(event));
		});
		await fixture.ask("delegate");
		await until("the reason", () => routes.some(route => String(route).includes('"resolvedModelRoute":"Pool strong: 90% of its week left, reset in 5.0 h"')));
	});

	test("on a model picked for them keep the account they inherit", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.1, hours: 160 }, "claude-2": { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } },
			model: OPUS, roles: { task: OPUS }, tools: ["task"], reply: spawning([{ name: "Mine" }]),
		});
		const claude = fixture.authStorage.credentials.list("anthropic")[0]!.id;
		fixture.authStorage.sessions.pin("anthropic", fixture.session.sessionManager.getSessionId(), claude);
		await fixture.ask("delegate");
		await until("the subagent", () => subagents(fixture).length >= 1);
		expect(subagents(fixture)[0]).toMatchObject({ model: OPUS, account: "claude" });
	});

	test("are refused with the mistake of their Pool", async () => {
		const fixture = await start({
			pools: `broken: 5\n${STRONG}`,
			usage: { claude: { week: 0.9, hours: 5 } },
			roles: { task: "pool/broken" },
			tools: ["task"],
			reply: spawning([{ name: "Never" }]),
		});
		await fixture.ask("delegate");
		await until("the refusal", () => fixture.chat().some(request => request.text.includes("Pool broken: its value must be a list")));
		expect(subagents(fixture)).toEqual([]);
	});
});

describe("the advisor", () => {
	const advised = (fixture: PoolsFixture) => fixture.requests.filter(request => request.advisor);
	const settings = { "advisor.enabled": true, "advisor.syncBacklog": "off" };

	test("runs on the real model, at its entry's level, and may share the chat's", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong", smol: "pool/strong" }, settings });
		await fixture.ask();
		await until("the advisor", () => advised(fixture).length >= 1);
		expect(advised(fixture)[0]).toMatchObject({ model: OPUS, effort: "high" });
		expect(advised(fixture)[0]!.session).not.toContain("pool/");
		expect(fixture.settings.getModelRole("smol")).toBe("pool/strong");
	});

	test("stays balanced after a preset switch", async () => {
		const fixture = await start({
			pools: `${STRONG}light: [${ASTRA}:low]\n`, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong" },
			settings: { ...settings, modelPresets: { other: { modelRoles: { default: OPUS, advisor: "pool/light" } } } },
		});
		await until("the override", () => fixture.settings.getModelRole("advisor") === `${OPUS}:high`);
		expect((await applyModelPreset(fixture.settings, fixture.session, "other")).kind).toBe("switched");
		await until("the preset's Pool", () => fixture.settings.getModelRole("advisor") === `${ASTRA}:low`);
	});

	test.each([
		["its own role is saved as another model", "advisor", ASTRA],
		["its own role is saved as the model it runs on", "advisor", `${OPUS}:high`],
		["the slow role that it borrows is saved as a real model", "slow", ASTRA],
	])("is no longer balanced once %s", async (_name, role, pick) => {
		const fixture = await start({ pools: STRONG, model: ASTRA, usage: { ...CLAUDE_FIRST }, roles: { [role]: "pool/strong" }, settings });
		await until("the override", () => fixture.settings.getModelRole("advisor") === `${OPUS}:high`);
		fixture.settings.setModelRole(role, pick);
		await fixture.setUsage(CODEX_FIRST);
		if (pick !== ASTRA) await fixture.session.newSession();
		await fixture.ask();
		await until("the advisor", () => advised(fixture).length >= 1);
		expect(pick).toStartWith(advised(fixture)[0]!.model);
	});

	test("stays on Codex after three idle hours and a resume", async () => {
		const options = { pools: STRONG, model: OPUS, roles: { advisor: "pool/strong" }, settings };
		const first = await start({ ...options, usage: { ...CODEX_FIRST } });
		await first.ask();
		await until("the advisor", () => advised(first).length >= 1);
		const file = first.session.sessionManager.getSessionFile()!;
		await first.dispose(true);
		open.pop();
		later(3);
		const resumed = await start({ ...options, model: undefined, usage: { ...CLAUDE_FIRST }, resume: file, dir: first.dir });
		await resumed.ask("back");
		await until("the resumed advisor", () => advised(resumed).length >= 1);
		expect(advised(first)[0]!.model).toBe(ASTRA);
		expect(advised(resumed)[0]!.model).toBe(ASTRA);
	});

	test("runs on the chosen account, not on the one that ranks first by itself", async () => {
		const fixture = await start({
			pools: STRONG, usage: { claude: { week: 0.9, hours: 5 }, "claude-2": { week: 0.8, hours: 5 }, codex: { week: 0.1, hours: 160 } },
			roles: { advisor: "pool/strong" },
		});
		await fixture.ask();
		expect(fixture.served()).toMatchObject({ account: "claude" });
		fixture.session.setAdvisorEnabled(true);
		await fixture.ask("again");
		await until("the advisor", () => advised(fixture).length >= 1);
		expect(advised(fixture)[0]).toMatchObject({ model: OPUS, account: "claude-2" });
	});

	test("stays on the real model after omp drops the override and after a role edit", async () => {
		const fixture = await start({ pools: `${STRONG}light: [${ASTRA}:low]\n`, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong" }, settings });
		await until("the override", () => fixture.settings.getModelRole("advisor") === `${OPUS}:high`);
		fixture.settings.overrideModelRoles({ advisor: "pool/strong" });
		await until("the override again", () => fixture.settings.getModelRole("advisor") === `${OPUS}:high`);
		fixture.settings.setModelRole("advisor", "pool/light");
		await until("the edited role", () => fixture.settings.getModelRole("advisor") === `${ASTRA}:low`);
		fixture.settings.setModelRole("advisor", "anthropic/claude-sonnet-5-6");
		await fixture.ask();
		await until("the advisor", () => advised(fixture).length >= 1);
		expect(advised(fixture)[0]).toMatchObject({ model: "anthropic/claude-sonnet-5-6" });
	});

	test("is left alone while it is off, and balanced once it is turned on", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong" } });
		await fixture.ask();
		expect(fixture.settings.getModelRole("advisor")).toBe("pool/strong");
		fixture.session.setAdvisorEnabled(true);
		await fixture.ask("again");
		await until("the advisor", () => advised(fixture).length >= 1);
		expect(advised(fixture)[0]!.session).not.toContain("pool/");
	});

	test("keeps its model while it has not reviewed anything yet", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong" }, settings });
		await until("the override", () => fixture.settings.getModelRole("advisor") === `${OPUS}:high`);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask();
		expect(fixture.settings.getModelRole("advisor")).toBe(`${OPUS}:high`);
	});

	test("gets a new choice only when its own cache is gone", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: { advisor: "pool/strong" }, settings });
		await fixture.ask();
		await until("the advisor", () => advised(fixture).length >= 1);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("soon after");
		await until("the second review", () => advised(fixture).length >= 2);
		later(2);
		await fixture.ask("much later");
		await until("the third review", () => advised(fixture).length >= 3);
		expect(advised(fixture).slice(0, 3).map(request => request.model)).toEqual([OPUS, OPUS, ASTRA]);
	});
});

describe("helper requests", () => {
	test("reach the chosen model at the entry's level without moving the chat's account", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.9, hours: 5 }, "claude-2": { week: 0.2, hours: 100 }, codex: { week: 0.1, hours: 160 } },
		});
		await fixture.ask();
		await fixture.setUsage({ claude: { week: 0.1, hours: 100 }, "claude-2": { week: 0.9, hours: 5 } });
		const chatSession = fixture.session.sessionManager.getSessionId();
		const result = await help(fixture, "pool/strong", chatSession);
		expect(result.stopReason).toBe("stop");
		expect(fixture.requests.at(-1)).toMatchObject({ model: OPUS, account: "claude-2", effort: "high" });
		await fixture.ask("again");
		expect(fixture.served()).toMatchObject({ model: OPUS, account: "claude" });
	});

	test.each([
		{ claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } },
		{ claude: { week: 0.1, hours: 160 }, codex: { week: 0.9, hours: 5 } },
	])("use the entry's level although the caller turns thinking off, as omp's titles do: %j", async usage => {
		const fixture = await start({ pools: STRONG, usage });
		await help(fixture, "pool/strong", "helper", { disableReasoning: true });
		expect(fixture.requests[0]!.effort).toBe(fixture.requests[0]!.model === OPUS ? "high" : "medium");
	});

	test("get another model on the attempt after a usage limit", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } },
			reply: request => request.model === OPUS ? { limit: true } : "ok",
		});
		expect((await help(fixture)).stopReason).toBe("error");
		const retry = await help(fixture);
		expect(retry).toMatchObject({ stopReason: "stop", provider: "openai-codex" });
	});

	test("fail with the mistake of their Pool", async () => {
		const fixture = await start({ pools: `broken: 5\n${STRONG}`, usage: { claude: null, codex: null } });
		const result = await help(fixture, "pool/broken");
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain("broken");
	});
});
