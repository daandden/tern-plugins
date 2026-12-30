# Side questions

A Side question uses the main session for inference and a restricted mirror
for private history, tool execution and recovery. The mirror follows `/tan`.

- **Availability.** `sideQuestionsAvailable` needs a main agent
  (`ctx.agent.kind === "main"`), a session file, and a live session in
  `AgentRegistry.global()` with a model. Without them, `/btw` falls through
  to native.
- **Fork.** `SessionManager.forkFrom` copies the main transcript into
  `$TMPDIR/omp-side-question-<random>/SideQuestion-<uuid>.jsonl`. It stays
  outside the sessions tree because omp-stats and the Agent Hub scan that
  tree and counted the fork's usage a second time. Dispose deletes it.
- **One constructor.** Build the mirror only with `createMirrorSession`. Its
  input type has no `systemPrompt`, tool list, or plain-string cache key, so
  the old wiring fails typecheck.
- **Tools.** `restrictToolNames` limits the mirror to enabled `read`, `grep`,
  `glob`, `find`, and `lsp`, plus two explicit custom tools when available. It
  excludes `web_search`, ambient MCP, IRC, and other extension tools. It also
  turns LSP off, so the mirror sets `enableLsp`, and omp then keeps `lsp` to its
  read-only actions (`lspReadOnly`): rename, code actions, reload and raw
  requests fail. Its `denied` tool answers every blocked call with the allowed
  names. Register it through `customTools`: omp rebuilds the active tools from
  its registry, for example for a backup model, and drops a tool added with
  `agent.setTools`. `SideTopic` leaves it out of the requests a backup model
  gets. The `/btw`
  prompt lists the actual roster and says when search and fetch are unavailable.
- **Keenable.** At thread start, `createMirrorSession` uses `MCPManager.instance()`
  to look up `mcp__keenable_search_web_pages` and
  `mcp__keenable_fetch_page_content` on the main connection. Both must belong
  to server `keenable`. The mirror uses `allowRestrictedCustomTools` to offer both
  with their original schemas and descriptions, or neither. Each call looks up
  its exact name and server again in the owner's tool list. A disconnect leaves
  the current thread's roster intact, but calls report that Keenable is
  unavailable. The next thread reads the manager again. The mirror does not open
  an MCP connection. Each forwarded call has a unique invocation ID tracked in
  a separate Side scope, so a catalog change announced during the call does not
  add tools to the main agent's roster. Its headless approval gate rejects
  explicit deny and prompt rules without calling the server. The main connection
  owns reauthentication.
- **Fallback cache key.** Mirror requests across threads share
  `sideQuestionCacheKey`, sent as `providerPromptCacheKey` and Codex
  `parentSessionId` over SSE (`preferWebsockets: false`). A later thread's
  first request read the earlier thread's prefix in 10 of 10 Codex runs,
  against 0 of 5 on a new websocket with the same key. Anthropic reused it
  either way.
- **Session wiring.** The mirror gets subagent settings, the parent's prepared
  extensions, and `main.costGate`, as in `/tan`. It is a child session
  (`parentTaskPrefix`, so it binds no process-wide state).
  `localProtocolOptions` snapshots the main session's artifacts dir and
  session id so `local://` (pasted images, large pastes) resolves; the fork
  copies no artifacts.
- **Registry.** `SideQuestionRegistry` is its own `AgentRegistry`, outside the
  Agent Hub so nothing can message or list the mirror. Its `get` and `list`
  fall back to `AgentRegistry.global()`, because `read agent://<id>` resolves
  a running agent with no output through the reader's registry.
- **Seed.** The mirror's messages come only from the fork file. OMP persists
  the eval state a history rewrite adds (`/tree`, compaction) since 18.18.2,
  so the file holds what the main agent sees. `open` reads the main leaf
  before the flush and moves the fork onto it with `branch()`, because
  `forkFrom` ends on the file's last entry and a `/tree` move is not written
  to the file. A leaf missing from the copy fails the open, so the mirror never
  answers from another branch. Accepted transformation: after the copied
  history, the mirror's own session adds notices about its own runtime (no
  eval runtime is retained for the mirror; eval prelude tools such as
  `ratchet` are unavailable). They are not in the main transcript.
