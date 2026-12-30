import { afterEach, beforeAll, beforeEach, expect, test } from "bun:test";
import { type ExtensionAPI, Settings } from "@oh-my-pi/pi-coding-agent";
import { settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgImagesNoAutoResize } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { PointerSpace } from "@oh-my-pi/pi-coding-agent/tools/browser/pointer-space";
import { emitScreenshot } from "@oh-my-pi/pi-coding-agent/tools/browser/screenshot";
import { cfgBrowserScreenshotDir } from "@oh-my-pi/pi-coding-agent/tools/browser/settings";
import { readRgba } from "@oh-my-pi/pi-coding-agent/utils/image-resize";
import { encodeRawPng } from "@oh-my-pi/pi-coding-agent/utils/png-encode";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import losslessImages from "../extensions/lossless-images";

type Block = { type: string; text?: string; data?: string; mimeType?: string; detail?: string; url?: string };

beforeAll(async () => {
	await Settings.init({ inMemory: true });
});

let dir: string;
beforeEach(() => {
	dir = fs.mkdtempSync(path.join(os.tmpdir(), "lossless-images-"));
});
afterEach(() => {
	fs.rmSync(dir, { recursive: true, force: true });
	cfgImagesNoAutoResize.override(settings, false);
	cfgBrowserScreenshotDir.override(settings, undefined);
});

function load() {
	const handlers = new Map<string, (event: unknown, ctx: unknown) => unknown>();
	losslessImages({ on: (event: string, handler: (event: unknown, ctx: unknown) => unknown) => handlers.set(event, handler) } as unknown as ExtensionAPI);
	return {
		start: (kind: "main" | "sub") => handlers.get("session_start")!({ type: "session_start" }, { agent: { kind } }),
		/** The content the model or the calling cell gets for a tool result. */
		result: async (content: Block[], parentToolCallId?: string, toolName = parentToolCallId ? "read" : "eval"): Promise<Block[]> => {
			const changed = await handlers.get("tool_result")!({ type: "tool_result", toolName, content, parentToolCallId }, {}) as { content: Block[] } | undefined;
			return changed?.content ?? content;
		},
	};
}

/** A page-like picture: flat bands with a noisy strip, which a lossy encoder changes. */
function pagePng(width: number, height: number, seed = 1): Uint8Array {
	const pixels = new Uint8Array(width * height * 3);
	let state = seed;
	for (let y = 0; y < height; y++) {
		for (let x = 0; x < width; x++) {
			state = (state * 1103515245 + 12345) & 0x7fffffff;
			const value = y % 40 < 12 ? (state >> 16) & 0xff : 240;
			pixels.set([value, value ^ 0x33, 255 - value], (y * width + x) * 3);
		}
	}
	return encodeRawPng(pixels, width, height, 3);
}

const image = (bytes: Uint8Array, mimeType: string, extra: Partial<Block> = {}): Block => ({ type: "image", data: bytes.toBase64(), mimeType, ...extra });
const bytesOf = (block: Block) => Buffer.from(block.data!, "base64");
const pixelsOf = async (bytes: Uint8Array) => Buffer.from((await readRgba(new Bun.Image(bytes)))!.pixels);

test("a tool's PNG reaches the model as a smaller lossless WebP without its stale remote copy", async () => {
	const png = pagePng(400, 300);
	const [text, shown] = await load().result([{ type: "text", text: "Read image" }, image(png, "image/png", { url: "https://images.test/old.png" })]);
	expect(text).toEqual({ type: "text", text: "Read image" });
	expect(shown).toMatchObject({ mimeType: "image/webp" });
	expect(shown).not.toHaveProperty("url");
	expect(shown).not.toHaveProperty("detail");
	expect(bytesOf(shown!).length).toBeLessThan(png.length);
	expect((await pixelsOf(bytesOf(shown!))).equals(await pixelsOf(png))).toBe(true);
});

test("eval passes on the image of a tool its cell called instead of re-encoding it", async () => {
	const jpeg = await new Bun.Image(pagePng(400, 300)).jpeg({ quality: 90 }).bytes();
	const [png, photo] = await load().result([image(pagePng(400, 300), "image/png"), image(jpeg, "image/jpeg")], "eval-call");
	expect(png).toMatchObject({ mimeType: "image/webp", detail: "original" });
	expect(photo).toEqual(image(jpeg, "image/jpeg", { detail: "original" }));
});

