# English coach

The English coach checks submitted English in the background with `@smol`, without changing the main prompt. It shows a private panel only for corrections. A slip of the current habit opens as a question, and its answer shows after 10 seconds. `/english-coach` shows the score of the habit from local Coach memory.

## Sub-features

- `coach-question`: a prompt with a slip of the habit opens as `Your turn`: its first sentence with such a slip, gaps or marks, a hint in the reply's language, and the countdown. Compare Tern with state 1 and classic with state 11 of the Look table in [#64](https://github.com/daandden/tern-plugins/issues/64).
- `coach-answer`: after 10 seconds, or in Tern after a click on the countdown, the whole prompt shows with every fix. In Tern, each asked slip has its reason below the sentence.
- `coach-fix`: Alt+W, a click on a gap, and `/english-coach fix` each open the sentence in the composer's place while the agent works. The countdown stops. Compare Tern with state 2. Enter shows the result: state 3, or state 4 with `comes back in your next review`. Tab shows the answer. Esc goes back to the question, and the countdown continues.
- `coach-fix-draft`: the composer draft is unchanged after Enter, Tab, Esc, an Ask card that opens over the field, a new session, and `/reload`. The agent's turn goes on.
- `coach-fix-conflict`: with Alt+W bound in omp's keymap, the panel names `/english-coach fix`.
- `coach-habit`: the first slip that is not spelling or punctuation makes its rule the habit. Later slips of other rules show their corrections at once.
- `coach-reset`: a reset in another pane closes a waiting question within a second. A prompt submitted before the reset stores nothing after it.
- `coach-other-pane`: a slip that another pane marks as not a mistake leaves the waiting question, the open fix field's result, and an open review within a second. The question or the review goes on without it.
- `coach-neighbours`: two slips next to each other show as two changes, end apart, and "not a mistake" on one leaves the other.
- `coach-correction`: the coach panel counts the fixes in its head and shows the prompt with marked changes. In Tern, use `$C dump "[data-role^='omp-tools.english-coach.change']"` to locate a change and move the pointer over it. Its hover card shows the changed words and the reason. Classic lists each fix with its reason on its own line below the prompt.
- `coach-extras`: a fix without a reason still shows, and so does a correction whose reply was cut off in its reasons.
- `coach-not-a-mistake`: in Tern, a click on a fix opens a line above the sentence with its reason and `not a mistake`. A click on that takes the fix out of the panel, the head's count, and `/english-coach`, also after a restart. In classic, use `x` on the habit page of `/english-coach`.
- `coach-locked`: while another process has the store locked, the correction shows at once without a question or `not a mistake`, and typing does not stall.
- `coach-correct`: the editor has no coach panel while the check runs or after `No mistakes`.
- `coach-theme`: in Tern, the correction has the frame of the `/btw` panel with a teal rail. Its tag is `coach`, the sentence is the largest text, and its changed words use the theme's deletion and insertion colors. It has no buttons or key boxes. Compare it with states 5 and 14 of the Look table in [#64](https://github.com/daandden/tern-plugins/issues/64), without `not a mistake` in the card.
- `coach-limit`: prose over 300 tokens stays quiet, with no coach request.
- `coach-fence`: a short sentence above 500 fenced code lines is checked. The coach request contains a placeholder, not the code, and the panel shows one `[code block, 500 lines]` marker.
- `coach-btw`: one coach request for the question text, with both the correction and the Side question answer visible.
- `coach-command`: `/model coach-smoke/main` removes the coach panel and makes no coach request. The host's handling of the command is not the coach's contract.
- `coach-close`: with the editor empty, Escape removes the panel without altering Coach memory. In Tern, a click on `esc close` does the same.
- `coach-memory`: after `question`, `dashboard`, `report` and `button`, no panel has a line about recurring rules.
- `coach-home`: `/english-coach` shows the habit, this week's score, four weekly bars, and the habits with an example each. Compare Tern with states 6 and 12. Every action works by key in both renderers, and by click in Tern.
- `coach-habit-page`: Enter on a habit opens its page. Compare Tern with state 9. Up and Down walk the examples, also past the four on screen, and so do clicks on the two arrows and on a row. `x` takes the selected fix off the page and out of the score. The line about Vietnamese is gone with another `englishCoachLanguage`.
- `coach-stay-skip`: `p` makes any opened habit current and stays on it, `Spelling` included. A second `p` lets the coach move on again. `s` on the page of the current habit opens the next one.
- `coach-moves-on`: after two whole weeks at 90%, opening `/english-coach` shows the next habit.
- `coach-score`: right uses and slips count only for a prompt with a valid list of right uses. The panel shows this week's score once every asked slip is right.
- `coach-known`: from 75% on, a question has no hint.
- `coach-review`: the home page counts the due sentences, and `r` or a click on that line starts a review. Compare the question with state 7 and the end with state 13. Enter checks an answer without a coach request, Tab shows the answer, and Esc goes back to the home page with the rest still due.
- `coach-review-kept`: the store holds the sentence of a slip with `[code]`, `[path]` and `[link]` in place of protected text. It holds no sentence over 300 characters, and nothing that was typed as an answer. "Not a mistake" and a right answer at 32 days delete the sentence.
- `coach-phrase`: `more natural`, the corrected sentence with the phrase in bold, and `+ keep` below the fixes. Compare Tern with state 5. Classic names `/english-coach keep`. A clean prompt, a question before its answer, a locked store, and a suggestion that repeats a fix show none.
- `coach-phrase-keep`: a click on `+ keep` and `/english-coach keep` each change it to `kept` and leave the panel open. During a question the command only shows a notice, and the countdown goes on.
- `coach-phrases-page`: `f`, or a click on the phrase line of the home page, opens state 10. Up, Down and a click select, and `x` removes by key and by click.
- `coach-phrase-review`: a due phrase asks as in state 8, with a clue such as `w___ me t______`. Another slip left in the sentence does not count against it.
- `coach-phrase-uses`: each later prompt with the phrase adds one use. The third one deletes its sentence, and the phrase stays listed.
- `coach-reset-command`: `/english-coach reset` asks first, and deletes the scores with everything else.

