/** `bun test/image-formats/make-images.ts <folder>` makes the 24 test images as PNG, and `cases.json` beside them. */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type Case, generatedCases, HEIGHT, type Kind, KINDS, type Question, WIDTH } from "./cases";
import { photoCases } from "./photos";

const CHROME = process.env.CHROME ?? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const BLENDER = process.env.BLENDER ?? "/opt/homebrew/bin/blender";

/** What the requests and the scoring need of a case. */
export interface TestImage {
	id: string;
	kind: Kind;
	sha256: string;
	questions: Question[];
}

const sha256 = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");

async function run(command: string[]): Promise<void> {
	const child = Bun.spawn(command, { stdout: "ignore", stderr: "pipe" });
	const [errors, exit] = await Promise.all([new Response(child.stderr).text(), child.exited]);
	if (exit !== 0) throw new Error(`${command[0]} failed: ${errors.slice(-800)}`);
}

const screenshot = (page: string, out: string, folder: string) => run([CHROME, "--headless=new", "--hide-scrollbars", "--force-device-scale-factor=1", "--force-color-profile=srgb", "--allow-file-access-from-files",
	"--default-background-color=00000000", `--user-data-dir=${join(folder, "work", "chrome")}`, `--window-size=${WIDTH},${HEIGHT}`, `--screenshot=${out}`, pathToFileURL(page).href]);

async function make({ id, source }: Case, folder: string): Promise<void> {
	const out = join(folder, `${id}.png`);
	if (source.type === "html") {
		const page = join(folder, "work", `${id}.html`);
		writeFileSync(page, source.html);
		await screenshot(page, out, folder);
	} else if (source.type === "blender") {
		const spec = join(folder, "work", `${id}.json`);
		writeFileSync(spec, JSON.stringify(source));
		await run([BLENDER, "--background", "--factory-startup", "--python-exit-code", "1", "--python", join(import.meta.dir, "render.py"), "--", spec, out]);
	} else {
		const original = join(folder, "work", `${id}.original`);
		if (!existsSync(original)) {
			const answer = await fetch(source.url, { headers: { "user-agent": "tern-plugins-image-benchmark/1.0 (github.com/daandden/tern-plugins)" } });
			if (!answer.ok) throw new Error(`${source.url} answered ${answer.status}. You can save the file yourself as ${original}.`);
			writeFileSync(original, await answer.bytes());
		}
		const bytes = readFileSync(original);
		if (sha256(bytes) !== source.sha256) throw new Error(`${source.url} is not the photo that the questions were written for`);
		const { left, top, width, height } = source.crop;
		const scale = WIDTH / width;
		if (Math.abs(height * scale - HEIGHT) > 1) throw new Error(`The crop of ${id} has the wrong shape`);
		const full = (await new Bun.Image(bytes).metadata()).width;
		const page = join(folder, "work", `${id}.html`);
		// The screenshot waits for an image element, but not for a canvas that a script fills.
		writeFileSync(page, `<!doctype html><style>body{margin:0;position:relative;width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden}img{position:absolute}</style><img src="${pathToFileURL(original).href}" style="width:${full * scale}px;left:${-left * scale}px;top:${-top * scale}px">`);
		await screenshot(page, out, folder);
	}
	const { width, height } = await new Bun.Image(readFileSync(out)).metadata();
	if (width !== WIDTH || height !== HEIGHT) throw new Error(`${id} is ${width} by ${height}`);
}

export async function makeImages(target: string): Promise<TestImage[]> {
	const folder = resolve(target);
	mkdirSync(join(folder, "work"), { recursive: true });
	const url = (id: string) => pathToFileURL(join(folder, `${id}.png`)).href;
	const tiles = ["clean-render-1", "photo-1", "ui-1", "noisy-render-2", "photo-2", "diagram-1", "clean-render-3", "photo-3", "terminal-3"].map(url);
	const cases = [...generatedCases(tiles), ...photoCases];
	// Contact sheets show other images, so they come last.
	for (const one of [...cases].sort((a, b) => Number(a.kind === "contact-sheet") - Number(b.kind === "contact-sheet"))) await make(one, folder);
	const images = cases.sort((a, b) => KINDS.indexOf(a.kind) - KINDS.indexOf(b.kind))
		.map(({ id, kind, questions }) => ({ id, kind, sha256: sha256(readFileSync(join(folder, `${id}.png`))), questions }));
	writeFileSync(join(folder, "cases.json"), JSON.stringify(images, null, "\t"));
	return images;
}

if (import.meta.main) {
	const folder = process.argv[2];
	if (!folder) throw new Error("Name the folder for the images");
	console.log(`${(await makeImages(folder)).length} images in ${folder}`);
}