test("eval still resizes images too small for providers, and large ones unless omp keeps their size", async () => {
	const { result } = load();
	const nested = async (width: number, height: number) => (await result([image(pagePng(width, height), "image/png")], "eval-call"))[0]!.detail;
	expect(await nested(400, 100)).toBeUndefined();
	expect(await nested(1600, 400)).toBeUndefined();
	cfgImagesNoAutoResize.override(settings, true);
	expect(await nested(1600, 400)).toBe("original");
});

test("an image that does not decode stays as it was, beside one that does", async () => {
	const broken = image(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]), "image/png");
	const [first, second] = await load().result([broken, image(pagePng(400, 300), "image/png")], "eval-call");
	expect(first).toEqual(broken);
	expect(second).toMatchObject({ mimeType: "image/webp" });
});

/** What omp's own screenshot code puts in an eval result for a capture at `scale` device pixels per CSS pixel. */
async function screenshot(png: Uint8Array, scale: number): Promise<Block[]> {
	const output: Block[] = [];
	await emitScreenshot({ bytes: png, mimeType: "image/png", area: "viewport", scale }, {
		session: { cwd: dir, browserScreenshotDir: dir, excludeWebP: false },
		output: output as never,
		screenshots: [],
		pointer: new PointerSpace(),
	});
	return output;
}

test.each([1, 2])("a screenshot omp made lossy becomes lossless at the size the model was told (scale %p)", async scale => {
	const png = pagePng(900, 700);
	const before = await screenshot(png, scale);
	const lossy = before.find(block => block.type === "image")!;
	const size = { width: 900 / scale, height: 700 / scale };
	const expected = await pixelsOf(await new Bun.Image(png).resize(size.width, size.height).png().bytes());
	expect((await pixelsOf(bytesOf(lossy))).equals(expected)).toBe(false);

	const after = await load().result([{ type: "text", text: before.filter(block => block.type === "text").map(block => block.text).join("\n") }, lossy]);
	expect(after[1]).toMatchObject({ mimeType: "image/webp", detail: "original" });
	expect(await new Bun.Image(bytesOf(after[1]!)).metadata()).toMatchObject(size);
	expect((await pixelsOf(bytesOf(after[1]!))).equals(expected)).toBe(true);
});

test("each of two screenshots gets its own capture back, and a replaced or missing file changes nothing", async () => {
	const pngs = [pagePng(900, 700, 1), pagePng(900, 700, 2)];
	const shots: Block[] = [];
	for (const png of pngs) {
		shots.push(...await screenshot(png, 1));
		await Bun.sleep(2);
	}
	const restored = (await load().result(shots)).filter(block => block.type === "image");
	for (const [index, block] of restored.entries()) {
		expect((await pixelsOf(bytesOf(block))).equals(await pixelsOf(pngs[index]!))).toBe(true);
	}

	const [first, second] = fs.readdirSync(dir).sort();
	fs.writeFileSync(path.join(dir, first!), pagePng(900, 700, 3));
	fs.rmSync(path.join(dir, second!));
	expect(await load().result(shots)).toEqual(shots);
});

test("screenshot text from another tool, an unmarked image, or a path that is not a regular file opens nothing", async () => {
	const { result } = load();
	const shot = await screenshot(pagePng(900, 700), 1);
	expect(await result(shot, undefined, "mcp__pages_fetch")).toEqual(shot);
	const unmarked = shot.map(({ detail: _detail, ...block }) => block);
	expect(await result(unmarked)).toEqual(unmarked);

	const file = path.join(dir, fs.readdirSync(dir)[0]!);
	fs.renameSync(file, `${file}.moved`);
	fs.symlinkSync(`${file}.moved`, file);
	expect(await result(shot)).toEqual(shot);
	fs.rmSync(file);
	Bun.spawnSync(["mkfifo", file]);
	expect(await result(shot)).toEqual(shot);
});

test("the main session makes omp keep full-size screenshots, but not over a folder you chose", () => {
	const { start } = load();
	start("sub");
	expect(cfgBrowserScreenshotDir.get(settings)).toBeUndefined();
	start("main");
	expect(cfgBrowserScreenshotDir.get(settings)).toBe(path.join(os.tmpdir(), "omp-tools", "screenshots"));
	cfgBrowserScreenshotDir.override(settings, "~/Desktop");
	start("main");
	expect(cfgBrowserScreenshotDir.get(settings)).toBe("~/Desktop");
});
