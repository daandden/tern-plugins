import { type ExtensionContext, type ExtensionUIDialogOptions, logger } from "@oh-my-pi/pi-coding-agent";
import type { HtmlForm } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import type { CardOutcome } from "./ask-card";
import { parseCardForm } from "./ask-form";
import { yieldAskPending } from "./panel-layout";

type FormDialog = NonNullable<ExtensionContext["ui"]["formDialog"]>;
type FormResult = Awaited<ReturnType<FormDialog>>;
type OpenForm = (native: () => Promise<FormResult>, ...args: Parameters<FormDialog>) => Promise<FormResult>;

interface Takeover {
	open?: OpenForm;
}
const TAKEOVER = Symbol.for("omp-tools.ask-form-takeover");

/** The object that holds the shared `formDialog`. omp 19.9.0 gives each extension its own view, with the host as its prototype. */
function formDialogOwner(ui: object): { owner: object; original: FormDialog } | undefined {
	for (let owner: object | null = ui; owner; owner = Object.getPrototypeOf(owner)) {
		const original: unknown = Object.getOwnPropertyDescriptor(owner, "formDialog")?.value;
		if (typeof original === "function") return { owner, original: original as FormDialog };
	}
}

function installTakeover(ui: object): Takeover | undefined {
	const found = formDialogOwner(ui);
	if (!found) return;
	const { owner, original } = found;
	// The mark, not the current function, says whether omp-tools wrapped it: another plugin can wrap ours.
	const existing = Object.getOwnPropertyDescriptor(owner, TAKEOVER)?.value as Takeover | undefined;
	if (existing) return existing;
	const takeover: Takeover = {};
	const wrapped: FormDialog = function (this: unknown, ...args) {
		const native = () => original.apply(this, args);
		return takeover.open ? takeover.open(native, ...args) : native();
	};
	if (!Reflect.set(owner, "formDialog", wrapped)) return;
	Object.defineProperty(owner, TAKEOVER, { configurable: true, value: takeover });
	return takeover;
}

/** The card's outcome in omp's result shape, which has no place for the General note: it goes as one more Note. */
export function formResult(outcome: CardOutcome): FormResult {
	if (outcome.kind === "cancelled") return undefined;
	const { data, notes, images, generalNote } = outcome;
	return {
		data,
		notes: generalNote ? [...notes, {
			name: "",
			question: "the whole form",
			option: "General note",
			text: generalNote.text,
			...(generalNote.images.length ? { images: [...generalNote.images] } : {}),
		}] : notes,
		images,
		...(outcome.kind === "expired" ? { timedOut: true } : {}),
	};
}

/** Whether the options are those omp 19.9.0 passes with a form it made itself (`handleYieldToAskStop`). Another plugin can open a form while omp checks a reply. */
function automaticOptions(dialog: ExtensionUIDialogOptions | undefined): boolean {
	return dialog?.acceptImages === true && dialog.timeout === undefined && dialog.onAbandon === undefined;
}

/** omp calls the host's shared `formDialog` for the forms it makes from the end of a reply (`features.yieldToAsk`), so that function is wrapped. */
export function takeOverAutomaticForms(
	ctx: ExtensionContext,
	cardRegistered: () => boolean,
	formWaits: () => boolean,
	showCard: (form: HtmlForm, dialog: ExtensionUIDialogOptions | undefined) => Promise<CardOutcome>,
): () => void {
	const takeover = installTakeover(ctx.ui);
	if (!takeover) return () => {};
	const open: OpenForm = async (native, html, dialog) => {
		if (!yieldAskPending(ctx) || !automaticOptions(dialog) || !cardRegistered()) return native();
		// The agent already gave its own form for the end of this reply.
		if (formWaits()) return undefined;
		try {
			const form = parseCardForm(html);
			if (form) return formResult(await showCard(form, dialog));
		} catch (error) {
			if (dialog?.signal?.aborted) return undefined;
			logger.warn("Ask card: could not open omp's automatic form", { error: String(error) });
		}
		return native();
	};
	takeover.open = open;
	return () => {
		if (takeover.open === open) takeover.open = undefined;
	};
}
