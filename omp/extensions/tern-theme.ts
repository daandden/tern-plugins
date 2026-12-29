import type { UiNode } from "@oh-my-pi/pi-tui";
import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";
import { replaceTabs } from "@oh-my-pi/pi-tui/text/width";
import { el, PANEL_BODY_ROLE } from "./panel-layout";

const NOTE_HEADING_CSS = `
.sf-col[data-role='omp.btw.note']:has([data-role^='omp-tools.']) > .sf-row[data-role='omp.btw.note.head'] > .sf-text[data-role='omp.btw.note.question'] {
	min-width: 0;
	flex: 1;
	font-family: var(--sans);
}
`;

/** The role of the `/btw` panel, which stacks omp's own aside rails. */
export const SIDE_PANEL_ROLE = "omp-tools.btw";

// The dock stacks the /btw panel and the coach note with no gap between them. The sheet is on every surface from the first frame, so the rule names only omp-tools' own panels, not omp's transcript notes.
const NOTE_STACK_CSS = `
[data-role='${SIDE_PANEL_ROLE}'] ~ .sf-col[data-role='omp.btw.note']:has([data-role^='omp-tools.']),
.sf-col[data-role='omp.btw.note']:has([data-role^='omp-tools.']) ~ [data-role='${SIDE_PANEL_ROLE}'] {
	margin-top: 10px;
}
`;

const MARKDOWN_LIST_MARKER_GUTTER_CSS = `
.sf-list[data-role='${PANEL_BODY_ROLE}'] > .sf-list-scroll {
	margin-left: calc(-2 * var(--sf-cw));
	padding-left: calc(2 * var(--sf-cw));
}
`;

/** Register a panel's Tern sheet. omp 19.4.5 and later send it to each surface they open; a plain terminal gets none. */
export function installSheet(name: string, css = ""): void {
	installNativeStylesheet(name, `${NOTE_HEADING_CSS}${NOTE_STACK_CSS}${MARKDOWN_LIST_MARKER_GUTTER_CSS}${css}`);
}

/** The coach note's head: tag, one-line title, then the tool icons. */
export function ternNoteHeading(tag: string, title: string, actions?: UiNode[]): UiNode {
	return el("row", {
		key: "head",
		role: "omp.btw.note.head",
		align: "center",
		gap: "sm",
		children: [
			el("text", { role: "omp.btw.note.tag", spans: [{ s: "accent", t: tag }] }),
			el("text", {
				role: "omp.btw.note.question",
				spans: [{ t: replaceTabs(title).replace(/\s+/g, " ").trim() }],
				lines: 1,
				truncate: "end",
			}),
			actions?.length ? el("row", { role: "omp.btw.note.tools", align: "center", gap: "xs", children: actions }) : undefined,
		],
	});
}
