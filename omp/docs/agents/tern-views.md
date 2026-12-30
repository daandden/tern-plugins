# Tern views

Rules shared by the `/btw` and English coach panels in Tern. Since omp 19.2,
a panel is one tree of pi-tui nodes: Tern gets them as Tern Surface Protocol
nodes, and a plain terminal gets the same tree drawn as text rows.

- A scrolling region is a `scrollBox` (`panel-layout.ts`). It emits a capped
  `list` with the role `omp-tools.panel-body`, because a `col` with `max.h`
  only clips.
- The panels mount as `aboveEditor` widgets. In Tern both emit omp's
  `omp.btw.aside` roles, the Side question panel under its own root role
  `omp-tools.btw` and the coach under `omp-tools.english-coach`. The native
  Tern palette supplies the colors. Tern has no teal token, so the coach rail
  is the theme's cyan (`--ansi6`) in the dark and Tern's teal tab color
  (`--data-4`) in the light, where a bright cyan is hard to read. Do not set
  `selectedBg` on the panels. A plain terminal uses its own cyan, slot 6 of
  `theme.palette`, because omp themes have no teal token either.
  Native `/btw` mounts in the transcript; the extension uses the same look
  without relying on omp's private transcript presenter.
  The dock stacks the two panels in one `gap-none` column with no space
  between them, so the shared sheet prefix (`PANEL_STACK_CSS`) gives a panel
  that follows another a 10px top margin (Tern 0.9.39). The rule names only
  the two root roles, so omp's own transcript notes keep their spacing.
- The Ask card and Side question panel share the dock while an `ask` waits.
  While the card has focus, Tern reserves less height for the Side answer.
  The Ask card bounds its scrolling body separately from its action row so
  Submit stays reachable in short panes. While a text area is open, the body
  gets less height (`NATIVE_EDIT_FORM_ROWS`).
- Each panel registers its sheet once, when its module loads, with
  `installSheet` (`tern-theme.ts`): `omp-tools-btw`, `omp-tools-english-coach`
  or `omp-tools-coach`. It calls pi-tui's `installNativeStylesheet`
  (`@oh-my-pi/pi-tui/native/stylesheets`, omp 19.4.5). omp sends a registered
  sheet to each native surface before the next frame, and again to a surface
  it reopens after Tern's `gone`, when the terminal lists the `styles`
  feature. A plain terminal gets no sheet. Before omp 19.4.5 the panels
  wrote the sheet themselves at each draw, and a reopened surface stayed
  unstyled until the panel changed
  ([#46](https://github.com/daandden/tern-plugins/issues/46)).
- `installSheet` puts the panel stack and Markdown list gutter rules before
  the panel's own. The coach adds rules for its diff spans and
  hover cards. Use Tern's own colors, not the active omp terminal theme.
- Tern scopes a program sheet to strict descendants of its region, so a rule
  on `.sf-region` never applies (Tern 0.9.39).
- Tern's Markdown hangs list markers two cells left of the text, where the
  scroller clips them. `MARKDOWN_LIST_MARKER_GUTTER_CSS` (`tern-theme.ts`) adds
  two cells of left padding to the scroller and cancels it with a negative margin.
- Tern draws with its own CSS engine, stencil. In Tern 0.9.39, both the
  physical `right` and `bottom` and the logical `inset-inline-end` and
  `inset-block-end` position absolutely positioned nodes.
- A popup is `ctx.ui.custom(factory, { overlay: true })` whose factory
  returns an `overlay` node (`anchor`, `size`, `modal`, `head`, `meta`). Tern
  draws the child keyed `end` at the end of the title row. In Tern,
  omp 19.4.0 uses it as is and focuses its first child, which must hold the
  key handler. In a plain terminal omp draws the same call as a sheet, so
  the factory returns a text tree there. The `/btw` reader and the
  `/english-coach` dashboard are popups. Each calls `holdOverlay()` while it
  is open, so the panels' interrupt handlers leave Esc to the popup.
- A program sheet rule that starts with `:root` never matches on Tern 0.9.39.
  Start at the role selector. Repeat a class (`.sf-button.sf-button`) when
  the rule needs more specificity than Tern's own rules.
