/**
 * The generated test images of the image format benchmark; photos.ts holds the photos. The generator knows the answers.
 * Each image asks the same battery: four codes at falling text sizes, two thin-edge questions, two color questions.
 */

export const WIDTH = 1568;
export const HEIGHT = 980;

export const KINDS = ["noisy-render", "clean-render", "ui", "terminal", "diagram", "photo", "contact-sheet", "transparent"] as const;
export type Kind = (typeof KINDS)[number];

export interface Question {
	id: string;
	about: "text" | "edge" | "color";
	ask: string;
	answer: string;
	/** Other right ways to write the answer. */
	accept?: string[];
}

/** One titled group of codes, drawn at `size` px. */
export interface Panel {
	title: string;
	size: number;
	rows: { key: string; code: string }[];
}

export interface OddOne {
	labels: string[];
	odd: string;
	base: string;
	other: string;
}

export interface Battery {
	panels: Panel[];
	lines: OddOne;
	hatches: OddOne;
	swatches: OddOne;
	rings: OddOne;
}

export type Source =
	| { type: "html"; html: string }
	| { type: "blender"; battery: Battery; samples: number; denoise: boolean; seed: number; turn: number }
	| { type: "photo"; url: string; sha256: string; license: string; crop: { left: number; top: number; width: number; height: number } };

export interface Case {
	id: string;
	kind: Kind;
	source: Source;
	questions: Question[];
}

/** Text sizes in px: a heading, body text, a caption, and text at the edge of what a screen shows. */
const TEXT_SIZES = [16, 12, 10, 8];
/** The codes of this panel use the muted color, because compression hurts faint text first. */
const FAINT = 10;
/** No characters that look alike, so a wrong answer means a lost detail and not a font. */
const CODE_LETTERS = "ACDEFHJKLMNPRTUVWXY34679";
const LABELS = ["A", "B", "C", "D", "E", "F", "G", "H"];

function random(seed: number): () => number {
	let state = seed >>> 0;
	return () => {
		state = (state + 0x6d2b79f5) >>> 0;
		let t = Math.imul(state ^ (state >>> 15), state | 1);
		t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
		return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
	};
}

type Rng = () => number;
const pick = <T>(rng: Rng, items: readonly T[]): T => items[Math.floor(rng() * items.length)]!;
const code = (rng: Rng) => Array.from({ length: 6 }, () => pick(rng, [...CODE_LETTERS])).join("");

const hex = (rgb: readonly number[]) => `#${rgb.map(value => Math.round(value).toString(16).padStart(2, "0")).join("")}`;

type Rgb = readonly [number, number, number];

/** One pair of near colors per battery: `SWATCHES` differ on a flat area, `RINGS` in a 2 px stroke. */
const SWATCHES: readonly (readonly [Rgb, Rgb])[] = [[[72, 128, 190], [72, 128, 176]], [[96, 150, 104], [110, 150, 104]], [[176, 108, 120], [176, 120, 120]]];
const RINGS: readonly (readonly [Rgb, Rgb])[] = [[[224, 120, 40], [224, 76, 40]], [[60, 150, 200], [90, 110, 210]], [[200, 80, 160], [225, 80, 110]]];

function battery(rng: Rng, rows: number, titles: readonly string[], variant: number): Battery {
	const keys = new Set<string>();
	while (keys.size < rows * TEXT_SIZES.length) keys.add(`${pick(rng, [..."KMNPRTVX"])}${10 + Math.floor(rng() * 90)}`);
	const all = [...keys];
	const odd = (base: readonly number[], other: readonly number[]): OddOne => ({ labels: LABELS, odd: pick(rng, LABELS), base: hex(base), other: hex(other) });
	return {
		panels: TEXT_SIZES.map((size, at) => ({ title: titles[at]!, size, rows: all.slice(at * rows, (at + 1) * rows).map(key => ({ key, code: code(rng) })) })),
		lines: odd([0, 0, 0], [0, 0, 0]),
		hatches: odd([0, 0, 0], [0, 0, 0]),
		swatches: odd(...SWATCHES[variant]!),
		rings: odd(...RINGS[variant]!),
	};
}

