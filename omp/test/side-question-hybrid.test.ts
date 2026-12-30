import { expect, spyOn, test } from "bun:test";
import { callbacks, sideQuestionFixture } from "./helpers/side-question-session";

test("a Side question shares the main request prefix without exposing its topic to the main agent", async () => {
	const fixture = await sideQuestionFixture({ tools: { private_example: "not callable" } });
	try {
		const { main, requests } = fixture;
		await main.prompt("Remember the ranking question.");
		await main.waitForIdle();
		const thread = await fixture.open();
		await thread.ask("Where does ranking happen?", callbacks(), AbortSignal.timeout(5000));
		const [original, side] = requests;
		expect(side.tools).toEqual(original.tools);
		expect(side.messages.slice(0, original.messages.length)).toEqual(original.messages);
		expect(JSON.stringify(side.messages)).not.toContain("tools NOT available");
		await thread.ask("Which file?", callbacks(), AbortSignal.timeout(5000));
		expect(JSON.stringify(requests[2].messages)).toContain("Where does ranking happen?");
		await main.runEphemeralTurn({ promptText: "Which file?" });
		expect(JSON.stringify(requests[3].messages)).toContain("tools NOT available");
		expect(JSON.stringify(requests[3].messages)).not.toContain("Where does ranking happen?");
		const usage = main.sessionManager.getEntries().flatMap(entry => entry.type === "model_usage" && entry.purpose === "side-question" ? [entry] : []);
		// Only the first request replays the main conversation alone, so only it dates the main prompt cache.
		expect(usage.map(entry => typeof entry.conversationReadAt)).toEqual(["number", "undefined"]);
	} finally { await fixture.dispose(); }
}, 30_000);

test("ten tool steps end in a text-only request, even if the model keeps calling tools", async () => {
	let count = 0;
	const fixture = await sideQuestionFixture({ toolCalls: () => ++count <= 11 ? [[`read_${count}`, "read", { path: "sample.txt" }]] : undefined });
	try {
		await Bun.write(`${fixture.ctx.cwd}/sample.txt`, "sample");
		const thread = await fixture.open();
		const done: string[] = [];
		await thread.ask("Read the sample", { ...callbacks(), onToolCall(call) {
			if (call.status === "done") done.push(call.id);
		} }, AbortSignal.timeout(10_000));
		expect(done).toHaveLength(10);
		expect(count).toBe(11);
		expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain("Answer in text");
	} finally { await fixture.dispose(); }
}, 30_000);

test("a failed continuation recovers on the backup without repeating completed reads or changing the main session", async () => {
	const fail: string[] = [];
	const fixture = await sideQuestionFixture({ fail, toolCalls: body => {
		if (body.model !== "main" || fail.length) return;
		fail.push("main");
		return [["ranking", "read", { path: "ranking.txt" }]];
	} });
	try {
		await Bun.write(`${fixture.ctx.cwd}/ranking.txt`, "unique ranking result");
		const thread = await fixture.open();
		const calls: string[] = [];
		const answer = await thread.ask("Read the ranking file", { ...callbacks(), onToolCall(call) {
			if (call.status === "done") calls.push(call.id);
		} }, AbortSignal.timeout(5000));
		expect(answer).toBe("answered by backup");
		expect(calls).toEqual(["ranking"]);
		expect(JSON.stringify(fixture.requests.at(-1)?.messages)).toContain("unique ranking result");
		expect(fixture.main.model?.id).toBe("main");
		expect(fixture.main.messages).toEqual([]);
		const ledger = fixture.main.sessionManager.getEntries().flatMap(entry => entry.type === "model_usage" && entry.purpose === "side-question" ? [entry.stopReason] : []);
		expect(ledger).toEqual(["toolUse", "error", "stop"]);
	} finally { await fixture.dispose(); }
}, 30_000);