- **Pending calls.** Only calls the main turn is still running get a
  still-open result in the fork (`ask`: the user is answering now; others:
  still running; both say not to call it again): those of the selected
  branch's last reply that are in `runToolCallIds` while the main session
  `isStreaming`, read before the flush. An "aborted" result made the model
  ask the user again. Other unpaired calls get no result, so the mirror's
  context drops them as the host drops interrupted calls
  (`buildSessionContext`). The fork skips `repairInterruptedTail`, which
  repairs the file's last branch instead of the selected one and returns an
  "outcome is unknown" error that does not say to wait.
  A Side question from the composer sees the pending ask, not its unsent answers.
  A Side question from the Ask card receives draft answers and Notes for that
  request only. The mirror's context transform supplies the draft without
  adding it to the fork's prompt history or the main conversation.
- **Main model.** `SideTopic` sends each step through `runEphemeralTurn` with
  the main model, prompt cache key and definitions. The detached history starts
  at the first Side question. A new topic key follows a failed request.
  On omp 19.5.1, `onUsage` receives structured calls before the host filters
  them. The mirror receives them only after a successful return. Its normal
  message events record usage because supplying `onUsage` replaces host journaling.
- **Request ownership.** `registerSideNotice` requires both an async request
  scope and a unique marker on the first private question. It replaces the
  adjacent no-tools reminder and removes the marker. Never search the main
  transcript for a reminder to replace. A missing match invalidates the reply.
- **Dispatch.** The shared catalog does not grant permission. Only names in
  the restricted mirror can run. `sideCommand` translates a single `lsp`,
  search or fetch command into a call of that tool before schema and permission
  checks, because omp can offer these tools to main only as bash commands.
  No shell runs. Nothing limits the number of tool steps. A cancel ends a model that keeps calling tools.
- **Recovery.** A failed provider response enters the mirror's normal retry
  policy. Its backup sees the question and completed results, without repeating
  prior successful steps or switching the main conversation's model.
- **Thread rules.** A thread rejects a question while one runs, and `ask`
  rejects an already-aborted signal before any request. After a cancelled
  question, the next prompt tells the mirror not to answer it.
- **Cache misses.** `SideQuestionCache` gives each thread a tracker that flags
  a request reading more than 2048 tokens below the expected cached prefix:
  the thread's previous request on that provider and model, or for a first
  request, the earlier thread's first request on that route while the
  selected entries since the last compaction still start with the ones it saw
  (`sharedPrefixPrompt`). It counts only when the request wrote cache
  (`cacheWrite > 0`, never on Codex) and shows `⊘ cache miss · N tokens` only
  while `display.cacheMissMarker` is on.
- **Usage.** `recordSideQuestionUsage` writes each mirror request to the main
  session's ledger as `model_usage` with purpose `side-question`. The first
  request of a topic replays the main conversation, so its entry has
  `conversationReadAt`, as in native `/btw`: omp then counts its cache read
  as a use of the main prompt cache and knows how long that cache lasts.
  `forwardSideQuestionUsage` wraps the fork's `appendModelUsage` and copies
  every entry the mirror records off its transcript (cache warms, judge calls)
  as `side-question:<purpose>`. Session cost counts them after the fork file is
  gone, and none is a message.
- **Cache warming.** OMP's warming stays on: an idle panel on a 5-minute tier
  is warmed like the main session. 1-hour entries outlive the 30-minute idle
  window, so they are not.
- **Streaming.** `answerInto` keeps message starts, text, tool calls, and
  native retry and fallback events (`side-question-recovery.ts`) as ordered
  parts with a live retry countdown, so a later message never replaces earlier
  text. It turns failures into turn state instead of rejecting. `ask` returns
  the last assistant message's text.
