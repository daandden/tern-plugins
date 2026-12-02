import { InteractiveMode } from "@oh-my-pi/pi-coding-agent/modes/interactive-mode";
import type { InteractiveModeContext } from "@oh-my-pi/pi-coding-agent/modes/types";

export type PromptPasteTarget = NonNullable<InteractiveModeContext["promptPasteTarget"]>;

interface PasteTargets {
	/** What omp's own dialogs assign, per interactive mode. */
	readonly host: WeakMap<object, PromptPasteTarget | undefined>;
	note: PromptPasteTarget | undefined;
}

const TARGETS = Symbol.for("omp-tools.ask-note-paste-target");

/**
 * omp routes an image paste (Tern's enhanced paste, the clipboard image key, an HTML paste with
 * pictures) only to the composer or to `promptPasteTarget`, which extensions cannot set. The
 * accessor serves a Note editor's target whenever omp's own dialogs hold none, so their
 * assignments and releases keep working.
 */
function pasteTargets(): PasteTargets {
	const shared = globalThis as { [TARGETS]?: PasteTargets };
	const existing = shared[TARGETS];
	if (existing) return existing;
	const state: PasteTargets = { host: new WeakMap(), note: undefined };
	Object.defineProperty(InteractiveMode.prototype, "promptPasteTarget", {
		configurable: true,
		get(this: object) {
			return state.host.get(this) ?? state.note;
		},
		set(this: object, target: PromptPasteTarget | undefined) {
			state.host.set(this, target);
		},
	});
	shared[TARGETS] = state;
	return state;
}

/** Make `target` omp's image paste destination while focus is inside `target.node`, until the returned function runs. */
export function holdNotePasteTarget(target: PromptPasteTarget): () => void {
	const state = pasteTargets();
	state.note = target;
	return () => {
		if (state.note === target) state.note = undefined;
	};
}
