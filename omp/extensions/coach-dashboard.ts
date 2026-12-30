import type { ExtensionAPI, ExtensionContext, ExtensionOverlayHandle, ExtensionUiHost } from "@oh-my-pi/pi-coding-agent";
import { type KeyEvent, nativeRendering, type UiNode, signal } from "@oh-my-pi/pi-tui";
import { truncate, wrap } from "@oh-my-pi/pi-tui/text/width";
import {
	clean, COACH_ROLE, coachHead, coachPage, dayOf, exampleRows, explainWords, NO_EXAMPLES, NO_WORDS, noHabits, RESET_WARNING, SKIP, scoreWords, slipRate,
	stayLabel, twoWeeksWords, weekWords, WRONG,
} from "./coach-dashboard-view";
import { type CoachMemory, coachPercent, type CoachRuleDetail, type CoachSnapshot, openCoachMemory } from "./coach-memory";
import { type RecordedCoachRule, coachRuleLabel, unclassified } from "./coach-rules";
import { el, holdOverlay } from "./panel-layout";

type Tone = "accent" | "muted" | "success" | "warning";
interface Line {
	text: string;
	tone?: Tone;
}

export interface Home {
	kind: "home";
	snapshot: CoachSnapshot;
	selected: number;
	message?: string;
}

export interface RulePage {
	kind: "rule";
	rule: RecordedCoachRule;
	detail: CoachRuleDetail;
	/** Whether the user's language is Vietnamese, which has a line of its own. */
	vietnamese: boolean;
	/** The first example on screen, and the one that the keys act on. */
	first: number;
	selected: number;
	message?: string;
}

export type Page = Home | RulePage
	| { kind: "reset"; generation: string }
	| { kind: "unavailable" };

interface Body {
	lines: Line[];
	selectedLine?: number;
}

const unavailable: Page = { kind: "unavailable" };
/** The cells of a weekly bar in a plain terminal. */
const barCells = 20;

function homeBody({ snapshot, selected, message }: Home): Body {
	const { habit, habits } = snapshot;
	const lines: Line[] = [];
	if (message) lines.push({ text: message, tone: "success" });
	if (habit) {
		const { big, beside, notes } = scoreWords(habit);
		lines.push({ text: `Working on ${coachRuleLabel(habit.rule)}`, tone: "accent" }, { text: beside ? `${big}  ${beside}` : big });
		lines.push(...notes.map((text): Line => ({ text, tone: "muted" })));
		if (habit.score.kind === "weeks") {
			lines.push({ text: "" });
			for (const week of habit.score.weeks) {
				const { score, from } = weekWords(week);
				const percent = coachPercent(week);
				const filled = Math.round(barCells * (percent ?? 0) / 100);
				const bar = percent === undefined ? "" : `${"█".repeat(filled)}${"░".repeat(barCells - filled)}  `;
				lines.push({ text: `${from.padEnd(7)}${bar}${score}`, tone: week === habit.score.weeks.at(-1) ? "accent" : "muted" });
			}
		}
	} else {
		lines.push({ text: "No habit yet" }, { text: "The coach picks the slip that touches the most of your prompts.", tone: "muted" });
	}
	lines.push({ text: "" });
	let selectedLine: number | undefined;
	if (habits.length === 0) lines.push({ text: noHabits(snapshot), tone: "muted" });
	else lines.push({ text: "Your habits · prompts with a slip", tone: "muted" });
	for (const [index, row] of habits.entries()) {
		if (index === selected) selectedLine = lines.length;
		lines.push({ text: `${index === selected ? "› " : "  "}${coachRuleLabel(row.rule).padEnd(17)} ${slipRate(row, snapshot)}`, tone: index === selected ? "accent" : undefined });
		if (row.example) lines.push({ text: `  ${clean(row.example.before)} → ${clean(row.example.after)}`, tone: "muted" });
	}
	return { lines, selectedLine };
}

