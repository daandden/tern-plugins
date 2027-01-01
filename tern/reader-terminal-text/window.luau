-- Tern's Reader chat style gives omp's text its own sizes and line heights (prose 14px/1.65,
-- composer 14px/22px, advisor notes 13.5px/1.55, tool prose 12.5px/1.55, chrome 11 to 13px). These
-- rules put that text on the terminal's font size and row height instead (--sf-fs and --sf-lh,
-- which follow font_size and adjust_cell_height), so the chat reads like a terminal. Single-line
-- chrome (tool titles and meta, folded work rows, card heads, the advisor label, chips, status,
-- composer facts) keeps Reader's weights. Message text gets the terminal's Font weight (--tv-weight),
-- which Reader's `font` shorthands reset to 400. `:root` makes each rule outrank Reader's own.
tern.css("reader-terminal-text", [[
/* The terminal's size and row height, taken here before the composer redefines --sf-lh. */
:root .sf-chat-reader {
	--term-fs: var(--sf-fs, 13px);
	--term-lh: var(--sf-lh, 17px);
}

:root .sf-chat-reader .sf-card[data-role='omp.user'] .sf-md .md,
:root .sf-chat-reader [data-role^='omp.assistant'] > .sf-md,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h1,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h2,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h3,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h4,
:root .sf-chat-reader [data-role='omp.advisor.note'],
:root .sf-chat-reader .sf-row[data-role^='omp.notice.'],
:root .sf-chat-reader .sf-section[data-role^='omp.notice.'] > :is(.sf-section-head, .sf-section-body),
:root .sf-chat-reader .sf-tool-body > .sf-md,
:root .sf-chat-reader .sf-md[data-role='omp.ask.question'],
:root .sf-chat-reader .sf-col[data-role^='omp.editor'] .sf-editor:not(.code) {
	font-size: var(--term-fs);
}

/* Message text at the terminal's Font weight. Reader's `font` shorthands set 400, so the text stays
   thinner than the grid. Strong text and headings take the next heavier weight (`bolder`: 700 from
   400, 900 from 600 or 700), close to the grid's bold, 300 heavier: Tern's engine does not apply
   `min(900, calc(...))` in font-weight. `:root:root:root` outranks Reader's annotated heading rule. */
:root .sf-chat-reader .sf-card[data-role='omp.user'] .sf-md .md,
:root .sf-chat-reader [data-role^='omp.assistant'] > .sf-md,
:root .sf-chat-reader .sf-md .md :not(pre) > code,
:root .sf-chat-reader .sf-md .md .code pre,
:root .sf-chat-reader .sf-md .md .mfig-body .mmd-fallback,
:root .sf-chat-reader .sf-md .md .mfig-src,
:root .sf-chat-reader .sf-section[data-role^='omp.thinking'] > .sf-section-body,
:root .sf-chat-reader .sf-row[data-role='omp.recap'],
:root .sf-chat-reader [data-role='omp.advisor.note'],
:root .sf-chat-reader .sf-row[data-role^='omp.notice.'],
:root .sf-chat-reader .sf-section[data-role^='omp.notice.'] > .sf-section-body,
:root .sf-chat-reader .sf-tool-body > .sf-md,
:root .sf-chat-reader .sf-md[data-role='omp.ask.question'],
:root .sf-chat-reader .sf-col[data-role^='omp.editor'] .sf-editor {
	font-weight: var(--tv-weight, 400);
}

:root:root:root .sf-chat-reader .sf-md .md :is(strong, b, h1, h2, h3, h4) {
	font-weight: bolder;
}

:root .sf-chat-reader .sf-card[data-role='omp.user'] .sf-md .md,
:root .sf-chat-reader [data-role^='omp.assistant'] > .sf-md,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h1,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h2,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h3,
:root .sf-chat-reader.sf-h-annotated [data-role^='omp.assistant'] > .sf-md .md h4,
:root .sf-chat-reader .sf-md .md .code pre,
:root .sf-chat-reader .sf-md .md .mfig-body .mmd-fallback,
:root .sf-chat-reader .sf-md .md .mfig-src,
:root .sf-chat-reader .sf-section[data-role^='omp.thinking'] > .sf-section-body,
:root .sf-chat-reader .sf-row[data-role='omp.recap'],
:root .sf-chat-reader [data-role='omp.advisor.note'],
:root .sf-chat-reader .sf-row[data-role^='omp.notice.'],
:root .sf-chat-reader .sf-section[data-role^='omp.notice.'] > :is(.sf-section-head, .sf-section-body),
:root .sf-chat-reader .sf-tool-body > .sf-md,
:root .sf-chat-reader .sf-md[data-role='omp.ask.question'] {
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader .sf-row[data-role='omp.advisor.head'],
:root:root .sf-chat-reader [data-role='omp.advisor.source'],
:root:root .sf-chat-reader :is(.sf-tool-title, .sf-tool-target, .sf-tool-meta, .sf-tool-time),
:root:root .sf-chat-reader :is(.sf-work-label, .sf-work-text, .sf-work-cmd),
:root:root .sf-chat-reader .sf-tool > .sf-tool-more,
:root:root .sf-chat-reader .sf-card-head :is(.sf-head, .sf-card-meta),
:root:root .sf-chat-reader .sf-chip,
:root:root .sf-chat-reader .sf-row:is([data-role='omp.working'], [data-role='omp.hint.retry']),
:root:root .sf-chat-reader [data-role='omp.working'] :is(.sf-shimmer, [data-role='omp.working.label']),
:root:root .sf-chat-reader .sf-status[data-role='omp.status'],
:root:root .sf-chat-reader .sf-status[data-role='omp.status'] .sf-seg-t,
:root:root .sf-chat-reader .sf-seg[data-role='omp.composer.fact'],
:root:root .sf-chat-reader .sf-seg[data-role='omp.composer.fact'] .sf-seg-t {
	font-size: var(--term-fs);
	line-height: var(--term-lh);
}

:root .sf-chat-reader .sf-col[data-role^='omp.editor'] .sf-editor,
:root .sf-chat-reader .sf-col[data-role^='omp.editor'] .sf-editor.code {
	--sf-lh: var(--term-lh);
	line-height: var(--term-lh);
}

:root .sf-chat-reader .sf-col[data-role^='omp.editor'] .sf-editor:not(.code) {
	letter-spacing: normal;
}

/* Keep the native ask controls and theme. Match open questions to the folded text
   column, which starts 30px in (8px padding, 14px mark, 8px gap). */
:root:root .sf-chat-reader [data-role='omp.ask.card'] [data-role='omp.ask.open'] {
	padding-left: 30px;
	gap: 6px;
	margin-top: 2px;
	margin-bottom: 2px;
	padding-top: 8px;
	padding-bottom: 8px;
}

:root:root .sf-chat-reader [data-role='omp.ask.card'] [data-role='omp.ask.fold'] {
	padding-top: 4px;
	padding-bottom: 4px;
}

:root:root .sf-chat-reader [data-role='omp.ask.card'] [data-role='omp.ask.fold.well'] {
	height: auto;
	padding-top: 4px;
	padding-bottom: 4px;
}

/* Tern uses these same values to position the choice marks and the focus bar. The repeated roles outrank
   Reader's taller rows for a question docked over the composer. */
:root:root .sf-chat-reader [data-role='omp.ask.card'][data-role='omp.ask.card'] .sf-list[data-role='omp.ask.options'][data-role='omp.ask.options'] {
	--ask-row-y: 4px;
	--ask-line: var(--term-lh);
}

:root:root .sf-chat-reader [data-role='omp.ask.card'][data-role='omp.ask.card'] .sf-list[data-role='omp.ask.options'][data-role='omp.ask.options'] .sf-item {
	min-height: 26px;
}

:root:root .sf-chat-reader [data-role='omp.ask.card'] > [data-role='omp.actions'] {
	padding-top: 6px;
	padding-bottom: 6px;
}

:root:root .sf-chat-reader [data-role='omp.ask.card'] :is(
	.sf-text, .sf-item-label, .sf-item-detail, .sf-button, .sf-btn-label, .sf-input, .sf-editor, .sf-ed-text
) {
	font-size: var(--term-fs);
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader [data-role='omp.ask.card'] :is(
	.sf-item-label, .sf-input, .sf-editor, .sf-ed-text, [data-role='omp.ask.text'], [data-role='omp.ask.fold.answer']
) {
	font-weight: var(--tv-weight, 400);
}

/* The form editors use --sf-lh for their text lines and caret. */
:root:root .sf-chat-reader [data-role='omp.ask.card'] :is(.sf-input, .sf-editor) {
	--sf-lh: var(--term-lh);
}

/* Markdown on the terminal grid. Every line is one row, one blank row separates blocks, and boxes
   (code, callouts, raw HTML, the user bubble) take half a row of padding on each side, so they
   span whole rows. `:root:root` outranks Reader's longest selectors. */
:root:root .sf-chat-reader [data-role^='omp.assistant'],
:root:root .sf-chat-reader .sf-md {
	gap: var(--term-lh);
}

/* A link reference definition leaves an empty chunk, which would add a second blank row. */
:root:root .sf-chat-reader .sf-md > .md:empty {
	display: none;
}

:root:root .sf-chat-reader .sf-md .md :is(p, ul, ol, blockquote, .callout, .code, .mfig, .tbl, .md-html, .math-display) {
	margin: 0 0 var(--term-lh);
}

:root:root .sf-chat-reader .sf-md .md :is(h1, h2, h3, h4) {
	margin: var(--term-lh) 0 0;
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader:not(.sf-h-annotated) .sf-md .md h1 {
	line-height: calc(2 * var(--term-lh));
}

:root:root .sf-chat-reader .sf-md .md > :first-child {
	margin-top: 0;
}

:root:root .sf-chat-reader .sf-md .md > :last-child,
:root:root .sf-chat-reader .sf-md .md :is(blockquote, .co-body) > :last-child,
:root:root .sf-chat-reader .sf-md .md li:last-child > .li-t > :last-child {
	margin-bottom: 0;
}

/* A rule is a one-row block, the line in the middle of the row. */
:root:root .sf-chat-reader .sf-md .md hr {
	height: var(--term-lh);
	margin: 0 0 var(--term-lh);
	border: 0;
	background: linear-gradient(var(--omp-mdHr, var(--l2)), var(--omp-mdHr, var(--l2))) center / 100% 1px no-repeat;
}

:root:root .sf-chat-reader .sf-md .md li {
	margin: 0;
}

:root:root .sf-chat-reader .sf-md .md li :is(ul, ol) {
	margin: 0;
}

/* Task checkboxes are 16px with a 4px top margin: centre them in the row instead. */
:root:root .sf-chat-reader .sf-md .md ul.tasks .cb {
	margin-top: calc((var(--term-lh) - 16px) / 2);
}

:root:root .sf-chat-reader .sf-md .md .code-head,
:root:root .sf-chat-reader .sf-md .md .mfig-head,
:root:root .sf-chat-reader .sf-md .md .code-out-foot {
	height: calc(2 * var(--term-lh));
}

:root:root .sf-chat-reader .sf-md .md .code pre,
:root:root .sf-chat-reader .sf-md .md .code-out,
:root:root .sf-chat-reader .sf-md .md .md-html {
	padding: calc(0.5 * var(--term-lh)) 14px;
}

:root:root .sf-chat-reader .sf-md .md .md-html {
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader .sf-md .md .callout {
	padding: calc(0.5 * var(--term-lh)) 16px;
	font-size: inherit;
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader .sf-md .md .callout .co-ic {
	height: var(--term-lh);
	margin-top: 0;
}

/* A display formula is at least two rows, centred in them. */
:root:root .sf-chat-reader .sf-md .md .math-display {
	display: flex;
	align-items: center;
	justify-content: center;
	min-height: calc(2 * var(--term-lh));
	padding: 0;
}

/* Table rows a little over one row tall: 3px above and below the text. The row rules are inset shadows, which take no height. */
:root:root .sf-chat-reader .sf-md .md :is(th, td) {
	padding: 3px 16px 3px 0;
	border-bottom: 0;
	box-shadow: inset 0 -1px 0 var(--l1);
	font-size: inherit;
	line-height: var(--term-lh);
}

:root:root .sf-chat-reader .sf-md .md th {
	box-shadow: inset 0 -1px 0 var(--l2);
}

:root:root .sf-chat-reader .sf-md .md tr:last-child td {
	box-shadow: none;
}

:root:root .sf-chat-reader .sf-card[data-role='omp.user'] > .sf-card-body {
	padding: calc(0.5 * var(--term-lh)) 16px;
}
]])

-- omp's empty composer shows the session title (or "What are we cooking?") as a placeholder.
-- Hidden, not removed, so the empty line keeps its height.
tern.css("composer-placeholder", [[
:root:root .sf-col[data-role^='omp.editor'] .sf-ed-ph {
	visibility: hidden;
}
]])

-- Reader pads the top of every dock region by 24px. omp keeps empty dock regions for content it
-- shows later, so each one adds a blank row above the composer, 72px with three of them. Hide a
-- region until it holds something other than void or hidden nodes.
tern.css("dock-gap", [[
:root .tv-dock > .sf-region.sf-dock.sf-chat-reader:not(:has(> :not(.sf-void, .sf-hidden))) {
	display: none;
}
]])
