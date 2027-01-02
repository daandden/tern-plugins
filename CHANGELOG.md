# Changelog

## [Unreleased]

### Added

- omp-tools now ships the `media-models` skill. It tells agents which model to use for video, speech,
  music, sound, 3D and picture clean-up with omp's `media` tools. `/update-media`, run in this repo,
  refreshes the picks from current rankings.
- The Ask card tells vstack which question is open so the Flow page can follow it.
- Added model Pools. Name sets of models in `~/.omp/agent/pools.yml` and use a Pool such as `pool/strong` as a model
  anywhere in omp. omp-tools prefers the Claude or Codex account with the most weekly quota left per hour
  until its reset, shares subagents that start together across accounts, and changes the model of a chat only when
  its prompt cache is gone.
- When every account of a provider refuses work on a Pool, the work now goes on in the same turn on the next model
  of its Pool, at that model's thinking level, and stays there. Your own `retry.fallbackChains` come after the Pool.
- Agents now get lossless images from tool results, from tools they call in eval, and from
  `tab.screenshot()`. omp re-encoded most of these as lossy JPEG or WebP. PNGs become smaller
  lossless WebPs. A new rule tells agents to view images from eval with `tool.read`, because omp
  still compresses images that a cell prints. For renders and contact sheets that an agent saves to
  look at, the rule names a smaller lossy WebP that Claude and Codex read as well as the lossless
  one, so a long session keeps more images.
- `/btw` can use `lsp` to look up definitions, references, symbols and diagnostics when your main
  session has it on. It cannot rename or change code.
- Added `/skill:tern-latest` to run after a Tern, ovnfs or omp update. It restarts an ovnfs
  daemon that runs another build, moves each idle omp pane that still runs an old Tern
  daemon or omp build to a new pane in the same place that restores its session, names the
  busy panes it leaves, reloads the linked Tern plugins, and moves its own pane after its
  reply. omp-tools now keeps a busy report for each omp session, so the skill also sees
  background jobs and subagents.
- omp's `worktree.onExit` now applies to the worktree of a Ctrl+Shift+T agent tab, as it
  does to a `/wt` worktree. With `ask`, quitting that omp shows omp's "Remove worktree?"
  prompt. omp-tools adds the `--own-worktree <commit>` flag that the tab's omp gets, so
  the tab needs omp-tools linked.
- Added the Ask card with multiline Notes, pasted pictures, and a General note (`Shift+N`).
  Press `?` in the card (`Alt+/` while typing) to ask a Side question in the same thread. Paste a
  picture into a Note, a Side question, a text field, or an Other answer with Cmd+V in Tern, the
  clipboard image key, or an image path.
- In the Ask card, radio and checkbox questions start with nothing picked. The option the agent
  recommends is tagged Recommended and the cursor starts on it, so Enter accepts it; Space or a
  click clears a picked radio. A timed-out ask returns the recommended options of questions left
  empty without an Other answer, unless a field fails its checks. In Tern, the General note
  button takes the accent color while a General note is saved.
- The Ask card draws Mermaid diagrams, as omp 19.4.0's native form does, and shows `<img>`
  pictures in a plain terminal. In Tern, its tables show every column and wrap long cells. A yes/no
  `<booldeck>` deck opens omp's own swipe deck.
- Added Coach memory and the `/english-coach` dashboard for recurring mistakes
  and progress. The correction panel stays hidden when there is no correction.
- Forms that omp 19.9.0 makes from a question at the end of a reply (`features.yieldToAsk`) open in
  the Ask card, with Notes, a General note and Side questions. Your answer goes to the agent as your
  next message.

### Changed

- omp-tools now tells agents to open the Ask card when they recommend a next step and need your
  go-ahead, such as to commit, open a PR or apply a fix. Offers of optional extras stay in chat.
- Long explanations now go in the chat instead of the Ask card. The agent writes its answer as a normal
  reply, with tables, diffs and diagrams, and a short card opens under it when the reply ends. Your
  answers show in the chat as an open Ask row, each with a check mark, instead of a chat bubble.
