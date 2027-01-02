import { describe, expect, setSystemTime, spyOn, test } from "bun:test";
import { Agent } from "@oh-my-pi/pi-agent-core";
import { completeSimple, type Context, type ImageContent } from "@oh-my-pi/pi-ai";
import { getBundledModels } from "@oh-my-pi/pi-catalog";
import { AgentRegistry, type AgentSession } from "@oh-my-pi/pi-coding-agent";
import { applyModelPreset } from "@oh-my-pi/pi-coding-agent/config/model-presets";
import { cfgDisabledProviders } from "@oh-my-pi/pi-coding-agent/config/model-settings";
import { createPersistedSubagentReviverFactory } from "@oh-my-pi/pi-coding-agent/task/persisted-revive";
import * as snapcompact from "@oh-my-pi/snapcompact";
import { providerImageBudget } from "@oh-my-pi/snapcompact";
import { cacheLifetimeMs, membership, nameOf } from "../extensions/pool-chat";
import { ASTRA, help, later, OPUS, type PoolsFixture, type poolsFixture, STRONG, until, usePools } from "./helpers/pools-session";

const { open, start } = usePools();

test("a Pool name has the smallest image count limit of its models", async () => {
	const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
	const opus = providerImageBudget(find(fixture, OPUS));
	const astra = providerImageBudget(find(fixture, ASTRA));
	expect(providerImageBudget(find(fixture, "pool/strong"))).toBe(Math.min(opus, astra));
});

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

	test.each([
		["week", { week: 0, hours: 20 }],
		["5-hour window", { week: 0.9, hours: 20, short: 0 }],
	])("does not pick a Plan whose first report shows a used-up %s", async (_window, claude) => {
		const fixture = await start({ pools: `solo: [${OPUS}:high]\n${STRONG}`, model: OPUS, usage: { claude, codex: { week: 0.1, hours: 160 } }, usageDelay: { current: 20 } });
		const refused = await help(fixture, "pool/solo", "one");
		expect(refused).toMatchObject({ stopReason: "error", errorStatus: 429 });
		expect(fixture.requests).toEqual([]);
		await help(fixture, "pool/strong", "two");
		expect(fixture.requests.map(request => request.account)).toEqual(["codex"]);
	});

	test("picks a Plan again when a fresh report shows that its used-up window has reset", async () => {
		const fixture = await start({ pools: STRONG, model: OPUS, usage: { claude: { week: 0, hours: 20 }, codex: { week: 0.1, hours: 160 } }, usageDelay: { current: 20 } });
		await help(fixture, "pool/strong", "one");
		later(0.5);
		fixture.usage.claude = { week: 1, hours: 168 };
		await help(fixture, "pool/strong", "two");
		expect(fixture.requests.map(request => request.account)).toEqual(["codex", "claude"]);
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

const CLAUDE_FIRST = { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } };
const CODEX_FIRST = { claude: { week: 0.1, hours: 160 }, codex: { week: 0.9, hours: 5 } };

function find(fixture: PoolsFixture, name: string) {
	const slash = name.indexOf("/");
	return fixture.modelRegistry.find(name.slice(0, slash), name.slice(slash + 1))!;
}

function images(): ImageContent[] {
	// omp decodes images before sending them.
	const pixel = "UklGRh4AAABXRUJQVlA4TBEAAAAvAAAAAAfQ//73v/+BiOh/AAA";
	return Array.from("ABCDEFG", letter => ({ type: "image", mimeType: "image/webp", data: pixel.padEnd(4_000_000, letter) }));
}

function retainImages(session: AgentSession) {
	session.agent.appendMessage({ role: "user", timestamp: Date.now(), content: images() });
}

test("a helper on Codex drops the oldest images to fit the inline byte limit", async () => {
	const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
	const model = find(fixture, "pool/strong");
	const result = await completeSimple(model, { messages: [{ role: "user", timestamp: Date.now(), content: images() }] }, {
		apiKey: fixture.modelRegistry.resolver(model, "images"), sessionId: "images",
	});
	expect(result.stopReason).toBe("stop");
	const [request] = fixture.requests;
	expect(request?.model).toBe(ASTRA);
	expect(request!.text.length).toBeLessThan(25_165_824 + 1_000);
	expect(request!.text.includes("AAAAAAA")).toBe(false);
	expect(request!.text.includes("GGGGGGG")).toBe(true);
});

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

	describe("whose last reply was interrupted", () => {
		const reply = (fixture: PoolsFixture, name: string, stopReason: "aborted" | "stop", tokens: { input?: number; cacheRead?: number; cacheWrite?: number } = {}) => {
			const { api, provider, id: model } = find(fixture, name);
			fixture.session.sessionManager.appendMessage({
				role: "assistant", content: [], api, provider, model, stopReason, timestamp: Date.now(),
				usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, ...tokens, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
			});
		};

		test.each([
			["moves when that reply used no cache", {}, ASTRA],
			["moves when that reply was sent but used no cache", { input: 500 }, ASTRA],
			["stays when that reply read the cache", { cacheRead: 100 }, OPUS],
			["stays when that reply wrote the cache", { cacheWrite: 100 }, OPUS],
		])("%s", async (_name, tokens, model) => {
			const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
			await fixture.ask();
			later(2);
			reply(fixture, OPUS, "aborted", tokens);
			await fixture.setUsage(CODEX_FIRST);
			await fixture.ask("again");
			expect(fixture.served()).toMatchObject({ model });
		});

		test("stays while the cache from the reply before is live", async () => {
			const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
			await fixture.ask();
			later(0.5);
			reply(fixture, OPUS, "aborted");
			await fixture.setUsage(CODEX_FIRST);
			await fixture.ask("again");
			expect(fixture.served()).toMatchObject({ model: OPUS });
		});

		test.each([
			["Claude", CLAUDE_FIRST, OPUS, CODEX_FIRST, ASTRA],
			["Codex", CODEX_FIRST, ASTRA, CLAUDE_FIRST, OPUS],
		])("moves from %s when that came right after a compaction", async (_name, first, from, then, to) => {
			const fixture = await start({ pools: STRONG, usage: { ...first } });
			await fixture.ask();
			compact(fixture);
			reply(fixture, from, "aborted");
			await fixture.setUsage(then);
			await fixture.ask("again");
			expect(fixture.served()).toMatchObject({ model: to });
		});

		test("stays on Codex, whose cache ends only with a rewrite", async () => {
			const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
			await fixture.ask();
			later(30);
			reply(fixture, ASTRA, "aborted");
			await fixture.setUsage(CLAUDE_FIRST);
			await fixture.ask("again");
			expect(fixture.served()).toMatchObject({ model: ASTRA });
		});

		test("stays on Codex after a full reply that could not read the cache yet", async () => {
			const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
			await fixture.ask();
			compact(fixture);
			reply(fixture, ASTRA, "stop", { input: 500 });
			await fixture.setUsage(CLAUDE_FIRST);
			await fixture.ask("again");
			expect(fixture.served()).toMatchObject({ model: ASTRA });
		});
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

	describe("whose model changes for this session only", () => {
		const sonnet = "anthropic/claude-sonnet-5-6";
		const begin = async () => {
			const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
			await fixture.ask();
			expect(fixture.served()).toMatchObject({ model: OPUS });
			return fixture;
		};
		const use = (fixture: PoolsFixture, model: string) => fixture.session.setModelTemporary(find(fixture, model));
		/** Plan mode's journal entries: omp writes the first after its switch, and the last before or after it switches back. */
		const mode = (fixture: PoolsFixture, name: string) =>
			fixture.session.sessionManager.appendModeChange(name, name === "plan" ? { planFilePath: "PLAN.md", prePlanModelIdentity: OPUS } : undefined);
		const codexFirstLater = async (fixture: PoolsFixture) => {
			later(2);
			await fixture.setUsage(CODEX_FIRST);
			await fixture.ask("later");
			return fixture.served()?.model;
		};

		test.each(["before", "after"])("is still on its Pool when plan mode puts its model back %s it ends", async order => {
			const fixture = await begin();
			await use(fixture, sonnet);
			mode(fixture, "plan");
			expect(await codexFirstLater(fixture)).toBe(sonnet);
			if (order === "after") mode(fixture, "none");
			await use(fixture, OPUS);
			if (order === "before") mode(fixture, "none");
			expect(await codexFirstLater(fixture)).toBe(ASTRA);
		});

		test.each([
			["another model", "pool/light", `${STRONG}light: [${sonnet}:low]\n`, sonnet],
			["the same model", "pool/light", `${STRONG}light: [${OPUS}:low, ${ASTRA}:low]\n`, OPUS],
			["its own Pool", "pool/strong", STRONG, ASTRA],
		])("is still on its Pool after plan mode on a Pool that picks %s", async (_name, role, pools, planned) => {
			const fixture = await start({ pools, usage: { ...CLAUDE_FIRST } });
			await fixture.ask();
			const level = fixture.session.thinkingLevel;
			later(2);
			if (planned === ASTRA) await fixture.setUsage(CODEX_FIRST);
			await use(fixture, role);
			mode(fixture, "plan");
			await fixture.ask("plan");
			expect(fixture.served()).toMatchObject({ model: planned });
			// omp puts back only the level when the model is the same.
			if (planned === OPUS) fixture.session.setThinkingLevel(level);
			else await use(fixture, OPUS);
			mode(fixture, "none");
			later(2);
			await fixture.setUsage(CODEX_FIRST);
			await fixture.ask("later");
			expect(fixture.served()).toMatchObject({ model: ASTRA, effort: "medium" });
			expect(membership(fixture.session.sessionManager.getBranch())?.pool).toBe("strong");
		});

		test("is not moved into its Pool when the plan model is refused", async () => {
			let refusing = false;
			const fixture = await start({
				pools: STRONG, usage: { ...CLAUDE_FIRST }, settings: { "retry.modelFallback": true },
				reply: request => refusing && request.model === sonnet ? { limit: true, resetMinutes: 60 } : "ok",
			});
			await fixture.ask();
			await use(fixture, sonnet);
			mode(fixture, "plan");
			refusing = true;
			await fixture.ask("plan");
			expect(fixture.moves).toEqual([]);
			expect(fixture.served()).toMatchObject({ model: sonnet });
		});

		test("leaves its Pool when that is a pick by hand, also of the model it was on", async () => {
			const fixture = await begin();
			await use(fixture, sonnet);
			expect(await codexFirstLater(fixture)).toBe(sonnet);
			await use(fixture, OPUS);
			expect(await codexFirstLater(fixture)).toBe(OPUS);
		});

		test("leaves its Pool when a model is picked by hand after plan mode", async () => {
			const fixture = await begin();
			await use(fixture, sonnet);
			mode(fixture, "plan");
			await use(fixture, OPUS);
			mode(fixture, "none");
			await use(fixture, sonnet);
			await use(fixture, OPUS);
			expect(await codexFirstLater(fixture)).toBe(OPUS);
		});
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

describe.each([["omp's settings", false], ["the session's own settings", true]])("a provider disabled in %s", (_where, ownSettings) => {
	const settings = { disabledProviders: ["openai-codex"] };

	test("is skipped by a chat and a helper, as if it were signed out", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, settings, ownSettings });
		await fixture.ask();
		await help(fixture, "pool/strong", fixture.session.sessionId);
		expect(fixture.requests.map(request => request.model)).toEqual([OPUS, OPUS]);
		expect(fixture.notices).toEqual([]);
	});

	test("is skipped by a subagent", async () => {
		const fixture = await start({ pools: STRONG, model: `${OPUS}:high`, roles: { task: "pool/strong" }, tools: ["task"], usage: { ...CODEX_FIRST }, settings, ownSettings, reply: spawning([{ name: "Enabled" }]) });
		await fixture.ask("delegate");
		await until("the subagent", () => subagents(fixture).length > 0);
		expect(subagents(fixture)[0]!.model).toBe(OPUS);
	});

	test("is skipped by the advisor", async () => {
		const fixture = await start({ pools: STRONG, model: OPUS, roles: { advisor: "pool/strong" }, usage: { ...CODEX_FIRST }, settings: { ...settings, "advisor.enabled": true }, ownSettings });
		await fixture.ask();
		await until("the advisor", () => fixture.requests.some(request => request.advisor));
		expect(fixture.requests.find(request => request.advisor)!.model).toBe(OPUS);
	});

	test("leaves a Pool without other models as empty as when it is signed out", async () => {
		const outcome = async (options: Partial<Parameters<typeof poolsFixture>[0]>) => {
			const fixture = await start({ pools: `solo: [${ASTRA}:medium]\n`, model: "pool/solo", ownSettings, ...options });
			await fixture.ask();
			const helper = await help(fixture, "pool/solo");
			expect(fixture.requests).toEqual([]);
			const last = fixture.session.agent.state.messages.at(-1) as { errorMessage?: string };
			return [last.errorMessage, helper.errorMessage, nameOf(fixture.session.model!), fixture.notices.length];
		};
		expect(await outcome({ usage: { ...CODEX_FIRST }, settings })).toEqual(await outcome({ usage: { claude: { week: 0.5, hours: 50 } } }));
	});
});

test("a provider disabled while a chat and its advisor run on it gets no more requests", async () => {
	const fixture = await start({
		pools: STRONG, roles: { advisor: "pool/strong" }, usage: { ...CLAUDE_FIRST }, settings: { "advisor.enabled": true, "advisor.syncBacklog": "off" }, ownSettings: true,
	});
	await fixture.ask();
	await until("the first review", () => fixture.requests.some(request => request.advisor));
	cfgDisabledProviders.override(fixture.settings, ["anthropic"]);
	const before = fixture.requests.length;
	await fixture.ask("again");
	await until("the next review", () => fixture.requests.slice(before).some(request => request.advisor));
	expect(new Set(fixture.requests.slice(before).map(request => request.model))).toEqual(new Set([ASTRA]));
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

async function revive(fixture: PoolsFixture, id: string, check: (session: AgentSession) => Promise<void>) {
	const registry = AgentRegistry.global();
	await until("the subagent to finish", () => registry.get(id)?.status === "idle" || registry.get(id)?.status === "parked");
	const previous = registry.get(id)!;
	const { displayName, kind, parentId, sessionFile } = previous;
	await previous.session?.dispose();
	registry.unregister(id, previous);
	const ref = registry.register({ id, displayName, kind, parentId, sessionFile, session: null, status: "parked" });
	try {
		const factory = createPersistedSubagentReviverFactory({ ...fixture, enableLsp: false });
		const start = await factory(ref);
		if (typeof start !== "function") throw new Error(start?.refused ?? `No saved session for ${id}`);
		const session = await start(ref) as AgentSession;
		try {
			await check(session);
		} finally {
			await session.dispose();
		}
	} finally {
		registry.unregister(id, ref);
	}
}

/** A turn that omp starts itself, for example for a finished background job. No prompt event announces it. */
async function wake(session: AgentSession, text = "a job finished") {
	await session.sendCustomMessage({ customType: "test-wake", content: text, display: false }, { triggerTurn: true });
	await session.agent.waitForIdle();
}

function replies(session: AgentSession) {
	let model: string | undefined;
	let level: string | null | undefined;
	const found: { model: string | undefined; level: string | null | undefined; served: string }[] = [];
	for (const entry of session.sessionManager.getBranch()) {
		if (entry.type === "model_change") model = entry.model;
		else if (entry.type === "thinking_level_change") level = entry.thinkingLevel;
		else if (entry.type === "message" && entry.message.role === "assistant") found.push({ model, level, served: nameOf({ provider: entry.message.provider, id: entry.message.model } as Parameters<typeof nameOf>[0]) });
	}
	return found;
}

describe("a model call on a Pool name", () => {
	test("gets its real model in a turn that omp starts itself", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		const { session } = fixture;
		retainImages(session);
		await wake(session);
		const [request, ...more] = fixture.requests;
		expect(more).toEqual([]);
		expect(request).toMatchObject({ model: ASTRA, account: "codex", effort: "medium", session: session.sessionManager.getSessionId() });
		expect(request!.text.length).toBeLessThan(25_165_824 + 1_000);
		expect([request!.text.includes("AAAAAAA"), request!.text.includes("GGGGGGG")]).toEqual([false, true]);
		expect(replies(session)).toEqual([{ model: ASTRA, level: "medium", served: ASTRA }]);
		expect(membership(session.sessionManager.getBranch())).toEqual({ pool: "strong", model: ASTRA });
	});

	test("keeps its real model's view of the history when the Pool name cannot read a remote Codex compaction", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		const { session } = fixture;
		await fixture.ask("the first question");
		compact(fixture, "openai-codex");
		await session.setModel(find(fixture, "pool/strong"));
		await wake(session);
		const request = fixture.requests.at(-1)!;
		expect(request).toMatchObject({ model: ASTRA, session: session.sessionManager.getSessionId() });
		expect(request.text).toContain("what happened so far");
		expect(request.text).not.toContain("the first question");
		expect(request.text.split("a job finished")).toHaveLength(2);
	});

	test("does not send Claude an archive that was drawn for the Pool name", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		const { session } = fixture;
		await fixture.ask();
		const pool = find(fixture, "pool/strong");
		const archive = await snapcompact.compact({
			firstKeptEntryId: session.sessionManager.getBranch().findLast(entry => entry.type === "message")!.id,
			messagesToSummarize: [
				{ role: "user", timestamp: 1, content: "an old question" },
				{ ...session.agent.state.messages.findLast(message => message.role === "assistant")!, content: [{ type: "thinking", thinking: "a private thought" }, { type: "text", text: "an old answer" }] },
			] as never,
			turnPrefixMessages: [], tokensBefore: 1000, fileOps: snapcompact.createFileOps(),
		} as never, { convertToLlm: messages => messages as never, model: pool, includeThinking: true });
		expect(snapcompact.summaryIncludesThinking(archive.summary)).toBe(true);
		session.sessionManager.appendCompaction(archive.summary, archive.shortSummary, archive.firstKeptEntryId, 1000, { details: archive.details, preserveData: archive.preserveData });
		await session.setModel(pool);
		session.agent.replaceMessages(session.buildDisplaySessionContext().messages);
		await wake(session);
		const request = fixture.requests.at(-1)!;
		expect(request.model).toBe(OPUS);
		expect(request.text).toContain("a job finished");
		expect(snapcompact.summaryIncludesThinking(request.text)).toBe(false);
	});

	test("gets its real model when the role changes in the middle of a run", async () => {
		const fixture = await start({
			pools: STRONG, model: "anthropic/claude-sonnet-5-6:high", usage: { ...CODEX_FIRST },
			reply: () => fixture.requests.length > 1 ? "ok" : (void fixture.session.setModel(find(fixture, "pool/strong")), { tool: "read", args: { path: "." } }),
		});
		retainImages(fixture.session);
		await fixture.ask();
		const session = fixture.session.sessionManager.getSessionId();
		expect(fixture.requests).toHaveLength(2);
		expect(fixture.requests[1]).toMatchObject({ model: ASTRA, effort: "medium", session });
		expect(fixture.requests[1]!.text.length).toBeLessThan(25_165_824 + 1_000);
		expect(fixture.requests[1]!.text.includes("GGGGGGG")).toBe(true);
		expect(replies(fixture.session)[1]).toEqual({ model: ASTRA, level: "medium", served: ASTRA });
	});

	test("keeps one Codex cache identity from the first request on, also with a helper between", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
		const id = fixture.session.sessionManager.getSessionId();
		await wake(fixture.session);
		await help(fixture, "pool/strong", id);
		await wake(fixture.session, "another job finished");
		expect(fixture.requests.map(({ model, session, cacheKey }) => ({ model, session, cacheKey }))).toEqual([
			{ model: ASTRA, session: id, cacheKey: id },
			{ model: ASTRA, session: `${id}:pool/strong`, cacheKey: `${id}:pool/strong` },
			{ model: ASTRA, session: id, cacheKey: id },
		]);
	});

	test("sends nothing when it is stopped while usage is read", async () => {
		const usageDelay = { current: 0 };
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, usageDelay });
		usageDelay.current = 200;
		const turn = wake(fixture.session);
		await Bun.sleep(50);
		await fixture.session.abort();
		await turn;
		expect(fixture.requests).toEqual([]);
		expect(nameOf(fixture.session.model!)).toBe("pool/strong");
	});

	test("leaves a model alone that is picked by hand while usage is read", async () => {
		const usageDelay = { current: 0 };
		const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST }, usageDelay });
		usageDelay.current = 200;
		const turn = wake(fixture.session);
		await Bun.sleep(50);
		await fixture.session.setModel(find(fixture, "anthropic/claude-sonnet-5-6"));
		await turn;
		expect(fixture.requests.map(request => request.model)).toEqual(["anthropic/claude-sonnet-5-6"]);
		expect(membership(fixture.session.sessionManager.getBranch())).toBeUndefined();
	});

	test("ends with a notice, and no request or fallback, on a Pool with a mistake", async () => {
		const fixture = await start({
			pools: `broken: 5\n${STRONG}`, usage: { claude: null, codex: null }, model: "pool/broken",
			settings: { "retry.fallbackChains": { default: [ASTRA] }, "retry.modelFallback": true },
		});
		const before = fixture.notices.length;
		await wake(fixture.session);
		await until("the notice", () => fixture.notices.length > before);
		expect(fixture.notices.slice(before)).toEqual(["Pool broken: its value must be a list of models"]);
		expect([fixture.requests, fixture.moves]).toEqual([[], []]);
	});

	test("ends with the usage limit when every Plan is empty, and stays on the Pool name", async () => {
		const fixture = await start({ pools: STRONG, usage: { claude: { week: 0, hours: 9 }, codex: { week: 0, hours: 9 } } });
		await wake(fixture.session);
		expect(fixture.requests).toEqual([]);
		expect(nameOf(fixture.session.model!)).toBe("pool/strong");
		expect(fixture.session.agent.state.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "error", errorStatus: 429 });
	});

	test("is watched once per session, also after /reload and a new chat, and costs nothing on a real model", async () => {
		const live = new Map<object, Set<Parameters<Agent["addBeforeModelCallHook"]>[0]>>();
		const add = Agent.prototype.addBeforeModelCallHook;
		const spy = spyOn(Agent.prototype, "addBeforeModelCallHook").mockImplementation(function (this: Agent, hook) {
			const remove = add.call(this, hook);
			const hooks = live.get(this) ?? new Set();
			live.set(this, hooks.add(hook));
			return () => (hooks.delete(hook), remove());
		});
		try {
			const fixture = await start({ pools: STRONG, usage: { ...CODEX_FIRST } });
			const { session } = fixture;
			const hooks = live.get(session.agent)!;
			const count = hooks.size;
			await session.reloadSources(true);
			expect(hooks.size).toBe(count);
			await session.newSession();
			expect(hooks.size).toBe(count);
			await wake(session);
			expect(fixture.requests).toMatchObject([{ model: ASTRA, session: session.sessionManager.getSessionId() }]);
			expect([...hooks].at(-1)!(undefined, { systemPrompt: [], messages: [] })).toBeUndefined();
			await fixture.writePools(undefined);
			await session.reloadSources(true);
			expect(hooks.size).toBe(count - 1);
		} finally {
			spy.mockRestore();
		}
	});
});

