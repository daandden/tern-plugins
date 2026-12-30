/* The form layout, navigation and state shape are adapted from oh-my-pi v19.2.1.
 * Copyright (c) 2025 Mario Zechner
 * Copyright (c) 2025-2026 Can Bölük
 * Copyright (c) 2026 Stencil Labs, Inc.
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */
import type { ImageContent } from "@oh-my-pi/pi-ai";
import type { KeybindingsManager } from "@oh-my-pi/pi-coding-agent";
import { listKeyId } from "@oh-my-pi/pi-coding-agent/config/keybindings/matchers";
import { formatVisionMarker } from "@oh-my-pi/pi-coding-agent/modes/view-model/prompt/composer-attachments";
import { choiceValue, fieldError, fieldQuestions, type FormImages, type HtmlFormData, type HtmlFormValue, type OptionNote, textValue } from "@oh-my-pi/pi-coding-agent/tools/html-form/data";
import { type ChoiceField, type FormBlock, type FormField, type FormSpan, type HtmlForm, parseHtmlForm, spansText } from "@oh-my-pi/pi-coding-agent/tools/html-form/parse";
import { batch, type KeyEvent, nativeRendering, signal, type TextEdit, UiNode, untrack } from "@oh-my-pi/pi-tui";
import { columnOf, layoutText, offsetAt, rowOf } from "@oh-my-pi/pi-tui/term/painters/editor";
import { fieldWidget } from "@oh-my-pi/pi-tui/term/widgets/editor";
import { widgetContext } from "@oh-my-pi/pi-tui/term/widgets";
import { stripControl } from "@oh-my-pi/pi-tui/text/sanitize";
import { truncate, visibleWidth } from "@oh-my-pi/pi-tui/text/width";
import { flattenLine } from "@oh-my-pi/pi-utils";
import { compactNote, type Note, notePreview } from "./ask-editor";
import { type NotePaste, noteImagePaths } from "./ask-images";

export const OTHER_ROW = -1;
export type Active = number | "submit";

/** How many options a folded question shows, here and in omp 19.9.0's painter. */
export const FOLD_PILLS = 4;
interface Pill { label: string; chosen: boolean; act: string }

/** The form in `html`, or undefined for a swipe deck, which omp shows in its own view. */
export function parseCardForm(html: string): HtmlForm | undefined {
	const form = parseHtmlForm(html);
	return form.cards.length ? undefined : form;
}

export interface FormPart { section: number; start: number; end: number }
interface Group { index: number; parts: FormPart[]; fields: number[] }

function formLayout(form: HtmlForm): { intro: FormPart[]; groups: Group[] } {
	const intro: FormPart[] = [];
	const groups: Group[] = [];
	let lead: FormPart[] = [];
	form.sections.forEach((section, index) => {
		const end = section.blocks.length;
		const blocks = section.blocks.flatMap((block, at) => block.kind === "field"
			? [{ at, through: Math.max(at + 1, block.optionsEnd ?? 0), field: block.field }] : []);
		if (!blocks.length) {
			(groups.length ? lead : intro).push({ section: index, start: 0, end });
			return;
		}
		const cuts = section.fieldset ? [] : blocks.flatMap(({ at, through, field }, nth) => {
			if (!reachable(field)) return [];
			return [through <= (blocks[nth + 1]?.at ?? end) ? through : at + 1];
		});
		if (!cuts.length) cuts.push(end);
		else cuts[cuts.length - 1] = end;
		let start = 0;
		for (const cut of cuts) {
			const fields = blocks.flatMap(block => block.at >= start && block.at < cut ? [form.fields.indexOf(block.field)] : []);
			groups.push({ index: groups.length, parts: [...lead, { section: index, start, end: cut }], fields });
			lead = [];
			start = cut;
		}
	});
	groups.at(-1)?.parts.push(...lead);
	return { intro, groups };
}

export function isFoldCaption(blocks: readonly FormBlock[], at: number, focused: FormField | undefined, question: (field: FormField) => string | undefined): boolean {
	const block = blocks[at];
	const next = blocks[at + 1];
	return block?.kind === "text" && next?.kind === "field" && next.field !== focused
		&& question(next.field) === flattenLine(spansText(block.spans));
}

/**
 * The question each field answers. omp takes the text right before a field, which in a fieldset of one
 * question is often context (`<legend>Which one?</legend><p>Background.</p>`), so there the legend is the
 * question, unless only the text asks one.
 */