- The card of a form that omp made by itself from the end of a reply now says `ask auto`.
- The English coach now works on one habit at a time, such as leaving out "a" or "the". The panel still
  shows every fix of your prompt as soon as the check ends.
- `/english-coach` opens on a new home page. It shows your habit, this week's score, and bars for this
  week and the three before it. The score is how often you got the habit right in your own prompts,
  out of all the places that needed it. A week with fewer than 10 places shows its two numbers
  without a percentage. Below are your habits with one of your own examples each. The rules have
  plain names, such as "a, an, the" in place of "Articles".
- When the score of your habit reaches 75%, a review leaves out the hint for it.
- A habit in `/english-coach` opens on a new page. It explains the rule in a few lines and shows your own
  examples with their dates, and this week's score beside last week's. Up and Down select an example.
  Press `x`, or click **the coach was wrong** in Tern, to take a wrong fix out of your counts and your
  score.
- The English coach moves to your next habit by itself after two whole weeks at 90% or more. Press `p`
  on a habit's page to stay on that habit, or `s` to skip to the next one. `p` replaces the `f` key that
  pinned a rule, and a pinned rule counts as a habit that you stay on.
- The English coach no longer chooses word choice as your habit by itself, and gives it no score. You can
  still stay on it.
- The English coach now keeps the sentence around a slip and brings it back in a review. `/english-coach`
  says how many sentences are due, and `r` starts a review of up to five. You type each one the right way.
  Enter checks it on your machine, Tab shows the answer, and Esc keeps the rest for later. A right answer
  comes back after 4, 8, 16, and 32 days, and any other answer the next day. The last page says what comes
  back when. Review answers do not change your score. Coach memory keeps only that sentence, with code,
  paths, and URLs replaced, and deletes it when its review ends.
- Under a correction, the English coach may suggest one more natural phrase, such as "walk me through" for
  "explain me". It suggests one only where your own words sound odd. Click **+ keep** in Tern, or run `/english-coach keep`, to keep it. Kept phrases come back
  in review with a clue. `/english-coach` counts them and how often your prompts used one this week. Press
  `f` there to see each phrase with its uses, and `x` to remove one. After three uses in your own prompts, a
  phrase leaves review and stays in the list.
- In Tern, the text of the English coach follows your **Font weight** setting. In a short pane,
  `/english-coach` keeps its actions and the selected row in view. `/english-coach reset` has the same small
  actions as the other pages, in place of buttons.
- The English coach allows a longer reply from its model. A prompt with many slips no longer loses its
  last reasons and hints as often.
- `/english-coach reset` deletes Coach memory after you confirm. The home page no longer has the `r`
  key for it.
- The English coach gives each fix a one-line reason in your language, in place of the name of a
  grammar pattern. In Tern, point at a fix to see it. A plain terminal shows each reason on its
  own line.
- The English correction panel has a quieter look: a teal line beside it, one text size, the same as the
  chat, and small muted words in place of the key box. In Tern, click a fix to open its
  reason in the panel. Click **not a mistake** there to take the fix out of the panel and out of
  every count.
- The English coach no longer adds an article where English needs none, such as in "improve
  English".
- In Tern, `/btw` answers look like omp's own: an accent line beside the question and answer, with
  no box. Earlier questions fold to one line each. The buttons show when the pointer is over the
  question.
- In Tern, the Ask card has one neutral surface without the accent tint. Notes, the General note
  and Side questions share one multiline text area at the bottom of the card. The bottom row has
  a small button for each key (`N`, `Shift+N`, `?`).
- An Other answer in the Ask card can have several lines. It opens the same text area as a Note, so
  the newline key (Shift+Enter) starts a line, pasted text keeps its line breaks, and Enter saves.
  Every Other answer now needs one more Enter: one to save it and one to go on.
- While an Ask card waits, F5 opens the whole Side question thread. Tern uses F6 for its inbox,
  so F6 never reached the card.
- The English coach checks prompts with omp's `@smol` role instead of `@tiny`. To choose its
  model, set `@smol`.
- `/btw` now uses the main model and can reuse its prompt cache. Side questions keep their
  read-only tools and automatic fallback, with no limit on tool steps.
