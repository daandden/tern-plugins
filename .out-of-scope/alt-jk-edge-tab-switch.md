# Keep Alt+J and Alt+K inside the tab at the edge

zellij-keys does not stop Alt+J and Alt+K from switching tabs when Tern's edge setting asks for it. The keys stay bound to Tern's own `focus_pane:down` and `focus_pane:up`.

With tabs at the side and **General → At the edge of a tab** (`focus_edge`) set to **Next tab**, Tern moves focus to the next or previous side tab when no pane lies below or above. With **Stay**, Tern's default and the user's setting, Alt+J and Alt+K never leave the tab. The setting's third choice, **Wrap around**, was not checked with side tabs.

## Why this is out of scope

Choosing **Next tab** is itself a request to cross tabs at the edge. With top tabs the same setting makes left and right cross tabs, which Alt+H and Alt+L already do through `focus_or_tab_left` and `focus_or_tab_right`. With side tabs, up and down are the matching directions, so Tern's behavior is the side-tab counterpart of those keys.

Keeping Alt+J and Alt+K inside the tab would take two zellij-keys commands that read `focus_edge` and the tab bar's side through `cx.settings:get`, and rebinding Alt+J, Alt+K and Ctrl+G P J/K to them. Those commands would override a setting the user turns on deliberately, and would depend on preference names that Tern has already renamed once (from **Move focus past the edge to the next tab** to **At the edge of a tab**).

Zellij's `MoveFocus` never switches tabs, so this is one place where the keys follow Tern rather than Zellij.

## Prior requests

- #43: "Alt+J and Alt+K switch side tabs when Tern's edge focus setting is on"
