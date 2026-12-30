# Tern's own behavior wins over a plugin copy

Tern draws, places, hides and resizes floating panes, opens files and links, and dims panes. The Tern plugins only fill gaps, and a plugin feature is removed once Tern has its own version, even when Tern behaves differently from Zellij. The first zellij-keys copied Zellij's floating panes with about 450 lines of CSS and saved positions, and that copy broke with each Tern update. The user removed it on 2026-11-05 (#16) and made removal the standing rule on 2026-11-19.

## Considered options

- Keep the Zellij-style floats. Rejected by the user: too much upkeep, and each Tern update broke them.
- Decide case by case when Tern gains a feature that a plugin has. This was the rule from 2026-10-20 until the user replaced it.

## Consequences

- `zellij-keys` does not follow Zellij for floating panes. Unfocused floats shrink to a glance, and Tern stacks them in its corners.
- Alt+F and Ctrl+G P W stay unbound, also after Tern fixed the bug that had blocked them (#15). The user does not want them.
- Alt+J and Alt+K follow Tern's edge setting (`.out-of-scope/alt-jk-edge-tab-switch.md`, #43).
- A local HTML file opens as Tern's rendered page. No plugin intercepts file opens.
- Alt+Shift+T uses Tern's `agent_placement` setting instead of a plugin workaround, so every New agent block opens a tab.
- The user kept three gaps filled on purpose: focus returns to the last used float after a float closes, one key pair grows or shrinks a float, and F2, F3 and F4 open tools as floats.