## How to get to it (user POV)

Submit a prompt in the main interactive editor. The coach starts enabled with a 300-token limit. It does not run in RPC, ACP, print mode, or subagents. The editor keeps focus while the panel shows. Submit another line to replace or clear the outcome.

For live proof, use the local provider below instead of real credentials. It supplies deterministic corrections, not a correction-quality assessment.

## Driving it with tern ctl

Use a fresh `$VERIFY_RUN_DIR` for each renderer. Read [the parent skill](../SKILL.md) first. This recipe uses explicit entry paths and a local provider. Keep the version, typecheck, and instance checks.

### Readiness

Run these before the journey, in a fresh `$VERIFY_RUN_DIR` with the local provider and no credentials. Give each command 60 seconds. Save the output under `$VERIFY_RUN_DIR`.

1. `coach-runtime`: Run `command -v bun omp sqlite3` and `test -x "$V"`. Restore with `(cd "$CHECKOUT/omp" && bun install --frozen-lockfile --ignore-scripts)`, then require `test -x "$CHECKOUT/omp/node_modules/.bin/tsgo"`. The recipe needs no other Restore. Then run [Doctor](../SKILL.md#doctor).
2. `coach-target`: Define `guard() { test "$(realpath "$1")" = "$CHECKOUT/omp/extensions/english-coach.ts"; }`. The launch's path, `guard "$CHECKOUT/omp/extensions/english-coach.ts"`, exits 0. Make a disposable wrong target with `ln -s "$VERIFY_RUN_DIR" "$VERIFY_RUN_DIR/wrong-coach"`. `guard "$VERIFY_RUN_DIR/wrong-coach"` exits 1, and `readlink` still prints `$VERIFY_RUN_DIR`. Remove that link.
3. `coach-fixture`: Set `P="$VERIFY_RUN_DIR/probe"` and run `mkdir -p "$P/data/home" && bun "$H/seed-coach.ts" "$P" first-days`. `sqlite3 "$P/data/home/.omp/coach/memory.sqlite" "select rule from habit"` prints `articles`. Remove `$P` with `rm -r "$P"`, also after a failure, and require `test ! -e "$P"`. The seed's output remains.
4. `coach-controller`: Follow steps 1 to 5 of the journey, then submit the `question` scenario. `$C tree` shows `Your turn`. Click the countdown: `$C tree` shows `3 small fixes`. `requests.jsonl` holds one request of the model `coach`, and `select outcome from questions` in the run's store prints `shown`. This is the request, reply, click, and store that the journey uses. In classic, use `$C expect`, and wait 10 seconds for the answer in place of the click: the outcome is then `ignored`.

Stop the provider and the Tern instance after a failed probe too. After a pass, the journey can go on in the same session.

### Journey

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
   | `long` | The question on a sentence of 322 characters. Fix nothing: the result has no line about the next review, and `sentences` gets no row. |
   | `wordy` | One slip of `articles` in a sentence of 268 characters, with an identifier of 64 characters, long Vietnamese texts, and a long phrase. |
   | `neighbours` | `these file is ready to merge` with `file files` and `is are` as two changes. In a run of its own it asks about `file` alone. Write `these files is ready to merge`: the slip is right. |
   | `about` | `we discuss about the plan today` with `about` marked, in a run of its own. The answer `foo` is `One to look at`. |
   | `moved` | `please explain this to me` with its fix, without a phrase. |
   | `span` | `please add ▁ zebra page`. The fix quotes both sentences, but `memory.sqlite` holds `zebra` and not `giraffe`. |
   | `leak` | The same question without a hint, because its hint holds `a` and `the`. |
   | `explain` | The sentence of the baseline, `2 small fixes`, a Vietnamese reason per fix, and `can you walk me through how the cache works?`. One coach request. |
   | `natural` | As `question`, and the answer has `it should give a yearly breakdown`. |
   | `repeat` | As `explain`, without a phrase, because the suggestion repeats a fix. |
   | `longphrase` | A phrase on a sentence of 300 characters or more. After `+ keep`, its row in `phrases` has no `sentence_id`. |
   | `say` | No panel. One more row in `phrase_uses` if `walk me through` is kept. |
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
   For `coach-reset`, submit `question` in this pane, then confirm `/english-coach reset` in a second omp with the same home, or run the reset through `openCoachMemory` from a script that sets that home.
   For `coach-other-pane`, submit `question` and press Alt+W, or open a review question. Then run `update fixes set rejected = 1 where id = <id>` with `sqlite3` on the store of the run. That is the write of "not a mistake" in another pane, and its trigger runs too.
10. For the home page, fill the store before `/english-coach`:

    ```sh
    bun "$H/seed-coach.ts" "$VERIFY_RUN_DIR" score
    ```

    The script writes past weeks and a current habit through the checkout's own Coach memory, and prints what the home page reads. It needs `data/home` and a store without prompts, so run it before the first scenario, or after `/english-coach reset`. OMP can stay open. Prompts that you submit later go on with the same score, because the script uses the provider's model name.

    | Seed | Expected home page |
    |---|---|
    | `score` | `64%`, `right 14 of 22 times in your own prompts`, bars of 41%, 48%, 55% and 64%, and five habits at 31, 21, 16, 9 and 7 in 100. Compare the look with state 6, whose rates differ. |
    | `first-days` | `first days`, `Counting your prompts`, `4 places seen that need a, an or the`, no bars. Compare with state 12. |
    | `thin` | `4 of 6` without a percentage, a week with `4/6` and no bar, and an empty week. |
    | `model-change` | A line with yesterday's date says that the checking model changed. Older weeks are empty. |
    | `habit` | 64%. Enter opens state 9: `working on this since` 16 days ago, `add a dashboard`, `move the card`, `in the menu`, `restart the service`, and `right 14 of 22 times this week · 11 of 20 last week`. |
    | `moves-on` | `Working on Verb endings`. Before the page opens, `select rule from habit` still gives `articles`. |
    | `review` | The score of `score` with four habits, and `5 sentences to review  2 min`. |
    | `review-known` | 90%, and five due sentences. The two of the habit have no hint. |
    | `phrases` | The score of `score`, five due sentences, and `12 phrases kept  4 used in your own prompts this week`. The phrases page has `used 3×`, `used 2×`, `used 1×` and `not yet`. |
    | `full` | 100 due sentences as `5 at a time, 2 min`, 50 phrases, 12 habits, and long examples. |
    | `known` | 90%. Then `question` shows no hint, and its answer keeps the reasons. |

    To extend the script, add a scenario to `scenarios`. Each prompt has `daysAgo`, `right` (leave it out for a prompt without a list), `slips`, `example` and `model`. A prompt with `kept` has its text and the model's reply instead of `slips`, so its sentences are kept, and `reviewed` counts the reviews it was right in. A `Natural:` line in that reply keeps its phrase, and `says` lists the kept phrases that a later prompt uses. The store's clock follows `daysAgo`, and the habit starts a day before the first prompt. Keep new fields optional. On a Monday, `model-change` puts yesterday in last week's bar.

    Select with Up and Down, open with Enter, and leave with Escape. In Tern, do the same by click: `[data-role='omp-tools.coach.habit']` is a row, `[data-role='omp-tools.coach.hint']` an action, and `[data-role='omp-tools.coach.hint.end']` close or back. On a habit page, `[data-role='omp-tools.coach.fix']` is an example that is not selected, `[data-role='omp-tools.coach.fix.sel'] [data-role='omp-tools.coach.hint.end']` is `the coach was wrong`, and `[data-role='omp-tools.coach.foot'] > :nth-child(2)` and `:nth-child(3)` are `p` and `s`. Read `pinned_rule` from `memory` and `rule, since` from `habit` after each. Capture the light theme and a 520px window.
11. After `score`, submit `question` and write both fixes. State 3 has its score line: `right 14 of 24 times this week` beside a short teal bar. With one slip left, the panel has no score line. Then submit the scenarios below, and read the counts with `sqlite3 "file:$VERIFY_RUN_DIR/data/home/.omp/coach/memory.sqlite?mode=ro" "select check_id, model, right_uses from scores order by id desc limit 1; select count(*) from checks"`.

    | Scenario | Expected count |
    |---|---|
    | `uses` | No panel. Two right uses: `a hour` fails the form test. |
    | `listed` | One slip and two right uses: `the moon` is not in the prompt. |
    | `unlisted`, `cutlist` | One more row in `checks`, none in `scores`, and the question still shows. |
    | `correct` | A row with zero right uses. |
12. Send `/english-coach reset`. Escape keeps everything and closes the popup. `y`, or a click on `y delete Coach memory`, empties `checks` and `scores` and shows the empty home page. Then write text over `memory.sqlite`: `/english-coach` says that Coach memory is unavailable. Do both only in this disposable home, and check that no request was made.
13. For `coach-review`, start a run with the `review` seed and open `/english-coach`. Press `r` and type each answer with `$C type`. Right answers bring the sentences back in 4, 16, 4, 8 and 4 days, in an order that puts the two of the habit first. Leave one slip as it was, write one another way, such as `check this comment before you merge`, and use Tab once. Press Escape after two answers: the home page counts three. In Tern, `$C click "[data-role='omp-tools.coach.due']"` starts again. Read the dates with `sqlite3 "file:$VERIFY_RUN_DIR/data/home/.omp/coach/memory.sqlite?mode=ro" "select r.days, date(r.due_at / 1000, 'unixepoch', 'localtime'), s.correction from reviews r join sentences s on s.id = r.sentence_id"`.
    To review a prompt that you submitted live, make its slips due with `update reviews set due_at = 0`. For the last step, set `days = 32, due_at = 0` on one sentence and answer it right: the end page says `leaves review`, and the sentence is gone from the file. Check that `scores` did not change and that no request was made.
14. For `coach-phrase`, start a run with the `phrases` seed and open `/english-coach`. In Tern, `$C click "[data-role='omp-tools.coach.kept']"` opens the page, `[data-role='omp-tools.coach.phrase']` is a row that is not selected, and `[data-role='omp-tools.coach.foot'] > :nth-child(2)` is `x`. Press `r`: the third question is `can you explain me how the cache work?`. Then submit `explain` and click `$C click "[data-role='omp-tools.english-coach.keep']"`. Submit `say` three times and read `select p.phrase, p.sentence_id, p.days, date(p.due_at / 1000, 'unixepoch', 'localtime'), (select count(*) from phrase_uses u where u.phrase_id = p.id) from phrases p`. The seed already keeps `walk me through`, so remove it first to see `+ keep` store a new one.
15. Keep the shots, trees, requests, and session transcript. Record the feature IDs, renderer, and evidence in `notes.md`. Run `"$V" stop "$VERIFY_RUN_DIR"`, then stop the provider PID this run started.

## Gotchas

- Headless Tern ignores `option_as_alt` in `settings.json`, so `$C key alt+w` types `w`. At 1280 by 800, run `$C prefs keyboard`, `$C click 909 185` (**Both** under **Option as Alt**), and `$C prefs close` first.
- Headless Tern also ignores the font settings. For the look of the baselines run `$C font-family`, `$C ui-font` and `$C code-font` with `'"IosevkaTerm Nerd Font Mono"'`, then `$C font-weight 600` and `$C ui-font-size 13`.
- Give each run a new directory. An omp daemon of an earlier run can outlive it for a while, and a second run in the same path then stops with `Daemon authentication failed`.
- For a short pane, run `$C size 1280 480` with the `full` seed. Walk down the habits and the phrases: the selected row stays above the footer.
- Tern's scenario parser does not decode JSON `\u001b` escapes. The input helper emits actual ESC bytes. Plain `type` with embedded newlines submits separate prompts and invalidates the fenced-paste check.
- Repetitive synthetic replies can trigger `completeSimple` stall retries. The fixture uses distinct mistakes so the long-panel scenario tests layout instead of retry behavior.
- A coach request is a `coach` model request whose instructions contain `English teacher`. Side question startup may also make auxiliary skill-hint requests on `smol`. They reach the same model, stay local, and do not count.
- The local provider ignores the real semantic task. It cannot prove the correction quality of a real `@smol` model. A smoke also covers only one real eager/deferred startup order; the input-handler tests cover the two explicit entry-point orders. Keep both proof gaps named in the result.
- Since omp 19.2, `--no-tools` loads no extensions, so the launch leaves it out: with it, omp rejects the `-e` entry points.