- The reader-terminal-text plugin puts Tern's folded work rows ("Worked for …", the tool
  lines under it and their commands) on the terminal's font size and row height, like the
  other single-line chrome. Tern 0.9.52 drew them at 11.5 to 13px.
- F2, F3 and F4 open their floating tool at once. On Tern 0.9.52 the new float keeps focus
  without waiting for the key action to finish.
- The Ask card previews a saved Note as its first line, followed by ` …` when more lines
  follow, instead of joining every line into one. Press `n` on the option (`Alt+N` in a
  dropdown) to read or edit the whole Note. The answer still carries every line.

- omp 19.9.0 replaced its own image tool with `media`, and the old `generate_image.enabled: false` no
  longer turns it off. You can keep `media` on for video, speech, music and 3D, because the new
  `media-models` skill tells agents to make pictures with the plugin's `generate_image`. To rule out
  `media` pictures, set `media.enabled: false`.
- On Tern 1.0.8, the Ask card has Tern's `⌄` button at the bottom left. It folds the card to one line,
  so you can read the reply behind it. Your answers and Notes stay. Click the line to open the card again.
- Checked the plugins against Tern 1.0.8 and omp 19.9.1.

### Removed

- `/english-coach` no longer has two-choice exercises, stat cards, or a comparison of the last two
  weeks. The exercise schedule is deleted from Coach memory.
- The English correction no longer adds a line about a recurring mistake. `/english-coach` still
  shows how often each rule comes up.
- Removed the `vstack-flow` Tern plugin. vstack ships its own newer copy. If your link still
  points at this repo, link vstack's `plugin/tern/vstack-flow` instead.
- The `sideQuestionModel` setting. `/btw` starts on the main model.

- Removed the `toast-above-browser` Tern plugin. Since Tern 0.9.33, browser pages no
  longer cover toasts, so toasts stay at the bottom. Run `tern plugin unlink toast-above-browser`.
- Removed zellij-keys' Cmd+R browser reload. Tern 0.9.43 binds Cmd+R to its own browser
  reload, before the SQLite actions. Remove the `cmd+r` entry from Tern's `settings.json`
  (Keyboard settings: reset Cmd+R), or it hides Tern's reload.
- Go to no longer reads omp's question view to mark a pane as waiting for input. With omp's
  `terminal.programStatus` on, its default, Tern reports a waiting question itself. On omp 19.5.0
  the view had moved where Go to never looked, so with the setting off a question already showed
  as idle. A plan review still shows as waiting for input with the setting off.

### Fixed

- In the Ask card, you can click an option, or a folded question or its options, while a Note, an Other
  answer or a Side question is open. The click saves an open Note or Other answer first.
- A chat or subagent on a Pool name now gets a real model of the Pool before each request, unless every account of
  the Pool is empty. Before, a turn that omp started itself, a role change during a run, prewalk, and a subagent that was
  woken later could send their requests through the Pool name. That lost the prompt cache and kept only 5 images.
- Helper requests on a Pool now respect the image count and size limits of the model that answers.
- A helper on a Pool keeps its model after a subagent starts. It changes model when images or tools make a request
  too large, and a subagent's helper uses only the accounts that subagent may use.
- A Pool no longer picks an account whose usage has just run out, and uses an account again as soon as a fresh report
  shows a reset.
- A usage limit on Fable no longer keeps a Pool from using Opus on the same Claude account. After a limit, a Pool uses
  the account again when the limit ends. If the provider does not say when, the Pool still waits five minutes.
- A Pool skips the models of providers that you turned off in `disabledProviders`.
- A chat on a Pool stays on its Pool after plan mode used another model or another Pool.
- A reply that you interrupt before it arrives no longer keeps a chat on a model whose prompt cache is gone.
- A Pool advisor can return to its first model when the second refuses it, even without a fallback list of your own. It
  keeps its new model when the chat returns from your fallback list. Turning the advisor off and on now restores the
  right model and account in the Pool's record.
- Subagents on a model you picked no longer inherit a refused chat's Pool as their fallback list. The chat also drops
  its temporary list when it pauses to wait for background work.
