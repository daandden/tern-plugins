import { installNativeStylesheet } from "@oh-my-pi/pi-tui/native/stylesheets";
import { PANEL_BODY_ROLE } from "./panel-layout";

/** The role of the `/btw` panel, which stacks omp's own aside rails. */
export const SIDE_PANEL_ROLE = "omp-tools.btw";
/** The role of the English coach panel, which draws one aside rail. */
export const COACH_PANEL_ROLE = "omp-tools.english-coach";
// Tern has no teal token, so a dark theme gives its own cyan, and a light one the darker teal of Tern's tab colors.
export const COACH_TEAL = "light-dark(var(--data-4), var(--ansi6))";
/** The terminal's own Font weight setting, which Tern gives the grid only. */
export const COACH_WEIGHT = "var(--tv-weight, 400)";

// The dock stacks the two panels with no gap between them.
const PANEL_STACK_CSS = `
[data-role='${SIDE_PANEL_ROLE}'] ~ [data-role='${COACH_PANEL_ROLE}'],
[data-role='${COACH_PANEL_ROLE}'] ~ [data-role='${SIDE_PANEL_ROLE}'] {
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
	installNativeStylesheet(name, `${PANEL_STACK_CSS}${MARKDOWN_LIST_MARKER_GUTTER_CSS}${css}`);
}