describe("subagents", () => {
	test("revived with a live cache keep their real model and Plan before the first request", async () => {
		const fixture = await start({
			pools: STRONG, model: `${ASTRA}:medium`, roles: { task: "pool/strong" }, tools: ["task"],
			usage: { ...CLAUDE_FIRST, "claude-2": { week: 0.1, hours: 50 } }, reply: spawning([{ name: "Revived" }]),
		});
		await fixture.ask("delegate");
		await until("the first reply", () => subagents(fixture).length > 0);
		expect(subagents(fixture)[0]).toMatchObject({ model: OPUS, account: "claude", effort: "medium" });
		await fixture.setUsage({ ...CODEX_FIRST, "claude-2": { week: 0.8, hours: 5 } });
		await revive(fixture, "Revived", async session => {
			expect(nameOf(session.model!)).toBe(OPUS);
			expect(membership(session.sessionManager.getBranch())).toEqual({ pool: "strong", model: OPUS });
			retainImages(session);
			await session.prompt("continue");
			const request = fixture.requests.at(-1)!;
			expect(request).toMatchObject({ model: OPUS, account: "claude", effort: "medium", session: session.sessionManager.getSessionId() });
			expect(request.text.length).toBeGreaterThan(28_000_000);
		});
	});

	test.each(["a model change", "prewalk"])("put on a Pool name by %s get a real model at no more than their parent's effort", async how => {
		const fixture = await start({
			pools: STRONG, model: `${ASTRA}:low`, roles: { task: "anthropic/claude-sonnet-5-6:high" }, tools: ["task", "read"], usage: { ...CLAUDE_FIRST },
			reply: request => {
				if (!request.text.includes("Subagent work") || request.text.includes("delegate")) return delegate(request);
				if (subagents(fixture).length > 1) return "ok";
				const session = AgentRegistry.global().get("Moved")!.session as AgentSession;
				if (how === "prewalk") void session.setModelTemporary(find(fixture, "pool/strong"), undefined, { prewalk: true } as never);
				else void session.applyAgentModelChange({ kind: "task", patterns: ["pool/strong"] });
				return { tool: "read", args: { path: "." } };
			},
		});
		const delegate = spawning([{ name: "Moved" }]);
		await fixture.ask("delegate");
		await until("the second request", () => subagents(fixture).length > 1);
		const [first, second] = subagents(fixture);
		expect(second).toMatchObject({ model: OPUS, effort: "low", session: first!.session });
	});

	/** Its role names a Pool only after its first run. */
	const startedOnARealModel = async () => {
		const fixture = await start({
			pools: STRONG, model: `${ASTRA}:medium`, roles: { task: "anthropic/claude-sonnet-5-6" }, tools: ["task"],
			usage: { ...CODEX_FIRST }, reply: spawning([{ name: "Revived" }]),
		});
		await fixture.ask("delegate");
		await until("the first reply", () => subagents(fixture).length > 0);
		fixture.settings.setModelRole("task", "pool/strong");
		return fixture;
	};

	test("started on a real model and revived after their role names a Pool get a real model", async () => {
		const fixture = await startedOnARealModel();
		await revive(fixture, "Revived", async session => {
			retainImages(session);
			await session.prompt("continue");
			const request = fixture.requests.at(-1)!;
			expect(request).toMatchObject({ model: ASTRA, effort: "medium", session: session.sessionManager.getSessionId() });
			expect(request.text.length).toBeLessThan(25_165_824 + 1_000);
			expect(request.text.includes("GGGGGGG")).toBe(true);
		});
	});

	test("woken on a Pool name after a revive get a real model", async () => {
		const fixture = await startedOnARealModel();
		await revive(fixture, "Revived", async session => {
			await wake(session);
			expect(fixture.requests.at(-1)).toMatchObject({ model: ASTRA, effort: "medium", session: session.sessionManager.getSessionId() });
		});
	});

	test("refused after a revive still move inside their Pool", async () => {
		let refusing = false;
		const first = spawning([{ name: "Revived" }]);
		const fixture = await start({
			pools: STRONG, model: `${ASTRA}:medium`, roles: { task: "pool/strong" }, tools: ["task"], usage: { ...CLAUDE_FIRST },
			settings: { "retry.modelFallback": true, "retry.fallbackChains": { default: ["anthropic/claude-sonnet-5-6"] } },
			reply: request => refusing && request.model === OPUS ? { limit: true, resetMinutes: 60 } : first(request),
		});
		await fixture.ask("delegate");
		await until("the first reply", () => subagents(fixture).length > 0);
		await revive(fixture, "Revived", async session => {
			refusing = true;
			await session.prompt("continue");
			await session.agent.waitForIdle();
			expect(fixture.requests.at(-1)).toMatchObject({ model: ASTRA, effort: "medium", session: session.sessionManager.getSessionId() });
			expect(membership(session.sessionManager.getBranch())).toEqual({ pool: "strong", model: ASTRA });
		});
	});

	test("on a Pool with a mistake end with that mistake, and no request or fallback", async () => {
		const fixture = await start({
			pools: `broken: 5\n${STRONG}`, model: `${ASTRA}:medium`, roles: { task: "anthropic/claude-sonnet-5-6" }, tools: ["task"],
			usage: { ...CODEX_FIRST }, reply: spawning([{ name: "Revived" }]),
			settings: { "retry.modelFallback": true, "retry.fallbackChains": { default: [ASTRA] } },
		});
		await fixture.ask("delegate");
		await until("the first reply", () => subagents(fixture).length > 0);
		fixture.settings.setModelRole("task", "pool/broken");
		await revive(fixture, "Revived", async session => {
			const before = fixture.requests.length;
			await session.prompt("continue");
			await session.agent.waitForIdle();
			expect(fixture.requests).toHaveLength(before);
			expect(session.agent.state.messages.at(-1)).toMatchObject({ stopReason: "aborted", errorMessage: "Pool broken: its value must be a list of models" });
		});
	});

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

	test("skip a model that refused an earlier one", async () => {
		const fixture = await start({
			pools: STRONG,
			usage: { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } },
			reply: request => request.model === OPUS ? { limit: true } : "ok",
		});
		await help(fixture);
		const before = fixture.requests.length;
		expect(await help(fixture)).toMatchObject({ stopReason: "stop", provider: "openai-codex" });
		expect(fixture.requests).toHaveLength(before + 1);
	});

	describe("after a usage limit", () => {
		const fable = "anthropic/claude-fable-5-2";
		const pools = `fable: [${fable}:high]\nopus: [${OPUS}:high]\nsonnet: [anthropic/claude-sonnet-5-6:high]\n`;
		const limited = (refuses: () => string[], resetMinutes?: number) => start({
			pools, model: OPUS, usage: { claude: { week: 0.9, hours: 50 } },
			reply: request => refuses().includes(request.model) ? { limit: true, resetMinutes } : "ok",
		});
		const ask = async (fixture: PoolsFixture, pool: string) => (await help(fixture, `pool/${pool}`, crypto.randomUUID())).stopReason;

		test.each([["a", 60], ["no", undefined]] as const)("on Fable still use Opus on the same account, with %s reset time", async (_reset, resetMinutes) => {
			const fixture = await limited(() => [fable], resetMinutes);
			expect(await ask(fixture, "fable")).toBe("error");
			expect(await ask(fixture, "opus")).toBe("stop");
			expect(await ask(fixture, "fable")).toBe("error");
			expect(fixture.requests.map(request => request.model)).toEqual([fable, OPUS]);
		});

		test.each([["a", 60], ["no", undefined]] as const)("on the whole account send nothing else to it, with %s reset time", async (_reset, resetMinutes) => {
			const fixture = await limited(() => [OPUS, fable, "anthropic/claude-sonnet-5-6"], resetMinutes);
			for (const pool of ["opus", "sonnet", "fable"]) expect(await ask(fixture, pool)).toBe("error");
			expect(fixture.requests.map(request => request.model)).toEqual([OPUS]);
		});

		test("use the account again when the limit ends", async () => {
			let refusing = true;
			const fixture = await limited(() => refusing ? [OPUS] : [], 1);
			expect(await ask(fixture, "opus")).toBe("error");
			refusing = false;
			later(0.9 / 60);
			expect(await ask(fixture, "opus")).toBe("error");
			later(0.2 / 60);
			expect(await ask(fixture, "opus")).toBe("stop");
		});

		test("wait five minutes when the limit has no reset time", async () => {
			let refusing = true;
			const fixture = await limited(() => refusing ? [OPUS] : []);
			expect(await ask(fixture, "opus")).toBe("error");
			refusing = false;
			later(4.5 / 60);
			expect(await ask(fixture, "opus")).toBe("error");
			expect(fixture.requests).toHaveLength(1);
			later(1 / 60);
			expect(await ask(fixture, "opus")).toBe("stop");
		});

		test("ask each model of their Pool at most once in one request", async () => {
			const fixture = await start({ pools: STRONG, model: OPUS, usage: { ...CLAUDE_FIRST, "claude-2": { week: 0.5, hours: 50 } }, reply: () => ({ limit: true }) });
			expect((await help(fixture, "pool/strong", "one")).stopReason).toBe("error");
			const asked = fixture.requests.map(({ model, account }) => `${model} ${account}`);
			expect(new Set(asked).size).toBe(asked.length);
			expect(new Set(fixture.requests.map(request => request.model))).toEqual(new Set([OPUS, ASTRA]));
		});
	});

	test("get an answer while a subagent is still starting", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await fixture.loadAgain();
		expect(await help(fixture)).toMatchObject({ stopReason: "stop", provider: "anthropic" });
		expect(fixture.requests).toHaveLength(1);
	});

	test("fail with the mistake of their Pool", async () => {
		const fixture = await start({ pools: `broken: 5\n${STRONG}`, usage: { claude: null, codex: null } });
		const result = await help(fixture, "pool/broken");
		expect(result.stopReason).toBe("error");
		expect(result.errorMessage).toContain("broken");
	});

	test.each(["a subagent starts", "/reload"])("keep their model and account when %s", async event => {
		const pools = `strong: [${ASTRA}:medium, ${OPUS}:high]\n`;
		const fixture = await start({ pools, usage: { claude: { week: 0.9, hours: 20 }, codex: { week: 0.9, hours: 30 } } });
		await help(fixture, "pool/strong", "one");
		if (event === "/reload") await fixture.session.reloadSources(true);
		else await fixture.loadAgain();
		await help(fixture, "pool/strong", "one");
		expect(fixture.requests.map(({ model, account }) => ({ model, account }))).toEqual([{ model: OPUS, account: "claude" }, { model: OPUS, account: "claude" }]);
	});

	test.each<[string, (text: string) => Partial<Context>]>([
		["messages", text => ({ messages: [{ role: "user", content: text, timestamp: 1 }] })],
		["the system prompt", text => ({ systemPrompt: [text] })],
		["tools", text => ({ tools: [{ name: "read", description: text, parameters: { type: "object", properties: {} } }] as never })],
		["tool arguments", text => ({ messages: [
			{ role: "assistant", content: [{ type: "toolCall", id: "call", name: "read", arguments: { path: text } }], stopReason: "toolUse", timestamp: 1 } as never,
			{ role: "toolResult", toolCallId: "call", toolName: "read", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 2 },
		] })],
		["images", () => ({ messages: [{ role: "user", timestamp: 1, content: Array.from({ length: 30 }, () => ({ type: "image", mimeType: "image/png", data: "AAAA" })) }] })],
	])("leave a model that %s have outgrown", async (_what, large) => {
		const fixture = await start({ pools: `strong: [${ASTRA}:medium, ${OPUS}:high]\n`, usage: { ...CODEX_FIRST } });
		await help(fixture, "pool/strong", "one");
		const model = find(fixture, "pool/strong");
		await completeSimple(model, { messages: [{ role: "user", content: "hi", timestamp: 1 }], ...large("word ".repeat(300_000)) }, { apiKey: fixture.modelRegistry.resolver(model, "one"), sessionId: "one" });
		expect(fixture.requests.map(request => request.model)).toEqual([ASTRA, OPUS]);
	});

	test("leave a model that an edit took out of their Pool", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await help(fixture, "pool/strong", "one");
		await fixture.writePools(`strong: [${ASTRA}:medium]\n`);
		await fixture.session.reloadSources(true);
		await help(fixture, "pool/strong", "one");
		expect(fixture.requests.map(request => request.model)).toEqual([OPUS, ASTRA]);
	});

	test("use the accounts of the session that sent them, not those of a limited subagent that started last", async () => {
		const fixture = await start({
			pools: STRONG, model: "anthropic/claude-sonnet-5-6", roles: { task: "anthropic/claude-sonnet-5-6" }, tools: ["task"],
			usage: { claude: { week: 0.9, hours: 5 }, "claude-2": { week: 0.1, hours: 100 } },
			settings: { "task.agentAccountPools": { task: { anthropic: ["email:claude-2@example.com|org:org-claude-2"] } } },
			reply: spawning([{ name: "Limited" }]),
		});
		await fixture.ask("delegate");
		await until("the subagent", () => subagents(fixture).length > 0);
		expect(subagents(fixture)[0]!.account).toBe("claude-2");
		const limited = AgentRegistry.global().get("Limited")!.session as AgentSession;
		await help(fixture, "pool/strong", fixture.session.sessionId);
		await help(fixture, "pool/strong", "a title");
		await help(fixture, "pool/strong", limited.sessionId);
		expect(fixture.requests.slice(-3).map(request => request.account)).toEqual(["claude", "claude", "claude-2"]);
		const sessionId = `${fixture.session.sessionId}-child`;
		const child = { sessionId, modelRegistry: limited.modelRegistry, settings: limited.settings } as AgentSession;
		AgentRegistry.global().register({ id: "LimitedChild", displayName: "LimitedChild", kind: "sub", session: child, sessionFile: null });
		try {
			await help(fixture, "pool/strong", sessionId);
		} finally {
			AgentRegistry.global().unregister("LimitedChild");
		}
		expect(fixture.requests.at(-1)!.account).toBe("claude-2");
	});

	test("get a new choice in a new chat, also when a subagent's name is used again", async () => {
		const fixture = await start({ pools: STRONG, usage: { ...CLAUDE_FIRST } });
		await help(fixture, "pool/strong", "Reused");
		await fixture.session.newSession();
		await fixture.setUsage(CODEX_FIRST);
		await help(fixture, "pool/strong", "Reused");
		expect(fixture.requests.map(request => request.model)).toEqual([OPUS, ASTRA]);
	});
});
