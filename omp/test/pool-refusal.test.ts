import { describe, expect, spyOn, test } from "bun:test";
import type { Settings } from "@oh-my-pi/pi-coding-agent";
import { findRetryFallbackCandidates, installRetryFallbackRole, resolveRetryFallbackChainKey } from "@oh-my-pi/pi-coding-agent/session/retry-fallback-chains";
import { cfgRetryFallbackChains, cfgRetryFallbackRevertPolicy } from "@oh-my-pi/pi-coding-agent/session/settings";
import { PoolBalancer } from "../extensions/pool-balancer";
import { ASTRA, help, later, OPUS, type PoolRequest, type PoolsFixture, type Reply, SPARE, STRONG, until, usePools } from "./helpers/pools-session";

const { open, start } = usePools();

const LISTS = {
	slow: [`${OPUS}:xhigh`], smol: [], vision: [`${OPUS}:high`], default: [`${ASTRA}:high`], task: [`${ASTRA}:high`],
	web: [], FABLE: [`${OPUS}:high`], tiny: [], commit: [], advisor: [`${OPUS}:high`],
};
const ROLES = {
	default: "pool/strong", task: "pool/strong", advisor: "pool/strong", smol: "pool/strong",
	slow: `${ASTRA}:high`, vision: `${ASTRA}:medium`, ALT: `${ASTRA}:high`,
};
const CLAUDE_FIRST = { claude: { week: 0.9, hours: 5 }, "claude-2": { week: 0.8, hours: 5 }, codex: { week: 0.1, hours: 160 } };
const CODEX_FIRST = { claude: { week: 0.1, hours: 160 }, "claude-2": { week: 0.1, hours: 160 }, codex: { week: 0.9, hours: 5 } };

type Refusing = { current: string[]; resetMinutes?: number };
const refuses = (refusing: Refusing, request: PoolRequest) =>
	refusing.current.some(name => request.model === name || request.account === name);

async function begin(options: Partial<Parameters<typeof start>[0]> & { lists?: Record<string, string[]> } = {}, refusing: Refusing = { current: [] }, reply: (request: PoolRequest) => Reply = () => "ok") {
	const { lists = LISTS, settings, ...rest } = options;
	return start({
		pools: STRONG, usage: { ...CLAUDE_FIRST }, roles: ROLES,
		settings: { "retry.fallbackChains": lists, "retry.modelFallback": true, "retry.maxRetries": 10, ...settings },
		reply: request => refuses(refusing, request) ? { limit: true, resetMinutes: refusing.resetMinutes } : reply(request),
		...rest,
	});
}
const served = (requests: PoolRequest[]) => requests.map(({ model, account, effort }) => `${model.split("/")[1]}@${account}:${effort}`);
const [opus, astra, spare] = [OPUS, ASTRA, SPARE].map(name => name.split("/")[1]) as [string, string, string];
const pick = (fixture: PoolsFixture, name: string) => {
	const slash = name.indexOf("/");
	return fixture.session.setModel(fixture.modelRegistry.find(name.slice(0, slash), name.slice(slash + 1))!);
};
const saved = ({ settings }: PoolsFixture) => JSON.stringify([settings.getGlobalSettings(), settings.getProjectSettings()]);
async function reopen(fixture: PoolsFixture, options: Partial<Parameters<typeof start>[0]> = {}) {
	const resume = fixture.session.sessionManager.getSessionFile()!;
	await fixture.dispose(true);
	open.splice(open.indexOf(fixture), 1);
	return begin({ resume, dir: fixture.dir, ...options });
}