- An empty text field in the Ask card has space before its "type your answer" again. The text touched
  the edge of the field.
- The choices in omp's questions are 26px high again with the reader-terminal-text plugin. Tern 1.0.8
  had made them 32px.
- A plain terminal strikes through the words that an English correction removes again.
- An English correction no longer gets lost when the model's reply is cut off after the fixes, or
  when a line after them is missing or broken.
- omp no longer freezes for up to two seconds after a prompt while another pane has the English
  coach's memory locked. The correction shows at once, and the prompt is counted when the lock is
  gone.
- A blocked tool call in `/btw` always tells the model which tools it may use. After omp rebuilt the
  tool list, such as for a backup model, it only said `Tool denied not found`.
- Go to shows an agent whose turn ended while background jobs or subagents still run as running in
  the background again. It showed as working, because omp now reports those jobs as work.
- With an English correction on screen, Esc closes omp's own question form first when omp turns the
  end of a reply into one. It closed the correction instead.
- After a `/btw` question, omp knows that the main prompt cache was just used, so its cache timer is
  right again.
- Typing in the Ask card's Note no longer lags in Tern while omp is busy. Letters show at once, as in
  the composer. This also covers the General note, a Side question, text fields and Other answers,
  but not password fields.
- omp no longer freezes for up to two seconds while a new worktree is made. The file that tells
  `/skill:tern-latest` whether a session is busy is now written in the background.
- The Ask card stays readable when an agent writes long text. The text before the questions
  has its own lines under `ask` and the answer count, as in omp's own form, so they no longer break
  into single letters. The first option no longer touches the text above it. A folded
  question shows its title instead of the explanation under it, also in the notification and the
  answer. An option the agent also labels "(recommended)" says so once. Folded options use the whole
  width of the card in Tern, and a saved Note has its own line under them.
- The Ask card loads again. omp 19.8.9 had moved a function that the card imports, so omp showed
  its own form without the General note.
- The Ask card stays after omp's `/reload`. omp's own form took its place until a restart.
- After `/reload`, omp's `worktree.onExit` still applies to the worktree that Ctrl+Shift+T made, and
  not to another worktree that the session moved to.
- Go to's mark for a retrying agent moves again. Tern 1.0 dropped the animation it used.
- Go to's highlighted row stays readable when Tern's window is not active. Tern 1.0.6 fills
  that row with a solid gray that hid its text.
- Go to's picker is no longer partly dimmed when a wide file tree reaches under it, and the
  file tree is dimmed as much as the panes while the picker is open. Tern 0.9.50 stacks the
  file tree above floating panes.
- On omp 19.4.10, a video or unreadable picture dropped into an Ask card's text field, Other
  answer, or Note lands as its path. omp hands such a path back to the card to type, and the
  card lacked the hook it calls.
- Go to switches to a session that has no tabs. The picker closed and showed the session it
  was opened in again.
- In Tern, the `/btw` and English coach panels keep their look when omp opens its view
  again. On omp 19.4.5 and later, omp sends their styles to each view it opens.
- In Tern, a drawing in an Ask card uses the theme's colors. Text and lines drawn in the
  theme's text color were black before, as they were in omp's own form until 19.4.9.
- The Ask card loads again on omp 19.4.2 and later. It imported an image setting that omp
  renamed, so omp-tools' `ask` failed to load. Two Ask cards in one reply now open one after
  the other: omp 19.4.2 starts the tool calls of a reply together and ignores the old
  `concurrency` flag, so both cards would have shared one dialog.
- The English coach records the usage of each check again on omp 19.4.2 and later.
  A reply that omp continues after a repetition stop is recorded once, with both requests.
- On omp 19.4.1, an Ask card in a plain terminal crashed omp with `u.pressed is not a function`.
  The card draws and submits again.
- The Ask card draws again in a plain terminal on omp 19.4.0, where it failed with
  `model.scroll is not a function`. Up and Down now scroll through text around a question
  before the highlight leaves it, and the card shrinks to fit when the screen is short.
- Go to opens again on Tern 0.9.39. F1 and the palette command failed because Tern no longer
  lets a plugin change Reduce motion, which Go to set while the picker opened. The picker
  now grows into view with Tern's own animation.
