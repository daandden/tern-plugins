import type { ImageContent } from "@oh-my-pi/pi-ai";
import type { ExtensionContext, KeybindingsManager } from "@oh-my-pi/pi-coding-agent";
import { matchesSelectCancel } from "@oh-my-pi/pi-coding-agent/config/keybindings/matchers";
import { shiftImageMarkers } from "@oh-my-pi/pi-coding-agent/modes/view-model/prompt/composer-attachments";
import type { FormImages, HtmlFormData, OptionNote } from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import { type HtmlForm, spansText } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { isClipboardTerminalLocal, readTextFromClipboard } from "@oh-my-pi/pi-coding-agent/utils/clipboard";
import { batch, type KeyEvent, signal, type UiNode } from "@oh-my-pi/pi-tui";
import { flattenLine } from "@oh-my-pi/pi-utils";
import { AskEditor, type Note } from "./ask-editor";
import { AskForm, isDropdown } from "./ask-form";
import { clipboardNotePaste, loadNoteImages, noteImagePaths } from "./ask-images";
import type { PromptPasteTarget } from "./ask-paste";
import { askBtw, cancelBtw, handleAskBtwKey, parseBtwQuestion } from "./btw";

export const GENERAL_NOTE_KEY = "shift+n";
/** Opens the General note while a field takes typed text, where Shift+N types `N`. */
export const TYPING_GENERAL_NOTE_KEY = "alt+u";
export const SIDE_QUESTION_KEY = "alt+/";

type NoteTarget = { kind: "option"; field: number; option: number } | { kind: "other"; field: number } | { kind: "general" };
type NoteEdit = { target: NoteTarget; label: string; editor: AskEditor };
/** The Other row's paste target, and the text area opened from the row since. */
type OtherPaste = { field: number; editor: AskEditor | undefined; target: PromptPasteTarget };

export type CardOutcome =
	| { kind: "cancelled" }
	| { kind: "submitted" | "expired"; data: HtmlFormData; notes: OptionNote[]; images: FormImages; generalNote?: Note };

interface AskCardOptions {
	ctx: ExtensionContext;
	keybindings: KeybindingsManager;
	terminalRows: () => number;
	timeout: number | undefined;
	/** omp made the form from the end of a reply (`features.yieldToAsk`); the agent did not write it. */
	automatic: boolean;
	done(outcome: CardOutcome): void;
}

export class AskCard extends AskForm {
	readonly generalNote = signal<Note | undefined>(undefined);
	readonly editNote = signal<NoteEdit | undefined>(undefined);
	readonly sideQuestion = signal<AskEditor | undefined>(undefined);
	readonly remaining = signal<number | undefined>(undefined);
	readonly editorRows: () => number;
	readonly automatic: boolean;
	#deadline = 0;
	#timer: ReturnType<typeof setInterval> | undefined;
	#closed = false;
	#otherPaste: OtherPaste | undefined;