export function formQuestions(form: HtmlForm): Map<FormField, string> {
	const questions = fieldQuestions(form);
	for (const { title, blocks } of form.sections) {
		const legend = flattenLine(spansText(title));
		const [field, ...others] = blocks.flatMap(block => block.kind === "field" ? [block.field] : []);
		if (!legend || !field || others.length || field.label.length) continue;
		if (legend.endsWith("?") || !questions.get(field)?.endsWith("?")) questions.set(field, legend);
	}
	return questions;
}

export function isDropdown(field: FormField): boolean {
	return field.kind === "choice" && field.select && !field.multi;
}

function reachable(field: FormField): boolean {
	return field.kind === "text" || field.other || field.options.some(option => !option.disabled);
}

function printable(key: KeyEvent): string | undefined {
	return /(?:^|\+)(?:ctrl|alt|super)\+/.test(key.id) ? undefined : key.text;
}

interface Line { text: string; cursor: number }
interface FieldAnswer {
	checked: ReadonlySet<number>;
	other: string;
	otherChosen: boolean;
	text: Line;
	notes: ReadonlyMap<number, string>;
	noteImages: ReadonlyMap<number, readonly ImageContent[]>;
	/** Pictures pasted into the field's typed answer, a text field's text or a choice's Other (`[Image #N]` there is `images[N-1]`). */
	images: readonly ImageContent[];
}

interface FormCallbacks {
	onSubmit(data: HtmlFormData, notes: OptionNote[], images: FormImages): void;
	onTimeout(data: HtmlFormData, notes: OptionNote[], images: FormImages): void;
	onCancel(): void;
	onPasteClipboard(images: boolean): Promise<NotePaste | undefined>;
	onPasteImagePaths(paths: readonly string[]): Promise<NotePaste>;
	onPasteError(message: string): void;
}

function recommendedOptions(field: FormField): ReadonlySet<number> {
	if (field.kind !== "choice") return new Set();
	const checked = field.options.flatMap((option, i) => option.checked ? [i] : []);
	return new Set(field.multi ? checked : checked.slice(-1));
}

/** An option's label as the card shows it. A Recommended option has a tag, so the agent's own "(recommended)" goes. */
export function optionLabel(option: ChoiceField["options"][number], recommended: boolean): readonly FormSpan[] {
	return recommended ? option.label.map(span => ({ ...span, text: span.text.replace(/\s*\(recommended\)/i, "") })) : option.label;
}

function initialAnswer(field: FormField): FieldAnswer {
	return {
		checked: field.kind === "choice" && field.select ? recommendedOptions(field) : new Set(),
		other: "", otherChosen: false,
		text: { text: field.kind === "text" ? field.value : "", cursor: 0 }, notes: new Map(), noteImages: new Map(), images: [],
	};
}

export abstract class AskForm {
	readonly fields;
	readonly layout;
	readonly questions;
	readonly sole;
	readonly answers;
	readonly active = signal<Active>("submit");
	readonly row = signal(0);
	readonly dropdown = signal<number | undefined>(undefined);
	readonly hidden = signal(false);
	/** Rows the classic card is scrolled past where the highlight anchors it: positive up, negative down. */
	readonly scroll = signal(0);
	/**
	 * The classic card as omp's painter last drew it, for the field and row it drew: rows of the open group
	 * above and below the anchored card, and how far it can scroll with the highlight still on it.
	 * Undefined before the first paint and in Tern, where arrow keys never scroll.
	 */
	painted: { active: Active; row: number; above: number; below: number; upReveal: number; downReveal: number } | undefined;
	/** Set by a key that scrolled the card or stopped at the top of the form: the scroll stays. */
	#keepScroll = false;
	/** Classic textarea width from the host's last paint. Before paint, arrows follow hard lines. */
	wrapWidth: number | undefined;
	/** Cells the classic painter has for a folded question's options. Undefined in Tern, which fits them all in its row. */
	foldWidth: number | undefined;
	readonly focused = signal(true);
	readonly #editors = new Map<number, UiNode>();
	readonly #history = new Map<number, Line[]>();
	#paste: Promise<void> | undefined;
	#queuedSubmit = false;
	#closed = false;

