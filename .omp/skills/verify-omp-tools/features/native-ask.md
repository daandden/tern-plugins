# Ask card and native re-answer

omp-tools replaces the interactive `ask` card with a native-looking form that takes the composer. The form accepts multiline Notes and a General note. `/tree` still opens omp's native form.

## Sub-features

- `ask-registration`: the linked omp-tools plugin registers the Ask card.
- `ask-native`: compare the Ask card against the native form in both renderers.
- `ask-notes`: option Notes and the General note keep line breaks and pasted pictures, and a saved General note gives its button the accent color.
- `ask-text-area`: a Note, the General note and a Side question open the same multiline text area at the bottom of the card, with a label above it. A picture pasted into a Side question reaches its request and not the answer.
- `ask-note-preview`: a saved Note previews as its first line with text, followed by ` …` when more text follows, in the option row and in a folded answer; a one-line draft shows whole after `draft · `; `n` reopens the whole Note.
- `ask-other`: an Other answer opens the shared text area, keeps its line breaks, previews as its first line, and reaches the agent whole.
- `ask-pictures`: a text field and an Other answer take pasted pictures and a password field does not. Paste an image path into each (literal `ESC[200~` and `ESC[201~` around it), a Note and the General note, then submit. In the session JSONL the markers and image blocks come in this order: typed answers, option Notes, the General note.
- `ask-recommended`: Recommended options are tagged and start unpicked, a click clears a picked radio, and the timeout returns the recommendation.
- `ask-fold`: in Tern, the `⌄` button folds the card to one line above the composer, and a click on the line opens it with the answers kept.
- `ask-long-text`: with an intro, context under each legend and sentence-long options, the header stays on one line per part, a folded question shows its legend, and a folded Note stays readable.
- `ask-reanswer`: `/tree` opens omp's native form and saves a sibling result.
- `ask-deck`: a `<booldeck>` form opens omp's own swipe deck, not the Ask card, and its verdicts reach the result.
- `ask-automatic`: a form that omp makes from the end of a reply (`features.yieldToAsk`) opens in the Ask card. Its answer is the next user message. An automatic deck opens omp's own swipe deck.
- `ask-figures`: a Mermaid diagram draws in the card, and a form taller than the classic card scrolls through the text between questions.

## How to get to it (user POV)

Send `Call the ask tool please` to the local fixture. Use Down to focus Blue, Enter to pick it, then Enter on Submit. After the model replies, open `/tree` and select the `[ask: …]` row.

## Driving it with tern ctl

### Local native ask session