function ask(rng: Rng, { panels, lines, hatches, swatches, rings }: Battery, words = { lines: "thin lines", hatches: "hatched boxes", swatches: "filled color swatches", rings: "small colored rings" }): Question[] {
	return [
		...panels.map(({ title, rows }, at): Question => {
			const row = pick(rng, rows);
			return { id: `T${at + 1}`, about: "text", ask: `In the group "${title}", which six-character code belongs to ${row.key}?`, answer: row.code };
		}),
		{ id: "E1", about: "edge", ask: `One of the ${words.lines} labelled A to H has a small gap in it. Which letter?`, answer: lines.odd },
		{ id: "E2", about: "edge", ask: `One of the ${words.hatches} labelled A to H is hatched in the other direction than the rest. Which letter?`, answer: hatches.odd },
		{ id: "C1", about: "color", ask: `One of the ${words.swatches} labelled A to H has a slightly different color than the rest. Which letter?`, answer: swatches.odd },
		{ id: "C2", about: "color", ask: `One of the ${words.rings} labelled A to H has a different color than the rest. Which letter?`, answer: rings.odd },
	];
}

interface Look {
	ink: string;
	muted: string;
	font: string;
	box: string;
}

function widgets({ lines, hatches, swatches, rings }: Battery, { ink, font }: Look): string[] {
	const text = (x: number, y: number, label: string) => `<text x="${x}" y="${y}" font-size="13" fill="${ink}" font-family="${font}">${label}</text>`;
	const svg = (body: string) => `<svg width="360" height="150" shape-rendering="auto">${body}</svg>`;
	return [
		svg(lines.labels.map((label, at) => {
			const y = 12 + at * 18 + 0.5;
			const gap = 90 + ((at * 53) % 190);
			const rest = label === lines.odd ? `M${24} ${y}H${gap}M${gap + 4} ${y}H350` : `M24 ${y}H350`;
			return text(4, y + 4, label) + `<path d="${rest}" stroke="${ink}" stroke-width="1" fill="none"/>`;
		}).join("")),
		svg(hatches.labels.map((label, at) => {
			const x = 4 + (at % 4) * 90;
			const y = 4 + Math.floor(at / 4) * 76;
			const slope = label === hatches.odd ? -1 : 1;
			const strokes = Array.from({ length: 27 }, (_, n) => {
				const c = -44 + n * 4;
				return slope === 1 ? `M${c} 44L${c + 44} 0` : `M${c} 0L${c + 44} 44`;
			}).join("");
			return text(x, y + 14, label) + `<svg x="${x + 16}" y="${y}" width="64" height="44"><path d="${strokes}" stroke="${ink}" stroke-width="1"/><rect x=".5" y=".5" width="63" height="43" fill="none" stroke="${ink}"/></svg>`;
		}).join("")),
		svg(swatches.labels.map((label, at) => {
			const x = 4 + (at % 4) * 90;
			const y = 4 + Math.floor(at / 4) * 76;
			return text(x, y + 14, label) + `<rect x="${x + 16}" y="${y}" width="64" height="44" fill="${label === swatches.odd ? swatches.other : swatches.base}"/>`;
		}).join("")),
		svg(rings.labels.map((label, at) => {
			const x = 4 + (at % 4) * 90;
			const y = 4 + Math.floor(at / 4) * 76;
			return text(x, y + 14, label) + `<circle cx="${x + 30}" cy="${y + 10}" r="5" fill="none" stroke="${label === rings.odd ? rings.other : rings.base}" stroke-width="2"/>`;
		}).join("")),
	];
}

const page = (background: string, body: string, css = "") =>
	`<!doctype html><meta charset="utf-8"><style>*{box-sizing:border-box;margin:0}html,body{width:${WIDTH}px;height:${HEIGHT}px;overflow:hidden;background:${background}}${css}</style>${body}`;

const placed = (left: number, top: number, body: string, css = "") => `<div style="position:absolute;left:${left}px;top:${top}px;${css}">${body}</div>`;

const WIDGET_TITLES = ["Line check", "Hatch check", "Color check", "Ring check"];