function ruleBody({ rule, detail, vietnamese, first, selected, message }: RulePage): Body {
	const { lead, steps } = explainWords(rule, vietnamese);
	const { examples } = detail;
	const lines: Line[] = [];
	if (message) lines.push({ text: message, tone: "success" });
	lines.push({ text: lead }, ...steps.map((step, index): Line => ({ text: `${index + 1}  ${step.replaceAll("**", "")}` })), { text: "" });
	lines.push({ text: examples.length > 0 ? "From your prompts" : NO_EXAMPLES, tone: "muted" });
	let selectedLine: number | undefined;
	for (const [row, { words, at }] of examples.slice(first, first + exampleRows).entries()) {
		const isSelected = first + row === selected;
		if (isSelected) selectedLine = lines.length;
		const fix = words ? `${clean(words.before) || "(nothing)"} → ${clean(words.after) || "(nothing)"}` : NO_WORDS;
		lines.push({ text: `${isSelected ? "› " : "  "}${fix}  ${dayOf(at)}`, tone: isSelected ? "accent" : undefined });
	}
	lines.push({ text: "" });
	const score = twoWeeksWords(rule, detail);
	if (score) lines.push({ text: score }, { text: "" });
	if (examples.length > 0) lines.push({ text: `x  ${WRONG}`, tone: "muted" });
	if (rule !== unclassified) lines.push({ text: `p  ${stayLabel(detail)}`, tone: "muted" });
	if (detail.habit) lines.push({ text: `s  ${SKIP}`, tone: "muted" });
	return { lines, selectedLine };
}

function body(page: Page): Body {
	switch (page.kind) {
		case "home": return homeBody(page);
		case "rule": return ruleBody(page);
		case "reset": return { lines: [
			{ text: "Delete Coach memory?", tone: "warning" }, { text: RESET_WARNING },
			{ text: "" }, { text: "Y  Delete Coach memory" }, { text: "Esc  Keep Coach memory" },
		] };
		case "unavailable": return { lines: [
			{ text: "Coach memory is unavailable.", tone: "warning" },
			{ text: "The English coach can still show corrections. Close and reopen this view to try again." },
		] };
	}
}

function visibleBody(body: Body, width: number, height: number, scroll: number, followSelection: boolean) {
	const rows: Line[] = [];
	let selected: { start: number; end: number } | undefined;
	for (const [index, line] of body.lines.entries()) {
		const start = rows.length;
		for (const text of line.text ? wrap(line.text, width) : [""]) rows.push({ text, tone: line.tone });
		if (body.selectedLine === index) selected = { start, end: rows.length };
	}
	const maxScroll = Math.max(0, rows.length - height);
	let offset = Math.min(scroll, maxScroll);
	if (followSelection && selected) {
		if (selected.start < offset) offset = selected.start;
		else if (selected.end > offset + height) offset = Math.min(selected.start, selected.end - height);
	}
	return { rows: rows.slice(offset, offset + height), offset, maxScroll };
}

