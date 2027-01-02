/** Runs inside the sandbox of live-images.ts. It sends each planned request once and appends what came back to `replies.jsonl`. */
import { completeSimple } from "@oh-my-pi/pi-ai";
import { Effort } from "@oh-my-pi/pi-catalog/effort";
import { ModelRegistry, Settings } from "@oh-my-pi/pi-coding-agent";
import { appendFileSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { borrowLogin } from "../helpers/coach-login";
import { type LimitedRun, requireSandbox, viaProxy } from "../helpers/limited-run";
import { readBody } from "../helpers/request-proxy";
import type { Question } from "./cases";
import type { TestImage } from "./make-images";
import { keyOf, type Reply } from "./score";
import { type Encoded, TESTED } from "./versions";

export const MODELS = ["anthropic/claude-opus-5-6", "openai-codex/gpt-6.3-astra"] as const;
export const PASSES = 3;
/** Requests in flight per model. */
const LANES = 4;

interface Planned {
	image: TestImage;
	encoded: Encoded;
	model: string;
	pass: number;
}

/** What `live-images.ts` passes besides the sandbox: the image folder, and how many requests to send at most. */
export interface ImageRun extends LimitedRun {
	images: string;
	most: number;
}

export const prompt = (questions: readonly Question[]) => `Answer these questions about the image.

${questions.map(({ id, ask }) => `${id}: ${ask}`).join("\n")}

Look closely, because some details are very small. If you cannot make out an answer, give your best reading of it. Reply with only one JSON object that maps each question id to a short answer string, such as {"T1": "..."}.`;

export const readReplies = (file: string): Reply[] => existsSync(file) ? readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(line => JSON.parse(line) as Reply) : [];

/** Every request of the test, in an order that spreads versions and kinds evenly over each pass. */
function plan(images: readonly TestImage[], encoded: readonly Encoded[], model: string): Planned[] {
	const spread = (one: Planned) => Bun.hash(keyOf({ image: one.image.id, version: one.encoded.version, model, pass: one.pass }));
	return Array.from({ length: PASSES }, (_, at) => images.flatMap(image => TESTED.map((version): Planned => ({
		image, model, pass: at + 1, encoded: encoded.find(one => one.image === image.id && one.version === version)!,
	}))).sort((a, b) => spread(a) < spread(b) ? -1 : 1)).flat();
}

/** The images in a provider request, as the base64 that goes out. */
function sentImages(value: unknown, found: string[] = []): string[] {
	if (typeof value === "string") {
		if (value.startsWith("data:image/")) found.push(value.slice(value.indexOf(",") + 1));
	} else if (Array.isArray(value)) {
		for (const item of value) sentImages(item, found);
	} else if (value && typeof value === "object") {
		const { type, data } = value as { type?: unknown; data?: unknown };
		if (type === "base64" && typeof data === "string") found.push(data);
		else for (const item of Object.values(value)) sentImages(item, found);
	}
	return found;
}

async function main(): Promise<void> {
	const live = JSON.parse(process.env.OMP_TOOLS_LIVE_IMAGES_RUN!) as ImageRun;
	await requireSandbox(live);
	const images = JSON.parse(readFileSync(join(live.images, "cases.json"), "utf8")) as TestImage[];
	const encoded = JSON.parse(readFileSync(join(live.images, "versions.json"), "utf8")) as Encoded[];
	const file = join(live.run, "replies.jsonl");
	const done = new Set(readReplies(file).filter(reply => reply.kind === "reply").map(keyOf));
	const dir = mkdtempSync(join(tmpdir(), "live-images-"));
	let left = live.most;
	let refused = false;
	try {
		await Settings.init({ inMemory: true });
		await Promise.all(MODELS.map(async name => {
			const [provider, id] = [name.slice(0, name.indexOf("/")), name.slice(name.indexOf("/") + 1)];
			const login = await borrowLogin(live.agentDir, provider);
			try {
				const registry = new ModelRegistry(login, join(dir, `${provider}.yml`));
				const model = registry.find(provider, id);
				if (!model) throw new Error(`omp does not know ${name}`);
				const queue = plan(images, encoded, name).filter(({ image, encoded, pass }) => !done.has(keyOf({ image: image.id, version: encoded.version, model: name, pass })));
				let failures = 0;
				await Promise.all(Array.from({ length: LANES }, async () => {
					while (!refused && failures < 5 && left > 0) {
						const next = queue.shift();
						if (!next) return;
						left--;
						const { image, encoded: { version, sha256 }, pass } = next;
						const bytes = readFileSync(join(live.images, "versions", image.id, `${version}.webp`));
						const proxied = viaProxy(live.proxy, {
							check: async ({ headers, body }) => {
								const hashes = sentImages(await readBody(body, headers.get("content-encoding"))).map(data => new Bun.CryptoHasher("sha256").update(Buffer.from(data, "base64")).digest("hex"));
								if (hashes.length !== 1 || hashes[0] !== sha256) throw new Error("omp changed the image, so nothing was sent");
							},
							received: (_answer, no) => { refused ||= no; },
						});
						const row = { image: image.id, version, model: name, pass };
						try {
							const result = await completeSimple(model, {
								messages: [{ role: "user", content: [{ type: "image", data: bytes.toBase64(), mimeType: "image/webp", detail: "original" }, { type: "text", text: prompt(image.questions) }], timestamp: Date.now() }],
							}, { apiKey: registry.resolver(provider), reasoning: Effort.Low, maxTokens: 6000, maxHttpAttempts: 1, preferWebsockets: false, fetch: proxied });
							const { stopReason, errorMessage, usage, content } = result;
							const text = content.map(part => part.type === "text" ? part.text : "").join("").trim();
							if (stopReason === "error" || stopReason === "aborted" || !text) throw new Error(errorMessage ?? `no text, ${stopReason}`);
							appendFileSync(file, `${JSON.stringify({ ...row, kind: "reply", text, input: usage.input + usage.cacheRead + usage.cacheWrite, output: usage.output } satisfies Reply)}\n`);
							failures = 0;
						} catch (error) {
							failures++;
							appendFileSync(file, `${JSON.stringify({ ...row, kind: "failed", error: (error instanceof Error ? error.message : String(error)).slice(0, 400) } satisfies Reply)}\n`);
							await Bun.sleep(5000 * failures);
						}
					}
				}));
				console.log(`${name}: ${queue.length} requests not sent${failures >= 5 ? ", stopped after five failures in a row" : ""}`);
			} finally {
				login.close();
			}
		}));
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
	if (refused) throw new Error("The request proxy refused a request");
}

if (import.meta.main) await main();
