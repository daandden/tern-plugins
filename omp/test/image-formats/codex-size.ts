/**
 * `bun test/image-formats/codex-size.ts <image folder> <run folder>` finds out whether Codex itself takes more inline
 * image bytes than omp's 24 MB. Each request holds noise images, which do not compress, and a readable image last. A right
 * answer about that one shows that Codex read the whole request.
 */
import { completeSimple } from "@oh-my-pi/pi-ai";
import { ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { encodeRawPng } from "@oh-my-pi/pi-coding-agent/utils/png-encode";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { borrowLogin } from "../helpers/coach-login";
import { type LimitedRun, limitedRun, requireSandbox, viaProxy } from "../helpers/limited-run";
import { prompt } from "./ask-models";
import { HEIGHT, WIDTH } from "./cases";
import type { TestImage } from "./make-images";
import { isRight, readAnswers } from "./score";

/** Noise images per request. One is about 7 MB in base64, so the first request stays below 24 MB and the second does not. */
const NOISE = [3, 4, 8, 16];
const VARIABLE = "OMP_TOOLS_CODEX_SIZE_RUN";

async function main(): Promise<void> {
	const live = JSON.parse(process.env[VARIABLE]!) as LimitedRun & { images: string };
	await requireSandbox(live);
	await Settings.init({ inMemory: true });
	const [{ id, questions }] = (JSON.parse(readFileSync(join(live.images, "cases.json"), "utf8")) as TestImage[]).filter(image => image.id === "ui-1") as [TestImage];
	const readable = readFileSync(join(live.images, "versions", id, "lossless-full.webp"));
	const dir = mkdtempSync(join(tmpdir(), "codex-size-"));
	const login = await borrowLogin(live.agentDir, "openai-codex");
	try {
		const registry = new ModelRegistry(login, join(dir, "models.yml"));
		const model = registry.find("openai-codex", "gpt-6.3-astra")!;
		for (const count of NOISE) {
			const images = Array.from({ length: count }, () => {
				const pixels = new Uint8Array(WIDTH * HEIGHT * 4);
				for (let at = 0; at < pixels.length; at += 65_536) crypto.getRandomValues(pixels.subarray(at, at + 65_536));
				for (let at = 3; at < pixels.length; at += 4) pixels[at] = 255;
				return { type: "image" as const, mimeType: "image/png", data: encodeRawPng(pixels, WIDTH, HEIGHT, 4).toString("base64"), detail: "original" as const };
			});
			const content = [...images, { type: "image" as const, mimeType: "image/webp", data: readable.toBase64(), detail: "original" as const }];
			let wire = 0;
			let status = 0;
			const proxied = viaProxy(live.proxy, { check: ({ body }) => { wire = body.byteLength; }, received: answer => { status = answer.status; } });
			const result = await completeSimple(model, {
				messages: [{ role: "user", content: [...content, { type: "text", text: `The first ${count} images are noise. Look only at the last one.\n\n${prompt(questions)}` }], timestamp: Date.now() }],
			}, { apiKey: registry.resolver("openai-codex"), maxTokens: 6000, maxHttpAttempts: 1, preferWebsockets: false, fetch: proxied });
			const answers = readAnswers(result.content.map(part => part.type === "text" ? part.text : "").join(""));
			const row = {
				images: content.length, base64: content.reduce((total, image) => total + image.data.length, 0), wire, status,
				stop: result.stopReason, error: result.errorMessage?.slice(0, 300), right: questions.filter(question => isRight(question, answers[question.id])).length, asked: questions.length, input: result.usage.input + result.usage.cacheRead,
			};
			appendFileSync(join(live.run, "codex-size.jsonl"), `${JSON.stringify(row)}\n`);
			console.log(JSON.stringify(row));
			if (result.stopReason === "error") break;
		}
	} finally {
		login.close();
		rmSync(dir, { recursive: true, force: true });
	}
}

if (process.env[VARIABLE]) await main();
else if (import.meta.main) {
	const [images, run] = process.argv.slice(2);
	if (!images || !run) throw new Error("Name the image folder and the run folder");
	process.exit(await limitedRun({ run }, { allowance: "images", variable: VARIABLE, extra: { images: resolve(images) }, command: [process.execPath, import.meta.path] }));
}
