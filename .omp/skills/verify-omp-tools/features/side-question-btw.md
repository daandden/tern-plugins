# Side question with /btw

`/btw <question>` in the main editor asks a Side question. It has the enabled file tools plus Keenable search and fetch when both are connected at thread start. The answer shows in a panel above the editor, and the editor keeps focus. The answer's text and its tool calls show in the order they happened. Each group of calls folds into one "N tool calls" line. A later `/btw` follows up in the same thread. The next main prompt ends the thread and clears the panel. The main agent never sees a Side question. A thread starts from the saved transcript on the branch selected in `/tree`. It includes saved eval state and knows which main calls are still open. Bare `/btw` still opens omp's own BTW history.

## Sub-features

- `btw-answer` answers using a read-only tool and shows the panel.
- `btw-lsp` looks up a definition through `lsp`, called as a tool or as a bash command, and refuses `rename`.
- `btw-fold` folds each group of tool calls; `t` (or a click on a line in Tern) opens and folds them.
- `btw-order` shows text written before a tool call above its "N tool calls" line, and the answer after it.
- `btw-follow` keeps a later `/btw` in the same thread, also after Esc closed the panel.
- `btw-cancel` cancels a running answer with Esc; the next Esc closes the panel.
- `btw-tools` executes only enabled file reads and the two Keenable reads. The shared catalog can name other tools without granting permission.
- `btw-usage` records each Side request once and shares the main prompt cache on the first request.
- `btw-agent` reads `agent://<id>` of a main-session agent that is still running and has no output yet.
- `btw-main-ends` ends the thread at the next main prompt; an answer still running finishes and shows first.
- `btw-private` keeps Side questions out of the main transcript.
- `btw-seed` starts a thread from the saved transcript: after compaction, after a `/tree` jump with or without a new prompt, and with a call still pending.
- `btw-look` in Tern draws the thread as omp's own asides: an accent line beside the question and answer, no box, text at the terminal's font size and row height (the Ask card's under reader-terminal-text), the answer in the main text color, up to three earlier questions folded to one line each, and tools that show on hover. The last line stays clear of the composer's context gauge.
- `btw-reader` opens the whole thread with `e` (F5 while the Ask card has focus) or the expand tool: a centered popup in Tern, a scrolling sheet in classic. Esc closes only the reader; the panel stays.
- `btw-ask-card` answers from the Ask card with request-local draft context.

## How to get to it (user POV)

- Type `/btw <question>` in the main editor and press Enter (Tern view or classic TUI).
- While the Ask card waits, press `?` on an option (Alt+/ in a text field or Note), type the question, and press Enter.
- Press `t`, `c`, `f`, or Esc while the panel shows and the empty composer has focus. In Tern, use the Copy and Fold controls when the Ask card has focus.
- Click the "N tool calls" line (Tern view only).

## Driving it with tern ctl

### Readiness

Use the local Ask session with no credentials. Give each command 15 seconds. Save output under `$VERIFY_RUN_DIR`.

1. `btw-runtime`: Run `command -v bun omp tern` and `test -x "$H/native-ask-omp"`. If needed, restore with `cd omp && bun install --frozen-lockfile --ignore-scripts`. From the checkout, run `test -x omp/node_modules/.bin/tsgo` and Doctor.
2. `btw-target`: Run `"$H/native-ask-omp" "$VERIFY_RUN_DIR" setup`. Check `test "$(realpath "$VERIFY_RUN_DIR/data/home/.omp/plugins/node_modules/omp-tools")" = "$CHECKOUT/omp"`. Repeat with an empty disposable directory in place of the link. Require a non-match, then remove the empty directory with `rmdir`.
3. `btw-fixture`: In `data/project`, run `file=$(mktemp ./probe.XXXXXX); trap 'rm -f "$file"' EXIT; echo probe > "$file"; cat "$file"; rm "$file"; test ! -e "$file"` in a subshell. Require `probe` and keep the log.
4. `btw-controller`: Start the local Ask provider as a named service unique to the run with `ready:`, then start the headless Tern profile and launch the session. Send `Reply with only: ok` with `$C type` and `$C key Enter`. Require `ok` in `$C tree` and a `main` request in `requests.jsonl`. For the Ask path, send `Call the ask tool please`, pick Blue and submit. Check the tool result for `blue`. Stop the owned service and Tern instance after the drive, even on failure.

### Journey

Preconditions:

- Baseline from `README.md`, including one answered main prompt.

- Answer. Send `/btw which extensions does omp/package.json register? read it`. Wait for a folded tool-call row and the answer in the panel, and capture `$C shot btw-answer`. Tern shows the `btw` tag and the question as the title; classic shows `/btw <question>` in the heading of the box. Neither renders the question as a chat bubble.
- Scroll body. In Tern, capture `$C tree '[data-role="omp-tools.panel-body"]'` with the Side answer visible. The list is the panel's body, below the heading and above the key hints.
- Fold. In Tern, one tool call shows as the line `1 tool call · read <path>`, and `t` changes nothing. In classic, or after an answer with several calls in one group, run `$C key t` and `$C shot btw-fold-open`. The fold shows `read <path>` under it. In Tern, `$C click '.sf-section-head'` toggles the same line.
- Order. Run `$C type '"/btw First write one short line saying you will check omp/package.json. Then read it. Then say which test runner it uses."'` and `$C key Enter`. When the answer is done, run `$C shot btw-order`. The panel shows the short line, then the `1 tool call` line, then the answer naming `bun test`.
- Follow-up. Run `$C key Escape` (the panel closes), then `$C type '"/btw what file did you read for my first side question? one line, no tools"'`, `$C key Enter`, `sleep 20`, `$C shot btw-follow`. The answer names `omp/package.json`, the earlier turns show in the panel, and the Side question listing in `../SKILL.md` still shows the same single new `SideQuestion-*.jsonl` with every `<btw>` prompt.
- Look and reader. After the follow-up, capture `$C shot btw-look`: the accent line, the earlier question as one folded line, the latest question with `esc close` at its end, and the answer in the bright text color. Press `$C key e` and capture `btw-reader`: Tern shows a centered popup with the title `Side question`, `N turns · private` beside it and the key hints at the end of the title row; classic shows a `/btw · N turns` sheet. `$C key Escape` closes the reader, and the panel is still in `$C tree`.
- Cancel. Send `/btw read README.md and summarize every section in detail`. While the answer is running, press Esc with the empty composer focused. Capture `Cancelled`. Press Esc again; the panel goes away.
- Tools. Run the [Keenable roster probe](#keenable-roster-probe).
- Usage. With explicit approval, run a large synthetic main turn on Opus. Ask a Side question that reads one local fixture. Compare the first `side-question` cache read to the previous warm main input prefix. Target a gap no larger than 2,048 tokens. Repeat during a streaming main reply and record the tool continuation separately. Report the model, input, cache reads and writes, output and cost for each request. Never reuse real conversation text as fixture data.
- Agent. Run the same helper with `VERIFY_PROBE=agent` and send `Use the task tool to spawn exactly one subagent named Sleeper (agent: task). Its task: run bash \`sleep 120\`, then yield the word done. Do not wait for it: right after spawning, end your turn with one short line.` `agent.json` shows `read agent://Sleeper` as `done`, and the answer quotes `# Sleeper (running)`.
- Main prompt ends it. With a thread open, run `$C type '"Reply with only: done"'`, `$C key Enter`, `sleep 15`. The Side question listing shows no new `SideQuestion-*.jsonl` and the panel is gone. A new `/btw` answers as a first question: the panel shows only the new turn.
- Running answer at a main prompt. Run `$C type '"/btw how many lines does AGENTS.md have? read it"'` and `$C key Enter`. While `$C tree` contains `to cancel`, send a main prompt, then `sleep 25`. The main reply and the Side answer both show, and the `SideQuestion-*.jsonl` is gone. The next main prompt clears the panel.
- Private. `jq -c 'select(.type=="message") | .message.role' <main session>.jsonl` and a read of the main transcript show no Side question text.
- Seed (`btw-seed`). Use the [shared launch](../SKILL.md#launch) with a local provider that records the full messages for each request. Configure these replies and start each case in a new session:
  - `Run the eval please`: call `eval` with `language: "js"` and `globalThis.counter = 41; "counter is " + (counter + 1)`, then acknowledge the result.
  - `Say alpha`, `Say beta`, and `Say alpha again`: reply with the requested text. For the compaction request, reply with a distinct summary you can find in the Side request.
  - `Call the small ask please`: call `ask` with a two-option radio form, then acknowledge the result.
  - The pending non-`ask` case needs a `bash` call with `sleep 60`. Side requests can return plain text without tools.

  Compare each captured Side request with the main request for the same history.
  - Compaction. Before launch, add `compaction:` and an indented `keepRecentTokens: 1` to `$OMP_CONFIG`. Send `Run the eval please`, `Say alpha`, `Say beta`, compact the session (`/compact`), then send `/btw what do you see?`. The Side request starts with the summary and holds the kept turn and the `Eval runtime state is host-retained` reminder the next main request also holds. It contains nothing from before the summary.
  - Tree, then a prompt. Send `Run the eval please`, then a turn on another subject (`Call the small ask please` and answer it). `/tree` back to the eval answer, send `Say alpha again`, then `/btw what do you see?`. After its system prompt, the Side request holds the same messages as the main request for `Say alpha again`, then that turn's reply and the `<btw>` prompt; nothing from the abandoned turn.
  - Tree, no prompt. Do the same `/tree` jump and ask `/btw` at once. The Side request ends at the selected eval answer and its saved eval state, then the `<btw>` prompt; nothing from the abandoned turn.
  - Pending call. The [local Ask session](native-ask.md#local-native-ask-session) can hold an `ask` while you ask a Side question from the card. For another tool, make the provider call `bash` with `sleep 60` and ask `/btw` from the composer. Check the Side request for the still-open result; no later Side request should call that tool again.

### Keenable roster probe

Set up the [local native ask session](native-ask.md#local-native-ask-session) and start its provider. Do not launch the interactive session. Set `find.enabled: on` in `"$VERIFY_RUN_DIR/data/agent/config.yml"`. In the isolated agent directory, configure only the local `keenable` stand-in:

```sh
jq -n --arg bun "$(command -v bun)" \
	--arg server "$CHECKOUT/omp/test/helpers/keenable-mcp.ts" \
	--arg log "$VERIFY_RUN_DIR/mcp.jsonl" \
	'{mcpServers:{keenable:{type:"stdio",command:$bun,args:[$server,$log]}}}' \
	>"$VERIFY_RUN_DIR/data/agent/mcp.json"
```

Copy the Side question probe as [Helpers](../SKILL.md#helpers) describes. From `"$VERIFY_RUN_DIR/data/project"`, launch RPC:

```sh
VERIFY_PROBE=tools VERIFY_PROBE_LOG="$VERIFY_RUN_DIR/tools.json" \
	"$H/isolated-omp" "$VERIFY_RUN_DIR" "$OMP_BIN" --mode rpc --offline \
	--no-extensions -e "$VERIFY_RUN_DIR/provider.ts" \
	-e "$CHECKOUT/omp/extensions/verify-side-question-probe.ts" \
	--model vfix/main --session-dir "$VERIFY_RUN_DIR/data/sessions"
```

Send `{"id":"p1","type":"prompt","message":"Reply with only: ok"}` on stdin. Wait for `prompt_result` and `tools.json` before closing stdin. If launching RPC inside an isolated Tern pane, put the command and input in a run-local script. Pass the script path to `tern-verify type`, which rejects double quotes in the command line.

In `tools.json`, check that the thread permits `read`, `grep`, `glob`, `find` and both Keenable operations. Check the completed `read` of `side-fixture.txt`. Compare the first Side request in `requests.jsonl` with the main request. The tool definitions must match. The private prompt lists the permitted subset.

### During the Ask card

Run the [local Ask session](native-ask.md#local-native-ask-session) once in Tern and once with `PI_TUI_NATIVE=0`. Use fresh sessions. The open turn has a saved transcript, so skip the baseline prompt.

1. Send `Call the ask tool for Side questions`. Move to Blue with Down and pick it with Space. Press `n`, type `PrivateNote-407`, and press Enter to save. Open **General note** with Shift+N, type `PrivateGeneral-963`, and save with Enter.
2. Press `?` and type `Read the local fixture` (the editor starts empty). Press Enter. Wait for `Local Side read answer.` and the folded tool-call row. Capture the Ask card and Side panel together.
3. Open **General note** with Shift+N, press Alt+/, and send `Check the follow-up`; press Esc to keep the Note. Wait for `Local Side follow-up answer.`. Both turns remain in the panel. In Tern, use the Fold control and verify it becomes a one-line note; unfold it again.
4. Tab to Submit and press Enter. Verify `color: blue`, the saved option Note and the General note in the `ask` result. Ask a follow-up from the restored composer and verify that it still sees the same thread.
5. In `requests.jsonl`, the in-card Side requests have a pending `ask` call and the `PrivateNote-407` and `PrivateGeneral-963` markers in the draft, not in a submitted result. Neither Side question nor answer belongs in the main transcript. A later composer Side question gets no separate Ask draft.
6. Repeat the in-card follow-up at 340 by 620 with a long, realistic
   question. Require the Side note and the Ask card not to overlap. At
   320 by 620, open the General note, paste five lines, click Save, then
   use Submit. Capture the Note editor and action row and check all five
   lines in the result. In classic, use F8 and F9 to drive the folds while
   Ask has focus; F7 copies the latest answer.

For the native `/tree` form or a `native` baseline, the composer still sits below the form. Esc leaves its focused controls for the composer; Shift+Tab returns to the form. This route cannot read unsent native form state.

## Gotchas

- While a main reply streams, the Side question sees the current partial reply. Later steps can see more of it.
- The Side question's thread file (`SideQuestion-<uuid>.jsonl` under `$TMPDIR/omp-side-question-*/`, never in the sessions dir) exists only while the thread lives. Read usage from the main session's `model_usage` entries with `purpose: "side-question"` instead (`jq -c 'select(.type=="model_usage" and .purpose=="side-question") | .usage' <main session>.jsonl`).
- `t` and Esc pass through while the composer has text or another component has focus. Esc is the default `app.interrupt` key. If the user's keybindings change it, use that key.
- Bare `/btw`, a focused subagent view, and RPC go to OMP's own `/btw`; they are not this feature.
- Classic TUI (`PI_TUI_NATIVE=0`) and the Tern view are separate entry points.
- `/btw` starts on the main model. The private mirror owns automatic retry and model fallback.
- For retry and terminal-error proof, use an owned finite chain. Inherited default chains can revisit earlier failed models and keep switching until Esc; Side questions deliberately preserve OMP's policy. Model-specific empty terminal chains prevent that inheritance.
- Provider transport retries precede the session-level recovery events. A panel showing `Answering…` before the first retry event does not establish a missing fallback.
- Compare a shared request with the live main prefix. Only fallback uses the saved mirror transcript and its own eval runtime notices.