function ui(rng: Rng, set: Battery, dark: boolean): string {
	const look: Look = { ink: dark ? "#d6dae2" : "#2b3240", muted: dark ? "#8891a3" : "#6b7486", font: "Helvetica, Arial", box: dark ? "#1d222c" : "#ffffff" };
	const states = ["Healthy", "Degraded", "Paused", "Draining"];
	const colors = ["#2e9e62", "#c98a1b", "#7a8296", "#4674c9"];
	const card = (title: string, body: string, left: number, top: number, width: number, height: number) =>
		placed(left, top, `<div style="font:600 13px ${look.font};color:${look.ink};padding:10px 14px 6px">${title}</div>${body}`, `width:${width}px;height:${height}px;background:${look.box};border:1px solid ${dark ? "#323948" : "#dfe3ea"};border-radius:8px;box-shadow:0 1px 3px #0002`);
	const table = ({ title, size, rows }: Panel, n: number) => card(title, `<table style="border-collapse:collapse;width:100%;font:${size}px ${look.font};color:${look.ink}">${rows.map(({ key, code }) => {
		const state = Math.floor(rng() * 4);
		return `<tr style="border-top:1px solid ${dark ? "#2b3240" : "#edf0f4"}"><td style="padding:4px 14px">${key}</td><td style="font-family:Menlo;color:${size === FAINT ? look.muted : look.ink}">${code}</td><td style="color:${colors[state]}">● ${states[state]}</td><td style="color:${look.muted};text-align:right;padding-right:14px">${(rng() * 900).toFixed(1)} ms</td></tr>`;
	}).join("")}</table>`, 216 + (n % 2) * 672, 64 + Math.floor(n / 2) * 352, 656, 340);
	const nav = placed(0, 0, `<div style="padding:18px;font:600 15px ${look.font}">Relay Console</div>${["Overview", "Services", "Deploys", "Incidents", "Secrets", "Audit log", "Settings"].map((name, n) => `<div style="padding:9px 18px;font:13px ${look.font};${n === 1 ? "background:#4674c933" : ""}">${name}</div>`).join("")}`, `width:200px;height:${HEIGHT}px;background:${dark ? "#14181f" : "#eef1f6"};color:${look.ink}`);
	return page(dark ? "#10131a" : "#f6f7fa", nav + placed(216, 22, "Services", `font:600 20px ${look.font};color:${look.ink}`) + set.panels.map(table).join("") + widgets(set, look).map((svg, n) => card(WIDGET_TITLES[n]!, `<div style="zoom:.86;padding-left:10px">${svg}</div>`, 216 + n * 336, 772, 320, 190)).join(""));
}

function terminal(rng: Rng, set: Battery, variant: number): string {
	const [background, ink, dim, tints] = [
		["#16181d", "#d4d7dd", "#7d838f", ["#7fb77e", "#d9a860", "#6fa8dc", "#c586c0"]],
		["#fdf6e3", "#586e75", "#93a1a1", ["#859900", "#b58900", "#268bd2", "#d33682"]],
		["#0c0c0c", "#cccccc", "#767676", ["#16c60c", "#f9f1a5", "#3b78ff", "#b4009e"]],
	][variant] as [string, string, string, string[]];
	const look: Look = { ink, muted: dim, font: "Menlo", box: background };
	const words = ["cache", "fetch", "parse", "index", "merge", "sweep", "retry", "flush"];
	const line = ({ key, code }: Panel["rows"][number], n: number, size: number) => {
		if (variant === 1) return `<span style="color:${dim}">${String(n + 1).padStart(3)} </span><span style="color:${tints[3]}">const</span> ${key} = <span style="color:${size === FAINT ? dim : tints[0]}">"${code}"</span>; <span style="color:${dim}">// ${pick(rng, words)} ${pick(rng, words)}</span>`;
		return `<span style="color:${dim}">${String(Math.floor(rng() * 24)).padStart(2, "0")}:${String(Math.floor(rng() * 60)).padStart(2, "0")}</span> <span style="color:${pick(rng, tints)}">${pick(rng, words)}</span> ${key} <span style="color:${size === FAINT ? dim : tints[1]}">${code}</span> <span style="color:${dim}">${Math.floor(rng() * 9000)} files, ${pick(rng, words)}</span>`;
	};
	const pane = ({ title, size, rows }: Panel, n: number) => placed((n % 2) * 784, Math.floor(n / 2) * 384, `<div style="color:${tints[2]}">$ show ${title}</div>${rows.map((row, index) => `<div style="white-space:pre">${line(row, index, size)}</div>`).join("")}`, `width:783px;height:383px;padding:10px 14px;font:${size}px/1.45 Menlo;color:${ink};border:1px solid ${dim}55`);
	return page(background, set.panels.map(pane).join("") + widgets(set, look).map((svg, n) => placed(10 + n * 392, 776, `<div style="font:13px Menlo;color:${tints[2]};padding-bottom:10px"># ${WIDGET_TITLES[n]}</div>${svg}`)).join(""));
}