- **Recovery.** Transport retries happen before TurnRecovery events, and
  native fallback chains can revisit models and renew their retry budgets.
  Keep OMP's policy and cancellation; add no Side-only retry rules.

## `/btw`

- OMP skips extension commands named like built-ins, so `btw.ts` catches the
  text in the `input` event, which runs before built-in dispatch
  (`../../../docs/adr/0002-take-over-btw-through-input-event.md`). It returns
  `{ handled: true }` only for `source: "interactive"` in the TUI. Bare `/btw`,
  autocomplete, `side: true` file commands, the focused-subagent path (it
  skips `input` handlers), and RPC `btw` stay native.
- In omp 19.4.0, the `? <question>` composer shortcut rewrites the draft to
  `/btw <question>` in `input-controller.ts` before input hooks run, so
  `btw.ts` catches it like typed `/btw`. Native draws the composer's btw mode
  color while the draft starts with `?`.
- One `BtwCycle` per session holds the thread, and a later `/btw` follows up
  in it. `before_agent_start` (a main prompt) ends it; while an answer runs,
  it marks the thread closed so the answer finishes and shows first. Session
  switch, branch, tree, and shutdown dispose it.
- The Ask card uses `askBtw` to reach the same `BtwCycle` as the composer.
  Native dialogs still hand focus to the composer on Esc and take it back
  on Shift+Tab. A handled `/btw` sends no main prompt.
- The widget stays above the composer. The classic terminal uses the
  `omp.overlay.btw` painter and names the topic in the box title. Tern uses
  omp's own transcript roles (`omp.btw.aside`, `.head`, `.question`, `.tools`,
  `.answer`, `.folded`), so omp's `omp-btw-aside` sheet draws the accent line,
  the head and the hover tools. The root has the role `omp-tools.btw`
  (`SIDE_PANEL_ROLE`), and the `omp-tools-btw` sheet is scoped by it.
- The thread in classic, and the latest answer in Tern, is capped at 40% of
  the rows (`PANEL_HEIGHT_RATIO`) and scrolls. In Tern the cap is 24% while
  the Ask card has focus (`NATIVE_ASK_HEIGHT_RATIO`). Check a cap in a pane
  whose `stty size` matches its window: a pane that omp still sees as 24 rows
  makes every cap look too small.
- With the composer empty, `t` toggles the detail groups, `c` copies the
  latest answer, and `f` folds or expands the panel. Tern also has controls
  for copy and fold. The remappable `app.interrupt` closes or cancels the
  panel without taking Esc from a waiting ask, approval, or editor draft.
  Ctrl+Esc cancels an in-card Side question without cancelling the Ask card.
- In Tern, up to three earlier questions show as folded asides above the
  latest one, and the first of them names how many more there are. A click on
  one opens the reader. The head of the latest question holds the fold
  chevron, a spinner while it runs, the hover tools and one key hint. A single
  tool call shows as one line with its target; several fold into a group.
  The sheet sets the text at the terminal's font size and row height
  (`--sf-fs`, `--sf-lh`), so it matches the Ask card under
  reader-terminal-text, and draws the answer in `var(--t1)`. It leaves 16px
  under the last aside, because the composer's context gauge draws in the
  14px above the composer (Tern 1.0.6).
- `e` (F5 while the Ask card has focus; Tern keeps F6 for its inbox, so F6
  never reaches the card), or the expand tool, opens the
  reader: `btwReader` through `ctx.ui.custom(…, { overlay: true, signal })`.
  In Tern it is a centered `overlay`; a plain terminal gets a sheet that
  scrolls with `scrollBox`'s `offset`. `custom()` resolves only through
  `done`, so `BtwCycle` closes the reader by aborting the signal when the
  panel hides. While it is open, `holdOverlay` keeps the panel's
  `app.interrupt` handler from taking Esc, so Esc closes only the reader.
