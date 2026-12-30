import type { ExtensionAPI, ToolResultEvent } from "@oh-my-pi/pi-coding-agent";
import { settings } from "@oh-my-pi/pi-coding-agent/config/settings";
import { cfgImagesNoAutoResize } from "@oh-my-pi/pi-coding-agent/modes/settings";
import { cfgBrowserScreenshotDir } from "@oh-my-pi/pi-coding-agent/tools/browser/settings";
import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { imageFormatOf, toLosslessWebp } from "./image-codecs";

type Block = ToolResultEvent["content"][number];
type ImageBlock = Extract<Block, { type: "image" }>;

/** The sides eval keeps an image within: it enlarges a smaller one, which providers reject, and shrinks a larger one. */
const EVAL_MIN_SIDE = 200;
const EVAL_MAX_SIDE = 1568;
/** The quality omp encodes a screenshot at first, before it tries lower ones to fit its byte budget. */
const SCREENSHOT_QUALITY = 70;

/** `image` with other bytes. Its remote copies hold the old bytes, so they go. */
function withBytes(image: ImageBlock, bytes: Uint8Array): ImageBlock {
	const { url: _url, providerFile: _providerFile, ...rest } = image;
	return { ...rest, data: bytes.toBase64(), mimeType: "image/webp" };
}

/** A PNG as lossless WebP when that is smaller. */
async function compact(image: ImageBlock): Promise<ImageBlock> {
	const bytes = Buffer.from(image.data, "base64");
	if (imageFormatOf(bytes) !== "png") return image;
	const webp = await toLosslessWebp(bytes);
	return webp.length < bytes.length ? withBytes(image, webp) : image;
}

/**
 * Eval re-encodes the images of the tools a cell calls, mostly as lossy JPEG or WebP, but passes on
 * one marked `original`. An image outside eval's sides stays unmarked, so eval still resizes it.
 */
async function keepInEval(image: ImageBlock): Promise<ImageBlock> {
	if (image.detail !== undefined) return image;
	const { width, height } = await new Bun.Image(Buffer.from(image.data, "base64")).metadata();
	if (Math.min(width, height) < EVAL_MIN_SIDE) return image;
	if (Math.max(width, height) > EVAL_MAX_SIDE && !cfgImagesNoAutoResize.get(settings)) return image;
	return { ...image, detail: "original" };
}

/** The tools whose results carry `tab.screenshot()` output: eval, and wait for a cell that ran in the background. */
const SCREENSHOT_TOOLS = new Set(["eval", "wait"]);

/** The full-size PNGs that the result's `tab.screenshot()` lines name. */
function savedScreenshots(content: readonly Block[]): string[] {
	return content.flatMap(block => block.type === "text"
		? [...block.text.matchAll(/^Screenshot \d+x\d+, full size saved to (.+?\.png)\./gm)].map(match => match[1]!.replace(/^~(?=\/)/, os.homedir()))
		: []);
}

/**
 * The lossless form of a screenshot that omp encoded as lossy, at the size the model already sees, so
 * positions on it stay valid. The saved PNG is the source only when encoding it as omp does gives the
 * same bytes, which rules out another capture's file.
 */
async function restoreScreenshot(image: ImageBlock, saved: readonly string[]): Promise<ImageBlock> {
	// omp marks every screenshot `original`.
	if (image.detail !== "original") return image;
	const lossy = Buffer.from(image.data, "base64");
	const format = imageFormatOf(lossy);
	if (format !== "jpeg" && format !== "webp") return image;
	const { width, height } = await new Bun.Image(lossy).metadata();
	for (const file of saved) {
		// A cell can print any path, and reading a pipe or device would hang.
		const stat = await fs.lstat(file).catch(() => undefined);
		if (!stat?.isFile()) continue;
		const png = await fs.readFile(file);
		const resized = () => new Bun.Image(png).resize(width, height);
		const again = await resized()[format]({ quality: SCREENSHOT_QUALITY }).bytes();
		if (lossy.equals(again)) return withBytes(image, await resized().webp({ lossless: true }).bytes());
	}
	return image;
}

/** Gives agents lossless images where omp would re-encode them as lossy ones. */
export default function losslessImages(pi: ExtensionAPI) {
	pi.on("session_start", (_event, ctx) => {
		// omp keeps the full-size PNG of a screenshot only when this folder is set. Subagents read the main session's value.
		if (ctx.agent.kind !== "main" || cfgBrowserScreenshotDir.get(settings)) return;
		cfgBrowserScreenshotDir.override(settings, path.join(os.tmpdir(), "omp-tools", "screenshots"));
	});

	pi.on("tool_result", async event => {
		if (!event.content.some(block => block.type === "image")) return;
		const saved = SCREENSHOT_TOOLS.has(event.toolName) ? savedScreenshots(event.content) : [];
		let changed = false;
		const content = await Promise.all(event.content.map(async block => {
			if (block.type !== "image") return block;
			try {
				let image = await compact(block);
				if (saved.length > 0) image = await restoreScreenshot(image, saved);
				if (event.parentToolCallId !== undefined) image = await keepInEval(image);
				changed ||= image !== block;
				return image;
			} catch {
				// Bun cannot decode it, so omp decides what the model gets.
				return block;
			}
		}));
		return changed ? { content } : undefined;
	});
}