function diagram(rng: Rng, set: Battery, variant: number): string {
	const look: Look = { ink: "#22262e", muted: "#6b7280", font: "Helvetica, Arial", box: "#fff" };
	const fills = [["#eef4fb", "#4a78b5"], ["#f1f8ef", "#568a4c"], ["#fbf3e9", "#b0782f"]][variant]!;
	const groups = set.panels.map(({ title, size, rows }, n) => {
		const left = 16 + (n % 2) * 776;
		const top = 16 + Math.floor(n / 2) * 380;
		const nodes = rows.map((row, index) => ({ ...row, x: 24 + (index % 3) * 250 + Math.floor(rng() * 40), y: 52 + Math.floor(index / 3) * 78 + Math.floor(rng() * 16) }));
		const wires = nodes.slice(1).map((node, index) => {
			const from = nodes[index]!;
			return `<path d="M${from.x + 88}.5 ${from.y + 32}C${from.x + 88} ${from.y + 64} ${node.x + 88} ${node.y - 24} ${node.x + 88} ${node.y}" fill="none" stroke="${look.muted}" stroke-width="1" ${index % 3 === 0 ? "stroke-dasharray='4 3'" : ""}/>`;
		}).join("");
		const boxes = nodes.map(node => `<rect x="${node.x}.5" y="${node.y}.5" width="176" height="32" rx="4" fill="${fills[0]}" stroke="${fills[1]}"/><text x="${node.x + 10}" y="${node.y + 16 + size / 3}" font-size="${size}" font-family="Helvetica" fill="${size === FAINT ? look.muted : look.ink}">${node.key}: ${node.code}</text>`).join("");
		return placed(left, top, `<svg width="760" height="368"><rect x=".5" y=".5" width="759" height="367" fill="none" stroke="#c5cad3" stroke-dasharray="2 2"/><text x="14" y="26" font-size="15" font-weight="600" font-family="Helvetica" fill="${look.ink}">${title}</text>${wires}${boxes}</svg>`);
	});
	return page("#fff", groups.join("") + widgets(set, look).map((svg, n) => placed(16 + n * 390, 784, `<div style="font:600 13px Helvetica;padding-bottom:10px">${WIDGET_TITLES[n]}</div>${svg}`)).join(""));
}

/** `tiles` are file URLs of other test images. Each code becomes the caption of one tile. */
function contactSheet(set: Battery, tiles: readonly string[]): string {
	const look: Look = { ink: "#e8e8e8", muted: "#aaa", font: "Helvetica, Arial", box: "#1c1c1c" };
	const cells = set.panels.map(({ title, size, rows }, n) => placed(12 + (n % 2) * 778, 12 + Math.floor(n / 2) * 384,
		`<div style="font:600 14px Helvetica;color:${look.ink};padding-bottom:6px">${title}</div><div style="display:grid;grid-template-columns:repeat(3,250px);gap:8px">${rows.map(({ key, code }, index) => `<div style="background:#2a2a2a"><img src="${tiles[(n * 5 + index * 3) % tiles.length]}" style="display:block;width:250px;height:136px;object-fit:cover"><div style="font:${size}px Helvetica;color:${size === FAINT ? look.muted : look.ink};padding:4px 6px">${key} &nbsp;${code}</div></div>`).join("")}</div>`));
	return page("#1c1c1c", cells.join("") + widgets(set, look).map((svg, n) => placed(12 + n * 390, 784, `<div style="font:600 13px Helvetica;color:${look.ink};padding-bottom:10px">${WIDGET_TITLES[n]}</div>${svg}`)).join(""));
}

