# The Go to picker is a floating plugin block

Herdr and Orca draw their go to pickers as overlays over the window, but Tern has no overlay API for plugins. So the goto plugin shows its picker as a plugin block that floats over the current tab and closes after a jump or on Esc. A CSS sheet draws that float like Tern's command palette: the palette's position and width, no pane header, and a veil over the tab. A float moves nothing in the tab layout. The command palette has no groups, no agent state and no jump numbers.

## Considered options

- One Tern palette command for each destination. It uses Tern's fuzzy search, but destinations mix with all other commands, and the plugin must rebuild them each time a tab opens or closes.
- A split pane beside the focused pane. It changes the layout of the current tab while the picker is open.

If Tern adds an overlay API for plugins, this decision is open again.

Amended on 2026-12-30 with later decisions by the user:

- Tern's native `picker` node draws the rows inside the float (2026-10-31). The user kept the plugin's own order, jump number before status before name, and its own moving status marks, because Tern's pulsing dot was too weak (2026-11-01).
- Rows form a session, tab and pane tree. Flat rows replaced it on 2026-12-29, and the user had the tree restored the same day.
- The picker opens with agent panes only, and the panes that wait for the user come first. Tabs sort by status, then by working or waiting time, longest first. Time replaced a "last seen" order on 2026-11-19. That order needed a save at every pane switch, and the user did not use it.
- The picker also closes when focus leaves it.

The marks, the tree lines and the hidden parts of the `picker` node depend on Tern's internal classes, so a Tern update can drop them.
