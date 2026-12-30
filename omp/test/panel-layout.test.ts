import { beforeAll, expect, test } from "bun:test";
import { type ExtensionUiHost, initTheme, Settings } from "@oh-my-pi/pi-coding-agent";
import { createRoot, setNativeRenderingForTest, type UiNode } from "@oh-my-pi/pi-tui";
import "@oh-my-pi/pi-tui/term/widgets";
import { nativeStylesheets } from "@oh-my-pi/pi-tui/native/stylesheets";
import { paintNode, staticEnvironment } from "@oh-my-pi/pi-tui/term/paint";
import { currentTheme } from "@oh-my-pi/pi-tui/theme/runtime";
import { btwPanel } from "../extensions/btw-panel";
import { type CoachPanelState, englishCoachPanel } from "../extensions/english-coach-panel";
import { el, type PanelBodyView, scrollBox } from "../extensions/panel-layout";
import { newTurn } from "../extensions/side-question-view";
import { allNodes, nodeTree } from "./support";

/** `node` as a plain terminal paints it at `width` cells, without colour. */
function painted(node: () => UiNode, width = 60): string[] {
	let rows: readonly string[] = [];
	createRoot(dispose => {
		rows = paintNode(staticEnvironment(currentTheme()), node(), width).rows;
		dispose();
	});
	return rows.map(row => Bun.stripANSI(row).trimEnd());
}

const items = (...names: string[]) =>
	el("col", { children: names.map(name => el("col", { children: [1, 2, 3, 4].map(line => el("text", { text: `${name}${line}` })) })) });
const body = (view: PanelBodyView, lines = 5) => scrollBox(items("a", "b"), () => lines, "body", () => view);

test("a plain terminal shows a capped body's start, end, or last item, and counts the hidden lines", () => {
	expect(painted(() => body("start"))).toEqual(["a1", "a2", "a3", "a4", "… 4 more lines"]);
	expect(painted(() => body("end"))).toEqual(["… 4 earlier lines", "b1", "b2", "b3", "b4"]);
	expect(painted(() => body("end", 3))).toEqual(["… 6 earlier lines", "b3", "b4"]);
	expect(painted(() => body("lastItem", 3))).toEqual(["… 4 earlier lines", "b1", "… 3 more lines"]);
});

const correction = (text: string): CoachPanelState => ({
	kind: "correction",
	correction: { lines: [[{ kind: "ins", text }]], fixes: [{ original: "work", corrected: "works", reason: "chủ ngữ số ít" }] },
	record: { kind: "unrecorded" },
});

test("in a plain terminal the coach puts its tag, each reason and the close key on their own lines behind a rail", () => {
	expect(painted(() => englishCoachPanel(ui, () => correction("it works"), () => {}))).toEqual([
		"▎ coach 1 small fix",
		"▎ it works",
		"▎ work → works  chủ ngữ số ít",
		"▎ esc close",
	]);
});

test("in a plain terminal a question keeps its countdown beside the close key, and marks its slips in the rail's cyan", () => {
	const question: CoachPanelState = {
		kind: "question",
		seconds: () => 10,
		opener: "alt+w",
		question: {
			sentence: "please adds dashboard",
			parts: [{ kind: "text", text: "please " }, { kind: "mark", text: "adds" }, { kind: "text", text: " " }, { kind: "gap", words: 1 }, { kind: "text", text: " dashboard" }],
			hint: "Bạn chọn từ nào?",
		},
	};
	const panel = () => englishCoachPanel(ui, () => question, () => {});
	expect(painted(panel)).toEqual([
		"▎ coach Your turn · 2 places to fix",
		"▎ please adds ___ dashboard",
		"▎ Bạn chọn từ nào?",
		"▎ alt+w fix it · esc close · the answer shows in 10 s",
	]);
	createRoot(dispose => {
		const theme = currentTheme();
		const { rows } = paintNode(staticEnvironment(theme), panel(), 60);
		expect(rows[1]).toContain(theme.palette(6, "___"));
		dispose();
	});
});

test("in a plain terminal a long correction is capped above the close key", () => {
	const rows = painted(() => englishCoachPanel(ui, () => correction("word ".repeat(400).trim()), () => {}));
	expect(rows).toHaveLength(18);
	expect(rows.at(-2)).toMatch(/^▎ … \d+ more lines$/);
	expect(rows.at(-1)).toBe("▎ esc close");
});

beforeAll(async () => {
	await Settings.init({ inMemory: true });
	initTheme();
});

const ui: ExtensionUiHost = { requestRender() {}, size: () => ({ rows: 40, columns: 100 }), suspend: run => run() };
const answeredTurn = () => {
	const turn = newTurn("What changed?");
	turn.parts.push({ type: "text", text: "The retry." });
	return turn;
};
const panels = () => [
	btwPanel(ui, () => ({ turns: [answeredTurn()], toolsOpen: false, revision: 0 })),
	englishCoachPanel(ui, () => correction("works"), () => {}),
];

test("in Tern, both panels register a list marker gutter for their scroll body", () => {
	setNativeRenderingForTest(true);
	try {
		for (const panel of panels()) {
			expect(allNodes(nodeTree(panel)).some(node => node.k === "list" && node.p.role === "omp-tools.panel-body")).toBe(true);
		}
	} finally {
		setNativeRenderingForTest(false);
	}
	for (const name of ["omp-tools-btw", "omp-tools-english-coach"]) {
		expect(nativeStylesheets().get(name)).toContain(".sf-list[data-role='omp-tools.panel-body'] > .sf-list-scroll");
	}
});
