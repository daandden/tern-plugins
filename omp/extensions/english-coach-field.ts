import type { ExtensionContext } from "@oh-my-pi/pi-coding-agent";
import { matchesSelectCancel } from "@oh-my-pi/pi-coding-agent/config/keybindings/matchers";
import { type KeyEvent, nativeRendering, onCleanup, type PasteEvent } from "@oh-my-pi/pi-tui";
import { AskEditor } from "./ask-editor";
import { coachFrame, frameRole, hint, ROLE } from "./english-coach-panel";
import { el, holdOverlay } from "./panel-layout";

/** How the user left the fix field: with a sentence to check, asking for the answer, or back to the question. */
export type CoachFieldResult = { kind: "check"; text: string } | { kind: "answer" } | { kind: "back" };

const NOTE = "only you see this";
const MAX_ROWS = 5;

/**
 * Opens `sentence` for editing in the composer's place until the user leaves it. The composer keeps its own draft
 * meanwhile. Rejects when the field cannot open, or when `signal` closes it.
 */
export async function writeCoachFix(ctx: ExtensionContext, sentence: string, signal: AbortSignal): Promise<CoachFieldResult> {
	// The field takes Esc, not a panel above it.
	const release = holdOverlay();
	let editor: AskEditor | undefined;
	try {
		return await ctx.ui.custom<CoachFieldResult>((ui, _theme, keybindings, done) => {
			const input = editor = new AskEditor(sentence, [], () => Math.max(1, Math.min(MAX_ROWS, Math.floor(ui.size().rows / 4))), () => {});
			const check = () => {
				const { text } = input.line.peek();
				if (text.trim()) done({ kind: "check", text });
			};
			const back = () => done({ kind: "back" });
			const root = el("col", {
				role: frameRole,
				onKey: (key: KeyEvent) => {
					if (key.kind === "release") return true;
					if (matchesSelectCancel(key, keybindings)) back();
					else if (key.id === "tab") done({ kind: "answer" });
					else if (keybindings.matches(key, "tui.input.submit")) {
						if (!key.afterPaste) check();
					} else if (!keybindings.matches(key, "tui.input.newLine")) return input.key(key);
					return true;
				},
				onPaste: (paste: PasteEvent) => {
					input.paste(paste.text.replace(/\s*[\r\n]\s*/g, " "));
					return true;
				},
				children: () => coachFrame({
					title: () => "Write it the right way",
					hints: () => [hint("enter", "check", check), hint("esc", "back", back)],
					body: nativeRendering()
						? [el("col", { key: "field", role: ROLE("field"), children: input.node }), el("text", { key: "note", role: ROLE("note"), spans: [{ t: NOTE }] })]
						: [input.node],
					foot: () => el("text", { spans: [{ t: `enter check · tab show the answer · esc back · ${NOTE}`, s: "dim" }] }),
				}),
			});
			// omp sets `ownsKeys` on the view it shows, which keeps Tern from focusing the field, so each letter would wait
			// for omp. omp 19.9.0 sets it in the scope that it ends when the view closes. That is the only sign that another
			// dialog took the field's place: omp then settles nothing.
			Object.defineProperty(root, "ownsKeys", { get: () => false, set: () => onCleanup(back) });
			return root;
		}, { signal });
	} finally {
		release();
		editor?.close();
	}
}