/** Stickers on no background. Panels are opaque enough to read on black and on white, and their shadows are not. */
function transparent(rng: Rng, set: Battery, variant: number): string {
	const look: Look = { ink: "#1d2330", muted: "#555", font: "Helvetica, Arial", box: "#fff" };
	const tint = ["#f4efe2f2", "#e6eef7f2", "#f5e8eef2"][variant]!;
	const sticker = (left: number, top: number, width: number, height: number, body: string) => placed(left, top, body, `width:${width}px;height:${height}px;background:${tint};border-radius:22px;padding:14px 20px;box-shadow:0 10px 22px #0006`);
	const panels = set.panels.map(({ title, size, rows }, n) => sticker(24 + (n % 2) * 772, 16 + Math.floor(n / 2) * 372, 740, 340, `<div style="font:600 15px Helvetica;padding-bottom:10px">${title}</div><div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:14px 20px;font:${size}px Helvetica;color:${size === FAINT ? look.muted : look.ink}">${rows.map(({ key, code }) => `<div><svg width="18" height="18" style="vertical-align:middle"><circle cx="9" cy="9" r="${3 + Math.floor(rng() * 5)}" fill="#3a6ea580"/></svg> ${key} <b style="font-weight:500">${code}</b></div>`).join("")}</div>`));
	return page("transparent", panels.join("") + widgets(set, look).map((svg, n) => sticker(12 + n * 390, 768, 374, 196, `<div style="font:600 13px Helvetica;padding-bottom:6px">${WIDGET_TITLES[n]}</div><div style="zoom:.93">${svg}</div>`)).join(""));
}

interface Drawn {
	titles: readonly string[];
	/** Codes per panel. */
	rows: number;
	draw: (rng: Rng, set: Battery, variant: number, tiles: readonly string[]) => Source;
}

const html = (page: string): Source => ({ type: "html", html: page });
const blender = (samples: number, denoise: boolean): Drawn => ({
	titles: ["North board", "East board", "South board", "West board"], rows: 6,
	draw: (_rng, battery, turn) => ({ type: "blender", battery, samples, denoise, seed: 98 + turn, turn }),
});

const DRAWN: Record<Exclude<Kind, "photo">, Drawn> = {
	"noisy-render": blender(6, false),
	"clean-render": blender(192, true),
	ui: { titles: ["Gateways", "Workers", "Queues", "Replicas"], rows: 11, draw: (rng, set, variant) => html(ui(rng, set, variant === 1)) },
	terminal: { titles: ["builds", "layers", "chunks", "blobs"], rows: 14, draw: (rng, set, variant) => html(terminal(rng, set, variant)) },
	diagram: { titles: ["Ingest", "Transform", "Storage", "Delivery"], rows: 12, draw: (rng, set, variant) => html(diagram(rng, set, variant)) },
	"contact-sheet": { titles: ["Set one", "Set two", "Set three", "Set four"], rows: 6, draw: (_rng, set, _variant, tiles) => html(contactSheet(set, tiles)) },
	transparent: { titles: ["Red team", "Blue team", "Green team", "Gold team"], rows: 15, draw: (rng, set, variant) => html(transparent(rng, set, variant)) },
};

/** `tiles` gives the file URLs of finished images for the contact sheets. */
export function generatedCases(tiles: readonly string[]): Case[] {
	return KINDS.filter(kind => kind !== "photo").flatMap((kind, kindAt) => [0, 1, 2].map((variant): Case => {
		const { titles, rows, draw } = DRAWN[kind];
		const rng = random(9800 + kindAt * 100 + variant);
		const set = battery(rng, rows, titles, variant);
		const questions = ask(rng, set, kind === "noisy-render" || kind === "clean-render" ? { lines: "thin horizontal rods", hatches: "plates with thin diagonal bars", swatches: "large spheres", rings: "small thin rings" } : undefined);
		return { id: `${kind}-${variant + 1}`, kind, source: draw(rng, set, variant, tiles), questions };
	}));
}