describe("a refused chat", () => {
	test.each([
		["Codex", CODEX_FIRST, ASTRA, [`${astra}@codex:medium`, `${opus}@claude:high`], `${ASTRA}:medium > ${OPUS}:high`],
		["both Claude accounts", CLAUDE_FIRST, OPUS, [`${opus}@claude:high`, `${opus}@claude-2:high`, `${astra}@codex:medium`], `${OPUS}:high > ${ASTRA}:medium`],
	])("on %s goes on in the same turn, on the Pool's other model at the Pool's level", async (_name, usage, refused, after, move) => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...usage } }, refusing);
		await fixture.ask("one");
		const before = fixture.chat().length;
		refusing.current = [refused];
		await fixture.ask("two");
		expect(served(fixture.chat().slice(before))).toEqual(after);
		expect(fixture.requests.filter(request => request.session?.includes("pool/"))).toEqual([]);
		expect(fixture.session.state.messages.at(-1)).toMatchObject({ role: "assistant", stopReason: "stop" });
		expect(fixture.moves).toEqual([move]);
		expect(fixture.notices).toEqual([]);
	});

	test("keeps its model while the provider's other account is free", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({}, refusing);
		await fixture.ask("one");
		refusing.current = ["claude"];
		await fixture.ask("two");
		expect(fixture.served()).toEqual({ model: OPUS, account: "claude-2", effort: "high" });
		expect(fixture.moves).toEqual([]);
	});

	test("moves in the middle of a turn that uses tools, and stays there although the limit resets", async () => {
		const refusing: Refusing = { current: [], resetMinutes: 10 };
		let step = 0;
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing, () => {
			step++;
			if (step === 1) refusing.current = [ASTRA];
			if (step === 2) refusing.current = [];
			if (step === 3) later(0.5);
			return step < 5 ? { tool: "read", args: { i: "Reading", path: "." } } : "ok";
		});
		await fixture.ask("work");
		expect(served(fixture.chat())).toEqual([`${astra}@codex:medium`, `${astra}@codex:medium`, ...Array(4).fill(`${opus}@claude:high`)]);
	});

	test("stays on the new model while that cache is live, then ranks again in its Pool", async () => {
		const refusing: Refusing = { current: [], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		refusing.current = [];
		later(0.5);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("three");
		expect(fixture.served()).toMatchObject({ model: OPUS, effort: "high" });
		later(1.5);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("four");
		expect(fixture.served()).toMatchObject({ model: ASTRA, effort: "medium" });
		expect(fixture.notices).toHaveLength(1);
	});

	test("starts a new chat in the same Pool", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		refusing.current = [];
		await fixture.session.newSession();
		later(3);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("new");
		expect(fixture.served()).toMatchObject({ model: ASTRA, effort: "medium" });
	});

	test("remembers its Pool and its new model when it is resumed", async () => {
		const refusing: Refusing = { current: [] };
		const first = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		await first.ask("one");
		refusing.current = [ASTRA];
		await first.ask("two");
		const resumed = await reopen(first, { usage: { ...CODEX_FIRST }, model: undefined });
		await resumed.ask("back");
		expect(resumed.served()).toMatchObject({ model: OPUS, effort: "high" });
		later(2);
		await resumed.setUsage(CODEX_FIRST);
		await resumed.ask("much later");
		expect(resumed.served()).toMatchObject({ model: ASTRA, effort: "medium" });
	});

	test("goes to Claude also after a remote Codex compaction that Claude cannot read", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		await fixture.ask("one");
		const { sessionManager } = fixture.session;
		const kept = sessionManager.getBranch().findLast(entry => entry.type === "message")!.id;
		sessionManager.appendCompaction("what happened so far", undefined, kept, 1000, {
			preserveData: { openaiRemoteCompaction: { provider: "openai-codex", replacementHistory: [{ type: "compaction", encrypted_content: "x" }] } },
		});
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: OPUS, effort: "high" });
	});

	test("moves back when the new model refuses it too, in a later turn", async () => {
		const refusing: Refusing = { current: [], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		refusing.current = [OPUS];
		later(0.5);
		await fixture.ask("three");
		expect(fixture.served()).toMatchObject({ model: ASTRA, effort: "medium" });
	});

	test("reaches the user's own list after every model of the Pool", async () => {
		const refusing: Refusing = { current: [], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, spare: true, lists: { ...LISTS, default: [`${ASTRA}:high`, `${SPARE}:low`] } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA, OPUS];
		await fixture.ask("two");
		expect(served(fixture.chat().slice(1))).toEqual([`${astra}@codex:medium`, `${opus}@claude:high`, `${opus}@claude-2:high`, `${spare}@unknown:low`]);
	});

	test("ends with the usage-limit error when no list is left", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, lists: {} }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA, OPUS];
		await fixture.ask("two");
		expect(served(fixture.chat().slice(1))).toEqual([`${astra}@codex:medium`, `${opus}@claude:high`, `${opus}@claude-2:high`]);
		expect(fixture.session.state.messages.at(-1)).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("usage limit") });
	});

	test("moves inside its Pool although the user's list for that model is empty", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, lists: { ...LISTS, [ASTRA]: [], [`${ASTRA}:medium`]: [] } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: OPUS, effort: "high" });
	});

	test("uses the user's own list at once when its Pool has one model", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ pools: `strong: [${ASTRA}:medium]\n`, spare: true, lists: { ...LISTS, default: [`${SPARE}:low`] } }, refusing);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(served(fixture.chat().slice(1))).toEqual([`${astra}@codex:medium`, `${spare}@unknown:low`]);
	});

	test.each([
		["for that model", ROLES, { [ASTRA]: [`${SPARE}:low`] }],
		["for its role, which names a Pool", { default: "pool/strong" }, { default: [`${SPARE}:low`] }],
	])("uses only the user's own list once a real model is picked by hand: %s", async (_name, roles, lists) => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, spare: true, roles, lists: { ...LISTS, ...lists } }, refusing);
		await fixture.ask("one");
		await pick(fixture, ASTRA);
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: SPARE });
		expect(fixture.requests.filter(request => request.session?.includes("pool/"))).toEqual([]);
	});

	test("does not move when omp's setting excludes usage limits", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, settings: { "retry.fallbackOn": "except-usage-limit" } }, refusing);
		const before = saved(fixture);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.moves).toEqual([]);
		expect(saved(fixture)).toBe(before);
	});

	test("changes no saved setting, and leaves no list in memory after its move", async () => {
		const refusing: Refusing = { current: [] };
		const fixture = await begin({ usage: { ...CODEX_FIRST } }, refusing);
		const before = saved(fixture);
		const lists = cfgRetryFallbackChains.get(fixture.settings);
		await fixture.ask("one");
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: OPUS });
		expect(saved(fixture)).toBe(before);
		expect(cfgRetryFallbackChains.get(fixture.settings)).toEqual(lists);
	});

	test("goes to the best model of a larger Pool although usage is reported slowly", async () => {
		const refusing: Refusing = { current: [] };
		const usageDelay = { current: 0 };
		const fixture = await begin({ pools: `strong: [${ASTRA}:medium, ${SPARE}:low, ${OPUS}:high]\n`, usage: { ...CODEX_FIRST }, usageDelay, spare: true }, refusing);
		await fixture.ask("one");
		await fixture.setUsage({});
		usageDelay.current = 150;
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: OPUS, effort: "high" });
	});
});