function dashboard(ui: ExtensionUiHost, initial: Page, done: () => void, memory: CoachMemory | undefined, vietnamese: boolean) {
	const view = signal({ page: initial, scroll: 0, followSelection: false });
	let visible = { offset: 0, maxScroll: 0, height: 1 };
	const go = (page: Page) => view.set({ page, scroll: 0, followSelection: false });
	function home(message?: string, activeRule?: RecordedCoachRule): void {
		if (!memory) return go(unavailable);
		const snapshot = memory.snapshot();
		const selected = Math.max(0, snapshot.habits.findIndex(row => row.rule === activeRule));
		view.set({ page: { kind: "home", snapshot, selected, message }, scroll: 0, followSelection: activeRule !== undefined });
	}
	function rulePage(rule: RecordedCoachRule, message?: string, at = { first: 0, selected: 0 }): void {
		if (!memory) return;
		const detail = memory.ruleDetail(rule);
		// A fix that was marked leaves the list shorter.
		const first = Math.max(0, Math.min(at.first, detail.examples.length - exampleRows));
		const selected = Math.max(0, Math.min(at.selected, detail.examples.length - 1));
		go({ kind: "rule", rule, detail, vietnamese, first, selected, message });
	}
	/** Names the habit when it is no longer `rule`. */
	function workingOn(rule: RecordedCoachRule): string {
		const habit = memory?.currentHabit();
		return habit && habit !== rule ? ` You work on “${coachRuleLabel(habit)}” now.` : "";
	}
	function selectExample(page: RulePage, index: number): void {
		const selected = Math.max(0, Math.min(page.detail.examples.length - 1, index));
		const first = Math.min(selected, Math.max(page.first, selected - exampleRows + 1));
		view.set({ page: { ...page, first, selected }, scroll: visible.offset, followSelection: true });
	}
	function generationOf(page: Page): string | undefined {
		switch (page.kind) {
			case "home": return page.snapshot.generation;
			case "rule": return page.detail.generation;
			case "reset": return page.generation;
			case "unavailable": return undefined;
		}
	}
	function refreshGeneration(): boolean {
		const generation = generationOf(view.peek().page);
		if (memory && generation && memory.beginCheck() !== generation) {
			home("Coach memory was reset in another pane.");
			return true;
		}
		return false;
	}
	function onKey(input: KeyEvent): boolean {
		if (input.kind === "release" || input.afterPaste) return true;
		const key = input.id;
		const { page } = view.peek();
		if (key === "escape" && page.kind !== "rule") {
			done();
			return true;
		}
		if (!memory) return true;
		try {
			if (refreshGeneration()) return true;
			if (key === "pageUp" || key === "pageDown" || (page.kind !== "home" && page.kind !== "rule" && (key === "up" || key === "down"))) {
				const step = key === "up" || key === "down" ? 1 : Math.max(1, visible.height - 1);
				const scroll = visible.offset + (key === "up" || key === "pageUp" ? -step : step);
				view.set({ page, scroll: Math.max(0, Math.min(visible.maxScroll, scroll)), followSelection: false });
				return true;
			}
			switch (page.kind) {
				case "home": {
					const { habits } = page.snapshot;
					const row = habits[page.selected];
					if (key === "up" || key === "down") {
						const selected = Math.max(0, Math.min(habits.length - 1, page.selected + (key === "up" ? -1 : 1)));
						view.set({ page: { ...page, selected }, scroll: visible.offset, followSelection: true });
					} else if (key === "enter" && row) rulePage(row.rule);
					break;
				}
				case "rule": {
					const { rule, detail, selected } = page;
					const example = detail.examples[selected];
					if (key === "escape") home(undefined, rule);
					else if (key === "up" || key === "down") selectExample(page, selected + (key === "up" ? -1 : 1));
					else if (input.kind !== "press") break;
					else if (key === "p" && rule !== unclassified) {
						const staying = detail.habit?.staying === true;
						const saved = memory.setPinnedFocus(staying ? undefined : rule, detail.generation);
						rulePage(rule, !saved ? "Coach memory changed."
							: staying ? `The coach moves on by itself again.${workingOn(rule)}`
							: "You stay on this habit until you press p again or skip.", page);
					} else if (key === "s" && rule !== unclassified && detail.habit) {
						const skipped = memory.skipHabit(rule, detail.generation);
						const habit = memory.currentHabit();
						if (skipped && habit && habit !== rule) rulePage(habit, "You work on this habit now.");
						else rulePage(rule, skipped ? "No other habit had a slip in the last 14 days, so you keep this one." : "Coach memory changed.", page);
					} else if (key === "x" && example) {
						const marked = memory.markNotMistake(example.id, detail.generation);
						rulePage(rule, marked ? "Removed this fix from your counts." : "This fix is no longer in your counts.", page);
					}
					break;
				}
				case "reset":
					if (key === "y" && input.kind === "press") {
						const reset = memory.reset(page.generation);
						home(reset ? "Coach memory reset." : "Coach memory was reset in another pane.");
					}
					break;
				case "unavailable": break;
			}
		} catch {
			go(unavailable);
		}
		return true;
	}
	// A key a click stands for: a word or button sends `key:<id>`, so a click does what its key does.
	const press = (id: string) => onKey({ id, kind: "press", raw: "" } as KeyEvent);
	const onAction = (act: string): void => {
		if (act.startsWith("key:")) press(act.slice(4));
		else if (act.startsWith("rule:")) {
			const { page } = view.peek();
			if (page.kind !== "home") return;
			const selected = Number(act.slice(5));
			view.set({ page: { ...page, selected }, scroll: 0, followSelection: false });
			press("enter");
		} else if (act.startsWith("example:")) {
			const { page } = view.peek();
			if (page.kind === "rule") selectExample(page, Number(act.slice(8)));
		}
	};
	const node = nativeRendering()
		? el("overlay", {
			anchor: "center",
			size: "lg",
			modal: true,
			head: () => coachHead(view().page),
			children: el("col", { role: COACH_ROLE, onKey, onAction, children: () => coachPage(view().page) }),
		})
		: el("col", {
			role: "omp-tools.coach-dashboard",
			onKey,
			children: () => {
				const { page, scroll, followSelection } = view();
				const size = ui.size();
				const indent = size.columns >= 30 ? "  " : "";
				const width = Math.max(1, Math.min(78, size.columns - indent.length * 2));
				const height = Math.max(1, size.rows - (size.rows >= 3 ? 2 : 1));
				const { rows, offset, maxScroll } = visibleBody(body(page), width, height, scroll, followSelection);
				visible = { offset, maxScroll, height };
				const hints = page.kind === "home" ? `${page.snapshot.habits.length > 0 ? "Enter Open habit · ↑↓ Select · " : ""}Esc Close`
					: page.kind === "unavailable" ? "Esc Close"
					: page.kind === "rule" && page.detail.examples.length > 1 ? "↑↓ Sentence · Esc Back" : "Esc Back";
				const footer = page.kind === "reset" ? "Y Delete · Esc Keep"
					: size.columns < 44
						? page.kind === "home" ? "↑↓ · Enter · PgDn · Esc" : "Esc · ↑↓ · PgDn"
						: maxScroll ? `${hints} · PgUp/PgDn Scroll` : hints;
				const toNode = ({ text, tone }: Line): UiNode => el("text", {
					lines: 1, truncate: "end",
					spans: [{ t: indent + (text ? truncate(text, width) : " "), s: tone }],
				});
				return [
					size.rows >= 3 && toNode({ text: coachHead(page).map(span => span.t).join(""), tone: "accent" }),
					...rows.map(toNode),
					size.rows >= 2 && toNode({ text: footer, tone: "muted" }),
				];
			},
		});
	return { node, refresh() {
		try {
			refreshGeneration();
		} catch {
			go(unavailable);
		}
	} };
}