test("search results and reads survive a follow-up, but not a new topic", async () => {
	let step = 0;
	const fixture = await sideQuestionFixture({ toolCalls: () => {
		step++;
		if (step === 1) return [["search", "grep", { pattern: "rankKey", path: "." }]];
		if (step === 2) return [["open", "read", { path: "order.ts" }]];
	} });
	try {
		await Bun.write(`${fixture.ctx.cwd}/order.ts`, "const rankKey = 'priority';");
		const thread = await fixture.open();
		await thread.ask("Where is ranking?", callbacks(), AbortSignal.timeout(5000));
		await thread.ask("What comes first?", callbacks(), AbortSignal.timeout(5000));
		const results = fixture.requests[3].messages.filter((m: { role: string }) => m.role === "tool");
		expect(results[0].content).toContain("order.ts");
		expect(results[1].content).toContain("priority");
		const prompts = fixture.requests[3].messages.filter((m: {role:string}) => m.role === "user");
		expect(prompts.filter((m: {content:unknown}) => JSON.stringify(m.content).includes("Continue the Side question"))).toHaveLength(2);
		await (await fixture.open()).ask("New topic", callbacks(), AbortSignal.timeout(5000));
		expect(JSON.stringify(fixture.requests[4].messages)).not.toContain("Where is ranking?");
	} finally { await fixture.dispose(); }
}, 30_000);

test("a disabled file tool is not available to the Side question", async () => {
	const fixture = await sideQuestionFixture({ toolCalls: body => body.messages.some((m: {role:string}) => m.role === "tool")
		? undefined : [["disabled", "read", { path: "secret.txt" }]] });
	try {
		await fixture.main.setActiveToolsByName(["grep"]);
		const thread = await fixture.open();
		expect(thread.toolNames).toEqual(["grep"]);
		await thread.ask("Check this file", callbacks(), AbortSignal.timeout(5000));
		expect(fixture.requests[1].messages.find((m: {role:string}) => m.role === "tool").content).toMatch(/allowed: grep\.$/);
	} finally { await fixture.dispose(); }
}, 30_000);

test("cancelling a read rotates the next request's provider key", async () => {
	let first = true;
	const fixture = await sideQuestionFixture({ toolCalls: () => {
		if (!first) return;
		first = false;
		return [["pending", "read", { path: "sample.txt" }]];
	} });
	const requests = spyOn(fixture.main, "runEphemeralTurn");
	try {
		const thread = await fixture.open();
		const controller = new AbortController();
		await expect(thread.ask("Start a read", { ...callbacks(), onToolCall(call) {
			if (call.status === "running") controller.abort();
		} }, controller.signal)).rejects.toThrow();
		await thread.ask("Try again", callbacks(), AbortSignal.timeout(5000));
		expect(requests.mock.calls.at(-1)?.[0].conversationKey).not.toBe(requests.mock.calls[0][0].conversationKey);
	} finally { requests.mockRestore(); await fixture.dispose(); }
}, 30_000);

test("unverified provider deltas never reach the Side question panel", async () => {
	const fixture = await sideQuestionFixture({ missingNoticeHook: true, reply: body => body.model === "main" ? "unverified" : "backup" });
	try {
		const thread = await fixture.open();
		const seen: string[] = [];
		await thread.ask("Test notice", { ...callbacks(), onText: text => seen.push(text) }, AbortSignal.timeout(5000));
		expect(seen).toContain("backup");
		expect(seen).not.toContain("unverified");
	} finally { await fixture.dispose(); }
}, 30_000);

test("main, native and plugin requests can overlap without sharing the notice or topic", async () => {
	const waiting = Promise.withResolvers<void>();
	const release = Promise.withResolvers<void>();
	let calls = 0;
	const fixture = await sideQuestionFixture({ reply: async () => {
		if (++calls === 1) waiting.resolve();
		if (calls === 3) release.resolve();
		await release.promise;
		return "done";
	} });
	const timeout = AbortSignal.timeout(5000);
	timeout.addEventListener("abort", () => release.resolve(), { once: true });
	try {
		const promptText = "Identical prompt";
		const main = fixture.main.prompt(promptText);
		await waiting.promise;
		const thread = await fixture.open();
		await Promise.all([main, fixture.main.runEphemeralTurn({ promptText, signal: timeout }), thread.ask(promptText, callbacks(), timeout)]);
		expect(timeout.aborted).toBe(false);
		const messages = fixture.requests.map(body => JSON.stringify(body.messages.slice(1)));
		expect(messages).toHaveLength(3);
		expect(messages[0]).not.toMatch(/Read-only tools:|tools NOT available|omp-side-/);
		expect(messages.filter(text => text.includes("tools NOT available"))).toHaveLength(1);
		expect(messages.filter(text => text.includes("Read-only tools:"))).toHaveLength(1);
		expect(messages.join("")).not.toContain("omp-side-");
	} finally { release.resolve(); await fixture.dispose(); }
}, 30_000);