	constructor(form: HtmlForm, private readonly options: AskCardOptions) {
		super(form, {
			onSubmit: (data, notes, images) => this.#finish({ kind: "submitted", data, notes, images, generalNote: this.generalNote.peek() }),
			onTimeout: (data, notes, images) => this.#finish({ kind: "expired", data, notes, images, generalNote: this.generalNote.peek() }),
			onCancel: () => this.#finish({ kind: "cancelled" }),
			onPasteClipboard: async images => {
				if (images) return clipboardNotePaste(options.ctx.cwd);
				const text = isClipboardTerminalLocal() ? await readTextFromClipboard() : undefined;
				return text ? { kind: "text", text } : undefined;
			},
			onPasteImagePaths: paths => loadNoteImages(paths, options.ctx.cwd),
			onPasteError: message => options.ctx.ui.notify(message, "warning"),
		}, options.keybindings);
		this.automatic = options.automatic;
		this.editorRows = () => Math.max(1, Math.min(5, Math.floor(options.terminalRows() * 0.7) - 4));
		this.activity();
		if (options.timeout !== undefined) {
			this.#timer = setInterval(() => {
				const remaining = Math.max(0, this.#deadline - Date.now());
				if (remaining === 0) this.timeout();
				else this.remaining.set(remaining);
			}, Math.min(250, Math.max(1, options.timeout)));
			this.#timer.unref();
		}
	}

	activity = (): void => {
		if (this.#closed || this.options.timeout === undefined) return;
		this.#deadline = Date.now() + this.options.timeout;
		this.remaining.set(this.options.timeout);
	};

	dispose(): void {
		if (this.#closed) return;
		this.#closed = true;
		clearInterval(this.#timer);
		this.disposeForm();
		this.sideQuestion.peek()?.close();
		this.editNote.peek()?.editor.close();
	}

	#finish(outcome: CardOutcome): void {
		if (this.#closed) return;
		this.dispose();
		this.options.done(outcome);
	}

	protected override onNote(): void {
		const active = this.active.peek();
		if (active === "submit" || this.editNote.peek()) return;
		const option = this.dropdown.peek() ?? this.row.peek();
		const field = this.field(active);
		if (field.kind !== "choice" || field.options[option]?.disabled !== false) return;
		const answer = this.answer(active);
		this.#openNote(
			{ kind: "option", field: active, option },
			`Note for ${flattenLine(spansText(field.options[option].label)) || field.options[option].value}`,
			{ text: answer.notes.get(option) ?? "", images: answer.noteImages.get(option) ?? [] },
		);
	}

	protected override onOther(key?: KeyEvent): void {
		const editor = this.#openOther();
		if (key) editor?.key(key);
	}

	#openOther(): AskEditor | undefined {
		const field = this.otherField();
		return field === undefined ? undefined : this.#openNote({ kind: "other", field }, "Other answer", this.freeText(field));
	}

	#openNote(target: NoteTarget, label: string, saved?: Note): AskEditor {
		this.hidden.set(false);
		const editor = new AskEditor(saved?.text ?? "", saved?.images ?? [], this.editorRows, this.activity);
		this.editNote.set({ target, label, editor });
		return editor;
	}

	#saveNote(edit: NoteEdit, then?: () => void): void {
		edit.editor.save(note => {
			batch(() => {
				const { target } = edit;
				if (target.kind === "general") this.generalNote.set(note.text.trim() ? note : undefined);
				else if (target.kind === "other") this.setOther(target.field, note);
				else {
					const answers = [...this.answers.peek()];
					const answer = answers[target.field]!;
					const notes = new Map(answer.notes);
					const noteImages = new Map(answer.noteImages);
					if (note.text.trim()) notes.set(target.option, note.text);
					else notes.delete(target.option);
					if (note.images.length) noteImages.set(target.option, note.images);
					else noteImages.delete(target.option);
					answers[target.field] = { ...answer, notes, noteImages };
					this.answers.set(answers);
				}
				this.#keepNote(edit);
			});
			then?.();
		});
	}

	/** A click on the form while a Note is open saves the Note first, so the typed text is kept. */
	#withNoteSaved(then: () => void): void {
		const edit = this.editNote.peek();
		if (edit) this.#saveNote(edit, then);
		else then();
	}

	#keepNote(edit: NoteEdit): void {
		this.editNote.set(undefined);
		edit.editor.close();
	}

	override timeout(): void {
		const edit = this.editNote.peek();
		if (edit?.target.kind === "other") {
			const saved = this.answer(edit.target.field);
			const note = edit.editor.value();
			const otherChanged = note.text !== saved.other || note.images.some((image, i) => image !== saved.images[i]);
			if (otherChanged) this.setOther(edit.target.field, note);
		}
		super.timeout();
	}

	#openSideQuestion(): void {
		this.hidden.set(false);
		this.sideQuestion.set(new AskEditor("", [], this.editorRows, this.activity));
	}

	#closeSideQuestion(editor: AskEditor): void {
		this.sideQuestion.set(undefined);
		editor.close();
	}

	#sendSideQuestion(editor: AskEditor): void {
		editor.save(({ text, images: pictures }) => {
			const question = parseBtwQuestion(text) ?? text.trim();
			if (!question) {
				this.options.ctx.ui.notify("Type your Side question first", "warning");
				return;
			}
			const { context, images } = this.#draftContext(pictures);
			if (askBtw(this.options.ctx, question, context, images)) this.#closeSideQuestion(editor);
			else this.options.ctx.ui.notify("Side questions are unavailable in this session", "warning");
		});
	}

	/** The unsent answers and Notes as context for a Side question, whose own `pictures` keep the first image numbers. */
	#draftContext(pictures: readonly ImageContent[]): { context: string; images: ImageContent[] } {
		const edit = this.editNote.peek();
		const images: ImageContent[] = [...pictures];
		const mapped = (note: Note | undefined): string | undefined => {
			if (!note?.text.trim()) return undefined;
			const text = shiftImageMarkers(note.text, images.length, note.images.length);
			images.push(...note.images);
			return text;
		};
		const fields = this.fields.map((field, index) => {
			if (!field.name || (field.kind === "text" && field.type === "password")) return undefined;
			const name = field.name;
			const question = this.question(index);
			if (field.kind === "text") {
				const value = this.value(index);
				return { kind: "text", name, question, answer: typeof value === "string" ? mapped({ text: value, images: this.freeText(index).images }) ?? value : value };
			}
			const answer = this.answer(index);
			const options = field.options.flatMap((option, i) => {
				const text = answer.notes.get(i);
				const note = mapped(edit?.target.kind === "option" && edit.target.field === index && edit.target.option === i
					? edit.editor.value()
					: text === undefined ? undefined : { text, images: answer.noteImages.get(i) ?? [] });
				const picked = answer.checked.has(i);
				return picked || note ? [{ option: spansText(option.label), value: option.value, picked, note }] : [];
			});
			const other = mapped(edit?.target.kind === "other" && edit.target.field === index ? edit.editor.value() : this.freeText(index));
			return { kind: "choice", name, question, options, other, otherPicked: answer.otherChosen };
		}).filter(field => field !== undefined);
		const generalNote = mapped(edit?.target.kind === "general" ? edit.editor.value() : this.generalNote.peek());
		return { context: JSON.stringify({ fields, generalNote }), images };
	}

	/** Whether the focused control takes typed text, so `?` types rather than opening the Side question. */
	typingInForm(): boolean {
		const active = this.active();
		if (active === "submit") return false;
		const field = this.field(active);
		return field.kind === "text" || isDropdown(field) || this.otherField() !== undefined;
	}

	enterOpensOther(): boolean {
		const index = this.otherField();
		return index !== undefined && !this.answer(index).other;
	}

	/**
	 * Whether the first text field in the card is the one being typed in, so Tern can draw its letters before omp
	 * answers. Not a password: Tern would draw what was typed, not its mask.
	 */
	typesInFirstField(): boolean {
		const active = this.active.peek();
		const field = active === "submit" ? undefined : this.field(active);
		if (this.sideQuestion.peek() || this.editNote.peek()) return field?.kind !== "text";
		return field?.kind === "text" && field.type !== "password";
	}

	override key(key: KeyEvent): boolean {
		if (key.kind === "release" || this.#closed) return true;
		this.activity();
		if (key.id === "ctrl+escape") return cancelBtw(this.options.ctx);
		if (handleAskBtwKey(this.options.ctx, key.id)) return true;
		const keys = this.options.keybindings;
		const newline = keys.matches(key, "tui.input.newLine")
			|| (key.id === "enter" && key.raw === "\n" && keys.matchesId("ctrl+j", "tui.input.newLine"));
		const side = this.sideQuestion.peek();
		const edit = this.editNote.peek();
		if (!side && (key.id === SIDE_QUESTION_KEY || (key.id === "?" && !edit && !this.typingInForm()))) {
			this.#openSideQuestion();
			return true;
		}
		const editor = side ?? edit?.editor;
		if (editor) {
			if (matchesSelectCancel(key, keys)) {
				if (side) this.#closeSideQuestion(side);
				else if (edit) this.#keepNote(edit);
			} else if (newline) editor.key(key);
			else if (keys.matches(key, "tui.input.submit")) {
				if (key.afterPaste) return true;
				if (side) this.#sendSideQuestion(side);
				else if (edit) this.#saveNote(edit);
			} else if (keys.matches(key, "app.clipboard.pasteImage")) this.#pasteClipboard(editor);
			else return editor.key(key);
			return true;
		}
		if (key.id === TYPING_GENERAL_NOTE_KEY || (key.id === GENERAL_NOTE_KEY && !this.typingInForm())) {
			this.#openNote({ kind: "general" }, "General note", this.generalNote.peek());
		} else if (key.afterPaste && (keys.matches(key, "tui.input.submit") || keys.matches(key, "tui.select.confirm"))) return true;
		else if (matchesSelectCancel(key, keys) && this.dropdown.peek() === undefined) this.cancel();
		else {
			const other = keys.matches(key, "app.clipboard.pasteImage") ? this.#openOther() : undefined;
			if (!other) return super.key(key);
			this.#pasteClipboard(other);
		}
		return true;
	}

	#pasteClipboard(editor: AskEditor): void {
		editor.queuePaste(() => clipboardNotePaste(this.options.ctx.cwd), this.#pasteError);
	}

	#pasteImage(editor: AskEditor, image: ImageContent): void {
		this.activity();
		editor.queuePaste(() => Promise.resolve({ kind: "images", images: [image] }), this.#pasteError);
	}

	/** Where omp's image paste goes while focus is inside `node`, the card's view. */
	pasteTarget(node: UiNode): PromptPasteTarget | undefined {
		const side = this.sideQuestion();
		if (side) return this.#editorPasteTarget(side, node);
		const edit = this.editNote();
		if (edit) return edit.target.kind === "other"
			? this.#otherPasteTarget(edit.target.field, edit.editor, node) : this.#editorPasteTarget(edit.editor, node);
		const field = this.otherField();
		if (field !== undefined) return this.#otherPasteTarget(field, undefined, node);
		return this.imagesTaken() ? this.#boxPasteTarget(node) : undefined;
	}

	#editorPasteTarget(editor: AskEditor, node: UiNode): PromptPasteTarget {
		return {
			node,
			attachImage: image => this.#pasteImage(editor, image),
			setText: text => editor.setText(text),
			insertText: text => editor.paste(text),
		};
	}

	/**
	 * One target from the highlighted Other row until the text area opened from it closes: omp 19.9.0 drops the rest of
	 * a paste, later pictures and text, once this object changes.
	 */
	#otherPasteTarget(field: number, editor: AskEditor | undefined, node: UiNode): PromptPasteTarget {
		const held = this.#otherPaste;
		if (held?.field === field && (!held.editor || held.editor === editor)) {
			held.editor = editor;
			return held.target;
		}
		const target = this.#createOtherPasteTarget(node);
		this.#otherPaste = { field, editor, target };
		return target;
	}

	#createOtherPasteTarget(node: UiNode): PromptPasteTarget {
		const editor = (): AskEditor | undefined => {
			const edit = this.editNote.peek();
			if (edit) return edit.target.kind === "other" ? edit.editor : undefined;
			return this.#openOther();
		};
		return {
			node,
			attachImage: image => {
				const open = editor();
				if (open) this.#pasteImage(open, image);
			},
			setText: text => editor()?.setText(text),
			insertText: text => editor()?.paste(text),
		};
	}

	#boxPasteTarget(node: UiNode): PromptPasteTarget {
		return {
			node,
			attachImage: image => {
				this.activity();
				this.attachImage(image);
			},
			setText: text => this.setBoxText(text),
			insertText: text => this.insertBoxText(text),
		};
	}

	override edit(box: number, edit: Parameters<AskForm["edit"]>[1], masked = false): void {
		if (this.#closed || this.editNote.peek() || this.sideQuestion.peek()) return;
		this.activity();
		super.edit(box, edit, masked);
	}

	#pasteError = (message: string): void => this.options.ctx.ui.notify(message, "warning");

	override paste(text: string): void {
		if (this.#closed) return;
		const editor = this.sideQuestion.peek() ?? this.editNote.peek()?.editor ?? this.#openOther();
		if (!editor) return super.paste(text);
		if (text === "") return this.#pasteClipboard(editor);
		const paths = noteImagePaths(text);
		if (paths) editor.queuePaste(() => loadNoteImages(paths, this.options.ctx.cwd), this.#pasteError);
		else editor.paste(text);
	}

	override action(act: string): void {
		if (this.#closed) return;
		this.activity();
		// A folded question and its options.
		if (/^(?:open|pick):/.test(act)) return this.#withNoteSaved(() => super.action(act));
		const side = this.sideQuestion.peek();
		if (side) {
			if (act === "cancel") this.#closeSideQuestion(side);
			else if (act === "ask-btw") this.#sendSideQuestion(side);
			return;
		}
		const edit = this.editNote.peek();
		if (edit) {
			if (act === "cancel") this.#keepNote(edit);
			else if (act === "save-note") this.#saveNote(edit);
			return;
		}
		if (act === "general-note") this.#openNote({ kind: "general" }, "General note", this.generalNote.peek());
		else if (act === "side-question") this.#openSideQuestion();
		else super.action(act);
	}

	override select(field: number, item: string, activate: boolean): void {
		if (this.#closed) return;
		this.activity();
		const target = this.editNote.peek()?.target;
		if (target) {
			// A Tern click sends select, then activate; the select saves the Note.
			if (activate) return;
			// On the row being written, a click must not clear its pick or reopen its text area.
			if (target.kind === "other" && target.field === field && item === "other") return;
			if (target.kind === "option" && target.field === field && item === `o${target.option}` && this.answer(field).checked.has(target.option)) return;
		}
		this.#withNoteSaved(() => super.select(field, item, activate));
	}
}