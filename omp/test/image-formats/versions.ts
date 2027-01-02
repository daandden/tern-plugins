/** `bun test/image-formats/versions.ts <image folder>` encodes each test image in each candidate version, and records bytes and time. */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { HEIGHT, WIDTH } from "./cases";
import type { TestImage } from "./make-images";

export interface Version {
	id: string;
	quality: number | "lossless";
	/** Share of the full width and height. */
	scale: number;
}

const version = (quality: Version["quality"], scale: number): Version => ({ id: `${quality === "lossless" ? "lossless" : `q${quality}`}-${scale === 1 ? "full" : scale * 100}`, quality, scale });

export const BASELINE = "lossless-full";
/** Every version that is measured. Only the ones in `TESTED` go to the models. */
export const CANDIDATES: readonly Version[] = [1, 0.75, 0.5].flatMap(scale => (["lossless", 95, 90, 80, 70, 60, 40] as const).map(quality => version(quality, scale)));

export const TESTED = [BASELINE, "lossless-75", "q90-full", "q80-full", "q60-full", "q90-75", "q90-50"];

export interface Encoded {
	image: string;
	version: string;
	bytes: number;
	sha256: string;
	/** Median of `ENCODES` runs. */
	ms: number;
}

const ENCODES = 5;

export async function encode(png: Uint8Array, { quality, scale }: Version): Promise<Uint8Array> {
	const image = new Bun.Image(png);
	const sized = scale === 1 ? image : image.resize(Math.round(WIDTH * scale), Math.round(HEIGHT * scale));
	return sized.webp(quality === "lossless" ? { lossless: true } : { quality }).bytes();
}

export async function encodeAll(folder: string): Promise<Encoded[]> {
	const images = JSON.parse(readFileSync(join(folder, "cases.json"), "utf8")) as TestImage[];
	const found: Encoded[] = [];
	for (const { id } of images) {
		const png = readFileSync(join(folder, `${id}.png`));
		mkdirSync(join(folder, "versions", id), { recursive: true });
		for (const candidate of CANDIDATES) {
			const times: number[] = [];
			let bytes = new Uint8Array();
			for (let run = 0; run < ENCODES; run++) {
				const start = performance.now();
				bytes = new Uint8Array(await encode(png, candidate));
				times.push(performance.now() - start);
			}
			writeFileSync(join(folder, "versions", id, `${candidate.id}.webp`), bytes);
			found.push({
				image: id, version: candidate.id, bytes: bytes.length, ms: times.sort((a, b) => a - b)[ENCODES >> 1]!,
				sha256: new Bun.CryptoHasher("sha256").update(bytes).digest("hex"),
			});
		}
	}
	writeFileSync(join(folder, "versions.json"), JSON.stringify(found, null, "\t"));
	return found;
}

if (import.meta.main) {
	const folder = process.argv[2];
	if (!folder) throw new Error("Name the folder of make-images.ts");
	const images = JSON.parse(readFileSync(join(folder, "cases.json"), "utf8")) as TestImage[];
	const found = await encodeAll(folder);
	const kinds = [...new Set(images.map(image => image.kind))];
	const mean = (values: number[]) => values.reduce((total, value) => total + value, 0) / values.length;
	console.log(`| Version | ${kinds.join(" | ")} | ms |\n| --- |${" --- |".repeat(kinds.length + 1)}`);
	for (const { id } of CANDIDATES) {
		const rows = found.filter(row => row.version === id);
		const sizes = kinds.map(kind => (mean(rows.filter(row => images.find(image => image.id === row.image)!.kind === kind).map(row => row.bytes)) / 1000).toFixed(0));
		console.log(`| ${id} | ${sizes.join(" | ")} | ${mean(rows.map(row => row.ms)).toFixed(0)} |`);
	}
}
