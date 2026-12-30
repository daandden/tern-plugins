# English coach

The English coach checks submitted English in the background with `@smol`, without changing the main prompt. It shows a private panel only for corrections. A slip of the current habit opens as a question, and its answer shows after 10 seconds. `/english-coach` opens the dashboard for local Coach memory.

## Sub-features

- `coach-question`: a prompt with a slip of the habit opens as `Your turn`: its first sentence with such a slip, gaps or marks, a hint in the reply's language, and the countdown. Compare Tern with state 1 and classic with state 11 of the Look table in [#64](https://github.com/daandden/tern-plugins/issues/64).
- `coach-answer`: after 10 seconds, or in Tern after a click on the countdown, the whole prompt shows with every fix. In Tern, each asked slip has its reason below the sentence.
- `coach-fix`: Alt+W, a click on a gap, and `/english-coach fix` each open the sentence in the composer's place while the agent works. The countdown stops. Compare Tern with state 2. Enter shows the result: state 3 without the score line, or state 4 without the line about the next review. Tab shows the answer. Esc goes back to the question, and the countdown continues.
- `coach-fix-draft`: the composer draft is unchanged after Enter, Tab, Esc, an Ask card that opens over the field, a new session, and `/reload`. The agent's turn goes on.
- `coach-fix-conflict`: with Alt+W bound in omp's keymap, the panel names `/english-coach fix`.
- `coach-habit`: the first slip that is not spelling or punctuation makes its rule the habit. Later slips of other rules show their corrections at once.
- `coach-reset`: a reset in another pane closes a waiting question within a second.
- `coach-correction`: the coach panel counts the fixes in its head and shows the prompt with marked changes. In Tern, use `$C dump "[data-role^='omp-tools.english-coach.change']"` to locate a change and move the pointer over it. Its hover card shows the changed words and the reason. Classic lists each fix with its reason on its own line below the prompt.
- `coach-extras`: a fix without a reason still shows, and so does a correction whose reply was cut off in its reasons.
- `coach-not-a-mistake`: in Tern, a click on a fix opens a line above the sentence with its reason and `not a mistake`. A click on that takes the fix out of the panel, the head's count, and `/english-coach`, also after a restart. In classic, use `x` on the rule page of `/english-coach`.
- `coach-locked`: while another process has the store locked, the correction shows at once without a question or `not a mistake`, and typing does not stall.
- `coach-correct`: the editor has no coach panel while the check runs or after `No mistakes`.
- `coach-theme`: in Tern, the correction has the frame of the `/btw` panel with a teal rail. Its tag is `coach`, the sentence is the largest text, and its changed words use the theme's deletion and insertion colors. It has no buttons or key boxes. Compare it with states 5 and 14 of the Look table in [#64](https://github.com/daandden/tern-plugins/issues/64), without the natural phrase and without `not a mistake` in the card.
- `coach-limit`: prose over 300 tokens stays quiet, with no coach request.
- `coach-fence`: a short sentence above 500 fenced code lines is checked. The coach request contains a placeholder, not the code, and the panel shows one `[code block, 500 lines]` marker.
- `coach-btw`: one coach request for the question text, with both the correction and the Side question answer visible.
- `coach-command`: `/model coach-smoke/main` removes the coach panel and makes no coach request. The host's handling of the command is not the coach's contract.
- `coach-close`: with the editor empty, Escape removes the panel without altering Coach memory. In Tern, a click on `esc close` does the same.
- `coach-memory`: after `question`, `dashboard`, `report` and `button`, no panel has a line about recurring rules. The dashboard shows `a, an, the` with four prompts and opens its examples and practice.

## How to get to it (user POV)

Submit a prompt in the main interactive editor. The coach starts enabled with a 300-token limit. It does not run in RPC, ACP, print mode, or subagents. The editor keeps focus while the panel shows. Submit another line to replace or clear the outcome.

For live proof, use the local provider below instead of real credentials. It supplies deterministic corrections, not a correction-quality assessment.

## Driving it with tern ctl

Use a fresh `$VERIFY_RUN_DIR` for each renderer. Read [the parent skill](../SKILL.md) first. This recipe uses explicit entry paths and a local provider. Keep the version, typecheck, and instance checks.