test("the Balancer orders a Pool by quota, and keeps a spent model as the last one", async () => {
	const fixture = await begin({ pools: `strong: [${OPUS}:high, ${SPARE}:low, ${ASTRA}:medium]\n`, spare: true, usage: { claude: { week: 0, hours: 9 }, codex: { week: 0.5, hours: 9 } } });
	const balancer = new PoolBalancer([{ name: "strong", selectors: [`${OPUS}:high`, `${SPARE}:low`, `${ASTRA}:medium`] }]);
	const names = async (need = {}) => (await balancer.rankAll(fixture.modelRegistry, "strong", need)).map(({ model, level }) => `${model.id}:${level}`);
	expect(await names()).toEqual([`${astra}:medium`, `${spare}:low`, `${opus}:high`]);
	expect(await names({ contextTokens: 300_000 })).not.toContain(`${astra}:medium`);
	expect(await names({ reads: (model: { provider: string }) => model.provider !== "openai-codex" })).toEqual([`${spare}:low`, `${opus}:high`, `${astra}:medium`]);
});

describe("a refused subagent", () => {
	const isSub = (request: PoolRequest) => request.text.includes("Subagent work") && !request.text.includes("delegate");
	const work = (fixture: PoolsFixture) => fixture.requests.filter(request => isSub(request) && !request.session?.includes("pool/"));
	const tasks = ["First", "Second"].map(name => ({ name, task: `Subagent work for ${name}: say ok.`, solutionSpace: "one word" }));
	const queued = async (enabled: boolean) => {
		let turn = 0;
		const fixture = await begin({
			usage: { ...CODEX_FIRST }, roles: { default: "pool/strong", task: `${ASTRA}:medium` }, lists: { default: [], task: [] },
			tools: ["task", "read"], settings: { "retry.enabled": enabled, "task.maxConcurrency": 1 },
		}, undefined, request => {
			if (!request.text.includes("delegate")) return "ok";
			if (++turn === 1) return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks } };
			return turn === 2 ? { limit: true, resetMinutes: 10 } : "ok";
		});
		await fixture.ask("warm");
		return fixture;
	};

	test("drops the chat's list when it pauses to wait for jobs without a retry", async () => {
		const fixture = await queued(false);
		const pauses: (string[] | undefined)[] = [];
		const stop = fixture.session.subscribe(event => {
			if (event.type === "agent_pause" && event.awaiting) pauses.push(cfgRetryFallbackChains.get(fixture.settings)[ASTRA]);
		});
		await fixture.ask("delegate");
		await until("the pause for background work", () => pauses.length > 0);
		stop();
		expect(pauses).toEqual([undefined]);
	});

	const childFallbacks = (fixture: PoolsFixture, settings: Settings, role: string) => {
		const selector = settings.getModelRole(role)!;
		const model = fixture.modelRegistry.find("openai-codex", astra)!;
		const context = { chains: cfgRetryFallbackChains.get(settings), modelLookup: fixture.modelRegistry, getModelRole: (name: string) => settings.getModelRole(name) };
		const key = resolveRetryFallbackChainKey(context, selector, model, role);
		return key ? findRetryFallbackCandidates(context, key, selector, model).map(candidate => candidate.raw) : [];
	};

	test.each([true, false])("queued work on a real model cannot use the refused chat's list with retries %s", async enabled => {
		const fixture = await queued(enabled);
		const children: Settings[] = [];
		const overlay = fixture.settings.overlay.bind(fixture.settings);
		const observe = spyOn(fixture.settings, "overlay").mockImplementation((...args) => {
			const child = overlay(...args);
			children.push(child);
			return child;
		});
		let ended = false;
		const stop = fixture.session.subscribe(event => {
			if (event.type === "agent_end") ended = true;
		});
		try {
			await fixture.ask("delegate");
			await until("the end of both tasks", () => ended && work(fixture).length >= 2);
		} finally {
			stop();
			observe.mockRestore();
		}
		if (enabled) expect(fixture.served()?.model).toBe(OPUS);
		const routes = children.flatMap(child => Object.keys(cfgRetryFallbackChains.get(child))
			.filter(key => key.startsWith("subagent:")).map(role => childFallbacks(fixture, child, role)));
		expect(routes).toEqual([[], []]);
	});

	test("two subagents refused together keep their own lists on the same model", async () => {
		// omp also asks @smol for a task label under the agent's name, not the conversation's session id.
		const conversation = (request: PoolRequest) => !tasks.some(task => task.name === request.session);
		let delegated = false;
		const fixture = await begin({
			model: "anthropic/claude-sonnet-5-6:high", tools: ["task", "read"], usage: { ...CODEX_FIRST }, spare: true,
			roles: { task: `${ASTRA}:medium`, smol: `${ASTRA}:medium` },
			lists: { task: [`${OPUS}:high`], smol: [`${SPARE}:low`] },
		}, undefined, request => {
			if (!conversation(request)) return "ok";
			if (isSub(request)) return request.model === ASTRA ? { limit: true, resetMinutes: 10 } : "ok";
			if (delegated) return "ok";
			delegated = true;
			return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks: [tasks[0], { ...tasks[1], agent: "scout" }] } };
		});
		await fixture.ask("delegate");
		const turns = () => work(fixture).filter(conversation);
		await until("both moves", () => turns().filter(request => request.model !== ASTRA).length >= 2);
		const models = (name: string) => turns().filter(request => request.text.includes(`Subagent work for ${name}`)).map(request => request.model);
		expect(models("First")).toEqual([ASTRA, OPUS]);
		expect(models("Second")).toEqual([ASTRA, SPARE]);
	});

	test("a child started from a copy made during the refusal keeps the user's model list", async () => {
		let delegated = false;
		const fixture = await begin({
			usage: { ...CODEX_FIRST }, roles: { default: "pool/strong", task: `${ASTRA}:medium` },
			lists: { task: [], [`${ASTRA}:medium`]: [`${SPARE}:low`] }, tools: ["task", "read"], spare: true,
		}, undefined, request => {
			if (request.model === ASTRA && (isSub(request) || request.text.includes("refuse"))) return { limit: true, resetMinutes: 10 };
			if (delegated || !request.text.includes("delegate")) return "ok";
			delegated = true;
			return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks: [tasks[0]] } };
		});
		await fixture.ask("warm");
		let copy: ReturnType<Settings["overlayLayers"]> | undefined;
		const stop = fixture.session.subscribe(event => {
			if (event.type !== "message_end" || event.message.role !== "assistant" || event.message.stopReason !== "error") return;
			const child = fixture.settings.overlay();
			installRetryFallbackRole(child, "subagent:First", { primary: `${ASTRA}:medium`, chain: [] });
			copy = child.overlayLayers();
		});
		await fixture.ask("refuse");
		stop();
		expect(fixture.served()?.model).toBe(OPUS);
		expect(copy).toBeDefined();
		later(0.5);
		const child = fixture.settings.restoreOverlay(copy!);
		const install = spyOn(fixture.settings, "overlay").mockReturnValueOnce(child);
		try {
			await fixture.ask("delegate");
			await until("the child's fallback", () => work(fixture).length >= 2);
			expect(childFallbacks(fixture, child, "subagent:First")).toEqual([`${SPARE}:low`]);
			expect(work(fixture).map(request => request.model)).toEqual([ASTRA, SPARE]);
		} finally {
			install.mockRestore();
		}
	});

	const delegating = (refusing: Refusing, reply: (request: PoolRequest) => Reply = () => "ok") => {
		let started = false;
		return (request: PoolRequest): Reply => {
			if (isSub(request) && !request.session?.includes("pool/")) return refuses(refusing, request) ? { limit: true, resetMinutes: refusing.resetMinutes } : reply(request);
			if (started || !request.text.includes("delegate")) return "ok";
			started = true;
			return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks: [{ name: "Worker", task: "Subagent work: say ok.", solutionSpace: "one word" }] } };
		};
	};
	const spawn = async (refusing: Refusing, options: Parameters<typeof begin>[0] = {}, reply?: (request: PoolRequest) => Reply) => {
		// omp holds a subagent to the effort of its parent, so the chat runs on a model of its own at high.
		const fixture = await begin({ model: "anthropic/claude-sonnet-5-6:high", tools: ["task", "read"], ...options }, undefined, delegating(refusing, reply));
		await fixture.ask("delegate");
		return fixture;
	};

	test.each([
		["Codex", CODEX_FIRST, ASTRA, [`${astra}@codex:medium`, `${opus}@claude:high`]],
		["both Claude accounts", CLAUDE_FIRST, OPUS, [`${opus}@claude:high`, `${opus}@claude-2:high`, `${astra}@codex:medium`]],
	])("on %s goes on at the Pool's other model", async (_name, usage, refused, expected) => {
		const fixture = await spawn({ current: [refused] }, { usage: { ...usage } });
		await until("the move", () => work(fixture).length >= expected.length);
		expect(served(work(fixture))).toEqual(expected);
	});

	test("beats the user's list for that model", async () => {
		const fixture = await spawn({ current: [ASTRA] }, { usage: { ...CODEX_FIRST }, lists: { ...LISTS, [ASTRA]: [] } });
		await until("the move", () => work(fixture).length >= 2);
		expect(served(work(fixture))).toEqual([`${astra}@codex:medium`, `${opus}@claude:high`]);
	});

	test("stays on the new model between tool turns although the limit resets", async () => {
		const refusing: Refusing = { current: [ASTRA], resetMinutes: 10 };
		let step = 0;
		const fixture = await spawn(refusing, { usage: { ...CODEX_FIRST } }, () => {
			step++;
			if (step === 1) refusing.current = [];
			if (step === 2) later(0.5);
			return step < 4 ? { tool: "read", args: { i: "Reading", path: "." } } : "ok";
		});
		await until("the last tool turn", () => work(fixture).length >= 5);
		expect(served(work(fixture)).slice(0, 5)).toEqual([`${astra}@codex:medium`, ...Array(4).fill(`${opus}@claude:high`)]);
	});

	test("reaches the user's own list for its role after the Pool", async () => {
		const fixture = await spawn({ current: [ASTRA, OPUS] }, { usage: { ...CODEX_FIRST }, spare: true, lists: { ...LISTS, task: [`${SPARE}:low`] } });
		await until("the spare model", () => work(fixture).some(request => request.model === SPARE));
		expect(served(work(fixture)).at(-1)).toBe(`${spare}@unknown:low`);
	});

	test.each([
		["a list for its role", { task: [`${SPARE}:low`] }],
		["a list for its model, which the advisor on the same model has too", { task: [], [ASTRA]: [`${SPARE}:low`] }],
		["a list for its model, although its role's list names the Pool's models", { task: [`${OPUS}:high`], [ASTRA]: [`${SPARE}:low`] }],
		["a list for its provider", { task: [], "openai-codex/*": [`${SPARE}:low`] }],
	])("on a real model keeps the user's own list beside an advisor on a Pool: %s", async (_name, lists) => {
		const fixture = await spawn({ current: [ASTRA] }, {
			spare: true, roles: { ...ROLES, task: `${ASTRA}:medium` }, lists: { ...LISTS, ...lists },
			settings: { "advisor.enabled": true, "advisor.syncBacklog": "off" }, usage: { ...CODEX_FIRST },
		});
		await until("the spare model", () => work(fixture).length >= 2);
		expect(served(work(fixture))).toEqual([`${astra}@codex:medium`, `${spare}@unknown:low`]);
	});

	test.each([
		["", [`${SPARE}:low`], `${spare}@unknown:low`],
		[" that looks like its Pool's", [`${OPUS}:high`, "pool/strong"], `${opus}@claude:high`],
	])("on a real model returns from the user's own list%s also while the advisor has moved", async (_name, task, own) => {
		const refusing: Refusing = { current: [ASTRA], resetMinutes: 10 };
		let step = 0;
		let started = false;
		const fixture = await begin({
			model: "anthropic/claude-sonnet-5-6:high", tools: ["task", "read"], usage: { ...CODEX_FIRST }, spare: true,
			roles: { ...ROLES, task: `${ASTRA}:medium` }, lists: { ...LISTS, task },
			settings: { "advisor.enabled": true, "advisor.syncBacklog": "off" },
		}, undefined, request => {
			const sub = isSub(request) && !request.advisor;
			if ((sub || request.advisor) && refuses(refusing, request)) return { limit: true, resetMinutes: 10 };
			if (sub) {
				step++;
				if (step === 1) return { tool: "read", args: { i: "Reading", path: "." } };
				if (step === 2) {
					refusing.current = [];
					later(0.5);
				}
				return step < 4 ? { tool: "read", args: { i: "Reading", path: "." } } : "ok";
			}
			if (request.advisor || started || !request.text.includes("delegate")) return "ok";
			started = true;
			return { tool: "task", args: { i: "Delegating", context: "# Goal\nSay ok.", tasks: [{ name: "Worker", task: "Subagent work: say ok.", solutionSpace: "one word" }] } };
		});
		await fixture.ask("first review");
		await until("the advisor's move", () => fixture.requests.some(request => request.advisor && request.model === OPUS));
		await Bun.sleep(50);
		await fixture.ask("delegate");
		const turns = () => work(fixture).filter(request => !request.advisor);
		await until("the return", () => turns().length >= 4);
		expect(served(turns()).slice(0, 4)).toEqual([`${astra}@codex:medium`, own, `${astra}@codex:medium`, `${astra}@codex:medium`]);
	});

	test.each([
		["its role's list", { task: ["pool/strong"] }],
		["the default list", { default: ["pool/strong"] }],
		["a Pool with a level", { task: ["pool/strong:off"] }],
	])("on a real model follows the user's own list to a Pool: %s", async (_name, lists) => {
		const fixture = await spawn({ current: [ASTRA] }, { roles: { ...ROLES, task: `${ASTRA}:medium` }, lists, usage: { ...CODEX_FIRST } });
		const all = () => fixture.requests.filter(isSub);
		await until("the answer from Opus", () => all().some(request => request.model === OPUS));
		expect(all()[0]).toMatchObject({ model: ASTRA });
	});

	test("keeps an empty list of the user for the only model of its Pool", async () => {
		const fixture = await spawn({ current: [ASTRA] }, { pools: `strong: [${ASTRA}:medium]\n`, usage: { ...CODEX_FIRST }, lists: { task: [`${OPUS}:high`], [ASTRA]: [] } });
		await until("the refusal", () => work(fixture).length > 0);
		await Bun.sleep(300);
		expect(new Set(work(fixture).map(request => request.model))).toEqual(new Set([ASTRA]));
	});

	test("on a real model without a list gets none from the advisor", async () => {
		const fixture = await spawn({ current: [ASTRA] }, {
			roles: { ...ROLES, task: `${ASTRA}:medium` }, lists: { [ASTRA]: [] }, usage: { ...CODEX_FIRST },
			settings: { "advisor.enabled": true, "advisor.syncBacklog": "off" },
		});
		await until("the refusal", () => work(fixture).length > 0);
		await Bun.sleep(200);
		expect(served(work(fixture))).toEqual([`${astra}@codex:medium`]);
	});
});

