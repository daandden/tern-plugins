# Tern and omp plugins

This repo holds plugins for [Tern](https://docs.stencil.so/tern/) and Oh My Pi (omp).
Tern loads each plugin from `tern/<id>/`. omp loads `omp-tools` from `omp/`.

## Plugins

| Host | Plugin | What it does |
| --- | --- | --- |
| Tern | [`goto`](#goto) | Find and jump to sessions, tabs, and panes. See which panes are waiting on you. |
| Tern | [`zellij-keys`](#zellij-keys) | Move between panes and tabs, open floating tools, and start omp in a new worktree. |
| Tern | [`reader-terminal-text`](#reader-terminal-text) | Match Reader chat text to your terminal's text settings. |
| omp | [`omp-tools`](#omp-tools) | Generate images, ask Side questions, get private English corrections, spread work across models by the usage left, and move panes to the installed builds after an update. |

## Requirements

- Tern and its `tern` command. The Tern plugins were smoke-tested on Tern 1.0.8.
- In `/opt/homebrew/bin`: Yazi, lazygit, and btop for floating tools. Git, `gtimeout` from GNU coreutils, and omp for worktrees.
  The worktree agent tab also needs `omp-tools` linked, because its omp gets the `--own-worktree` flag.
- Oh My Pi and Bun for `omp-tools`. The omp documentation describes omp 19.9.1.
  [OpenAI mode](#openai-mode) and [Codex mode](#codex-mode) need different credentials.

## Install

Run the commands from the repo root. If you already use any of these plugins, start
with [Relink after the move](#relink-after-the-move).

### Tern

Link the three plugin folders. The command replaces old links for these IDs and checks each target before the final reload:

```sh
(
	links=$(tern plugin dir) || exit
	for id in goto zellij-keys reader-terminal-text; do
		link="$links/$id.path"
		if [ -f "$link" ]; then tern plugin unlink "$id" || exit; fi
		target=$(realpath "$PWD/tern/$id") || exit
		tern plugin link "$target" || exit
		test "$(realpath "$(cat "$link")")" = "$target" || exit
	done
	tern plugin reload && tern plugin list
)
```

Check that all four show `ready`. `tern plugin reload` exits with code 1 if a plugin fails to load.
Tern also reloads linked plugins when files in the checkout change.

### omp

Install the locked dependencies and link the plugin:

```sh
(
	cd omp &&
		bun install --frozen-lockfile --ignore-scripts &&
		target=$(pwd -P) &&
		omp plugin link "$target" &&
		test "$(realpath "$HOME/.omp/plugins/node_modules/omp-tools")" = "$target"
)
```

Unlink the old `omp-ask` plugin and remove any loose copy of its `ask` extension before starting omp.

Keep `ask` enabled in your omp config. omp supplies the `ask` tool.

```yaml
ask:
  enabled: true
```

omp's own `media` tools can also make pictures, with another model and on another bill. You can keep
`media` on for video, speech, music and 3D: the plugin's [media-models skill](omp/skills/media-models/SKILL.md)
tells agents to make pictures with `generate_image`, and names a model for each other job. To rule out
`media` pictures, set `media.enabled` to `false`, and mention `@media` in a prompt to use the tools in
one session. omp reads pictures, audio and video with either setting. Before omp 19.9.0, the setting was
`generate_image.enabled`.

The model picks come from public rankings and tests of the models on the omp pass. To refresh them, run
`/update-media` in an omp session in this repo. It edits the skill in your checkout.

Start a new omp session. The link uses the checkout directly, so edits do not
require another install. Running sessions keep the tool definitions they loaded.

### Open local files with Tern

To use [`bin/open`](bin/open), link it into a directory before `/usr/bin` on your `PATH`:

```sh
ln -s "$PWD/bin/open" ~/.local/bin/open
```

In a Tern pane, `open FILE...` with only local files opens each file beside the opener pane, in its tab.
HTML opens as a rendered page. Text and code use Tern's native code view and follow the line-height setting.
Other calls go to `/usr/bin/open`.

### Relink after the move

From the checkout you intend to use, run the [Tern install commands](#tern) to unlink the old `.path`
files and link the new `tern/<id>/` folders. Check that all four plugins show `ready`.

Run the [omp install commands](#omp) to replace and verify the link to `omp/` before starting a new omp
session. The ID stays `omp-tools`, so your settings and project overrides still apply.

## Keybinds

This repo does not ship a Tern settings file. Bind a command as `plugin.<plugin id>.<command id>` in
`~/.config/tern/settings.json`, for example `plugin.goto.open` or `plugin.zellij-keys.float_yazi`.
The [Tern keybind guide](keybinds.html) lists all keys by Zellij mode and marks which commands come from a
plugin. The Tern keys below use that setup.

For full contrast in unfocused panes, set Tern's **Dim unfocused panes** to **Off**.

For omp, see the [Side question controls](#side-questions) and [English coach controls](#english-coach).

## `goto`

Press F1 to open or close the Go to picker. It lists sessions, their tabs, and the panes of split tabs.
The Go to picker dims the window like Tern's command palette. A one-pane tab has one row.
The list shows agent panes by default. Sessions keep Tern's order, and a session with no tabs is
listed and can be picked like any other.
Tabs sort by tab status, then by working time or waiting time, longest first. Split-tab panes sort by
time, longest first. Floating panes do not affect tab status.

| Key | Action |
| --- | --- |
| Letters and spaces | Search immediately. Search hides Waiting on you. |
| Jump number | Go straight to that destination. A session with one visible tab shares its number with the tab. |
| Up, Down, Enter | Move the highlight, then go to the highlighted destination. |
| Esc | Clear a pending digit, clear the search, or close, in that order. |
| Ctrl+; then A | Switch between agent panes and all panes. |
| Ctrl+; then I | Show or hide idle agents in Waiting on you. The setting persists. |

Leave Ctrl+; unbound in Tern so the Go to picker receives it. Status marks show which agents are working
or waiting. Times appear only if the Go to picker saw the turn or wait begin.

**Waiting on you** lists panes other than your current pane: needs input, error, terminal alert, done,
paused, then idle if enabled. Within a status, the longest wait comes first. Exited agents stay out.
Each waiting pane still appears in the tree and gets a separate jump number in the group. The highlight
starts on the first waiting pane, if any.

With omp's `terminal.programStatus` on (omp's default), a pane with a waiting Ask card, native `ask` or plan review
gets a needs-input mark. With it off, a plan review still gets one, and a question shows as idle.
The `/btw` and English coach panels do not count as waiting for input.

Paused panes get a still, muted pause mark and no time. Resume in omp to restore the pane's other
status. Working time includes the pause. A stopped goal, loop, or plan and Ctrl+Z do not count as
`/pause`.

## `zellij-keys`

| Key | Action |
| --- | --- |
| Alt+H or Alt+Left | Focus left, or go to the previous tab if focus does not move. |
| Alt+L or Alt+Right | Focus right, or go to the next tab if focus does not move. |
| F2, F3, F4 | Open Yazi, lazygit, or btop, respectively, in a floating pane that closes when the program exits. |
| Alt+Plus, Alt+Equals, or Ctrl+G then R then Plus | Grow the focused floating pane one step wider and taller. |
| Alt+Minus or Ctrl+G then R then Minus | Shrink the focused floating pane one step narrower and shorter. |
| Ctrl+G then T then B, `[`, or `]` | Move the focused pane to a new tab, the tab on the left, or the tab on the right, respectively. At an edge, the directional key creates a tab. |
| Ctrl+Shift+T | Open an omp tab in a new worktree of the focused pane's repo. |

Resize keeps a floating pane in its corner and does nothing in a tiled pane. Tern handles dragging,
corner placement, docking, and visibility. Tool panes open larger and shrink to a glance when unfocused.
When a focused floating pane closes, the plugin focuses the last used shown floating pane, or the one
before or after it. Tern's Ctrl+Option+Cmd+P hides or shows a tab's floating panes. Their programs keep
running while hidden. Tern 0.9.43 reloads a browser block on Cmd+R by itself, so the plugin no longer binds it.

### Open an agent in a worktree

The main checkout keeps its branch but must have no staged, unstaged, or untracked changes. The shortcut
fetches the default branch and uses its remote commit, or the cached commit if the fetch fails. Unpushed
commits on the local default branch stop the shortcut. If that branch is behind, the shortcut fast-forwards
it first, including its files if the main checkout is on it. If that fails, such as when another worktree
has the branch checked out, the shortcut shows an error toast and opens nothing.

The worktree directory comes from `OMP_WORKTREE_DIR`, then `worktree.base`, then `~/.omp/wt`. The main
checkout's `.omp/config.yml` applies. `worktree.clone` controls whether to copy ignored files.

The omp in the new tab owns the worktree as if its `/wt` had made it, so omp's `worktree.onExit` applies
when you quit that omp, for example with `/exit`: `ask` shows omp's "Remove worktree?" prompt, `remove`
removes a worktree with no changes or new commits, `force` removes it always, and `keep` (the default)
leaves it. Removal deletes the `wt/<time>` branch unless it has new commits. omp keeps the worktree when it
changed after you answered, when the session moved to another folder with `/wt` or `/move`, or when the tab
is closed without quitting omp. A later `omp --resume` in the worktree does not own it. To remove a kept
worktree, run `git worktree remove <path>`.

If the shortcut cannot add a worktree, its toast names the cause. The shortcut removes the new folder and
deletes the new `wt/<time>` branch only if it still points at its starting commit. A second toast reports any
cleanup failure or refusal.

## `reader-terminal-text`

In Reader chat, omp prose, the composer, advisor notes, notices, and tool-result prose use the terminal's
font size, row height, and weight. Single-line text such as tool titles, chips, status, and the composer
bar's branch, changes, and pull request uses the terminal size and row height but keeps Reader's weights.
The UI font and Markdown theme colors stay.
Native `ask` uses the same font size and row height for questions and controls, and the terminal
weight for choices and typed answers. Open and folded question labels share a left edge.
The card uses shorter choice rows and less space between questions, without shrinking the buttons.
The plugin hides the empty composer's placeholder and the blank rows above it from empty dock regions.

## `omp-tools`

Change settings in **Settings > Plugins > omp-tools** or with `omp plugin config set omp-tools <key> <value>`.
Project values in `.omp/plugin-overrides.json` take precedence over global values.
Use the shape `{"settings":{"omp-tools":{"englishCoach":false}}}` for project overrides.

`omp-tools` also adds the flag `--own-worktree <commit>`. With it, omp owns the worktree it starts in, as if its
`/wt` had made the worktree's branch at that commit, so `worktree.onExit` applies on quit. The `zellij-keys`
[worktree agent tab](#open-an-agent-in-a-worktree) passes it.

### Lossless images

Agents get lossless images from tool results, from tools that they call in eval, and from `tab.screenshot()`.
omp-tools re-encodes a PNG as lossless WebP when that is smaller. An image that is already JPEG or lossy WebP
stays as it is.

omp still compresses an image that an eval cell prints directly, such as a Pillow image. A rule that omp-tools
ships tells agents to save the image and view it with `tool.read` instead. The rule also names the format:

| Image that an agent saves to look at | Format |
| --- | --- |
| Clean or denoised render | WebP quality 60 |
| Noisy render | WebP quality 90 at 75% of its width and height |
| Contact sheet of renders or photos | WebP quality 80 |
| Everything else | Lossless WebP |

These smaller images let a long session keep more of them before omp drops the oldest. In
[a test](omp/docs/research/image-formats-for-agents.md), Claude Opus 5.6 and GPT-6.3 Astra read them as well as
lossless ones. Files that you ask for stay lossless. Set omp's `images.noAutoResize` to `true`, or omp compresses
some of these images a second time.

omp also compresses a screenshot that needs more than 500 KB at its usual quality.

To restore screenshots, omp-tools has omp keep the full-size PNGs in `$TMPDIR/omp-tools/screenshots`. If you set
`browser.screenshotDir`, they go to your folder.

### Model Pools

A Pool is a named set of models that may stand in for each other. omp-tools spreads the work you set to a Pool
across your Claude and Codex accounts by the usage each has left.

Write your Pools in `~/.omp/agent/pools.yml`, each model with its own thinking level:

```yaml
strong: [anthropic/claude-opus-5-6:high, openai-codex/gpt-6.3-astra:high]
light: [anthropic/claude-opus-5-6:low, openai-codex/gpt-6.3-astra:low]
```

Start a new session or run `/reload`. Each Pool is now a model name, such as `pool/strong`. Use it wherever omp
takes a model: `/model`, any role, your own roles, and presets. For example, set the roles `default` and `task` to
`pool/strong`, and `smol` to `pool/light`. To turn balancing off for some work, pick a real model there.

The account with the most weekly quota left per hour until its reset goes first. For example, 80% left with 4 hours
to go comes before 10% left with 1 hour to go. An account whose 5-hour window is used up is skipped, and one that has
used 85% of it comes after cooler ones. Models without usage numbers come last.

Changing model loses the prompt cache, so while no provider refuses the work, omp-tools changes it only here:

| Work | When it can change model |
| --- | --- |
| Subagent | When it starts. Subagents that start together are shared across accounts. |
| Chat | When it starts, after a compaction the new model can read, and on Claude after its cache expires, one hour after its last use. A notice names both models and the reason. |
| Advisor | When a chat starts, and on Claude after its cache expires. |
| Helper roles, such as `smol` | At the first request in a chat, when a request no longer fits the model, when you take the model out of the Pool, and at a usage limit. |

A Codex cache has no fixed lifetime, so a chat on Codex stays there when you come back later. Claude cannot read
what Codex writes when it compacts a chat remotely, so that chat stays on Codex too.

- Give your Claude accounts the same `priority` in `auth.accountPolicies`, or none. omp puts priority before usage,
  and `reclaimAbovePct` moves running chats between accounts, which loses their cache.
- When every account of a provider refuses the work, for example at a usage limit, the work goes on in the same turn on
  the next model of its Pool, at the thinking level of that entry. omp shows its own fallback message. A chat or an
  advisor then stays on the new model until that cache is gone, also when the limit resets earlier. A subagent stays
  until it ends.
- Your own `retry.fallbackChains` come after the Pool's models, and serve work on real models as before. omp moves a
  chat, subagent or advisor only if `retry.modelFallback` is on, and for the errors that `retry.fallbackOn` allows. A
  refused helper request moves only at a usage limit, whatever these settings say.
- Two limits come from omp. It holds a subagent to the thinking level of its parent, unless you turn
  `task.capEffortAtParent` off. An advisor whose history Codex compacted remotely cannot move to Claude and stops.
- Work on a Pool with a mistake in the file stops with a message that names the mistake. Your other Pools keep working.
- **If omp-tools does not load, Pool names mean nothing to omp.** A role set to one has no working model, or omp starts
  it on another model. Before you unlink omp-tools, set those roles back to real models.

### Move panes to the installed builds

After a Tern, ovnfs or omp update, run `/skill:tern-latest` in an omp pane. Agents never load the skill on their own.

Programs that already run keep the old build, and `tern restart` or omp's `/restart` does not change that: an omp
pane stays a child of the old Tern session daemon. One run:

1. Restarts the ovnfs daemon when its build differs from the `ovnfs` command's.
2. Moves each idle omp pane that runs under an old Tern daemon or an old omp build. A new pane in the same place
   reopens the same session with the installed omp. The transcript stays. Session-only settings, eval state and
   running subagents do not.
3. Leaves each busy pane in place and names what it runs. Run the skill again when that work ends.
4. Reloads every linked Tern plugin.
5. Moves the pane that runs the skill after its reply ends.

Floating panes stay where they are. omp-tools keeps a busy report for each omp session, so the skill also sees
background jobs and subagents. For an omp started before omp-tools had it, the skill sees only Tern's working
state and omp's child processes, and says so.

### `generate_image`

The tool sends your prompt unchanged, without a chat model in between. The agent picks `openai` or `codex`
per call and runs the [generate-image skill](omp/skills/generate-image/SKILL.md) checklist before sending.

`defaultImageGenerationMode` is `openai`. The agent puts `mode` first and uses the other mode only when
you ask or need an exclusive feature such as SVG. Calls without `mode` use the default. omp 18.22 treats
`null`, `""`, and `"null"` for `mode` as omitted. Approvals show the mode and arguments, also when omp 19.1
runs `generate_image` as a command inside `bash` (`tools.commands`, on by default). The card names the mode
used.

To use Codex mode by default, run:

```sh
omp plugin config set omp-tools defaultImageGenerationMode codex
```

The setting applies at session start, including `/new`, `/resume`, and `/fork`. A running call keeps
its mode. With neither key set or the new key `null`, the default is OpenAI mode. Setting only the old
`imageGenerationMode` key, or setting an invalid new value such as `""`, fails every call with a fix,
even with an explicit `mode`. Update the key in `.omp/plugin-overrides.json` if it comes from there.

Before sending a request, the tool rejects unknown arguments with the accepted list and names arguments
the mode does not take. Cancelling the tool cancels the request, and requests time out after five minutes.
The tool never retries or falls back to another mode, provider, or native tool. Missing credential errors
explain how to request the other mode or change the default.

#### OpenAI mode

OpenAI mode always requests GPT Image 2.6 Sunburst (`gpt-image-2.6-sunburst`). There is no `model`
argument. Use `OPENAI_API_KEY` or omp's stored `openai` API key, not a ChatGPT login. The key goes
only to `https://api.openai.com/v1`. A different base URL fails. `OpenAI-Organization` and
`OpenAI-Project` come from provider headers, or `OPENAI_ORG_ID` and `OPENAI_PROJECT_ID`.

The API organization pays. OpenAI spends Promotional API credits first, then purchased OpenAI API credits.
The tool cannot pick a grant, restrict use to free credits, or report which balance paid. A no-credit
error says not to retry. A normal rate-limit error says to wait.

Only `prompt` is required. `null` counts as omitted for optional arguments.

| Argument | Values and limits |
| --- | --- |
| `prompt` | Image or edit description, up to 32,000 characters. |
| `n` | 1 to 10 images. The tool saves and returns all in the API's order. |
| `quality` | `auto`, `low`, `medium`, `high`, `xhigh`, or `max`. |
| `complexity` | `low`, `medium`, or `high` (API default). Separate from rendering quality. |
| `size` | `auto`, `1024x1024`, `1536x1024`, `1024x1536`, or `WIDTHxHEIGHT` with edges divisible by 16 and aspect ratio 1:3 to 3:1. The API checks the remaining limits. For GIF this is each frame's size. |
| `background` | `auto`, `opaque`, or `transparent`. Transparency works with PNG, WebP, SVG, and the default format. |
| `output_format`, `output_compression` | `png`, `jpeg`, `webp`, `gif`, or `svg`. Compression is 0 to 100 for JPEG and WebP only. |
| `frame_count`, `frame_duration_ms` | GIF only. 2 to 16 frames (default 9) and 20 to 2,000 ms per frame (default 200). |
| `svg` | SVG author settings. `model` overrides `svgAuthorModel`; `reasoning.effort` is `none`, `minimal`, `low`, `medium`, `high`, `xhigh`, or `max` if the author supports it. |
| `moderation` | `auto` or `low` (less strict, not off). |
| `safety_identifier`, `user` | A nonempty `safety_identifier` (up to 128 characters) takes precedence over the deprecated `user`. Neither appears in results. |
| `stream`, `partial_images` | Stream with 0 to 3 previews. Each preview costs 100 extra image output tokens. Fewer may arrive, and previews are not saved. |

GIF and SVG are generation-only, without Reference images, streaming, or compression. SVG takes `n: 1`
or no `n`. `svgAuthorModel` defaults to `gpt-6.1-sol` when unset or empty. It applies at session start,
including `/new`, `/resume`, and `/fork`. The API gets an author model for every SVG and bills its token
rates. The reasoning setting affects the author, not image complexity.

Up to 16 Reference images come from one source: `referenced_image_paths` (absolute paths),
`num_last_images_to_include` (1 to 16 recent conversation images, oldest first), or `images`
(`{ image_url }` with HTTPS or a data URL, or `{ file_id }`). Any reference makes the request an edit.
The tool sends PNG, JPEG, and WebP unchanged and converts other files to PNG.

An edit can take `mask` or `markup`, not both. Either takes `{ path }`, `{ image_url }`, or `{ file_id }`.
A mask is a PNG or WebP with alpha in the first Reference image's format and size. The edit applies where
the mask is transparent. Markup is a transparent PNG with visual instructions, sized to the first Reference
image after EXIF orientation. The tool checks local files and data URLs but sends their bytes unchanged.
The API checks remote inputs.

With no format, the tool requests PNG and saves a lossless WebP. Conversion keeps visible pixels and alpha
but drops hidden color under fully transparent pixels. With an explicit format, the tool saves the API
bytes unchanged. Output goes to `$TMPDIR/omp-image-<id>` with an extension that matches the bytes.
The agent gets each raster image, its path, and its reported size and quality. GIF stays `image/gif`.
Tested Claude Haiku 5.5 and Codex gpt-6-luna routes saw only its first frame. SVG returns a path to read.

Results separate sent settings (including complexity, frame settings, and `svg`) in `details.requested` from
reported settings. They keep token usage, `x-request-id`, and `details.svgUsage`. Errors name the request ID.

#### Codex mode

Use `/login` to sign in to `openai-codex`. Codex mode draws on the account's Codex image allowance.
It takes `prompt` (required), `transparent_background`, and either `referenced_image_paths` (up to five
absolute paths) or `num_last_images_to_include` (1 to 5 conversation images, including pastes and tool results).

State the aspect ratio in the prompt. The endpoint ignores size and quality, chooses the quality and model,
and outputs about 1.57 megapixels. It receives JPEG and WebP references unchanged and other formats as
lossless WebP. It saves a lossless WebP to `$TMPDIR/omp-image-<id>.webp`. The agent gets the image, path,
and reported size and quality. Details include the request ID, generation ID, and output token count.
HTTP errors include the request ID.

Requests over 64 MB fail before sending. An edit reporting zero input image tokens fails instead of returning
an image that ignored the references. Usage-limit errors name the limit, plan, and reset time and say not to
retry before reset. Successful calls warn at 80% usage with the reset time.

In Tern, click a saved path to open it. The tool card shows the prompt, reference count, settings, images, and
the latest in-progress preview or error. Long prompts fold.

### Ask card

In the interactive TUI, omp-tools answers `ask` in a card that takes the composer until
you submit or cancel. It uses the native form's controls. Radio and checkbox questions start
with nothing picked: the option the agent recommends is tagged **Recommended** (" (Recommended)"
in a plain terminal) and the cursor starts on it, so Enter accepts it. Space or a click on a
picked radio clears it. A dropdown keeps its selected value. Press `n` on an option to add a Note
(`Alt+N` in a dropdown). Press `Shift+N` to add a **General note** for the
whole ask (`Alt+U` while a text field, a dropdown, or the Other row has the keyboard, where
`Shift+N` types `N`). In Tern, the card's bottom row has a button for each key: `N`, `Shift+N`
and `?`. The `Shift+N` button takes the accent color while a General note is saved.

omp-tools tells the agent to open the card when it recommends a next step and needs your go-ahead, such
as to commit, push, open a PR, or apply a fix. Offers of optional extras stay in chat. The agent can
still miss this instruction and ask in chat.

A longer answer goes in the chat, where tables, diffs, charts and diagrams have room. The agent calls
`ask` with `after_reply: true` and then writes its reply. The card opens under the reply when it ends,
without a time limit, and holds only the questions. Your answers, Notes and pictures go to the agent as
your own message, which also names the questions you left blank. The chat shows them as an open Ask row,
not as a chat bubble. Cancel or Escape closes the card and sends nothing. If you stop the reply or change
the session first, the card does not open.

The `ask` call itself leaves an empty Ask row above the reply. To hide it, turn on **Extension Transcript
Presenters** in omp's settings (`extensionRenderers.transcriptPresenters`). This setting lets every
extension change how tool calls show in the chat.

A Note, the General note, an Other answer and a Side question open the same text area at the bottom
of the card.
Press Enter to save or ask, the configured newline key to start a new line, and Escape to go
back without saving. A saved Note shows its first line, followed by ` …` when
more lines follow; press `n` again to read or edit the whole Note. After you move to another
question in Tern, the Note of a picked option shows on its own line under the folded options.
In Tern, a click on another option or question saves the open Note or Other answer and takes the click.
Paste a picture into the text area or a text field with Cmd+V in Tern, the clipboard image key, or
an image path. A password field takes no picture.

To write an Other answer, move to the Other row and start typing or paste. Space, a click, or Enter
on an empty row opens the text area too. The row then shows the first line of the saved answer, and
Enter goes on. Saving an Other answer clears the picked option of a radio question. Saving an empty
text area removes the answer. If the ask times out, unsaved text in the open Other answer is sent.

In Tern, the letters you type in the card show at once, also while omp is busy. Three cases wait for
omp: a password field, a General note or Side question opened from a text field, and the first letter
you type on the Other row.

When the agent ends a reply with a question in text, omp can turn it into a form
(`features.yieldToAsk` in your omp config). That form also opens in the card, without a time limit, and
its card says `ask auto`. Your answer, Notes, General note and pictures go to the agent as your next
message, which shows as a chat bubble. Cancel or Escape
closes the form and sends nothing. The card takes the composer, so close it before you type another
message.

A yes/no `<booldeck>` deck opens omp's own swipe deck instead of the card.

Press `?` in the card to ask a Side question without submitting the form. While a text field,
the Other row, or the text area has the keyboard, use `Alt+/` instead. The Side question uses this
ask's unsent answers, Notes and pictures for that request. The main
conversation receives only submitted answers, Notes on picked options, and the General note. If
the ask times out, each radio or checkbox question with nothing picked and no Other answer
returns its recommended options, unless a field fails its checks, which returns no answer. A
timed-out result is not consent.

`/tree` re-answer, MCP requests and other plugins' forms still use omp's own form. It takes multiline
Notes too, but it preselects the recommended option and has no Recommended tag or General note.
One exception is a form that another plugin opens in the seconds while omp checks a reply for a
question. It can open in the card if the plugin opens it with the same options as omp.

With vstack, the Flow page follows the question you open in the Ask card. You can
read ahead on the page until you move again in the card. The card sends no draft
picks to the page. Older versions of vstack still show the Flow link.
Automatic forms do not report moves to vstack.

### Side questions

Type `/btw <question>` or `? <question>` in the main editor and press Enter. Bare `/btw` still opens native
BTW history, and autocomplete stays native. Your question and answer stay out of the main conversation.
Attached images go with the question and stay available to follow-ups.

A Side question reads the live conversation on the selected branch, with eval state saved after `/tree` or
compaction. Pending main calls stay open and are not repeated. Interrupted calls with no result drop out.
There is no retained eval runtime or eval prelude tool such as `ratchet`. A Side question can use
`read`, `grep`, `glob`, `find`, and `lsp` when enabled. `lsp` can look up definitions, references, symbols and
diagnostics, but not rename or change code. If your main session has both Keenable MCP tools,
`mcp__keenable_search_web_pages` and `mcp__keenable_fetch_page_content`, a new thread can search and fetch
through that connection, without adding tools to the main agent's roster. Otherwise it has only the file
and `lsp` tools. It cannot ask you, run commands, or message or stop agents. `read agent://<id>` can read a
main-session agent still running.

In a plain terminal, the panel has the native boxed `/btw` layout. In Tern, it looks like
omp's own `/btw` answer in the transcript, placed above the composer: an accent line beside the
question and its answer. Its text uses the terminal's font size and row height, like the Ask card.
The last three earlier questions fold to one line each, and a click on one opens the whole
thread. The latest question stays open. With the empty composer focused, press `t` to toggle tool
activity, `c` to copy the latest answer, or `f` to fold the panel to one line. In Tern, move the
pointer over the question for buttons that copy, open the whole thread, and stop or close it.
Press `e` to read the whole thread in a larger view. In Tern
that view is a centered popup; in a plain terminal it is a sheet that scrolls with ↑↓, PgUp,
PgDn, Home and End. Esc, `q` or `e` closes it and leaves the panel open. While an Ask card
waits, F5 opens the view, and F7, F8 and F9 copy, fold and toggle tool activity.

Esc follows omp's `app.interrupt` keys, never Ctrl+C. It cancels a running Side question
or closes a finished panel, unless another dialog needs the key. Closing does not end the
thread. The next main prompt ends the thread. An answer already running finishes first.
`/btw` inside the Ask card continues the same thread as `/btw` from the main editor.
When a native form waits, Esc still gives the composer focus and Shift+Tab returns to it.

`/btw` uses the main model and its prompt cache. Remove `sideQuestionModel` from your settings.
If the model fails, omp can retry or switch models in a private session without changing the main model.
A Side question can use as many tool steps as it needs. Press Esc to stop one that runs too long.

Side questions follow omp's retry and fallback policy, including role chains. They show retry countdowns,
model switches, and the final retry error. Provider retries can leave the panel at `Answering…` before those
notices. Esc cancels either wait. Inherited chains can revisit earlier models until you cancel. Give a model
an empty chain to make it the last one tried:

```yaml
retry:
  fallbackChains:
    default:
      - provider/backup:low
    provider/backup: []
```

Requests and background calls count toward main-session usage, cost, and the spending cap. A Side question
can reuse a warm main prompt. While the main reply streams, the changing text can reduce cache reuse.
With `display.cacheMissMarker` on, both views can show `⊘ cache miss · N tokens` for providers that report cache
writes (such as Anthropic, not Codex). Switching provider or model does not count as a miss.

Side questions need a saved session in the interactive terminal. Focused subagent views, RPC, ACP, print
mode, and `side: true` file commands use native `/btw` instead.

### English coach

The English coach checks interactive prompts in the background with omp's `@smol` role. The main agent gets
your prompt immediately and unchanged. Corrections stay in a private panel above the editor. Capitalization,
technical terms such as `git diff`, and attached images are not checked.

Code, paths, and URLs stay out of the request and token count. Inline code, paths, and URLs show unchanged.
A fenced block shows as `[code block, N lines]`. Pasted prose counts in full. Only arguments after `/btw`,
`/skill:<name>`, and prompt-file commands get checked. Other commands, or an allowed command without an
argument, clear the panel. Answers to ask forms are not checked. RPC, ACP, print mode,
and subagents never trigger the coach.

The panel shows every fix of your prompt as soon as the check ends, and asks nothing.

The coach also works on one habit at a time, such as leaving out "a" or "the". It keeps a score for that habit and
puts its sentences first in a review.

The first habit is the rule that touched the most of your prompts in the last 14 days, except
spelling, punctuation, and word choice. The coach moves to the next one, chosen the same way, after
two whole weeks in a row at 90% or more with at least 10 places in each. It never moves before you
have worked on a habit for two weeks, or when no other rule has a slip. An earlier habit can come
back when its slips return.

You can also decide yourself. Open a habit in `/english-coach` and press `p` to stay on it, spelling,
punctuation, and word choice included. The coach then does not move on until you press `p` again or
skip. Press `s` on the page of your habit to skip to the next one. A rule that you pinned in an
earlier version counts as a habit that you stay on.

The panel appears only for a correction. All of its text has the size of the chat text. Removed text is
struck through and followed by its replacement. Each fix has a one-line reason in your language.
In Tern, point at a fix to see its reason. A plain terminal lists every fix with its reason on
its own line below the sentence.

In Tern, click a fix to open its reason in the panel, with **not a mistake** beside it. Click
**not a mistake** to take the fix out of the panel and out of every count. In a plain terminal,
open the habit in `/english-coach`, select the fix, and press `x`.

Under a correction, the coach may suggest one phrase that a teammate would use, such as "walk me through" for
"explain me". It shows your sentence with the phrase in bold. Click **+ keep**, or run `/english-coach keep`, to
keep the phrase. The panel stays open. Ignore it, and nothing is stored. A prompt with nothing to correct never gets a
suggestion.

Press Esc from the empty composer, or click **esc close** in Tern, to close the panel. A new
submission or a session change clears it and cancels an unfinished check.

Run `/english-coach` to see your habit and your score. The score is how often you got the habit right in your own
prompts, out of all the places that needed it. The page shows this week and the three weeks before it. A week with
fewer than 10 places shows its two numbers without a percentage. Until the habit has had 10 places in total, the
page says that it is still counting.

Below the score are your habits, with one of your own examples each. The number beside a habit says how many of 100
checked prompts had such a slip in the last 14 days.

A habit's page explains the rule in a few lines. If `englishCoachLanguage` is Vietnamese, it also says why the habit is
hard for a speaker of Vietnamese. Below are your own examples with their dates, then this week's score beside last
week's. If a fix was wrong, select it and choose **the coach was wrong**. The fix leaves the page, your counts, and
your score.

The coach keeps the sentence around a slip and brings it back in a review. The page says how many sentences are due.
Press `r` to start. A review asks up to five sentences, your habit first. Type each one the right way:

| Key | Action in a review |
| --- | --- |
| Enter | Check your answer on this machine, without a model request, then go to the next sentence. |
| Tab | Show the answer. |
| Esc | Stop. The rest stays due. |

A slip is first due the next day. Each right answer brings it back
later: after 4, 8, 16, and 32 days. Any other answer brings it back the next day. A wording that the coach does not
know shows beside its suggestion and is not called wrong. Review answers never change your score. When a sentence has
more than one slip, the last page gives the day when the first of them comes back.

Kept phrases come back in the same review, beside your habit and before other habits. A phrase is first due the next
day. The question shows your sentence with a clue to the phrase: the first letter and blanks for each word that your
sentence does not have. A phrase whose sentence is over 300 characters is only listed.

Press `f` to see your phrases: what you wrote, what a teammate says, and how many of your later prompts used the
phrase. A prompt counts once per phrase, and only with the exact words of the phrase. Letter case does not matter. After
three uses, the phrase leaves review and stays in the list. The home page counts the uses of this calendar week.

| Key | Action in `/english-coach` |
| --- | --- |
| Up and Down on the home page | Select a habit. |
| Enter | Open the habit. |
| `r` | Start a review, when a sentence is due. |
| Up and Down on a habit's page | Select an example. |
| `x` on a habit's page | The coach was wrong: remove the selected fix. |
| `p` | Stay on this habit, or let the coach move on again. |
| `s` | Skip to the next habit. |
| `f` | Open your phrases, when you kept one. |
| Up and Down on the page of your phrases | Select a phrase. |
| `x` on the page of your phrases | Remove the selected phrase. |
| Esc | Go back, or close. |

In Tern, the page is a centered popup. Click a habit or an action to do the same. A plain terminal shows the page
as full-screen text.

A right use counts only when the coach can confirm its form on your machine. A place it cannot confirm counts as
neither right nor wrong. Spelling, punctuation, and word choice have no score. The score starts again when you change
the model that checks your prompts, and the page gives the date. The same model from another provider goes on with
the same score. When your score reaches 75% in a week with at least 10 places, a review leaves out the hint for
that habit. The answer still gives the reason.

Coach memory is private and shared across sessions and projects on this machine. It stores:

- Short examples from validated edits, never whole prompts, code, paths, or URLs.
- The sentence around each slip, for review, with its corrections, reasons, and hint. Code, paths, and URLs in it are
  replaced by `[code]`, `[path]`, and `[link]`. The coach does not keep a sentence over 300 characters, or one with
  only spelling or punctuation slips. It deletes a sentence when the last of its slips leaves review or is marked
  **not a mistake** or **the coach was wrong**. At most 100 sentences wait. If every sentence of a prompt has a slip,
  the kept sentences together hold the whole prompt.
- Each phrase you keep, the words it replaces, which later prompts used it, and its sentence for review. The sentence
  is replaced and limited as above. The coach deletes it when the phrase leaves review. Remove the phrase to delete all
  of this.
- When each slip and phrase comes back in review.
- Your habit, the date it began, and whether you stay on it.
- For each scored prompt, how many right uses it had and which model checked it.

Coach memory never stores the text you type in a review.

Run `/english-coach reset` to delete Coach memory, your habit and scores included. It asks first. It does not
delete your omp transcripts or provider records. When Coach memory is unavailable or another pane has it locked,
the correction still shows at once, without a phrase or **not a mistake**.

| Setting | Default | What it controls |
| --- | --- | --- |
| `englishCoach` | `true` | Set to `false` to turn off coaching. |
| `englishCoachMaxTokens` | `300` | Positive limit on checked English text. Over-limit prompts make no model request. |
| `englishCoachLanguage` | `Vietnamese` | Language for the hints and reasons. Corrections stay in English. |

Settings apply at session start and on session switch. An invalid limit or empty language warns once and
disables coaching for the session. Choose the model through `@smol`. If the role has no model or credential,
coaching warns once and turns off for the session rather than using the main model.

The coach asks for an answer of at most six times `englishCoachMaxTokens` plus 200 tokens, or 2,000 by default. On a
model whose reasoning cannot be turned off, omp adds room for it, such as 4,096 tokens on `claude-opus-5-6` at low
effort. A reply that reaches the cap in its reasons or hints still shows the correction, without the lines that were
cut off. If the cap cuts the list of your right uses, that prompt stays out of your score. Instructions add input
tokens. Attempts count toward session usage and cost without adding messages. Prices depend on the `@smol` model.
