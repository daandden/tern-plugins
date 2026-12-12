import { expect, test } from "bun:test";
import type { ExtensionAPI } from "@oh-my-pi/pi-coding-agent";
import { registerSideNotice, SideNoticeError, withSideNotice } from "../extensions/side-question-notice";

const hostNotice = `<system-reminder>
Ephemeral side-channel turn; reuses current conversation context.
Tool catalog attached only to keep prompt cache warm; tools NOT available this turn.
Do NOT emit tool calls; reply plain text only. Tool calls discarded without execution.
</system-reminder>
`;

function provider() {
	type Hook = (event: { type: "before_provider_request"; payload: unknown }) => unknown;
	const hooks: Hook[] = [];
	const pi = {
		on(event: string, handler: Hook) {
			if (event === "before_provider_request") hooks.push(handler);
		},
	} as unknown as ExtensionAPI;
	registerSideNotice(pi);
	return async (payload: unknown) => {
		for (const hook of hooks) payload = (await hook({ type: "before_provider_request", payload })) ?? payload;
		return payload;
	};
}

const user = (text: string) => ({ role: "user", content: [{ type: "text", text }] });

test("only the marked Side question changes when main, native and plugin prompts overlap", async () => {
	const send = provider();
	const main = { messages: [user("same")] };
	const native = { messages: [...main.messages, user(hostNotice), user("same")] };
	const side = (notice: string) => withSideNotice(notice, async marker => {
		await Promise.resolve();
		expect(await send(native)).toBe(native);
		expect(await send(main)).toBe(main);
		return send({ messages: [...main.messages, user(hostNotice), user(`${marker}same`)] });
	});
	const requests = await Promise.all([side("read"), side("grep"), send(native), send(main)]);
	expect(requests).toEqual([
		{ messages: [user("same"), user("read"), user("same")] },
		{ messages: [user("same"), user("grep"), user("same")] },
		native,
		main,
	]);
});

test("no hook or an ambiguous notice cannot authorize a provider reply", async () => {
	const send = provider();
	await expect(withSideNotice("read", async () => "unverified")).rejects.toBeInstanceOf(SideNoticeError);
	for (const invalid of [
		user(`quote: ${hostNotice}`),
		{ role: "assistant", content: user(hostNotice).content },
		{ role: "user", content: [{ type: "thinking", text: hostNotice }] },
		{ role: "user", content: [...user(hostNotice).content, ...user("more").content] },
	]) {
		await expect(withSideNotice("read", async marker => {
			const payload = { messages: [user(hostNotice), invalid, user(`${marker}same`)] };
			expect(await send(payload)).toBe(payload);
			return "unverified";
		})).rejects.toBeInstanceOf(SideNoticeError);
	}
	await expect(withSideNotice("read", async marker => {
		const pair = [user(hostNotice), user(`${marker}same`)];
		const payload = { messages: [...pair, ...pair] };
		expect(await send(payload)).toBe(payload);
	})).rejects.toBeInstanceOf(SideNoticeError);
});

test("provider encodings preserve cached prefixes, first-turn images and later questions", async () => {
	const send = provider();
	const cache_control = { type: "ephemeral", ttl: "1h" };
	const prefix = [user(hostNotice), { role: "assistant", content: "prior reply" }];
	const followup = [{ role: "assistant", content: "answer" }, user("more?")];
	const encodings = [
		{ key: "messages", role: "user", type: "text", image: { type: "image", source: { type: "base64", data: "AA==" } } },
		{ key: "input", role: "developer", type: "input_text", image: { type: "input_image", image_url: "data:image/png;base64,AA==" } },
		{ key: "input", role: "user", type: "input_text" },
		{ key: "messages", role: "developer" },
	];
	for (const { key, role, type, image } of encodings) {
		const payload = (notice: string, question: string) => ({
			tools: [{ name: "read" }],
			[key]: [
				...prefix,
				{ role, content: type ? [{ type, text: notice, cache_control }] : notice },
				{ role: "user", content: type ? [{ type, text: question, cache_control }, ...(image ? [image] : [])] : question },
				...followup,
			],
		});
		const result = await withSideNotice("read", async marker => {
			const original = payload(hostNotice, `${marker}same`);
			const replaced = await send(original);
			expect(original).toEqual(payload(hostNotice, `${marker}same`));
			return send(replaced);
		});
		expect(result).toEqual(payload("read", "same"));
	}
});

test("a previous replacement cannot authorize a retry with a changed host notice", async () => {
	const send = provider();
	await expect(withSideNotice("read", async marker => {
		const question = user(`${marker}same`);
		expect(await send({ messages: [user(hostNotice), question] })).toEqual({
			messages: [user("read"), user("same")],
		});
		const retry = { messages: [user(`${hostNotice}changed`), question] };
		expect(await send(retry)).toBe(retry);
		return "unverified";
	})).rejects.toBeInstanceOf(SideNoticeError);
});

test("the first Side question keeps the host's date and working directory ahead of the prompt", async () => {
	const send = provider();
	const date = "<system-reminder>\nToday: 2026-12-12; current working directory: '/project'. Do not repeat this information in your reply.\n</system-reminder>";
	const prompt = (text: string) => ({ role: "user", content: [...user(date).content, ...user(text).content] });
	const result = await withSideNotice("read", marker =>
		send({ messages: [user(hostNotice), prompt(`${marker}same`)] }),
	);
	expect(result).toEqual({ messages: [user("read"), prompt("same")] });
});