/**
 * Registers `/english-coach`. `fix` runs for `/english-coach fix`, and `reset` opens the page that confirms a reset.
 * `language` is the user's own, as configured.
 */
export function registerCoachDashboard(pi: ExtensionAPI, fix: (ctx: ExtensionContext) => void, language: () => string): void {
	pi.registerCommand("english-coach", {
		description: "See your habit and its score, fix the sentence on the panel with `fix`, or delete Coach memory with `reset`",
		async handler(args, ctx) {
			if (!ctx.hasUI || ctx.mode !== "tui") return;
			if (args.trim() === "fix") return fix(ctx);
			let memory: CoachMemory | undefined;
			let refresh: ReturnType<typeof setInterval> | undefined;
			let overlay: ExtensionOverlayHandle | undefined;
			let initial: Page = unavailable;
			let release: (() => void) | undefined;
			try {
				try {
					memory = openCoachMemory();
					memory.settleHabit();
					initial = args.trim() === "reset"
						? { kind: "reset", generation: memory.beginCheck() }
						: { kind: "home", snapshot: memory.snapshot(), selected: 0 };
				} catch {
				}
				// Tern shows the dashboard as a popup over the session; a plain terminal gives it the screen.
				release = holdOverlay();
				await ctx.ui.custom<void>((ui, _theme, _keys, done) => {
					const view = dashboard(ui, initial, done, memory, /^(?:vietnamese|tiếng việt)$/iu.test(language()));
					refresh = setInterval(() => {
						if (overlay?.closed) done();
						else view.refresh();
					}, 1000).unref();
					return view.node;
				}, { overlay: true, fullscreen: !nativeRendering(), onHandle: handle => { overlay = handle; } });
			} finally {
				release?.();
				if (refresh !== undefined) clearInterval(refresh);
				memory?.close();
			}
		},
	});
}