describe("a refused advisor", () => {
	const advised = (fixture: PoolsFixture) => fixture.requests.filter(request => request.advisor);
	const settings = { "advisor.enabled": true, "advisor.syncBacklog": "off" };
	const only = (refusing: Refusing) => (request: PoolRequest): Reply => request.advisor && refuses(refusing, request) ? { limit: true, resetMinutes: refusing.resetMinutes } : "ok";

	test.each([
		["Codex", CODEX_FIRST, ASTRA, OPUS, "high", LISTS],
		["both Claude accounts", CLAUDE_FIRST, OPUS, ASTRA, "medium", LISTS],
		["Codex, with an empty list of the user for that model,", CODEX_FIRST, ASTRA, OPUS, "high", { ...LISTS, [ASTRA]: [] }],
	])("on %s goes on at the Pool's other model and stays there", async (_name, usage, refused, next, effort, lists) => {
		const refusing: Refusing = { current: [refused], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...usage }, settings, lists }, undefined, only(refusing));
		await fixture.ask("one");
		await until("the move", () => advised(fixture).at(-1)?.model === next);
		expect(advised(fixture).at(-1)).toMatchObject({ model: next, effort });
		refusing.current = [];
		await Bun.sleep(50);
		const before = advised(fixture).length;
		later(0.5);
		await fixture.setUsage(usage);
		await fixture.ask("two");
		await until("the next review", () => advised(fixture).length > before);
		expect(advised(fixture).at(-1)).toMatchObject({ model: next, effort });
		expect(fixture.notices).toEqual([]);
	});

	test.each([
		["with an empty own list", []],
		["before the user's own list", [`${SPARE}:low`]],
	] as const)("goes back when its new model refuses it too, %s", async (_name, advisor) => {
		const refusing: Refusing = { current: [ASTRA], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, settings, spare: true, lists: { ...LISTS, advisor: [...advisor] } }, undefined, only(refusing));
		await fixture.ask("one");
		await until("the move", () => advised(fixture).at(-1)?.model === OPUS);
		await Bun.sleep(50);
		refusing.current = [OPUS];
		later(0.5);
		await fixture.ask("two");
		await until("the second move", () => advised(fixture).at(-1)?.model !== OPUS);
		expect(advised(fixture).at(-1)).toMatchObject({ model: ASTRA, effort: "medium" });
	});

	test("on a Pool with a mistake sends nothing, not even to the user's own list", async () => {
		const fixture = await begin({
			pools: `${STRONG}broken: 5\n`, usage: { ...CODEX_FIRST }, settings, spare: true, roles: { ...ROLES, advisor: "pool/broken" }, lists: { ...LISTS, advisor: [`${SPARE}:low`] },
		});
		await fixture.ask("one");
		await Bun.sleep(200);
		expect(advised(fixture)).toEqual([]);
	});

	const movedAdvisor = async (model: string) => {
		const refusing = { advisor: true, chat: false };
		const fixture = await begin({
			model, roles: { default: model, advisor: "pool/strong" }, usage: { ...CODEX_FIRST }, settings, spare: true,
			lists: { default: [`${SPARE}:low`], advisor: [] },
		}, undefined, request => (request.advisor ? refusing.advisor && request.model === ASTRA : refusing.chat && request.model !== SPARE)
			? { limit: true, resetMinutes: 10 } : "ok");
		const before = saved(fixture);
		await fixture.ask("one");
		await until("the advisor's move", () => advised(fixture).at(-1)?.model === OPUS);
		refusing.advisor = false;
		return { fixture, refusing, before };
	};
	const review = async (fixture: PoolsFixture, text: string) => {
		const count = advised(fixture).length;
		await fixture.ask(text);
		await until("the next review", () => advised(fixture).length > count);
		return advised(fixture).at(-1)!;
	};

	test.each(["pool/strong", `${ASTRA}:medium`])("keeps its model when the chat on %s returns from the user's own list", async model => {
		const { fixture, refusing, before } = await movedAdvisor(model);
		refusing.chat = true;
		await review(fixture, "two");
		expect(fixture.served()?.model).toBe(SPARE);
		expect(cfgRetryFallbackRevertPolicy.get(fixture.settings)).toBe("cooldown-expiry");
		refusing.chat = false;
		later(0.5);
		const returned = await review(fixture, "three");
		expect(fixture.served()?.model).not.toBe(SPARE);
		expect(returned.model).toBe(OPUS);
		expect((await review(fixture, "four")).model).toBe(OPUS);
		expect(saved(fixture)).toBe(before);
	});

	test("records and pins the running advisor after it is turned off and on", async () => {
		const refusing = { current: [OPUS], resetMinutes: 10 };
		const fixture = await begin({
			model: `${ASTRA}:medium`, roles: { advisor: "pool/strong" }, settings, lists: { advisor: [] },
			usage: { ...CLAUDE_FIRST, "claude-2": { week: 1, hours: 2 } },
		}, undefined, only(refusing));
		const before = saved(fixture);
		await fixture.ask("one");
		await until("the advisor's move", () => advised(fixture).at(-1)?.model === ASTRA);
		expect(advised(fixture)[0]?.account).toBe("claude-2");
		refusing.current = [];
		later(0.5);
		fixture.session.setAdvisorEnabled(false);
		await fixture.session.reloadAdvisorConfigs();
		expect(fixture.session.setAdvisorEnabled(true)).toBe(true);
		const id = fixture.session.getAdvisorStats().advisors[0]!.sessionId!;
		const other = fixture.authStorage.credentials.list("anthropic")[0]!.id;
		fixture.authStorage.sessions.pin("anthropic", id, other, { restoredAtMs: Date.now() });
		const request = await review(fixture, "another review");
		const live = fixture.session.getAdvisorStats().advisors[0]!;
		const entry = fixture.session.sessionManager.getBranch().findLast(e => e.type === "custom" && e.customType === "omp-tools.pool-advisor");
		expect(request).toMatchObject({ model: OPUS, account: "claude-2", session: live.sessionId });
		expect(`${live.model!.provider}/${live.model!.id}`).toBe(request.model);
		expect(entry).toMatchObject({ data: { pool: "strong", model: request.model } });
		expect(saved(fixture)).toBe(before);
	});

	test.each(["dispose", "reload"] as const)("leaves no list in memory when a %s comes while it is still ranking", async end => {
		const usageDelay = { current: 200 };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, usageDelay, settings });
		const lists = LISTS;
		if (end === "reload") {
			await fixture.writePools(undefined);
			await fixture.session.reloadSources(true);
		} else await fixture.session.dispose();
		await Bun.sleep(700);
		expect(cfgRetryFallbackChains.get(fixture.settings)).toEqual(lists);
		expect(cfgRetryFallbackRevertPolicy.get(fixture.settings)).toBe("cooldown-expiry");
	});

	test("ranks again once its new cache is gone", async () => {
		const refusing: Refusing = { current: [ASTRA], resetMinutes: 10 };
		const fixture = await begin({ usage: { ...CODEX_FIRST }, settings }, undefined, only(refusing));
		await fixture.ask("one");
		await until("the move", () => advised(fixture).at(-1)?.model === OPUS);
		refusing.current = [];
		await Bun.sleep(50);
		const before = advised(fixture).length;
		later(2);
		await fixture.setUsage(CODEX_FIRST);
		await fixture.ask("two");
		await until("the next review", () => advised(fixture).length > before);
		expect(advised(fixture).at(-1)).toMatchObject({ model: ASTRA, effort: "medium" });
	});

	test("on a real model keeps the user's own list beside a chat on a Pool", async () => {
		const refusing: Refusing = { current: [ASTRA] };
		const fixture = await begin({
			usage: { ...CODEX_FIRST }, settings, spare: true, roles: { ...ROLES, advisor: `${ASTRA}:medium` }, lists: { ...LISTS, advisor: [`${SPARE}:low`] },
		}, undefined, only(refusing));
		await fixture.ask("one");
		await until("the move", () => advised(fixture).length >= 2);
		expect(served(advised(fixture))).toEqual([`${astra}@codex:medium`, `${spare}@unknown:low`]);
	});

	test.each([
		["for that model", { [ASTRA]: [`${SPARE}:low`] }],
		["for its role", { default: [`${SPARE}:low`] }],
	])("on a Pool leaves a chat on the same real model its own list %s, and the return from it", async (_name, own) => {
		const refusing: Refusing = { current: [], resetMinutes: 10 };
		const fixture = await begin({
			// No other role is on this model, because omp borrows the list of such a role.
			model: `${ASTRA}:medium`, roles: { default: "pool/strong", advisor: "pool/strong" }, usage: { ...CODEX_FIRST }, settings, spare: true, lists: { ...LISTS, ...own },
		}, refusing);
		await fixture.ask("one");
		await until("the advisor", () => advised(fixture).length >= 1);
		refusing.current = [ASTRA];
		await fixture.ask("two");
		expect(fixture.served()).toMatchObject({ model: SPARE });
		await until("the advisor's move", () => advised(fixture).at(-1)?.model === OPUS);
		refusing.current = [];
		later(0.5);
		await fixture.ask("three");
		expect(fixture.served()).toMatchObject({ model: ASTRA });
	});
});