1. Set `PROVIDER="$H/english-coach-provider.ts"` using `H` from the parent skill.
2. Start `bun "$PROVIDER" "$VERIFY_RUN_DIR"` as an owned process. Wait for `ready:` and keep its PID. It seeds the agent directory and writes the provider extension and scenario inputs. Requests go to localhost and are recorded in `requests.jsonl`.
3. Start `"$V" start "$VERIFY_RUN_DIR" --profile omp-tools --headless`. Require `dialogs: []`. Size the renderer with `$C size 900 650` to exercise the height cap.
4. Start OMP in the focused pane with this shell command. Use absolute paths and quote any path with spaces.

   ```sh
   cd "$VERIFY_RUN_DIR/data/project" && exec env \
   HOME="$VERIFY_RUN_DIR/data/home" \
   PI_CODING_AGENT_DIR="$VERIFY_RUN_DIR/data/agent" \
   PI_PROFILE= PI_SMOL_MODEL= PI_SLOW_MODEL= PI_PLAN_MODEL= \
   "$OMP_BIN" --no-extensions -e "$VERIFY_RUN_DIR/provider.ts" \
   -e "$CHECKOUT/omp/extensions/generate-image.ts" \
   -e "$CHECKOUT/omp/extensions/english-coach.ts" \
   -e "$CHECKOUT/omp/extensions/btw.ts" \
   --no-skills --no-rules --no-context-files --no-lsp --no-title \
   --offline --thinking off \
   --model coach-smoke/main --smol coach-smoke/coach \
   --config "$VERIFY_RUN_DIR/smoke-config.yml" \
   --session-dir "$VERIFY_RUN_DIR/data/sessions"
   ```

   Create `data/home` before launch. For classic, add `PI_TUI_NATIVE=0` to `env`. For Tern, leave that variable unset. The configuration pins `smol` to the `coach` model, `tiny` to `side`, and `default` to `main`, and disables retry fallback. Only `coach` returns corrections, so a coach that uses another role shows no panel. The project, HOME, and agent directory are fresh. Do not copy user auth or plugin state.

5. Wait for the OMP composer. Setup must not open. Click `.tv-input` if the terminal lacks focus.
6. The first scenario chooses the habit of the run, so start with `question`, which makes it articles. To see marked words in place of gaps, start a run of its own with `paragraphs`. For each scenario below, run `bun "$PROVIDER" "$VERIFY_RUN_DIR" <scenario>` to paste its input, then `$C key Enter` to submit. The helper sends literal bracketed-paste delimiters, preserving multiline input. For `fence`, first choose **Paste inline** in OMP's paste dialog with Down, Down, Enter, wait half a second, then submit with Enter. Do not choose **Attach as local file**.

   | Scenario | Expected panel and request evidence |
   |---|---|
   | `mistakes` | No panel during the provider delay. Then the correction leaves the composer visible. Tern puts reasons on the changed words; classic lists them below. One coach request. |
   | `question` | `Your turn`, `please add ▁ dashboard to ▁ settings page.`, the hint, and a countdown from 10. Then `3 small fixes` with the reasons of both articles. One coach request. |
   | `working` | As `question`, while the main agent streams for 60 seconds. |
   | `asks` | As `question`. After 15 seconds the main agent opens an Ask card. Add `-e "$CHECKOUT/omp/extensions/ask.ts"` to the launch. |
   | `leak` | The same question without a hint, because its hint holds `a` and `the`. |
   | `explain` | The sentence of the baseline, `2 small fixes`, and a Vietnamese reason per fix. One coach request. |
   | `noreason` | Both fixes. `cache work → cache works` has no reason, and no warning shows. |
   | `cut` | The reply stops at its token limit in the second reason. Both fixes show, the second with the part of its reason that arrived. One coach request and no warning. |
   | `correct` | No coach panel. One coach request and one more checked English prompt in memory. |
   | `paragraphs` | In a run of its own it asks about `she have same problem.` with `have` marked. The reply's rewrite keeps the prompt's blank line. The correction marks both paragraphs, and no `unreadable reply` warning shows. One coach request. |
   | `over` | No coach panel and no coach request. |
   | `fence` | The correction shows one `[code block, 500 lines]` marker. The coach request contains `[[COACH_1]]` and no `const value` code. |
   | `btw` | The coach correction and `Local Side question answer.` coexist; exactly one coach request for `why it not work?`. |
   | `model` | No English coach panel and no coach request. |
   | `dashboard`, `report`, `button` | Three questions about the same rule. No panel has a line about recurring rules. |

   In Tern, `$C click "[data-role='omp-tools.english-coach.countdown']"` shows an answer at once. Read the habit and the outcomes with `sqlite3 "file:$VERIFY_RUN_DIR/data/home/.omp/coach/memory.sqlite?mode=ro" "select rule, since from habit; select rule, outcome from questions"`: `ignored` after the countdown, `shown` after the click, `offered` after Escape or a new prompt.

   For `coach-fix`, submit `working`, type a draft, then press `$C key alt+w`. Type with `$C type` and move with `$C key ArrowLeft`. Click a gap with `$C click "[data-role='omp-tools.english-coach.gap']"`. After Enter, `select f.rule, a.outcome from answers a join fixes f on f.id = a.fix_id` holds one row per asked slip, and `requests.jsonl` has no new coach request. For the conflict, write `tui.editor.deleteWordBackward: ["alt+w"]` to `data/agent/keybindings.yml` before the launch.

   Wait for each completed outcome before sending the next scenario. Capture a shot and tree for every scenario. In classic, `$C expect '"<expected text>"'` checks grid text when the tree has no terminal contents. Pair screenshots with `requests.jsonl` and the saved session JSONL. Record request indices before and after each submission, rather than counting the entire file.