	constructor(readonly form: HtmlForm, private readonly callbacks: FormCallbacks, protected readonly keys: KeybindingsManager) {
		this.fields = form.fields;
		this.questions = formQuestions(form);
		this.layout = formLayout(form);
		this.answers = signal<readonly FieldAnswer[]>(form.fields.map(initialAnswer));
		const first = this.#fieldFrom(-1, 1);
		this.sole = first !== undefined && this.#fieldFrom(first, 1) === undefined;
		if (first !== undefined) this.#enter(first);
	}

	field(index: number): FormField { return this.fields[index]!; }
	answer(index: number): FieldAnswer { return this.answers()[index]!; }
	question(index: number): string { return this.questions.get(this.field(index)) ?? this.field(index).name; }
	recommended(index: number): ReadonlySet<number> {
		const field = this.field(index);
		return field.kind === "choice" && field.select ? new Set() : recommendedOptions(field);
	}

	value(index: number): HtmlFormValue | undefined {
		const field = this.field(index);
		const answer = this.answer(index);
		return field.kind === "text" ? textValue(field, this.freeText(index).text)
			: choiceValue(field, answer.checked, answer.otherChosen ? this.freeText(index).text : undefined);
	}

	/** The field's typed answer (a text field's text, a choice's Other), its picture markers renumbered to the pictures they keep. */
	freeText(index: number): Note {
		const answer = this.answer(index);
		const text = this.field(index).kind === "text" ? answer.text.text : answer.other;
		return answer.images.length ? compactNote(text, answer.images) : { text, images: [] };
	}

	/** Pictures of the typed answers that are sent, by control name. */
	images(): FormImages {
		const sent = new Map<string, readonly ImageContent[]>();
		this.fields.forEach((field, index) => {
			if (!field.name || (field.kind === "choice" && !this.answer(index).otherChosen)) return;
			const { images } = this.freeText(index);
			if (images.length) sent.set(field.name, images);
		});
		return sent;
	}

	answered(index: number): boolean {
		const value = this.value(index);
		return value !== undefined && value !== "" && (!Array.isArray(value) || value.length > 0) && fieldError(this.field(index), value) === undefined;
	}

	error(index: number): string | undefined {
		const field = this.field(index);
		if (!reachable(field)) return;
		const value = this.value(index);
		const active = this.active();
		if ((value === undefined || (Array.isArray(value) ? value.length === 0 : String(value).trim() === ""))
			&& active !== "submit" && active <= index) return;
		return fieldError(field, value);
	}

	errorCount(): number { return this.fields.filter((_, index) => this.error(index) !== undefined).length; }

	progress(): string | undefined {
		const named = this.fields.flatMap((field, index) => field.name && reachable(field) ? [index] : []);
		return named.length > 1 ? `${named.filter(i => this.answered(i)).length} of ${named.length} answered` : undefined;
	}

	foldChoice(index: number) {
		const field = this.field(index);
		const answer = this.answer(index);
		if (field.kind !== "choice") return { pills: [], note: undefined };
		const recommended = this.recommended(index);
		const pills: Pill[] = field.options.flatMap((option, at) => option.disabled && !answer.checked.has(at) ? []
			: [{ label: flattenLine(spansText(optionLabel(option, recommended.has(at)))) || option.value, chosen: answer.checked.has(at), act: `pick:${index}:${at}` }]);
		if (answer.otherChosen) {
			const other = { label: `Other: ${notePreview(answer.other)}`, chosen: true, act: `open:${index}` };
			if (this.#fitsLast(pills, other)) pills.push(other);
			else pills.unshift(other);
		}
		const note = [...answer.checked].map(option => answer.notes.get(option)?.trim()).find(Boolean);
		return { pills, note: note === undefined ? undefined : notePreview(note) };
	}

	/** Whether a folded question still shows `other` after `options`. The classic painter cuts each label at 20 cells, then the row. */
	#fitsLast(options: readonly Pill[], other: Pill): boolean {
		let room = FOLD_PILLS - 1 - options.filter(pill => pill.chosen).length;
		if (room < 0) return false;
		if (this.foldWidth === undefined) return true;
		const shown = options.filter(pill => pill.chosen || room-- > 0);
		// A chip is padded by one cell on each side, a chosen one has `✓ ` too, and one cell separates chips.
		const width = [...shown, other].reduce((sum, { label, chosen }) =>
			sum + visibleWidth(truncate(label, 20, "…").replace(/\s+…$/, "…")) + (chosen ? 5 : 3), -1);
		return width <= this.foldWidth;
	}