describe("a refused helper request", () => {
	test.each([
		["one account refuses", ["claude"], [`${opus}@claude:high`, `${opus}@claude-2:high`]],
		["its whole provider refuses", [OPUS], [`${opus}@claude:high`, `${opus}@claude-2:high`, `${astra}@codex:medium`]],
	])("is answered within the same request when %s", async (_name, current, expected) => {
		const fixture = await begin({}, { current });
		expect(await help(fixture)).toMatchObject({ stopReason: "stop", content: [{ type: "text", text: "ok" }] });
		expect(served(fixture.requests)).toEqual(expected);
	});

	test("ends with the usage-limit error when every model refuses, each asked once", async () => {
		const fixture = await begin({}, { current: [OPUS, ASTRA] });
		const result = await help(fixture);
		expect(result).toMatchObject({ stopReason: "error", errorMessage: expect.stringContaining("usage limit") });
		expect(served(fixture.requests)).toEqual([`${opus}@claude:high`, `${opus}@claude-2:high`, `${astra}@codex:medium`]);
	});

	test("is not repeated after some text", async () => {
		const fixture = await start({ pools: STRONG, usage: { claude: { week: 0.9, hours: 5 }, codex: { week: 0.1, hours: 160 } }, reply: () => ({ limit: true, after: "half an ans" }) });
		expect(await help(fixture)).toMatchObject({ stopReason: "error" });
		expect(fixture.requests).toHaveLength(1);
	});
});