The provider serves `vfix/main` and `vfix/side` on localhost. `Call the ask tool please` opens the one-question color form. `Call the ask tool for Side questions` also asks for a shape and a label, for [the `/btw` drive](side-question-btw.md#during-the-ask-card). `Call the ask tool with a recommendation` opens a color radio group that recommends Blue and a toppings checkbox group that recommends Ham. `Call the ask tool with five checks` opens a group of five checkboxes and a second question. Keep the provider running until the drive ends.

Use `CHECKOUT`, `H`, `V`, `OMP_BIN`, and the fresh `VERIFY_RUN_DIR` from [the parent skill](../SKILL.md). For a Tern plugin recipe using its own run directory, set `VERIFY_RUN_DIR=$RUN` and set the paths to the same checkout. Seed the disposable omp home and record the plugin link and manifest:

```sh
OMP_BIN="$OMP_BIN" "$H/native-ask-omp" "$VERIFY_RUN_DIR" setup >"$VERIFY_RUN_DIR/candidate.txt"
bun "$H/native-ask-provider.ts" "$VERIFY_RUN_DIR"
```

Start the provider as an owned process and wait for `ready:`. Start the isolated Tern instance if the caller has not already started it. To open the candidate session:

```sh
"$V" type "$VERIFY_RUN_DIR" "OMP_BIN='$OMP_BIN' '$H/native-ask-omp' '$VERIFY_RUN_DIR' session"
```

For omp's automatic forms, use `automatic` in place of `session`. It turns on `features.yieldToAsk` for that session and gives the `judge` role to the fixture. `End the reply with a question` gets a reply that omp turns into a radio form. `End the reply with two yes/no questions` gets one that omp turns into a deck.

For the native baseline, use `native` in place of `session` in a fresh run. For classic, prefix the pane command with `PI_TUI_NATIVE=0`. Run [Doctor](../SKILL.md#doctor) on each run. Require a disposable `omp-tools` link into `CHECKOUT/omp`, no extension errors, and no omp Setup dialog.

### Readiness

Run these before the journey, each within a minute:

1. Restore and build: `(cd "$CHECKOUT/omp" && bun install --frozen-lockfile --ignore-scripts && bun run check)` exits 0. The plugin needs no other Restore.
2. `(cd "$CHECKOUT/omp" && bun test test/ask.test.ts)`: every test passes.
3. Setup above: `candidate.txt` names `checkout: $CHECKOUT (<head SHA>)` and `linked plugin: $CHECKOUT/omp`, and lists `./extensions/ask.ts`.
4. Target guard: `guard() { test "$(realpath "$1")" = "$CHECKOUT/omp"; }`. `guard "$VERIFY_RUN_DIR/data/home/.omp/plugins/node_modules/omp-tools"` exits 0. Make a disposable wrong target, `ln -s "$VERIFY_RUN_DIR/data/project" "$VERIFY_RUN_DIR/wrong-omp-tools"`; `guard "$VERIFY_RUN_DIR/wrong-omp-tools"` exits 1, and `readlink "$VERIFY_RUN_DIR/wrong-omp-tools"` still prints `$VERIFY_RUN_DIR/data/project`. Remove that link.
5. Fixture cleanup: start the provider (above) and read `ready:`, then stop it. Its PID is gone and `notes.md` and `candidate.txt` remain. Stop it the same way after a failed probe. Start it again for the next step.
6. Controller: start the candidate session and send `Call the ask tool please`. In Tern, `$C tree "[data-role='omp.ask.card']"` shows **Pick a color**; in classic, `$C expect '"Pick a color"'` passes. Press Escape twice to cancel; the session JSONL holds an `ask` result `Ask tool was cancelled by the user`. This is the request and response the journey uses.

### Answer and re-answer

1. Check the seven extension paths in `candidate.txt`. In Tern, open `/extensions` and verify the paths loaded from the disposable link. Close the dashboard.
2. Send `Call the ask tool please`. Capture the card. In Tern, both the native form and the Ask card stand above the folded composer; in classic, both take its place. The Ask card adds **General note**. Compare Red, Blue, Other, and Submit in both renderers. Use `$C tree "[data-role='omp.ask.card']"` in Tern and `$C expect '"Pick a color"'` in classic.
3. In the Ask card, press Down and Space to pick Blue. In Tern, check the fold (`ask-fold`) here: run `$C click '.sf-ask-fold'`. `$C tree '.sf-ask-peek'` shows the question and the count, and a shot shows one line above the composer. Run `$C click '.sf-ask-peek'`: the card is back with Blue picked. A missing `.sf-ask-fold` means that the card is no longer a direct child of `omp.dock.dialog`. With Blue still highlighted, press `n`, paste two lines and an image path, and press Enter. Press Shift+N to open **General note** (`$C key N`), or click `[title^="General note"]` in Tern. Paste two more lines and an image path, then press Enter to save and Enter to submit. Send literal `ESC[200~` and `ESC[201~` around pasted text. Check the session JSONL for `color: blue`, both multiline Notes, and two numbered image blocks. In a native Tern window with a synthetic clipboard image, try the clipboard image key and the app's own Paste action in separate Notes. Report any path the driver could not exercise.
4. Submit `/tree`, press Up from the model's reply to the `[ask: …]` row, and press Enter. If omp asks whether to summarize, choose **No summary**. Capture the same native form. Check that reopening the form sent no main-model request in `requests.jsonl`.
5. With Red focused, press Enter, then Enter on Submit. Check for a second `ask` result containing `"color": "red"`, with a new entry ID and the original parent and tool call IDs.
6. In a fresh session, send `Call the ask tool with a deck`. Check that omp's swipe deck opens (no **General note** button or footer hint), answer the first card yes and the second no, and check the session JSONL for `"ship": true` and `"notes": false`.
7. Send `Call the ask tool with a diagram`. In Tern, check `$C tree "[data-role='omp.ask.figure']"` for the drawn flowchart. In classic, check that the flowchart draws as a diagram. With the classic terminal at about 29 rows and 80 columns (`$C size 1000 600`, then narrow the pane so the paragraph wraps; at 124 columns it fits whole), move to the `target` field's last row (its Other row) and press Down: each press reveals one more row of the closing paragraph until the highlight moves to Submit. Text between two fieldsets belongs to the next question's group, and omp's painter scrolls only within the open group, so it shows when that question opens.
   Table, in Tern: send `Call the ask tool with a table` in a fresh session. At 1000px and 560px wide, all three columns show, long cells wrap, and no cell ends in `…`.
8. Send `Call the ask tool with a recommendation`. Check that the header reads `0 of 2` (`0 of 2 answered` in classic), that Blue carries a **Recommended** tag (`$C tree "[data-role='omp.ask.card']"` in Tern, ` (Recommended)` in classic), and that nothing is picked. Open **Pick toppings** and check that Ham carries the tag too, then open **Pick a color** again. In Tern, click the Red row (`.sf-item:nth-child(1)` in the card) twice: the header reads `1 of 2`, then `0 of 2`. Save a General note and check in a shot that the `Shift+N` button has the accent color. Submit and check the session JSONL holds no `color` and `"top": []`. The unit tests cover the timeout fill.
9. Note preview (`ask-note-preview`), in a fresh session in each renderer. Send `Call the ask tool with a recommendation`. The cursor starts on Blue: press Up to focus Red, press `n`, type `Fine for small releases`, and press Enter. Press Down, Space to pick Blue, `n`, type `Link it from the README too.`, press the newline key (Shift+Enter), type `Keep the changelog entry to one line.`, and press Enter. In Tern, `$C tree "[data-role='omp.ask.card']"` must show `draft · Fine for small releases` and `Link it from the README too. …`, and no row with both lines joined. Press `n` on Blue: the editor shows both lines. Press Escape. Open **Pick toppings**: the folded color answer shows `Link it from the README too. …`. In classic, the folded answer's line shows the same preview after `✎ `. Submit and check the session JSONL for the Blue Note with both lines and no Red Note.
   Long first line, in Tern: in a fresh ask, pick Blue and save a Note whose first line is longer than the row (`Back up the old file next to it as settings.json.bak before writing, so a user who downgrades can restore it by hand.`), then a second line `Drop the backup after two releases.`. The row shows the whole first line, wrapped by Tern, followed by ` …`, and not the second line; compare it with the frame `note-long-first-line`.
   Other answer (`ask-other`), in a fresh ask with a recommendation, in each renderer: press Down to the Other row, which opens nothing. Type `Use Redis for now.`: the text area labelled **Other answer** opens with the whole text. Press Shift+Enter, type `Move to SQLite after the beta.`, and shoot the two lines. Press Enter: the row shows `Use Redis for now. …`. Press Space: both lines are back. Press Escape, then Enter: the folded question shows the same preview. omp's plain-terminal painter cuts it to `Other: Use Redis fo…`. On **Pick toppings**, press Space on Ham, open Other with a click in Tern (`$C click "[data-role='omp.ask.card'] .sf-item:nth-child(3)"`) or with Down to the Other row and then Enter in classic, and type two more lines. In Tern, before you save them, stop only this run's omp process with `kill -STOP` while the text area is still open. Type, and check that a shot shows the letters. Then send `kill -CONT`. Save the lines with Enter. Submit and check the session JSONL for `\n` in both answers and `ham` beside the second one.
   Folded Other answer, in a fresh session in each renderer: send `Call the ask tool with five checks`. Tick four checks, save a two-line Other answer, and press Enter to go on. The folded question shows `Other:` first, then three checks and `+2`. Submit and check the session JSONL for the four checks and both lines.
10. Send `Call the ask tool with long text`. Shoot the card at 1000px and 640px wide, best with the reader-terminal-text plugin (`tern-verify start --profile tern-plugins`), whose gaps are smaller. `ask` and `0 of 3` are alone on the first line with the intro under them, a gap separates the text from the first option, "(recommended)" appears only as the **Recommended** tag, and the second question is titled `What should happen to the 9 open exporter tickets?`. Pick the first option, save a Note, and press Enter: the Note shows under the folded options.
11. Automatic forms (`ask-automatic`), in a fresh `automatic` session in each renderer. Send `End the reply with a question`. The Ask card opens with **Repair login** tagged Recommended and nothing picked. Press Space, then `n`, and save a two-line Note. Press Shift+N, save a two-line General note, and submit. In the session JSONL, the next user message holds the pick, the Note, and `Note on the whole form [General note]`, with every line. Send the prompt again, press `?`, and ask a Side question: it is answered. Side questions use the main model, so find its request in `requests.jsonl` by the question's text, not by a model ID. The main conversation in the session JSONL does not hold that text. Press Escape until the card closes: no user message follows, and the turn ends. Then send `End the reply with two yes/no questions`: omp's swipe deck opens. In Tern, open `/extensions`, type `ask`, and press Enter to suspend the `ask` module: the next automatic form is omp's own, with no **General note** button. Resume the module the same way: the card opens again. Repeat both after `/reload`. In the Tern view, `$C agents list` gives the pane the state `waiting_input` while the card is open and `idle` after it closes. In classic, look at the mark on the tab in a shot.
    The card's head says `ask auto` (`Ask auto` in classic); the card of an agent's ask says only `ask`.
    After the reply (`ask-after-reply`), in a fresh session: send `Call the ask tool after the reply`. The reply with its table and diagram stays in the chat, and the card opens under it with only the question. Submit. The chat shows an open Ask row with `Reinstall the fan helper?` and a checked `Reinstall it`, not a bubble, and `requests.jsonl` holds `Reinstall the fan helper? → Reinstall it` with the role `user`. An empty Ask row stays above the reply unless the run's config sets `extensionRenderers.transcriptPresenters: true`.
    Clicks over an open Note (`ask-click-note`), in Tern: pick the first option, press `n`, type a Note, and click the second option. The text area closes, the second option is picked, and the first shows `draft · ` with the Note.
12. Exit omp to flush the transcript, then stop the owned Tern instance and the provider. Keep the screenshots, tree captures, requests, and transcript.

## Gotchas

- The fixture proves host behavior, not model quality. Every request goes to localhost.
- Inspect the classic form in the terminal grid, not through a native form selector.
- Submitting a re-answer can start another model request. Count `main` requests before selecting the tree entry and again before submitting Red.