	rows(index: number): number[] {
		const field = this.field(index);
		if (field.kind !== "choice") return [];
		const rows = field.options.flatMap((option, i) => option.disabled ? [] : [i]);
		if (field.other && !isDropdown(field)) rows.push(OTHER_ROW);
		return rows;
	}

	reachable(index: number): boolean { return reachable(this.field(index)); }

	#fieldFrom(from: number, delta: 1 | -1): number | undefined {
		for (let i = from + delta; i >= 0 && i < this.fields.length; i += delta) if (reachable(this.field(i))) return i;
	}

	#enter(index: number, at: "answer" | "first" | "last" = "answer"): void {
		const rows = this.rows(index);
		const answer = this.answer(index);
		const field = this.field(index);
		const selected = rows.find(option => answer.checked.has(option));
		const other = field.kind === "choice" && answer.other && (field.multi || !answer.checked.size);
		const recommendedSet = this.recommended(index);
		const recommended = rows.find(option => recommendedSet.has(option));
		const row = isDropdown(field) ? (selected ?? rows[0])
			: at === "first" ? rows[0] : at === "last" ? rows.at(-1) : selected ?? (other ? OTHER_ROW : recommended ?? rows[0]);
		batch(() => {
			this.active.set(index);
			this.row.set(row ?? 0);
			this.dropdown.set(undefined);
		});
	}

	open(index: number): void {
		const field = this.fields[index];
		if (field && reachable(field)) this.#enter(index);
	}

	next(): void {
		const active = this.active.peek();
		if (active === "submit") return;
		const target = this.#fieldFrom(active, 1);
		if (target === undefined) this.active.set("submit");
		else this.#enter(target);
	}

	previous(): void {
		const active = this.active.peek();
		const target = this.#fieldFrom(active === "submit" ? this.fields.length : active, -1);
		if (target !== undefined) this.#enter(target);
		else if (active !== "submit") this.#enter(active);
	}

	jumpQuestion(delta: 1 | -1): void {
		const { groups } = this.layout;
		const active = this.active.peek();
		const group = (active === "submit" ? groups.length : groups.findIndex(g => g.fields.includes(active))) + delta;
		if (group === groups.length) this.active.set("submit");
		const field = groups[group]?.fields.find(index => reachable(this.field(index)));
		if (field !== undefined) this.#enter(field);
	}

	#advance(): void { if (this.sole) this.submit(); else this.next(); }

	/** Move through the field's rows, scroll through the gap, then enter the neighbouring field's nearest row. */
	#move(delta: 1 | -1): void {
		const active = this.active.peek();
		if (active !== "submit") {
			if (!isDropdown(this.field(active))) {
				const rows = this.rows(active);
				const next = rows[rows.indexOf(this.row.peek()) + delta];
				if (next !== undefined) {
					this.row.set(next);
					return;
				}
			}
			// Read the gap before (Up) or after (Down) this field first. Keys ahead of the frame scroll, and the painter clamps.
			const here = this.#paintedHere();
			const scroll = this.scroll.peek();
			if (delta < 0) {
				const more = this.painted !== undefined && (!here || scroll < here.above);
				if (more) this.scroll.set(scroll + 1);
				const group = this.layout.groups.find(g => g.fields.includes(active));
				// At the top of the form the scroll stays.
				this.#keepScroll = more || (group?.fields.find(i => this.reachable(i)) === active && this.#fieldFrom(active, -1) === undefined);
				if (this.#keepScroll) return;
			} else if (this.painted !== undefined && (!here || scroll > -here.below)) {
				this.scroll.set(scroll - 1);
				this.#keepScroll = true;
				return;
			}
		}
		const target = this.#fieldFrom(active === "submit" ? this.fields.length : active, delta);
		if (target !== undefined) this.#enter(target, delta < 0 ? "last" : "first");
		else if (active !== "submit" && delta > 0) this.active.set("submit");
	}

	/** {@link painted} when it is of the open field and row; keys since the last frame may have moved on. */
	#paintedHere(): AskForm["painted"] {
		const painted = this.painted;
		return painted?.active === this.active.peek() && painted.row === this.row.peek() ? painted : undefined;
	}

	#update(index: number, change: (answer: FieldAnswer) => FieldAnswer): void {
		const answers = [...this.answers.peek()];
		answers[index] = change(answers[index]!);
		this.answers.set(answers);
	}

	pick(index: number, option: number): void {
		const field = this.fields[index];
		if (field?.kind !== "choice" || field.options[option]?.disabled !== false) return;
		this.#update(index, answer => {
			if (!field.multi) return { ...answer, otherChosen: false, checked: new Set([option]) };
			const checked = new Set(answer.checked);
			if (!checked.delete(option)) checked.add(option);
			return { ...answer, checked };
		});
	}

	toggle(index: number, option: number): void {
		const field = this.fields[index];
		if (field?.kind === "choice" && !field.multi && !field.select && this.answer(index).checked.has(option)) {
			this.#update(index, answer => ({ ...answer, checked: new Set() }));
		} else this.pick(index, option);
	}

	protected setOther(index: number, note: Note): void {
		const field = this.field(index);
		if (field.kind !== "choice") return;
		this.#update(index, answer => note.text.trim()
			? { ...answer, other: note.text, images: note.images, otherChosen: true, checked: field.multi ? answer.checked : new Set() }
			: { ...answer, other: "", images: [], otherChosen: false });
	}

	data(): HtmlFormData { return this.#data(index => this.value(index)); }

	#data(value: (index: number) => HtmlFormValue | undefined): HtmlFormData {
		const data: HtmlFormData = Object.create(null);
		for (const [name, given] of this.form.hidden) data[name] = given;
		this.fields.forEach((field, i) => {
			if (!field.name) return;
			const answer = value(i);
			if (answer !== undefined) data[field.name] = answer;
		});
		return data;
	}

	#timedOutValue(index: number): HtmlFormValue | undefined {
		const field = this.field(index);
		const answer = this.answer(index);
		const recommended = this.recommended(index);
		if (field.kind !== "choice" || answer.checked.size || answer.otherChosen || !recommended.size) return this.value(index);
		return choiceValue(field, recommended, undefined);
	}

	notes(): OptionNote[] {
		return this.fields.flatMap((field, index) => {
			if (field.kind !== "choice") return [];
			const answer = this.answer(index);
			return field.options.flatMap((option, i) => {
				const text = answer.notes.get(i);
				if (!text || !answer.checked.has(i)) return [];
				const images = answer.noteImages.get(i);
				return [{ name: field.name, question: this.question(index), option: spansText(option.label), value: option.value, text, images: images && [...images] }];
			});
		});
	}

	submit(): void {
		if (this.#closed) return;
		if (this.#paste) this.#queuedSubmit = true;
		else this.callbacks.onSubmit(this.data(), this.notes(), this.images());
	}
	cancel(): void { if (!this.#closed) this.callbacks.onCancel(); }
	timeout(): void { if (!this.#closed) this.callbacks.onTimeout(this.#data(index => this.#timedOutValue(index)), this.notes(), this.images()); }

	protected disposeForm(): void {
		this.#closed = true;
		for (const editor of this.#editors.values()) editor.dispose();
		this.#editors.clear();
	}

	vim({ field: index }: { field: number }) {
		const field = this.#editors.get(index);
		return field && { selection: () => field.fieldSelection?.range(this.answer(index).text.cursor) ?? null };
	}

	otherField(): number | undefined {
		const index = this.active();
		return index === "submit" || this.hidden() || this.field(index).kind === "text" || this.row() !== OTHER_ROW ? undefined : index;
	}

	#openBox(): number | undefined {
		const index = this.active();
		return index === "submit" || this.hidden() || this.field(index).kind !== "text" ? undefined : index;
	}

	#currentBox(): number | undefined {
		return untrack(() => this.#openBox());
	}

	#takesImages(box: number): boolean {
		const field = this.field(box);
		return field.kind === "text" && field.type !== "password";
	}

	imagesTaken(): boolean {
		const box = this.#openBox();
		return box !== undefined && this.#takesImages(box);
	}

	/** Put `images` at the caret of `box` as numbered markers. */
	#attach(box: number, images: readonly ImageContent[]): void {
		if (!images.length) return;
		batch(() => {
			const answer = this.answers.peek()[box]!;
			const { text, cursor } = answer.text;
			const markers = images.map((_, i) => formatVisionMarker("image", answer.images.length + i + 1)).join(" ");
			this.#update(box, held => ({ ...held, images: [...held.images, ...images] }));
			this.#applyEdit(box, { from: cursor, to: cursor, text: markers, len: text.length, cursor: cursor + markers.length }, false);
		});
	}

	/** A picture omp pasted (Tern's enhanced paste, an HTML paste): into the open box when it takes pictures. */
	attachImage(image: ImageContent): void {
		const box = this.#currentBox();
		if (!this.#closed && box !== undefined && this.#takesImages(box)) this.#attach(box, [image]);
	}

	/** Replace the open box's text (a history pick). */
	setBoxText(text: string): void {
		const box = this.#currentBox();
		if (this.#closed || box === undefined) return;
		const before = this.answers.peek()[box]!.text.text;
		this.#applyEdit(box, { from: 0, to: before.length, text, len: before.length, cursor: text.length }, false);
	}

	/** Type `text` at the open box's caret as it is, never read as picture paths: how omp hands back a path the box could not attach. */
	insertBoxText(text: string): void {
		const box = this.#currentBox();
		if (!this.#closed && box !== undefined) this.#sendToBox(box, text);
	}

	edit(box: number, edit: TextEdit, masked = false): void {
		if (this.#currentBox() === box) this.#applyEdit(box, edit, masked);
	}

	#applyEdit(box: number, edit: TextEdit, masked: boolean): void {
		const before = this.answer(box).text;
		const chars = masked ? [...before.text] : undefined;
		if ((chars?.length ?? before.text.length) !== edit.len || edit.from < 0 || edit.to < edit.from || edit.to > edit.len) return;
		const start = chars ? chars.slice(0, edit.from).join("").length : edit.from;
		const end = chars ? chars.slice(0, edit.to).join("").length : edit.to;
		const field = this.field(box);
		const multiline = field.kind === "text" && field.multiline;
		const normalized = stripControl(edit.text.replace(/\r\n?/g, "\n"));
		const inserted = multiline ? normalized : normalized.replace(/\n/g, " ");
		const text = before.text.slice(0, start) + inserted + before.text.slice(end);
		const cursor = masked ? start + inserted.length : Math.max(0, Math.min(edit.cursor + inserted.length - edit.text.length, text.length));
		if (text !== before.text) {
			let history = this.#history.get(box);
			if (!history) this.#history.set(box, history = []);
			if (history.length === 100) history.shift();
			history.push(before);
		}
		this.#setBox(box, { text, cursor });
	}

	#setBox(box: number, line: Line): void {
		this.#update(box, answer => ({ ...answer, text: line }));
	}

	#sendToBox(box: number, input: KeyEvent | string): boolean {
		let node = this.#editors.get(box);
		if (!node) {
			const field = this.field(box);
			node = new UiNode(field.kind === "text" && field.multiline ? "editor" : "input", {
				text: () => this.answer(box).text.text,
				cursor: () => this.answer(box).text.cursor,
				onEdit: (edit: TextEdit) => this.#applyEdit(box, edit, false),
				onUndo: () => {
					const before = this.#history.get(box)?.pop();
					if (before) this.#setBox(box, before);
				},
			});
			this.#editors.set(box, node);
		}
		const cx = widgetContext([node], { focus() {}, pageRows: 4 });
		return (typeof input === "string" ? fieldWidget.paste?.(node, { text: input }, cx) : fieldWidget.key?.(node, input, cx)) ?? false;
	}

	paste(text: string): void {
		const box = this.#currentBox();
		if (box === undefined) return;
		if (this.#takesImages(box)) {
			// An empty paste is the terminal's cue for an image-only clipboard; a paste of picture paths attaches them.
			if (text === "") return this.#queuePaste(box, () => this.callbacks.onPasteClipboard(true));
			const paths = noteImagePaths(text);
			if (paths) return this.#queuePaste(box, () => this.callbacks.onPasteImagePaths(paths));
		}
		this.#sendToBox(box, text);
	}

	#pasteClipboard(): void {
		const box = this.#currentBox();
		if (box !== undefined) this.#queuePaste(box, () => this.callbacks.onPasteClipboard(this.#takesImages(box)));
	}

	/** Paste what `read` loads into `box`, after the pastes before it. A submit pressed meanwhile waits, and is dropped when nothing lands. */
	#queuePaste(box: number, read: () => Promise<NotePaste | undefined>): void {
		const pending = (this.#paste ?? Promise.resolve()).then(read).then(pasted => {
			if (this.#closed || !pasted || (pasted.kind === "text" && !pasted.text)) {
				this.#queuedSubmit = false;
				return;
			}
			if (pasted.kind === "text") this.#sendToBox(box, pasted.text);
			else this.#attach(box, pasted.images);
		}, cause => {
			this.#queuedSubmit = false;
			if (!this.#closed) this.callbacks.onPasteError(cause instanceof Error ? cause.message : String(cause));
		}).then(() => {
			if (this.#paste !== pending) return;
			this.#paste = undefined;
			if (this.#queuedSubmit) {
				this.#queuedSubmit = false;
				this.submit();
			}
		});
		this.#paste = pending;
	}

	protected abstract onNote(option?: number): void;
	protected abstract onOther(key?: KeyEvent): void;

	/** Return false for keys the form does not bind so omp can run its global shortcuts. */
	key(key: KeyEvent): boolean {
		// A key release neither scrolls nor drops the scroll.
		if (key.kind === "release") return this.#key(key);
		const id = listKeyId(key, this.keys);
		const here = this.#paintedHere();
		const scroll = this.scroll.peek();
		// The scroll actually on screen: a resize may have shrunk what fits.
		const shown = here ? Math.max(-here.below, Math.min(scroll, here.above)) : scroll;
		// Scroll back until the highlight shows, then move it.
		if (id === "down" && shown > Math.max(0, here?.upReveal ?? 0)) {
			this.scroll.set(shown - 1);
			return true;
		}
		if (id === "up" && shown < -Math.max(0, here?.downReveal ?? 0)) {
			this.scroll.set(shown + 1);
			return true;
		}
		this.#keepScroll = false;
		const handled = this.#key(key);
		if (!this.#keepScroll) this.scroll.set(0);
		return handled;
	}

	#key(key: KeyEvent): boolean {
		const id = listKeyId(key, this.keys);
		const active = this.active.peek();
		if (this.keys.matches(key, "app.ask.hide")) {
			if (!nativeRendering()) {
				this.hidden.set(!this.hidden.peek());
				this.dropdown.set(undefined);
			}
			return true;
		}
		if (this.hidden.peek()) {
			if (!this.keys.matches(key, "tui.select.confirm")) return false;
			this.hidden.set(false);
			return true;
		}
		if (this.keys.matches(key, "app.clipboard.pasteImage")) {
			this.#pasteClipboard();
			return true;
		}
		if (active !== "submit" && this.dropdown.peek() !== undefined) {
			return this.#dropdownKey(active, key, id);
		}
		if (id === "pageUp" || id === "pageDown") this.jumpQuestion(id === "pageDown" ? 1 : -1);
		else if (id === "shift+tab") this.previous();
		else if (active === "submit") {
			if (id === "left") this.jumpQuestion(-1);
			else if (id === "up") this.#move(-1);
			else if (this.keys.matches(key, "tui.select.confirm")) this.submit();
			else return false;
		} else if (id === "tab") this.next();
		else {
			const field = this.field(active);
			if (field.kind === "text") return this.#textKey(active, field.multiline, key, id);
			return isDropdown(field) ? this.#selectKey(active, key, id) : this.#choiceKey(active, field, key, id);
		}
		return true;
	}

	#textKey(index: number, multiline: boolean, key: KeyEvent, id: string): boolean {
		if (id === "up" || id === "down") {
			const delta = id === "up" ? -1 : 1;
			if (multiline) {
				const { text, cursor } = this.answer(index).text;
				const rows = layoutText(text, this.wrapWidth ?? Number.MAX_SAFE_INTEGER);
				const row = rowOf(rows, cursor);
				const target = row + delta;
				if (target >= 0 && target < rows.length) {
					this.#setBox(index, { text, cursor: offsetAt(text, rows, target, columnOf(text, rows[row]!, cursor)) });
					return true;
				}
			}
			this.#move(delta);
			return true;
		}
		if (!this.keys.matches(key, "tui.input.submit")) return this.#sendToBox(index, key);
		this.#advance();
		return true;
	}

	#choiceKey(index: number, field: ChoiceField, key: KeyEvent, id: string): boolean {
		const row = this.row.peek();
		const confirm = this.keys.matches(key, "tui.select.confirm");
		if (id === "up" || id === "down") this.#move(id === "up" ? -1 : 1);
		else if (id === "left" || id === "right") this.jumpQuestion(id === "left" ? -1 : 1);
		else if (row === OTHER_ROW) {
			if (confirm && this.answer(index).other) {
				this.setOther(index, this.freeText(index));
				this.#advance();
			} else if (confirm || id === "space") this.onOther();
			else if (printable(key)) this.onOther(key);
			else return false;
		} else if (id === "space") this.toggle(index, row);
		else if (confirm) {
			if (!field.multi || this.answer(index).checked.size === 0) this.pick(index, row);
			this.#advance();
		} else if (this.keys.matches(key, "app.ask.note")) this.onNote();
		else return false;
		return true;
	}

	#selectKey(index: number, key: KeyEvent, id: string): boolean {
		if (!printable(key) && this.keys.matches(key, "app.ask.note")) {
			this.onNote();
			return true;
		}
		const rows = this.rows(index);
		if (id === "up" || id === "down") this.#move(id === "up" ? -1 : 1);
		else if (id === "left" || id === "right") {
			const at = rows.indexOf(this.row.peek());
			const option = rows[Math.max(0, Math.min(rows.length - 1, at + (id === "left" ? -1 : 1)))];
			if (option !== undefined) {
				this.row.set(option);
				this.pick(index, option);
			}
		} else if (id === "space") this.dropdown.set(this.row.peek());
		else if (id === "enter") this.#advance();
		else return this.#search(index, key, false);
		return true;
	}

	#dropdownKey(index: number, key: KeyEvent, id: string): boolean {
		const rows = this.rows(index);
		const open = this.dropdown.peek();
		if (open === undefined) return false;
		const at = rows.indexOf(open);
		if (!printable(key) && this.keys.matches(key, "app.ask.note")) this.onNote();
		else if (id === "escape") this.dropdown.set(undefined);
		else if (id === "up" || id === "down") this.dropdown.set(rows[Math.max(0, Math.min(rows.length - 1, at + (id === "up" ? -1 : 1)))]);
		else if (id === "pageUp" || id === "pageDown" || id === "home" || id === "end") {
			this.dropdown.set(id === "pageUp" || id === "home" ? rows[0] : rows.at(-1));
		} else if (id === "enter") {
			batch(() => {
				this.dropdown.set(undefined);
				this.row.set(open);
				this.pick(index, open);
			});
		} else return this.#search(index, key, true);
		return true;
	}

	#search(index: number, key: KeyEvent, open: boolean): boolean {
		const field = this.field(index);
		const query = printable(key)?.toLocaleLowerCase();
		if (!query || query.length !== 1 || field.kind !== "choice") return false;
		const rows = this.rows(index);
		const from = rows.indexOf((open ? this.dropdown.peek() : this.row.peek()) ?? 0);
		for (let i = 1; i <= rows.length; i++) {
			const option = rows[(from + i) % rows.length]!;
			if (!flattenLine(spansText(field.options[option]!.label)).toLocaleLowerCase().startsWith(query)) continue;
			if (open) this.dropdown.set(option);
			else {
				this.row.set(option);
				this.pick(index, option);
			}
			break;
		}
		return true;
	}

	action(act: string): void {
		const open = /^open:(\d+)$/.exec(act);
		if (open) return this.open(Number(open[1]));
		const pick = /^pick:(\d+):(\d+)$/.exec(act);
		if (pick) return this.toggle(Number(pick[1]), Number(pick[2]));
		if (act === "submit") return this.submit();
		if (act === "cancel") return this.cancel();
		if (act === "note") this.onNote();
	}

	select(index: number, item: string, activate: boolean): void {
		const field = this.fields[index];
		if (field?.kind !== "choice") return;
		const option = /^o(\d+)$/.exec(item);
		const row = option ? Number(option[1]) : OTHER_ROW;
		if (row === OTHER_ROW ? item !== "other" || !field.other : field.options[row]?.disabled !== false) return;
		batch(() => {
			if (this.active.peek() !== index) this.open(index);
			this.dropdown.set(undefined);
			this.row.set(row);
			if (row === OTHER_ROW) this.onOther();
			else if (isDropdown(field)) this.pick(index, row);
			// A Tern click sends select, then activate: toggling on both would clear and pick again.
			else if (!activate) this.toggle(index, row);
		});
	}
}