- Go to shows an omp 19.3 plan review as Waiting on you again. omp renamed the plan
  approval list, so the row showed Idle.
- In the Ask card, keys the card does not use now reach omp's own shortcuts, and Up and
  Down in a multiline text field move by wrapped row in a plain terminal, as omp 19.3.0's
  native form does.
- omp-tools loads again on omp 19.2, which replaced pi-tui's component API. `generate_image`,
  `/btw`, and the English coach failed to load there. Their cards and panels now draw with
  omp 19.2's reactive pi-tui nodes. Esc in a `/btw` or English coach panel now leaves a
  native `ask` form and tool approval prompts alone, and never counts Ctrl+C. The
  generate_image facts line sits under omp's own card head.
- The English coach no longer fails with "Check failed: unreadable reply" on a prompt of
  several paragraphs. The coach model often keeps the paragraph breaks in its rewrite,
  and the reply is now read with them.

### Changed

- Checked the plugins against Tern 0.9.45 and omp 19.4.9.
- `generate_image` calls in one reply run side by side on omp 19.4.2 and later, after the
  calls before them that write files.
- `/btw` matches native `/btw` in a plain terminal. In Tern, the Side question and
  English coach panels use the native note look.
- The `/btw` note in Tern is easier to read. Its text uses the terminal's font size and
  row height, as the Ask card does with `reader-terminal-text`, and the answer uses the
  main text color. The question wraps to two lines, and earlier turns fold to one line each.
  The note's controls stay visible, and a footer names the keys. Press `e` (F6 while
  an Ask card waits), or the expand control, to read the whole thread in a larger view.
  When both the `/btw` and English coach notes show, a 10px gap now separates them.
- In Tern, `/english-coach` opens as a centered popup, and a click does what its key does. A plain
  terminal keeps the full-screen text page.

- Checked the plugins against Tern 0.9.34 and omp 19.1.1. In Reader, the composer bar's
  branch, changes, and pull request now use the terminal's text size and row height.
- Native `ask` follows the terminal's text settings in Reader and aligns open
  and folded question labels. The card has shorter choice rows and less
  vertical padding. The native colors and button sizes stay the same.
- `/btw` uses the main session's Keenable MCP search and fetch tools instead
  of `web_search`. If either Keenable tool is missing when the thread starts,
  `/btw` offers only the enabled file tools.
  Tools announced during a Side question's Keenable call stay out of the main agent's roster.
- Go to uses Tern's `waiting_input` status for a waiting native `ask`. The
  `/btw` and English coach panels do not count as waiting for input.
- Checked the plugins against Tern 0.9.30 and omp 19.1.0. With omp 19.1,
  `generate_image` can run as a command inside `bash`, and its approval still
  shows the mode. The README now says so.
- Moved the five Tern plugins to `tern/<id>/` and brought `omp-tools` into
  `omp/`. Plugin IDs, settings, and keybinds did not change.

From the checkout you intend to use, replace the old Tern links and check their
targets before the final reload. The command stops at the first failure:

```sh
(
	links=$(tern plugin dir) || exit
	for id in goto zellij-keys vstack-flow reader-terminal-text toast-above-browser; do
		link="$links/$id.path"
		if [ -f "$link" ]; then tern plugin unlink "$id" || exit; fi
		target=$(realpath "$PWD/tern/$id") || exit
		tern plugin link "$target" || exit
		test "$(realpath "$(cat "$link")")" = "$target" || exit
	done
	tern plugin reload && tern plugin list
)
```

Check that all five show `ready`. Install the `omp-tools` dependencies, then
replace and verify its link before starting a new omp session:

```sh
(
	cd omp &&
		bun install --frozen-lockfile --ignore-scripts &&
		target=$(pwd -P) &&
		omp plugin link "$target" &&
		test "$(realpath "$HOME/.omp/plugins/node_modules/omp-tools")" = "$target"
)
```

See the [omp-tools changelog at the imported commit](https://github.com/daandden/omp-tools/blob/68758b246ca70d30f36574330774bba1bd8ca455/CHANGELOG.md) for earlier changes.