7. On the long correction, check that the panel stays above the composer and within the pane width. In Tern, inspect `$C dump '[data-role="omp-tools.panel-body"] > .sf-list-scroll'`. Hover the body and run `$C wheel 0 600`. The capped body must not grow. Classic ends a clipped correction with `… N more lines` and leaves the editor visible.
8. In Tern, after `explain`, hover the second change and capture the card. Click the change: the line with its reason and `not a mistake` opens above the sentence, and the change stays under the pointer. Click `$C click "[data-role='omp-tools.english-coach.reject']"`: the head says `1 small fix` and the sentence shows `work` again. Read `rejected` from `fixes` in `$VERIFY_RUN_DIR/data/home/.omp/coach/memory.sqlite`. Quit omp, start it again in the same home, and check that `/english-coach` lists no `he / it + s`.
9. For `coach-locked`, hold the store with `sqlite3 "$VERIFY_RUN_DIR/data/home/.omp/coach/memory.sqlite"` and `BEGIN IMMEDIATE;` in a process that stays open. Submit `button`, type in the composer while the check runs, and click a fix. Then release the lock.
   For `coach-reset`, submit `question` in this pane, then confirm the reset in `/english-coach` of a second omp with the same home, or run the reset through `openCoachMemory` from a script that sets that home.
10. After the three article corrections, send `/english-coach`. In Tern, capture the centered popup: four stat cards, the `a, an, the` focus card with Open and Practice, and its rule row. Click the row (or press Enter) and check the explanation and the before-and-after word diff; press `p` and answer one practice choice, which marks the right choice in green. In classic, capture the full-screen text dashboard, select `a, an, the` and press Enter; check the observed frequency and the examples, and run one practice exercise. Closing a correction must not change the counts. To check reset, do it only in this disposable home; confirm both the empty dashboard and absence of request traffic.
11. Keep the shots, trees, requests, and session transcript. Record the feature IDs, renderer, and evidence in `notes.md`. Run `"$V" stop "$VERIFY_RUN_DIR"`, then stop the provider PID this run started.

## Gotchas

- Headless Tern ignores `option_as_alt` in `settings.json`, so `$C key alt+w` types `w`. At 1280 by 800, run `$C prefs keyboard`, `$C click 909 185` (**Both** under **Option as Alt**), and `$C prefs close` first.
- Tern's scenario parser does not decode JSON `\u001b` escapes. The input helper emits actual ESC bytes. Plain `type` with embedded newlines submits separate prompts and invalidates the fenced-paste check.
- Repetitive synthetic replies can trigger `completeSimple` stall retries. The fixture uses distinct mistakes so the long-panel scenario tests layout instead of retry behavior.
- A coach request is a `coach` model request whose instructions contain `English teacher`. Side question startup may also make auxiliary skill-hint requests on `smol`. They reach the same model, stay local, and do not count.
- The local provider ignores the real semantic task. It cannot prove the correction quality of a real `@smol` model. A smoke also covers only one real eager/deferred startup order; the input-handler tests cover the two explicit entry-point orders. Keep both proof gaps named in the result.
- Since omp 19.2, `--no-tools` loads no extensions, so the launch leaves it out: with it, omp rejects the `-e` entry points.
