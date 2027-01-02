# Live proof

Dated results from the `verify-omp-tools` and `verify-tern-plugins` skills, newest first. Add an entry after each smoke: the host versions, what was driven, what was observed, and the evidence path.

- 2027-01-02, Tern 1.0.8 and omp 19.9.2, isolated Tern window with the user's theme and fonts, on `54c62f5` plus the
  working tree of the Ask row change, local ask provider. With a Note open, a click on another option closed the text
  area, kept the Note as a draft and picked the option. A click on a folded option did the same with the General note
  open. Submitting a form after the reply showed the open Ask row, with one question and with three (a Note, a blank
  answer and a General note), and the provider got the answers with the role `user`. The empty Ask row above the reply
  stayed with omp's default settings and was gone with `extensionRenderers.transcriptPresenters: true`. An automatic form
  said `ask auto`. A plain terminal drew the row with its rail and check marks, and a resumed session drew it again.
  Not tested live: pictures in the answers, clicks over an open Other answer or Side question, and a real model.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/01a2d252-6b85-7005-9a4a-5bdd7b0cbbe9/ask-row-lqVHHU/`.
- 2027-01-02, omp 19.9.2 in print mode, `ea8a58f` plus the working tree, `image-formats`. Claude Opus 5.6 at low
  thinking cropped a noisy render and a UI screenshot with Pillow. With the new rule it saved the render at 588 by 735
  px and quality 90 (54 KB) and the screenshot lossless at 784 by 980 px. With the old rule it saved the same render
  crop lossless at full size (787 KB). All three answers were right. The final rule
  gave the same two formats in the owner's omp home, next to the owner's other rules. After clean renders moved to quality 90,
  it saved a crop of a clean render at quality 90 and full size (31 KB) and read its code right. Not tested live: contact
  sheets, Bun, and a Codex agent.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/implement/01a2d22d-d84f-7653-a5a7-33baad897c0b/run98/smoke-{new,old,recipe,clean}/`.
- 2027-01-02, headless Tern 1.0.8 and omp 19.9.1, local stand-in with made-up accounts, `54c62f5` against the working
  tree of #87 and #90 to #97. Eleven new Pool recipes each showed a fault on `54c62f5` and passed on the working tree. A
  subagent woken after a restart kept its ten images on Claude Opus 5.6, and seven on GPT-6.3 Astra, which is 19.8 MB of
  the 24 MB that omp allows there. Before, both sent five through the Pool name. A role change during a run and a
  finished background job left the chat on a real model. The advisor moved back to Astra after its limit ended, and its
  record named the model that ran. A cold chat moved after an interrupted reply and after plan mode, also with the `plan`
  role on a Pool that picked the chat's own model or Claude Sonnet 5.6. A limit on Fable left Opus usable on the same
  account, and a limit of 60 seconds was over after 66. A Pool skipped a disabled provider. On `54c62f5` that Pool
  stopped with "is not a model and thinking level that omp knows". A Pool with no quota left sent no chat request. The
  older chat, switch, subagent, advisor, mistake and refusal recipes passed on the working tree. No log held "Failed to
  load extension". Not tested live: #91, #97, prewalk, image limits of forwarded requests, a provider disabled during a
  chat, a reused subagent name, and a real usage limit.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/01a2d227-a53b-75fc-b340-5c7827948402/omp-tools-pools-{base,final}/`.
- 2027-01-01, Tern 1.0.8 and omp 19.9.1, isolated Tern window on `12ce696` plus the working tree of the update, local ask
  provider. All three Tern plugins loaded. Go to showed the tree, jumped by number, closed on Esc, and listed a waiting
  Ask card under Waiting on you with its time. F2 and F4 opened floats, Alt+- shrank one, and closing a float moved focus
  to the last used one, then to the tiled pane. Ctrl+G T B and Alt+H and Alt+L worked. `bin/open` opened a Lua file and an
  HTML page. In the Ask card, the `⌄` button folded the card to `Pick a color` and `1 of 3`, and a click opened it with
  the pick and the Note kept. The submitted answer held the pick, the two-line Note and the typed label. A Note editor, a
  table, long text, a deck, a Side question over the card, the card without the Reader sheet, and a plain terminal drew
  correctly. Choices measured 26px in the card and in omp's native form. omp accepted `--own-worktree`. Not tested live:
  the Ctrl+Shift+T worktree tab, the English coach, `generate_image`, Pools, and a real model.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/tern-plugins-8sJ6KH/`.
- 2027-01-01, headless Tern 1.0.7 and omp 19.9.1, `a07d6ab` plus the working tree, `ask-after-reply`. With the local
  provider, the reply drew its table, callout and diagram in the chat, the card opened under it with one question, and
  the answer reached the model as a user message. With the owner's omp home, one prompt each to Claude Opus 5.6 and
  GPT-6.3 Astra in a throwaway repo: both called `ask` with `after_reply` first, then replied in 457 and 481 words. The
  Opus card opened about 1.2 seconds after its reply. The Astra card stayed open while an advisor note woke the agent,
  and Astra acted on the answer. The Opus card was not answered. With the local provider again, a card submitted blank
  sent "I submitted the form without an answer." and the blank question. Not tested live: a plain terminal, a deck, and
  omp's ask notification.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/{ask-context-nSm7AQ,ask-blank-gnkSiT}/`.
- 2027-01-01, headless Tern 1.0.7 and omp 19.9.1, local ask provider, `a07d6ab` plus the working tree. An ask with a
  three-column table showed every column at 1000px and at 560px wide. Long cells and a long path without spaces
  wrapped, and no cell was cut. Picking an option and submitting returned the answer. Not tested live: the user's own
  font and theme.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/ask-table/`.
- 2026-12-31, omp 19.9.1 in print mode without Tern, local stand-in with made-up accounts, `8eb9e0a` plus the working tree
  of the fix for titles of starting subagents. `tiny` was `pool/strong`. Three prompts each started four subagents.
  All twelve titles were answered through the Pool, and the extension loaded without an error. `8eb9e0a` alone gave the
  same result, so this run does not reproduce the gap. The test "get an answer while a subagent is still starting" does.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/{omp-pool-title-base-oyrctf1q,omp-pool-title-fix-3vg7ngay}/`.
- 2026-12-31, headless Tern 1.0.7 and omp 19.9.1, local coach provider, `8eb9e0a` plus the working tree. In Tern, a
  prompt with slips of the habit showed `3 small fixes` at once, also while the agent streamed. The store kept the
  three fixes, due the next day, and no question. With `reader-terminal-text` loaded, message text, the panel, the
  reason line, and the hover card all measured 13px at weight 600. After `cmd+=` three times, message text, the panel,
  and the hover card measured 16px. "Not a mistake" took a fix out of the panel and the store. `/english-coach fix`
  opened the home page. The ring of a hovered fix lost half a pixel at the top, and was whole after the line height
  went to 1.3. A long correction wrapped in a 620px window. With `PI_TUI_NATIVE=0`, the fixes showed with their
  reasons, and Esc closed the panel. Not tested live: the dark theme, a review, and a real `@smol` model.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/{coach-at-once-ObZvR4,coach-at-once-classic-omDLiW}/`.
- 2026-12-31, headless Tern 1.0.7 and omp 19.9.1, local stand-in with made-up accounts, `1296e45` plus the working
  tree of #84. The stand-in refused GPT-6.3 Astra with a usage limit, and the fallback lists in the config named the
  same models at other levels. The chat went on at Claude Opus 5.6 `high` in the same turn, under one fallback message
  of omp, and stayed there after the refusals ended. Four subagents, and a batch of twelve of which
  four ran on worker threads, each went on at Opus, at `medium` because of `task.capEffortAtParent`. The advisor went on at Opus `high` and reviewed the next turn
  there. A forwarded helper request was answered by Opus `high` within the same request. No real usage limit was hit.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/omp-pools-{LIyPuP,SsQfOf,MexwNB,RZT0LI,yCBdRz}/`.
- 2026-12-30, headless Tern 1.0.7 and omp 19.9.0, local provider, `167afb7`
  with `0e35d7b` merged. In isolated Chromium the Flow page followed the Ask
  card to the second question and back. Eval also opened the second question.
  Submit sent Beta and left only the second question for the next card. Cancel left both
  questions open. With an older card the page stayed on the first question.
  The runs did not use Tern's browser pane.
  Captures: `~/.vstack/tmp/vstack-a7925b/verify/01a2c0c2-7ad2-7505-843d-aae99a7952c9/vstack-20261230-233453-65-{omp-tools,cancel,eval,older}/`.
- 2026-12-30, headless Tern 1.0.7 and omp 19.9.0, local provider, `71575ea` plus
  the working tree. Without vstack, Esc cancelled the first Ask card. In the
  next card, Enter on Blue opened the toppings question. Submit returned Blue
  and Ham in the session transcript.
  Captures: `~/.vstack/tmp/vstack-a7925b/implement-spec/01a2c0c2-7ad2-7505-843d-aae99a7952c9/753-20261230/766/card-pr/smoke/`.
- 2026-12-30, headless Tern 1.0.7 and omp 19.9.0, local provider, `38c7f17` plus
  the working tree. The Flow page in isolated Chromium followed the Ask card to
  the second question and back. A lease renewal left the page where the reader
  had opened it. Submit recorded the changed pick, Beta. Cancel left both
  questions open. Eval also reported the move. No Tern browser pane was tested.
  Captures: `~/.vstack/tmp/vstack-a7925b/verify/01a2c0c2-7ad2-7505-843d-aae99a7952c9/vstack-20261230-101136-766-g-{omp-tools,cancel,eval}/`.

- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `cf5270c`,
  after the merge of #82, local fixture, no paid request. In Tern and in a plain
  terminal, one `/btw` question made 15 reads and then answered. No request told
  the model to stop using tools. A question whose model never stopped reading had
  made 29 or more tool calls when Esc cancelled it. No request followed, and the
  next Esc closed the panel. `t` opened and folded the tool calls, `f` folded the
  panel, `e` opened the reader, and a follow-up stayed in the thread. The main
  session file held no Side question text. In Tern, the composer still drew the
  `t` and `f` that the panel had handled. `c` was not pressed. Captures:
  `verify/01a2c64f-e9fc-7150-ae9f-25f0c7bb854e/btw-limit-oBw6aN/` in project Scratch.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `1fe246a`
  plus the working tree (review fixes of #64), local coach provider. In Tern,
  "these file is ready to merge" asked about "file" alone. With "files" written
  and "is" left, the slip was right, and "not a mistake" on "file" left "is" to
  "are" in the panel. "foo" for "discuss about the plan" was one to look at, not
  right. "explain me this" showed its fix without "walk me through". A fix whose
  quote took in the sentence before left no word of that sentence in the store.
  "Not a mistake" from another pane was written with `sqlite3`. It took one gap
  out of the result of an open fix field, ended a waiting question with its last
  slip, and left its outcome at `offered`. In an open review it removed the hint
  of the marked slip and kept the typed text. Then it moved the review on, and so
  did a removed phrase. A reset 0.4 seconds after a submission left the store
  empty, and the correction still showed. With `PI_TUI_NATIVE=0`, the
  neighbours, "foo", the missing phrase, the marks and the review did the same.
  The seeds `score`, `first-days`, `habit` and `phrases` were opened again
  with their invented data, and the numbers match the recipe. Not tested live: a
  reset while the credential is looked up (the session tests cover it), a real
  `@smol` model, and a physical keyboard. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/review-fixes/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `644c339`
  plus the working tree (#73), local coach provider, stores filled by
  `seed-coach.ts`. All 14 baseline files matched their SHA-256. The 13 Tern
  states and state 11 with `PI_TUI_NATIVE=0` were captured at 1280 by 800 in
  the dark theme, in the font of the baselines (IosevkaTerm Nerd Font Mono at
  weight 600), and set beside their files. Fixed: the text ignored the Font
  weight setting, the reset page had a filled button and key boxes, the footer
  line stopped short of the popup's edges, the selected row was too faint, the
  bar on the habit page was too thin, some gaps were too small, the empty home
  page had a hole, and 98 due sentences read as 40 minutes. Differences that
  stay come from the host. Tern takes the row height from the terminal font
  (16.5px, not 18px), sets the panel 8px in from the composer, puts the hover
  card below the word, draws its own popup head and pen, and omp shows its
  context line above the composer. One session went from a question through
  the fix field while the agent worked, home, a habit page, stay, skip,
  review, phrases, and keep to the reset. The composer kept its draft and had
  the keys again after each Esc. Sentences of 268 characters, 12 fixes, 98 due
  sentences and 50 phrases were readable at 1280px, in the light theme at
  520px, and as text at 420px. In a pane of 480px height the footer and the
  selected row stayed in view. Tern's default font was checked too. For the
  upgrade, an omp pane with the plugin of `71575ea` recorded five prompts, a pin,
  and a "not a mistake" mark. A second pane with this tree upgraded that store.
  Counts, pin, and mark stayed. The old pane then recorded one more slip, and
  the new one showed it. Not tested: a real `@smol` model and a physical
  keyboard. Captures, named by state and renderer:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/73/attempt-1/captures/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `b890280`
  plus the working tree (#72), local coach provider, stores filled by
  `seed-coach.ts`. First the merged popup of `b890280` alone: home, a habit page
  and a review with the `review`, `review-known` and `habit` seeds showed no
  fault. Then `phrases`: the panel looked like baseline state 5, the home page
  like state 6, the review question like state 8, and the phrases page like
  state 10. With `first-days`, the home page looked like state 12. A click on
  `+ keep` and `/english-coach keep` stored the phrase, and the panel stayed.
  The click left a composer draft alone. During a question the command showed a
  notice, and the countdown went on. A suggestion that repeats a fix, a locked
  store and a clean prompt showed none. A phrase on a sentence over 300
  characters was listed without its sentence. Three later prompts with the
  phrase counted three uses, and the third deleted the sentence. `x` and its
  click removed phrases. Light theme and a 520px window were checked. With
  `PI_TUI_NATIVE=0` the same pages worked as text, also at 420px. A script ran
  the real code of `71575ea` and of `b890280` on one store beside this one.
  Counts, pin, and the "not a mistake" mark stayed, the old connection still
  recorded, and its reset deleted the phrase and its sentence. Not tested: the
  phrases of a real `@smol` model, a physical keyboard, and the user's
  interface font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/72/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `2888e66`
  plus the working tree (#71), local coach provider, store filled by
  `seed-coach.ts review`. Beside baseline state 6 the Tern home page had
  `5 sentences to review  2 min` and `r review`, without the phrase line. The
  question had the bars, date, sentence, teal field, hint, and footer of state
  7, and the end page the rows and dates of state 13. Real typing reached the
  field. `check this comment` showed beside its suggestion in the neutral
  color, a slip left as it was in the deletion color, and Tab showed the answer
  without a result. Enter on an empty field did nothing. Escape after two
  answers went back to a home page with three due. Clicks on the due line and on
  each footer word did what they say. In the store, right answers waited 4 days,
  the others 1 day, and `scores` did not change. A right answer at 32 days said
  `leaves review` and removed the sentence from the file. In the panel, one slip
  left in place showed `comes back in your next review`, as in state 4. A
  sentence of 322 characters showed no such line and was not kept. "Not a
  mistake" deleted the sentence of its slip. A review made no coach request.
  Light theme and a 520px window were checked. With `PI_TUI_NATIVE=0` the same
  pages and keys worked as text, also at 420px. A script ran the real code of
  `71575ea` and of `2888e66` on one store beside this one. Counts, pin, and the
  "not a mistake" mark stayed, and older slips did not come up. The old
  connection still recorded slips, and its mark and its reset deleted the kept
  sentences. Not tested: the hints of a real `@smol` model, a physical keyboard,
  and the user's interface font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/71/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `2888e66`
  plus the working tree (#70), local coach provider, stores filled by
  `seed-coach.ts`. Beside baseline state 9 the Tern habit page had the same
  head, explanation, examples, bar, score line, and footer. The home page had
  the line about 90% of state 6. Down walked past the four examples on screen.
  Clicks on a row and on the two arrows selected an example. A click on `the
  coach was wrong` removed the fix, and the score went from 14 of 22 to 14 of 21.
  `p` and its click set and cleared the pin, also on a habit that was not the
  current one. `s` and its click opened the next habit, with today as its first
  day. With two past weeks at 95%, opening `/english-coach` moved from articles
  to verb endings. A prompt checked live went on with the seeded score under the
  model ID without its provider. Light theme and a 520px window were checked.
  With `PI_TUI_NATIVE=0` the same keys worked as text, `p` on spelling included,
  also at 420px. With Japanese as `englishCoachLanguage` the line about Vietnamese
  was gone. Not tested: a real `@smol` model, and the user's interface font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/70/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `4182636`
  plus the working tree (#69), local coach provider, stores filled by
  `seed-coach.ts`. Beside baseline state 6 the Tern home page had the same
  score, four bars, habits, and footer, without the review and phrase lines and
  the line about 90%. Beside state 12 it had the same first-days text. After
  both fixes the panel showed `right 14 of 24 times this week` with a short
  teal bar, as in state 3. With one slip left it showed no score. Enter, Esc,
  the arrows, and clicks on a row and on each footer word did what they say. A
  week of 4 of 6 showed no percentage and no bar. A change of the checking
  model showed its date and an empty history. At 90% the question had no hint
  and its answer kept the reasons. In the store, a clean prompt added two right
  uses, a quote that is not in the prompt and `a hour` added none, and a reply
  with a missing or cut-off list added a checked prompt without a score.
  `/english-coach reset` kept everything after Esc, and emptied the store after
  a click. A damaged store showed the unavailable page. Light theme and a 520px
  window were checked. With `PI_TUI_NATIVE=0` the same pages, keys, score line,
  pin, `x`, and reset worked as text, also at 420px. A script upgraded stores
  that the code of `71575ea` and of `4182636` made. Counts, pin, and the "not a
  mistake" mark stayed, the exercise schedule was gone, an open connection of
  the old code still recorded slips, and its reset also deleted the scores. Not
  tested: which right uses a real `@smol` model lists, and the user's interface
  font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/69/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `6ffc3b1`
  plus the working tree (#68), local coach provider. A probe came first: with
  the main agent streaming, typed keys reached a field opened through
  `ui.custom`, Esc returned the composer draft, and the turn went on, in both
  renderers. Then the feature. Alt+W, a click on a gap, and
  `/english-coach fix` opened the sentence in the composer's place. Beside
  baseline state 2 the Tern field had the same head, box, and note. Enter gave
  `Right, both` as in state 3 and `One right, one to look at` as in state 4,
  without the score and review lines, and with the fix outside the habit still
  marked. "add this dashboard" showed beside its suggestion in the neutral
  color. The check made no coach request. The countdown stood still for 12
  seconds in the field and went on after Esc. Tab showed the answer. The main
  turn reached its last step with `stop`. The composer draft was unchanged
  after Enter, Esc, an Ask card that opened over the field, a new session, and
  `/reload`. A gap clicked while the Ask card waited left the card alone. With
  Alt+W bound in `keybindings.yml` the panel named `/english-coach fix`, but
  omp still gave the key to the shortcut. Light theme and a 520px window were
  checked. With `PI_TUI_NATIVE=0` the field, the results, Tab, Esc, and the Ask
  card worked the same way. The store held only `right`, `still`, and
  `different` per slip. Not tested: real `@smol` replies, a physical keyboard,
  and the user's interface font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/68/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `5c36cfb`
  plus the working tree (#67), local coach provider. Beside baseline state 1
  the Tern panel had the same head, two gaps, hint, and countdown, without the
  Alt+W hint. With `PI_TUI_NATIVE=0` it had the lines of state 11 behind the
  cyan rail. The countdown ran out after 10 seconds and showed three fixes,
  with the reasons of the two asked slips below the sentence. A click on the
  countdown showed the answer at once. A hint with "a" and "the" was left out.
  Escape kept the question while the composer held a draft, then closed it. A
  new prompt closed it too. The store held `ignored`, `shown`, and `offered`
  for these, and the habit with its date. A later prompt with only other slips
  showed its corrections at once. A reset from a second process closed a
  waiting question within 1.3 seconds and left no habit or outcome. With the
  store locked, typing reached the composer and the correction showed without a
  question. In a run of its own, `have` was marked in "she have same problem."
  Light theme and a 520px window were checked. A script upgraded a store that
  the code of `71575ea` made. Counts, pin, and the "not a mistake" mark stayed,
  a connection of the old code still recorded slips, and its reset also deleted
  the habit. Not tested: real `@smol` hints and the user's interface font.
  Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/67/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `ac4f389`
  plus the working tree (#66), local coach provider. Beside baseline states 5
  and 14, the Tern panel had the same frame, teal rail, `coach` tag,
  `2 small fixes`, sentence, and hover card. The natural phrase and "not a
  mistake" in the card were left out. A probe showed why: Tern sent a click on
  a card's text and on its button with the ids of card nodes, and omp logged
  `TSP: event for an unknown node`. A click on a fix opened its reason and "not
  a mistake" above the sentence, with the fix still under the pointer. Marking
  it left `1 small fix` and `rejected = 1`, and after a restart
  `/english-coach` did not list the rule. A missing reason and a reply cut off
  in a reason still showed both fixes with one request each. A clean prompt,
  one over the limit, and `/model` showed no panel. Three article fixes showed
  no recurring-rule line. With the store locked by another process, 12 typed
  letters reached the composer, the correction showed without "not a mistake",
  and the prompt was counted after the lock. Light theme and a 520px window
  were checked. With `PI_TUI_NATIVE=0`, each reason had its own line behind a
  cyan rail, a long correction ended in `… 9 more lines`, and `x` in
  `/english-coach` marked a fix. Not tested: real `@smol` replies and the
  user's interface font. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c533-558a-7266-a567-51253886a036/coach-build-20261230/66/attempt-1/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated Tern on `4983e79` plus the
  working tree, local stand-ins for two Claude accounts and one Codex account.
  A chat on `pool/strong` ran on Opus at `high`, moved to Astra with a notice
  once its cache was two hours old, and stayed there when Claude ranked first
  again. Four subagents ran on three accounts. The advisor ran on a real model
  and stayed on Claude while the chat moved. The plain text view showed the
  same notice. A prompt on `pool/broken` at first returned to the composer with
  no reason on the screen, and `omp -p` exited 0. After the repairs the notice
  stayed below the returned prompt, and `omp -p` exited 1 in text and JSON mode.
  Twelve subagents on worker threads split 6, 3 and 3 over accounts with 40%,
  20% and 20% of their week left, and the opened card showed each reason.
  Before the stand-in required a closed proxy port, omp sent its own model list
  request to the real Codex backend, and one usage request to the real Claude
  endpoint, both with the made-up tokens. No model request left the machine.
  Captures: `~/.vstack/tmp/tern-plugins-412bb3/verify/omp-pools-HCQWL8/`, and
  `omp-pools-W2uQo8/` beside it.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `1e52c3e`
  plus the working tree, local fixture, no paid request. With four ticked checks
  and a two-line Other answer, the folded question showed `Other: Run it on` first,
  then three checks and `+2`, in Tern and in a plain terminal. In a 640px wide
  plain terminal the Other answer also came first with three ticked checks. Both
  session files hold the four checks and both lines. An automatic form opened in
  the card in both renderers, and Submit sent the pick and its Note. In Tern,
  suspending `ask` in `/extensions` gave the next automatic form to omp's own form,
  and resuming it brought the card back, before and after `/reload`. An image paste
  with several pictures was covered by unit tests only. Captures:
  `implement-spec/01a2c64f-e9fc-7150-ae9f-25f0c7bb854e/ask-forms-20261230/review-fixes/attempt-1/live/`
  in project Scratch. An earlier run on `a4a03b3` in headless Tern put a two-line
  Other answer and a two-line General note in an automatic form, and the next user
  message held every line. Captures:
  `verify/01a2c64f-e9fc-7150-ae9f-25f0c7bb854e/int-55GHdM/` in project Scratch.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `ca3b30e`
  plus the working tree, local fixture, no paid request. With
  `features.yieldToAsk: on`, a reply that ended in a question opened the Ask card
  in the Tern view and in the classic renderer, with nothing picked and Repair
  login tagged Recommended. Submit sent one user message with the pick, a two-line
  Note and a two-line General note. In Tern each Note also carried its own
  picture, `[Image #1]` red and `[Image #2]` blue. A General note alone was sent
  too. A Side question was answered and stayed out of the session file. Escape and
  Cancel sent nothing. Tern reported `waiting_input` while the card was open and
  `idle` after. The card opened again after `/reload` and after `/new`. A two-card
  deck opened omp's swipe deck, and `/tree` re-answer opened omp's own form. With
  `features.yieldToAsk: off`, no form opened. omp withdrawing the form was tested
  only in the unit tests. Captures:
  `~/.vstack/tmp/tern-plugins-412bb3/implement-spec/01a2c64f-e9fc-7150-ae9f-25f0c7bb854e/ask-forms-20261230/77/attempt-1/live/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `ca3b30e`
  plus the working tree, local fixture, `ask-other`. In Tern and in a plain
  terminal, typing on the Other row opened the text area with the whole text, and
  Shift+Enter added a line. The row and the folded question showed the first line
  and an ellipsis. The plain terminal cut the folded one to `Other: Use Redis fo…`.
  Space showed both lines again. A click in Tern and Enter in the plain terminal
  opened the empty Other row of the checkbox question. Both session files hold
  both lines of each answer, and Tern's also holds the picked Ham. With omp
  stopped by `kill -STOP`, Tern still drew the typed letters. Pictures, timeouts
  and Side questions were covered by unit tests only. Captures:
  `implement-spec/01a2c64f-e9fc-7150-ae9f-25f0c7bb854e/ask-forms-20261230/78/attempt-1/`
  in project Scratch.
- 2026-12-30, omp 19.9.0 over RPC, isolated home on `71575ea` plus the working
  tree, local fixture model, `images.noAutoResize: true`. Without omp-tools, the
  model got a lossy WebP from `tool.read` in a Python and a JS cell, from an image
  a cell printed, and from `tab.screenshot()`. With omp-tools it got a lossless
  WebP from both `tool.read` calls, from a direct `read`, and from the screenshot,
  at the same pixel sizes. The printed image stayed lossy. The system prompt held
  the image rule. Results: `~/.vstack/tmp/tern-plugins-lossless-73784e/verify/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated Tern on `4cc47e2` plus the
  working tree, local fixture, main model working. After two `lsp` lookups in
  `/btw`, a blocked `lsp rename` returned `Only these reads are allowed: read,
  grep, glob, lsp.` and changed no file. Before the fix it returned `Tool denied
  not found`. Captures:
  `~/.vstack/tmp/tern-plugins-1990-omp-e73bc6/verify/omp-denied-gCKaIC/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated Tern on `38c7f17` plus the
  working tree, local fixture. With `lsp` offered to main only as a bash
  command, `/btw` showed `lsp twice` and found three references and the
  definition through a real TypeScript server. A rename was refused and changed
  no file. After Esc, the main session still looked up the definition.
  Captures: `~/.vstack/tmp/tern-plugins-1990-omp-e73bc6/verify/omp-lsp-dEFx1m/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated Tern on `38c7f17` plus the
  working tree, local fixtures. Go to first showed `Working` after a turn left
  `sleep 90 &` running. After the repair it showed three dots and
  `Background jobs running` while Tern still reported `working`. A running
  turn kept `Working` with or without a job. A background subagent showed the
  same three dots after Esc ended the parent's wait. The finished shell job
  showed `Done`. A hibernated chat showed `Idle`; jumping to it and typing woke
  the same session. An unseen `Done` on a sleeping pane was not tested.
  Ctrl+Shift+T opened ordinary and Git LFS worktrees and cleaned up after a
  failed checkout hook. F2, F3 and F4 focused their tools. Alt+X closed a
  one-pane tab. Reader prose matched the 13px terminal, and the empty dock
  measured 0px. Captures: `~/.vstack/tmp/tern-plugins-1990-4ad0f5/verify/tern-plugins-zypQKO/`.
- 2026-12-30, Tern 1.0.7 and omp 19.9.0, isolated headless Tern on `38c7f17`
  plus the working tree, local fixtures. All six extensions loaded. The Ask card
  submitted radio, checkbox, text and both Notes in Tern, and a color in the
  classic renderer. `/btw` read a file, answered a follow-up and closed on Esc.
  Its first request matched the main request's 19 tools and two-message prefix.
  Only the first request of each topic recorded `conversationReadAt`. Ask and
  `/btw` worked after `/reload`. With omp's turn-end form open, Esc returned
  focus to the composer, a second Esc dismissed the form, and the English
  correction stayed. With `media.enabled: false`, eval had no `media` and
  `generate_image` showed a local WebP. Yes at `Remove worktree?` removed the
  fixture worktree and branch. Captures: `~/.vstack/tmp/tern-plugins-1990-omp-e73bc6/verify/`.

- 2026-12-29, Tern 1.0.7 and omp 19.8.16, isolated Tern on `6fb6f23`, then
  `b2048da`, plus the working tree, local fixture. Letters were typed into an
  Ask card Note 60 ms apart while a test extension blocked omp for 1 s in every
  3 s. Before the fix the slowest letter took 976 ms to show and 26 of 120 took
  over 200 ms; after it, in two runs, the slowest took 3 ms and 53 ms and none
  took over 200 ms. With `~/work/tries/vstack`
  being cloned 8 times during typing the slowest took 14.9 ms and omp logged no
  `ui.loop-blocked`; before the fix the same clones logged 996 ms blamed on
  `writeBusyReport`. Backspace, Shift+Enter, Left and Enter pressed during a
  freeze saved the right Note. The General note, Side question and Other answer
  were focused too. Native `Alt+/` in a Note and `Alt+U` in Other still opened
  their editors; `ctl key` sends those as plain letters. No captures were kept.
- 2026-12-29, omp 19.8.16 and Claude Opus 5.6, classic text TUI in a pty with
  the owner's omp home, on `a4ba6bc` plus the working tree. Five fresh sessions
  loaded the linked omp-tools with `ask-guidance.md`, each in a two-file throwaway
  repo. Three prompts whose answer held back a fix opened the Ask card, and its
  form held the whole answer before the choice. Enter on the Recommended option
  of one card made the agent apply and run that fix. A finished edit and a plain
  question ended in text with no card. Before the change, the same prompt ended
  with "Do you want me to make the `Hello!` change?" in chat. No Tern window, no
  Flow-bound session and no other model was tried. No captures were kept.
- 2026-12-29, Tern 1.0.7 and omp 19.8.16, isolated Tern on `a4ba6bc` plus the
  working tree, local fixture, `ask-long-text`. Before the fix the header broke
  into letters, the options touched the text, and a folded question showed its
  context. After it, with the repo's Tern plugins at 1000px and 640px: header,
  gap, titles, one Recommended tag, a folded Note on its own line, a click on a
  folded option, short labels, and the notification title. A submitted answer
  carried the Note and the legends as questions. Classic is covered by unit
  tests only. A second run beside omp's native card moved the intro from the
  head row to the body, at 1000 by 1000px and 640 by 700px. Evidence:
  `verify/ask-layout-MBkU/`, `verify/ask-layout-MBkU-r2/` and
  `verify/ask-intro-JA8Y/` in project Scratch.
- 2026-12-29, Tern 1.0.6 and omp 19.8.16, isolated Tern window on `e19b0a5`
  plus the working tree, local fixture. Go to: F1, Tab and the tabs, search,
  a miss and its Clear, the eye, `ctrl+;`, Enter, one- and two-digit jumps,
  the esc keycap and interface sizes 13 and 18. The cursor's row stays
  readable in a window without focus. `/btw`: an answer with a tool call, a
  follow-up, six questions, a 40-line answer, a running and a cancelled
  question, fold, copy, the reader, and the coach note under it. Ask card:
  options, a two-line Note, a Side question answered above the card, F5, F7
  and F8. With `PI_TUI_NATIVE=0`, `/btw` and the card drew as before. Seen on
  the untouched `e19b0a5` too: after `f` folds the panel, the composer still
  shows an `f` that omp did not keep, and in classic a card that shrinks
  leaves its last rows below it. Only a unit test covers a picture in a Side
  question. That run's panes told omp 24 rows, so its height caps looked too
  small. A second run at 42 rows (`stty size`) covered the caps: a 40-line
  answer showed 14 lines, and with a 15-option form and a long Side answer the
  card's Submit stayed in view. Evidence: `verify/tern-plugins-yZnwSY/` and
  `verify/tern-plugins-3U5lCG/` in project Scratch.
- 2026-12-28, Tern 1.0.5 and omp 19.8.15, isolated Tern window on `ad51074`
  plus the working tree. Go to opened from F1 and the palette with Reduce motion
  on and off, took typed search at once, and returned focus on Escape, also to a
  float. A local TSP sender showed the error, retrying, compacting, working and
  background marks, and the retrying rings moved between shots. Ctrl+Option+Cmd+P
  hid a float in a second tab with one press (#15). F4, Alt+Minus, Alt+Equals,
  Alt+H and Alt+L worked. Ctrl+Shift+T opened omp at the remote commit, and a
  failing hook left no folder or branch. The Ask card saved a Note through Tern's
  **Add note** row and returned it with Blue. After `/reload` the card opened
  again with **General note**. Checked only on Tern 1.0.2 and omp 19.8.9: focus
  after a float closes, and `/pause` in Go to. Evidence: `verify/tern-plugins-vspLTe/`
  and `verify/tern-plugins-uiGG2A/` in project Scratch.
- 2026-12-22, Tern 1.0.2 and omp 19.6.1, headless Tern on `97aebae` with the
  English coach moved to `@smol`. The local provider corrected only the `smol`
  model, and `tiny` pointed at another model. In Tern and with
  `PI_TUI_NATIVE=0`, corrections showed for the long, two-paragraph, fenced and
  `/btw` prompts, with one coach request each. A correct prompt made one request
  and showed no panel. The over-limit prompt and `/model` made none. The third
  article fix showed the cue, Escape closed the panel, and the dashboard opened
  practice. In Tern, the hover card explained a change and a practice answer was
  marked. No coach request reached the `tiny` model. Wheel scrolling was not
  driven. Separately, the coach's instructions with a short rule list and
  reasoning disabled got corrections for two prompts from the real `@smol`,
  `claude-sonnet-5-6`. On omp 19.6.1 that model needs
  `supportsBetweenToolsThinking: false` in `models.yml`, or it answers 400.
  omp 19.8.7 has the fix upstream. Evidence:
  `verify/01a29df3-ddea-743d-8d15-07cdbfc52fed/omp-tools-coach-smol-akQaEF/` in
  project Scratch (`notes.md`, `tern/`, `classic/`).
- 2026-12-12, Tern 0.9.53 and omp 19.5.1, isolated Tern run of the Note
  preview change on `b1b920a` plus the working tree, local fixture. In the
  Tern view a two-line Note on Blue showed `✎ Link it from the README too. …`,
  a one-line draft on Red showed `✎ draft · Fine for small releases`, `n`
  reopened both lines, and the folded answer showed the same preview. In
  classic the folded answer read `✓ Blue  ✎ Link it from the README too. …`.
  Both answers carried the two-line Note and no Red Note. A first line longer
  than the row wrapped whole and ended with ` …`, without the second line.
  The rows match the agreed Design baseline frames. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a26934-469e-7663-9d1d-732b0585dc54/`
  (`omp-tools-ZqvnkP`, `omp-tools-jDCdqr`).
- 2026-12-12, Tern 0.9.53 and omp 19.5.1, isolated Tern on the #57 branch.
  The local provider received the same 12 definitions on main and Side requests.
  `/btw Read the local fixture` ran one read. The follow-up saw its result.
  Esc cancelled a streaming answer. The next main prompt cleared the panel
  and contained no Side question. Evidence: `verify/01a266f7-0bea-7044-9960-02a670e4e70a/omp-tools-hybrid57/`
  in project Scratch, `read.webp`, `follow.tree`, `cancel.webp` and `requests.jsonl`.
- 2026-12-12, Tern 0.9.52 and omp 19.5.0, isolated Tern runs of
  `9ee7855`. Go to: F1, palette, search, jump numbers, Enter, Esc, `ctrl+;`
  `a` and `i`, marks and times passed. The picker sheet is still
  transparent, the file tree still stacks above floats, and the sticky
  header and tree slots are still drawn, so the `palette` rules stay. With
  `terminal.programStatus: true` and goto's `omp.ask.question` and
  `omp.plan.approve` reads removed in a private copy, a native ask, an Ask
  card and `/plan-review` each showed as `waiting_input` with a waiting
  time. zellij-keys: a native float close still focuses the tiled pane;
  F2, F3 and F4 opened without the deferred open and kept focus, at 896 by
  494 px with the resize steps (720 by 420 without); issue #15 still fails.
  reader-terminal-text: every rule group still differs from native; the
  folded work rows (`.sf-work-*`) missed the sheet and took the terminal
  size after a selector was added. vstack-flow, `tern open` and `bin/open`
  passed. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/`
  (`goto-0952-aexXox`, `tern-plugins-zellij-nuhUAa`,
  `tern-plugins-zellij-ab-JmZ984`, `reader-native-XdIX0P`, `flow-q7ZNIu`,
  `files-ZQ5xJM`).
- 2026-12-12, omp 19.5.0 and isolated Tern 0.9.52 (`9ee7855` with the
  SDK lockfile update). The disposable link loaded all six extensions
  with no load errors. omp accepted `--own-worktree`; exit cleanup was
  not driven. Both renderers submitted Blue and a typed General note.
  In Tern, an in-card Side question read a local file and received the
  unsent Notes. Composer `/btw` streamed a follow-up and closed on
  Escape. Native `/btw` saved a transcript note, and `/tan` showed live
  activity and the final report. Neither replaced the plugin's read-only
  Side thread with Ask draft context. The English coach marked a
  correction. `generate_image` resolved the default and explicit modes,
  including a default change after `/new`. All image calls were denied.
  Tern showed an eval read summary and `@int:` suggestions. A local tool
  displayed two final-size previews in a column. No image endpoint or
  remote model was called. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-smoke-1950-KKl9IO/`
  (`notes.md`, WebP captures, trees, requests, and session JSONL).
- 2026-12-11, omp 19.4.11 and the user's Tern 0.9.51 window, with the
  user's approval (tern-latest work after code review). Daemon 83299 ran
  from the deleted update-cache copy `.Tern.app.old-1796895437`, and
  daemon 60549 ran the installed Tern. `tern-latest run` from this
  checkout took 9.7 s: it moved the 11 idle panes under the old daemon,
  left the one pane whose agent was working, named its turn and child
  process, and reloaded the 5 linked plugins. The new panes ran under
  daemon 60549 and restored their session files and titles. The
  relaunch kept `--own-worktree` where present. A `plan`
  afterwards read 19 panes current and the working one busy. Those omp
  processes predate the busy report, so the run checked them through
  Tern and processes. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement/01a25f7f-0d50-700d-acf9-cfcdf6cc4a91/`
  (`live-plan-before-run.json`, `live-run.json`,
  `live-plan-after-run.json`).
- 2026-12-11, omp 19.4.11 and isolated Tern 0.9.51 (`4536847` with the
  uncommitted tern-latest work). The disposable omp home linked the
  checkout's omp-tools: `busy-report.ts` loaded and `omp skill list`
  showed `tern-latest` hidden from the model. Two omp panes, one idle and
  one with a background `sleep 40` job after its turn, wrote busy reports
  `[]` and `["bash job: sleep 40"]` while Tern reported both not working.
  `tern-latest run`, with a wrapper `omp` of its own inode first in
  `PATH`, moved the idle pane: the new pane took its leaf in the split
  tree, kept its `omp_session_file` and transcript, and its omp was a
  child of the run's daemon. The busy pane stayed and was named. After the
  job ended, a second run moved it and moved the first pane again from its
  relaunch shell. A third pane ran the script from its own turn: it read
  `after-this-turn`, and its waiter moved it after the reply. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a25f7f-0d50-700d-acf9-cfcdf6cc4a91/tern-latest-e2e-CuaQrF/`
  (`notes.md`, `e2e-run1.json`, `e2e-run2.json`, `self-run.json`,
  `e2e-after-self.webp`).
- 2026-12-10, omp 19.4.10 and isolated Tern 0.9.50 (`ca4c023` with the
  uncommitted `insertText` and coach listener changes). All five omp-tools
  extensions loaded with no `Failed to load extension`, `generate_image`
  was offered as a tool command, and omp accepted `--own-worktree`. In the
  native view the Ask card took a pick, a two-line Note with a picture, a
  General note, and a picture path in a text field. A video dropped into a
  text field and into Other landed as its path, and typing went on. A
  Cmd+V of HTML with a picture and text attached the picture and typed the
  text after it through `insertText`. Esc and Ctrl+C still cancelled the
  card after a dropped video. `/btw` answered with a read and Esc closed
  it. The coach panel showed and Esc closed it before and after `/new`,
  `/branch`, `/fork` (in the original pane) and a `/tree` switch. Classic
  took the picture and the dropped path in a text field and ran `/btw`.
  Not proved: whether the dropped and clipboard video paths reached the
  card through `insertText` or the card's own paste. `/fork` started
  `omp --fork` in a new Tern pane outside the isolated home. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a25dfe-14d7-7621-8385-a4fdf08bfb20/`
  (`notes.md`, `omp-tools-ask-ukCMom/`, `omp-tools-coach-MnqCXk/`,
  `omp-tools-ask-classic-qOGIhx/`).
- 2026-12-09, omp 19.4.9 and isolated Tern 0.9.45, native view with
  reader-terminal-text linked, an in-card Side question beside the Ask card.
  Before the change the note's question was 14px/20px, the answer 14px with
  a 23.1px row, and the footer and meta 12px, while the Ask card, tool titles
  and terminal grid were 13px with a 16.5px row. After it, the note's
  question, answer, meta and footer matched the Ask card at 13px/16.5px.
  With `font_size` 16 and `adjust_cell_height` 20%, the note, the Ask card,
  and the reader's question, answer and footer were all 16px/24px. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-tools-dKyQFG/`
  (`before.webp`, `after.webp`, `after-16.webp`, `reader-16.webp`).
- 2026-12-09, omp 19.4.9 and isolated Tern 0.9.45, pictures in the Ask
  card's typed answers. Native Tern and classic took picture paths in a
  textarea, a single-line input, and Other, and folded text fields kept
  their markers. The result numbered typed answers before the option Note
  and the General note, and decoded pixels matched that order. Deleting a
  marker dropped its picture, undo restored exactly one, and a password
  field kept the path as text. A local Side request carried the draft
  markers and pictures. One Enter right after a paste kept every picture,
  with 1, 12 and 64 pictures. Not driven: Cmd+V, the empty-paste cue and the
  clipboard image key, which need a real clipboard. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-smoke-1949-8kc3Z7/`
  (`omp-tools-ask-native-pictures-RTOAN1/`, `omp-tools-ask-classic-pictures-we2B2o/`).
- 2026-12-09, omp 19.4.9 and isolated Tern 0.9.45, native view, the note
  stack rule scoped to omp-tools notes. With the Side question and coach
  panels both docked, the first note had `margin-top: 0px` and the second
  `10px`, the layout dump showed the 10px gap, and Tern reported no
  stylesheet error. Not observed: a pair of omp's own `/btw` notes in the
  transcript, none appeared. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-smoke-1949-8kc3Z7/omp-tools-coach-native-stack-hZnk1J/notes.md`.
- 2026-12-09, omp 19.4.9 and isolated Tern 0.9.45 (`844ed63`). All five
  omp-tools extensions loaded without errors. Tern applied the Side and
  coach panel sheets and the dashboard sheet, now registered through
  `installNativeStylesheet`. The Side reader kept its styles after Tern
  cleared the pane, and a script that sent pi-tui's `NativeBackend` a `gone`
  event saw all three sheets again before the next frame. Tern rejected
  `box-decoration-break` in the coach sheet; after its removal a fresh run
  logged no stylesheet error. Both renderers submitted Ask Notes and
  images, ran two asks in order, completed the native deck, and reopened an
  Ask in `/tree` without a model request. An inline SVG with `var(--fg)`
  and `var(--accent)` drew in theme colors in native Tern, and in classic
  with Tern graphics advertised. Both renderers passed the local Side and
  coach drives and denied local image approvals without calling an image
  endpoint. Not established: `tern ctl key alt+/` typed `/` in a Note
  instead of opening the Side question, physical key not sent; at 340 × 620
  the Ask footer's Submit row was below the viewport, reachability not
  checked. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-smoke-1949-8kc3Z7/`
  (`notes.md`, `runs`).
- 2026-12-09, isolated Tern 0.9.45 (`844ed63`), the Tern plugins. All four
  plugins and five sheets loaded, and no plugin needed a change. Go to,
  zellij-keys, Reader text, Flow links, native files and `bin/open` passed
  their recipes. Still needed: a native float close leaves focus on the
  tiled pane; the native Go to sheet is transparent; facts are 12px without
  the Reader sheet; plugins still get `Unknown preference reduce_motion`.
  Not checked: the empty Reader dock gap (no empty region appeared), mouse
  drags, seeded time ordering, the heavy-transcript trace. #15 and #43 still
  reproduce. `tern.d.luau` regenerated byte-identical. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/tern-plugins-alGtd9/notes.md`.
- 2026-12-04, isolated Tern 0.9.43 (`c2ec30d`), the Tern plugins' 0.9.41
  workarounds. Still needed: a native float close left focus on tiled pane
  7 and the plugin restored float 20; F2 Yazi measured 892 × 511 focused and
  480 × 280 as a glance; an empty Reader dock measured 24 px without
  `dock-gap` and 0 px with it; facts were 12px and the editor 14px/400
  without the sheets; the native Go to sheet was transparent with no
  backdrop filter and drew a 32 px sticky `Sessions` band; plugins still get
  `Unknown preference reduce_motion`. Changed: the preset now gives Cmd+R
  to `browser.reload` before the four SQLite actions; with the preset only,
  `ctl key cmd+r` changed the page's random number, left it undriven, and
  refreshed a SQLite Browse grid, so zellij-keys' `reload_page` was removed.
  #15 and #43 still reproduce. Native page-focus Cmd+R was not sent: macOS
  Accessibility and Screen Recording were missing. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/` (`tern-plugins-kaoFR9/`,
  `tern-plugins-3mCyhv/notes.md`, `tern-plugins-3K3Y8y/notes.md`).
- 2026-12-04, omp 19.4.3 and isolated Tern 0.9.43. The linked omp-tools
  sessions logged no extension-load errors, and `/tools` listed `ask` and
  `generate_image`. Down, Space, Enter submitted Blue in native Tern and
  classic (`PI_TUI_NATIVE=0`). A local SSE response sent two `ask` calls in
  one assistant message. In native Tern, the interactive fruit card opened
  only after Blue was submitted, and the provider received Blue and Pear.
  In both renderers, `it not work` showed a correction and recorded
  `model_usage` with purpose `english-coach`. `/btw What is two plus two?`
  showed `Two plus two is four.` in both Side question panels. No remote
  model or image request ran. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-tools-19.4.3-NiPsws/`
  (native and classic `notes.md`, trees, WebP captures, logs, and JSONL).
- 2026-12-02, omp 19.4.1 and isolated headless Tern 0.9.41, Ask card in
  the classic renderer (`PI_TUI_NATIVE=0`). With `ask-view.ts` at HEAD,
  `Call the ask tool please` crashed omp with `[Uncaught Exception]
  TypeError: u.pressed is not a function` (`classic-card-head`). With the
  painter model's `actions` and `pressed`, the card drew Pick a color, Red,
  Blue, Other and Submit (`classic-card`), and Down, Space, Enter saved
  `"color": "blue"`. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a234d4-ce13-716c-90be-b828e53d9c7b/omp-tools-classic-EumTDF/`.
- 2026-12-02, omp 19.4.1 and an isolated native Tern 0.9.41 window, Ask card
  Cmd+V image paste. With a 24 × 16 PNG on the clipboard, `tern ctl key
  cmd+v` in an open General note inserted `[Image #1]`, and the submitted
  result held `General note:\n[Image #1]` and one WebP block. An option
  Note on Blue did the same (`Blue [color="blue"] — [Image #1]`). With
  `ask.ts` reverted to HEAD, the same drive left the General note empty,
  which is the reported bug. The macOS Accessibility permission was missing,
  so a real keyboard Cmd+V was not sent; `tern ctl key` goes through Tern's
  own paste. The user's clipboard item was saved and restored. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a234d4-ce13-716c-90be-b828e53d9c7b/omp-tools-paste-O9rIgk/`
  (`paste-cmdv` and `option-note-cmdv` WebP captures, session JSONL).
- 2026-12-01, omp 19.4.0 and isolated headless Tern 0.9.40, Ask card
  Recommended options (#52). The recommendation form opened at `0 of 2
  answered` with Blue tagged Recommended and nothing picked. Each
  `tern ctl click` on the Red row picked it and then cleared it once
  (`1 of 2`, then `0 of 2`). A saved General note gave the footer button the
  `on` class, which Tern drew no differently, so the button now also carries
  a check icon; a second run showed the check (`omp-tools-OPgmFW/gn-saved`).
  Submit with nothing picked saved `{"top":[]}` with the General note. A real
  mouse click and the classic renderer were not driven live; unit tests cover
  the classic tag and the timeout fill. Evidence:
  `/Users/vanguyen/.vstack/tmp/wt-20261201-113500-f8d153d-4f8897/verify/01a22bff-541c-70c6-bfc9-9db3405a83f1/omp-tools-CT82x6/`
  (`notes.md`, session JSONL, `rec-0` to `rec-3` WebP captures).
- 2026-12-01, omp 19.4.0 and isolated headless Tern 0.9.40. The linked
  session loaded all five extension modules, opened `/english-coach`,
  listed `generate_image`, and answered `? Read the local fixture` in the
  Side panel. Both renderers submitted Blue with separate multiline Notes
  and two WebP attachments pasted by path. In Tern, `/tree` reopened the
  native form without a main-model request and saved Red beside Blue on the
  same tool call. The native swipe deck saved `ship: true` and `notes: false`.
  Both renderers drew the Mermaid flowchart. In classic at 29 rows and
  80 columns, three Down presses revealed more of the closing paragraph
  before the fourth moved the highlight from target Other to Submit. The
  original between-fieldset paragraph appeared only when Target opened,
  because omp assigns it to that group. The headless run did not test OS
  clipboard images. The first launch missed the local provider. The
  recovered sessions logged no extension load errors. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a22fb2-e59a-7523-9ecb-4b899ce4c0c4/omp-tools-OHBGdw/`
  (`notes.md`, session and request JSONL, trees, and WebP captures).
- 2026-11-30, omp 19.3.0 and isolated headless Tern 0.9.39. A fresh
  linked session opened `/english-coach`, listed the extension's
  `generate_image`, answered `? Read the local fixture` in the `/btw`
  panel, and submitted Blue from the Ask card. Classic also opened the
  dashboard, submitted Blue, and showed the `/btw` title spinner before
  cancel. The isolated omp logs contain no `Failed to load extension`.
  The local Ask fixture does not test correction quality or image
  generation. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-tools-vQs2dG/`
  (`start-registrations.jsonl`, `data/`, `notes.md`, trees, and WebP captures).
- 2026-11-27, omp 19.2.1 and headless Tern 0.9.36, local coach provider, Tern
  view: the `paragraphs` scenario (`it not work.` and `she have same
  problem.` in two paragraphs, a reply whose rewrite keeps the blank line)
  showed one correction marking both paragraphs and no `unreadable reply`
  warning, with one tiny request. `correct` showed no panel and `mistakes`
  still drew the long correction. Evidence:
  `/tmp/coach-paragraphs-fLKdWk/coach-paragraphs.webp`, `coach-correct.webp`,
  `coach-mistakes.webp` and `notes.md`.
- 2026-11-27, omp 19.2.1 and headless Tern 0.9.36: with the `btw` coach
  scenario showing the `/btw` note above the coach note, `$C dump
  "[data-role='omp.btw.note']"` gave rects ending at y 406.25 and starting at
  416.25, a 10px gap; before the change they touched at 411.25. Evidence:
  `/private/tmp/coach-look-qqPD4Z/gap-before.webp` and `gap-after.webp`.
- 2026-11-27, omp 19.2.1 and headless Tern 0.9.36 (dark, `dark-catppuccin`,
  IosevkaTerm Nerd Font Mono at 600), with the local coach provider. In the
  Tern view, `/english-coach` opened as a centered popup with the Checked,
  Clean, Weeks and Trend cards, the Articles focus card (Open, Practice `P`)
  and three ranked rule rows. Enter opened Articles with its explanation and
  the `add button` → `add the button` diff marking `the`; `p` showed the
  two choice cards, and `2` marked `an` and showed `Correct` with the next
  practice date. A `/btw` follow-up showed the tag pill, the earlier turn
  folded to one line, the answer in the bright text color and the private
  footer; `e` opened the `Side question · 2 turns · private` popup, and Esc
  closed it and left the note. With `PI_TUI_NATIVE=0`, the dashboard stayed
  full-screen text, the `/btw` box showed `e to read all`, `e` opened the
  `/btw · 1 turn` sheet, and Esc closed it and left the box. Evidence:
  `/private/tmp/coach-look-qqPD4Z/new-home.webp`, `new-rule.webp`,
  `new-practice.webp`, `new-feedback.webp`, `btw-new2.webp`,
  `btw-reader.webp`, `btw-after.webp` and `classic-*.webp`. After the
  sheet fixes, `new-feedback2.webp` showed a correct choice on a green
  card, and `new-home2.webp` labeled the Weeks rows `Nov 16` and `Nov 9`.
- 2026-11-26, omp 19.2.1 and headless Tern 0.9.36: in the Ask card on an
  option, the Tern view's General note button showed `⇧N` and Shift+N opened
  the General note editor; with `PI_TUI_NATIVE=0` the footer read
  `⇧N General note` and Shift+N opened the `General note` editor. Evidence:
  `/private/tmp/ask-look-SjGXjE/classic-n0.webp` and `classic-n1.webp`.
- 2026-11-26, omp 19.2.1 and headless Tern 0.9.36, checkout a98698e plus the
  `?` change: in the Ask card's local Side-question form, `?` on an option opened
  an empty Side question editor; `Read the local fixture` and Enter showed the
  `btw` panel with one tool call and `Local Side read answer.` above the card,
  which stayed open at 0 of 3 answered. With `PI_TUI_NATIVE=0`, the footer
  read `? Side question`, `?` opened an empty `Side question` editor
  (`Enter ask · Esc back`), and the same question showed the
  `/btw Read the local fixture` box with `Local Side read answer.` above the
  open card. Evidence: `/private/tmp/ask-look-SjGXjE/side-q.webp`,
  `classic-side.webp` and `classic-answer.webp` there.
- 2026-11-26, issue #48 on omp 19.2.1 and Tern 0.9.35. Both renderers
  opened the Ask card, then saved separate two-line option and General
  Notes with two WebP image blocks from pasted paths. `/tree` reopened
  native Ask in both renderers and saved Red beside Blue with the same
  parent and call IDs. Go to reported `waiting_input` and displayed the
  waiting mark until the Ask card settled. Tern showed a Side answer and
  its follow-up above the open Ask card, and a clean English prompt
  without a coach panel. Classic showed the Articles cue after the third
  correction, the ranked rule, recorded examples, and practice feedback.
  An approved real `@tiny` request classified the synthetic correction
  `add dashboard` to `add the dashboard` as Articles. The probe's narrower
  span check rejected that reply. The classic fixture replayed the same
  reply through the plugin and showed the recorded example.
  The isolated terminal driver could not reproduce the system clipboard
  event. omp 19.2.1's enhanced image router requires a native paste target,
  which `ui.custom` does not expose. The clipboard image key has a test
  with a synthetic clipboard reader; the live Notes used path paste.
  Evidence is under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a215f2-368d-752f-82b4-7b74b407d0b4/`
  in `omp-tools-ask-tern-XihwQH`, `omp-tools-ask-classic-605n7j`,
  `omp-tools-waiting-Y2kNlt`, `omp-tools-coach-tern-I1NrSd`, and
  `omp-tools-coach-classic-WXZdbe`.
  The first independent verifier found overlap with a long Side question
  in a 340 by 620 Tern pane. After the repair, both 340 and 320 px widths
  kept the Side note separate from the Ask card. A five-line General note
  and the Save and Submit buttons stayed usable at 320 by 620. See
  `omp-tools-narrow-repair-okVNk1/repaired-{340,320,edit-320,submit-320}.webp`
  and `narrow-result.jsonl` under the same evidence directory.
- 2026-11-26, omp-tools on omp 19.2.1 (issue #45) with Tern 0.9.35, local
  fixtures only. An isolated omp home linked to the base checkout logged
  three `Failed to load extension` lines; linked to the branch it loaded
  `btw.ts`, `english-coach.ts`, `generate-image.ts` and `own-worktree.ts`
  with none. In the Tern view and the classic terminal: the English coach
  showed corrections, `No mistakes`, its height cap and closed on Esc (and
  on the keycap in Tern); `/btw` answered with one tool call, `t` folded it
  only with an empty composer, and Esc cancelled and closed; with a native
  `ask` form open, Esc moved focus to the composer and left the form and the
  `/btw` panel open. The first classic drive found the coach drawn as an
  empty `/btw` box and per-word correction rows that did not wrap; after the
  fix both drew. In Tern a `generate_image` card showed `OpenAI mode ·
  256x256 · quality low`, a linked WebP path and the image. Not run: a real
  image endpoint and a real `@tiny` model. Notes: `notes.md` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/01a21423-3421-738d-8399-36e8594b1b1b/`
  (`load-red-QoyU1X`, `load-green2-bUzuGR`) and its `verify/` runs
  `omp-tools-Q5j5kp`, `-QK8BP2`, `-QyrXct`, `-pVLske`, `-JBtKqy`,
  `-xr7zkC`, `-alo7Io` and `-AAz4Lg`.
- 2026-11-25, Tern 0.9.34 and omp 19.1.1 compatibility, isolated native
  windows with local fixtures only. Smoked goto, zellij-keys, native files,
  vstack-flow and reader-terminal-text. Skipped: the goto veil cost at
  100,000 nodes (the transcript reached 10,988), the hand-made pause
  precedence matrix, the empty dock-gap region, and Flow links from omp's
  popup, plain terminal text and OSC 8. After ctrl+; and `a` with a Waiting
  on you row, Go to left a stale `Default` row with `aria-selected=true`;
  only the cursor's row was painted and Enter followed it. The native ask
  card kept 328.5px and 26px choices, and `/tree` re-answered it. The
  composer bar's `omp.composer.fact` segments were 11.5px and 11px; with the
  new rule they are 13px on 16.5px rows inside the 32px bar. With the
  toast-above-browser sheet dropped, a bottom toast showed over a live page,
  so the plugin was removed. Notes: `notes.md` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/` runs
  `tern-plugins-HxmmlW`, `-okZs8U`, `-ZaCXDT`, `-0jdHTQ`, `-KPhLIH`,
  `-szlGc5` and `-PtF8pI`.
- 2026-11-23, compact native `ask` on omp 19.1.1 and isolated native Tern
  0.9.30. The three-question card went from 426 to 328.5px at 13px text,
  and single-line choices went from 36 to 26px. In a 319px pane, keyboard
  submission saved both choices, a typed answer, and a Note. See
  `ask-final.webp`, `ask-narrow-final.webp`, and `ask-result-final.json`
  under `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/ask-compact-3HW2nO/`.
- 2026-11-23, native `ask` styling on omp 19.1.1 and isolated native Tern
  0.9.30. Open and folded question labels shared a left edge at 13px and
  16px. Choices and typed answers used terminal weight 600. At a pane
  width of 320px the actions wrapped and the form submitted by keyboard.
  See `ask-input-large.webp`, `ask-narrow.webp`, and `ask-result.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/ask-css-hj4S1u/`.
- 2026-11-23, worktree exit for Ctrl+Shift+T on omp 19.1.1 in an isolated
  native Tern 0.9.30 window, with `worktree.onExit: ask`. In a fixture repo
  with no origin, the press opened a tab running
  `/opt/homebrew/bin/omp --own-worktree <commit>`. `/exit` showed omp's
  "Remove worktree?" prompt, and Yes removed the folder and the `wt/*` branch.
  After a commit in a second worktree, the prompt added "has new commits
  (branch is kept)", and Yes removed the folder and kept the branch at that
  commit. See `wt-prompt.webp`, `wt-after-yes.txt`, `wt-moved-prompt.webp`,
  and `wt-moved-after.txt` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/tern-plugins-X9W76k/`.
- 2026-11-23, review-fix smoke on omp 19.1.0 in isolated headless Tern
  0.9.30. A native `ask` opened with a Blue pick and a Label draft. The
  local read answer appeared in `omp-tools.panel-body` while the ask
  stayed open. From the composer, `t` expanded and collapsed the tool
  section: the body's height changed from 78 to 98.5 and back to 78 px.
  The drive stopped before returning to the form because its text check
  included the collapsed tool row. See `form-draft.webp`, `side-answer.json`,
  `scroll-body.json`, and `fold-{open,closed}.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/review-fix/tern-5mkBGL/`.
- 2026-11-23, `/btw` Keenable roster (ticket #38): omp 19.1.0 in RPC,
  launched from isolated headless Tern 0.9.30, loaded the Side question
  probe. Its roster held `read`, `grep`, `glob`, `find`, and both Keenable
  MCP tools, with no `web_search`. The Side question read a local file.
  The installed host and the probe shared the MCP manager through the
  SDK `/mcp` export. See `tools.json`, `requests.jsonl`, and `notes.md` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/38/verify-omp-tools-jZaqdY/`.
- 2026-11-23, Go to with a waiting native ask (ticket #39): omp 19.1.0 and
  Tern 0.9.30 showed the unfocused `Pick a color` pane under Waiting on you
  with the warning mark and a waiting time. The raw agent list reported
  `waiting_input` for that pane with the picker open. See `ask-goto.webp`
  and `ask-agents-during-f1.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/39/goto-nSLovz/`.
- 2026-11-23, Go to with `/btw` during a held turn (ticket #39): omp 19.1.0
  and Tern 0.9.30 kept the pane `working` with the Side answer visible
  and no ask open. The pane showed only under Sessions with a working
  time. See `held-panel.webp`, `held-goto.webp`, and
  `held-agents-during-f1.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/39/goto-nSLovz/`.
- 2026-11-23, Go to with the English coach (ticket #39): omp 19.1.0 and
  Tern 0.9.30 showed the correction while the pane was idle. Go to gave
  the pane an Idle row and no needs-input mark or Waiting on you row.
  See `coach-panel.webp`, `coach-goto.webp`, and
  `coach-agents-during-f1.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/39/goto-nSLovz/`.
- 2026-11-23, Go to with the retired Picker list role (ticket #39): a
  local terminal fixture on Tern 0.9.30 reported `working` and sent the
  old list role. Go to classified it as waiting before the change and
  Working afterward. See `red-legacy.webp` and `green-legacy.webp` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/39/goto-nSLovz/`.
- 2026-11-23, `/btw` during native ask in Tern (ticket #37): omp 19.1.0
  and Tern 0.9.30 kept the inline form open through `/btw` and `?` with a
  local provider. The panel showed a `read` call. Shift+Tab returned to the
  text field, which received `t`. Esc moved focus to the composer and left
  the panel open. Submit returned the Blue pick, its Note, the Other answer,
  and the text field. The Side requests carried the pending call but none
  of the answers. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/37/tern-OjD9H7/`.
- 2026-11-23, `/btw` during native ask in the classic TUI (ticket #37):
  omp 19.1.0 with `PI_TUI_NATIVE=0` in Tern 0.9.30 answered both Side
  questions while the form waited. `t` folded the `read` call from the
  empty composer and entered text after Shift+Tab. Esc from the form
  kept the panel open. The same draft, with the extra `t`, reached the
  native `ask` result. No draft values reached the Side model. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/37/classic-VZwMTM/`.
- 2026-11-23, ordinary message during native ask (ticket #37): a separate
  omp 19.1.0 session in Tern 0.9.30 closed the form when the user sent an
  ordinary message from the composer. The transcript records `Ask
  interrupted by message`, the user's message, and the local provider's
  acknowledgment. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/37/ordinary-aurcWx/`.
- 2026-11-23, native ask in Tern (ticket #36): omp 19.1.0 and Tern 0.9.30
  loaded `generate-image`, `english-coach`, and `btw` as the three modules
  in `/extensions`. With the fixed local provider, `Pick a color` appeared
  in `sf-main` at the end of the transcript above the composer. The result
  was Blue. `/tree` reopened the same form without a main-model request.
  Red produced a sibling result with the same parent and call IDs. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/36/tern-4Q49fv/`.
- 2026-11-23, native ask in the classic TUI (ticket #36): omp 19.1.0 with
  `PI_TUI_NATIVE=0` in Tern 0.9.30 displayed the text form from the fixed
  local provider. Down, Enter, and Enter submitted Blue. `/tree` reopened
  the text form and Red produced a sibling result on the same call. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/36/classic-Qz1t3v/`.
- 2026-11-23, `/btw` panel after Picker removal (ticket #36): omp 19.1.0
  and Tern 0.9.30 showed `/btw why it not work?` and the local Side answer
  above the composer, alongside the English coach correction. The tree
  showed a scroll box for each panel. See `btw-and-coach.webp` and
  `shared-scroll-boxes.json` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/36/coach-hItaox/`.
- 2026-11-23, English coach after Picker removal (ticket #36): in omp
  19.1.0 and Tern 0.9.30, the local coach provider's `mistakes` scenario
  drew a correction with 18 marked changes above the composer. See
  `coach-correction.webp` and `requests.jsonl` under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/20261123-retire-picker/36/coach-hItaox/`.
- 2026-11-22, Tern 0.9.30 and OMP 19.1.0 compatibility: isolated headless
  Tern with OMP's native renderer, `81bdc7a` plus uncommitted docs and Verify
  helper edits, SDK types 19.0.1. The four extensions loaded with no errors,
  `/skill:generate-image` completed, and the fixed Picker returned `blue`.
  Direct approvals showed `Allow tool: generate_image` with
  `Mode: Codex mode, the Default image generation mode` and
  `Mode: OpenAI mode`. With `tools.commands` on, a `bash` call running
  `generate_image --json '…'` raised one approval with the same two lines and
  no `Allow tool: bash`. OMP moved the call to background job `bg_1`, and the
  denial arrived as `Tool call denied by user: generate_image`. Under yolo the
  nested card showed `Generate image`, `OpenAI mode`, `svg`, and the missing
  key error. The CLI accepts `--output-format`, not `--output_format`. RPC-UI
  sent one `extension_ui_request` with `method: "form"`. Its submit returned
  `User answers:` with the form data, and `"cancelled":true` returned
  `Ask tool was cancelled by the user`. Plain RPC still returned
  `Native ask tool unavailable for delegation`. Evidence under
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/`:
  `omp-tools-picker-heb8Sy/`, `omp-tools-direct-jIxIsT/`,
  `omp-tools-mounted-exact-arU0Hx/`, `omp-tools-mounted-svg-QQGyOv/`, and
  `omp-tools-rpc-7S2gXC/`.
- 2026-11-20, Tern 0.9.29 and OMP 19.0.1 compatibility: isolated headless
  Tern with OMP's native renderer, `81bdc7a` plus the SDK 19.0.1 bump. While
  the main turn showed `Working…`, the English coach panel sat above
  `omp.hud.activity` and the composer, as OMP 19.0.1 now orders the dock;
  once the status read `Waiting for background job bg_1`, the tray showed
  below the status. A `/btw` answer rendered after one real `read` above the
  working row, and typed text reached the focused editor. Both panels stayed
  inside the pane, and no `.tv-dock .sf-spacer` matched. At 470 × 430 the
  coach's scroll box kept its rect through `wheel 0 600` and revealed the
  last mistake; at 900 × 650 the fixture did not overflow. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-tools-2Jg3Rh/`
  and `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/omp-tools-Ea9z6N/`.
- 2026-11-19, shared launcher (#26): Tern 0.9.28 and OMP 19.0.0,
  `ca7deed718a7442b794504d6f95be684534aff8c` plus the uncommitted #26 patch.
  The headless `ask-single` run returned Blue. The native launch guard
  showed no dialogs and stopped the window and daemon. In `ask-image`,
  Cmd+V pasted a generated PNG into the note. The tool result placed
  `[Image #1]` before the image block. The clipboard's two items and all
  their representations matched after restore. Both ask runs linked the
  checkout's `omp/` in a disposable home and discovered `generate-image`.
  Both retained the completed transcript byte for byte on stop, while
  separate bystander instances and the owner's window stayed up.
  The Go to picker's **Picker status** smoke showed `Waits for your input`
  and a `Waiting on you` entry while the Picker options, the Picker btw
  editor, and its streaming answer were open. Submitting Blue changed the
  row to `Done`. A standalone `/btw` did not mark the pane as waiting for
  input. The English coach contrast was not driven. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/implement-spec/is24-wt-20261119/26/`
  (Go to picker in `goto/`). The development smoke repeated the Go to
  picker result at `9e941e597dd645a2c3431d6cfa2e0852d1ae1798`, with the
  in-flight Verify helper comment deletions. Evidence:
  `/Users/vanguyen/.vstack/tmp/tern-plugins-412bb3/verify/tern-plugins-is24-wt-20261119/`.
- 2026-11-19, OMP 19.0.0 compatibility: OMP 19.0.0 in isolated headless
  Tern 0.9.28 with `anthropic/claude-haiku-5-5`. Startup showed no
  extension load errors. In Tern, the Picker's native buttons and keys picked,
  noted, and submitted, and Tern showed native's folded pending Ask card.
  The classic TUI showed no pending card, and the note editor showed its
  hints and discarded the note on Esc. `ask.timeout` with an empty required
  field returned native's no-answer sentence with `timedOut` and no data.
  `? <question>` opened the plugin's Side question panel, which made a
  `glob` call. The English coach corrected a mistake and closed on Esc. The
  legacy `questions` array path was not exercised live, because Haiku sent the
  list as a JSON string, which native also rejects. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/omp19-compat/20261119-121019-66378/`.
- 2026-11-19, image mode review fixes: OMP 18.22.0 in headless Tern
  0.9.28, with an isolated home and a local provider. The same direct call
  omitted `mode` before and after a project override change and `/new`.
  Approval named Codex mode first and OpenAI mode after `/new`, both as the
  Default image generation mode. Mounted `write xd://generate_image` approval
  showed `"mode": "openai"` before a truncated 2,520-character prompt.
  All three approvals were denied before any image request. A separate
  SDK 18.22.0 replay rendered pre-mode and mode-tagged results with linked
  paths under legacy-only and invalid defaults, while execution failed with
  the setting fix.
  Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/implement-spec/20261118-agent-mode/review-fix/`.
- 2026-11-18, per-call `mode`: OMP 18.22.2, headless Tern 0.9.27, isolated
  `HOME` and agent dir without OpenAI or Codex credentials, the project
  default `codex`, only this checkout's `generate-image.ts` loaded with `-e`,
  and `helpers/image-mode-provider.ts` making the `generate_image` calls. The
  model request listed `mode` among the tool's parameters. A call with
  `mode: "openai"` and `output_format: "svg"` showed a card head with
  `OpenAI mode` and `svg` and the OpenAI API key error offering Codex mode or
  a new `defaultImageGenerationMode`. The first run showed `Codex mode` on
  that error card because OMP stores a thrown error with empty details; the
  fix landed red-first. Under `always-ask`, the approval prompt showed
  `Mode: Codex mode, the Default image generation mode` and the arguments for
  a call without `mode`, and `Mode: OpenAI mode` for `mode: "openai"`. Both
  denials returned `Tool call denied by user`, so no image request ran.
  Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/implement-spec/20261118-agent-mode/70/smoke/`.
- 2026-11-18, `defaultImageGenerationMode` rename: OMP 18.22.2, headless Tern
  0.9.27, isolated `HOME` and agent dir, local SSE provider, and only this
  checkout's `generate-image.ts` loaded with `-e`. With only
  `imageGenerationMode: "codex"` in the isolated lockfile, the card showed
  the command to set `defaultImageGenerationMode codex`. With the project
  override `defaultImageGenerationMode: "openai"` and no OpenAI credential,
  the card showed the OpenAI API key error naming the new key. Neither call
  sent a paid image request. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/implement-spec/20261118-agent-mode/69/smoke/`.
- 2026-11-17, English coach padding: installed OMP 18.22.0, headless Tern
  0.9.26, local SSE provider. Measured in CSS pixels from the shots, the space
  between the panel edge and the text was 20.5px above and 24px below a long
  correction before the fix; after it, 20.5px and 19px, and 17.5px and 17px
  around `No mistakes`. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/verify/coach-padding-20261117-153548/`.
- 2026-11-17, English coach without a title line: installed OMP 18.22.0,
  headless Tern 0.9.26, local SSE provider. In Tern the panel showed
  `Checking…` after a spinner, then the marked prompt across the full width
  or `No mistakes`, with the `esc` keycap floating over the bottom-right
  corner (rect at the frame's right and bottom edges). Clicking the keycap
  and pressing Escape each removed the panel. Classic wrote `esc` at the right
  end of the `No mistakes` line, and Escape removed the panel. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/verify/coach-overlay-esc-20261117-153153/`.
- 2026-11-17, English coach diff view, hover reasons, and omp theme colors:
  installed OMP 18.22.0, headless Tern 0.9.26, local SSE provider,
  `dark-catppuccin`. In Tern the coach showed `checking…`, `N fixes` with
  struck and added words on tinted chips, and `no mistakes`; hovering a change
  showed only that change and its Vietnamese reason, two reasons for a change
  that fixes two reported mistakes. Shot pixels of the coach and `/btw`
  panels matched the theme exactly (`#313244` surface, `#fab387` accent,
  `#7f849c` muted, `#f38ba8` removed, `#a6e3a1` added), while the composer
  kept Tern's colors. Classic showed the same diff in ANSI with the mistakes
  listed below. The reasons came from a local provider; the real `@tiny`
  (`gpt-6.1-terra`) was checked only through `omp -p` with the coach prompt,
  where it kept capitalization and technical terms. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/verify/coach-theme-104127/serve/`
  and `coach-fine-131906/serve/` beside it.
- 2026-11-17, `ask` pictures after the `/media` move: compiled OMP 18.22.0,
  headless Tern 0.9.26, fresh HOME and agent directory, and a local SSE
  provider. In the Tern view and with `PI_TUI_NATIVE=0`, the Picker drew a
  form's PNG `<img>` and inline `<svg>` above the options, and Enter
  submitted the pick (`{"pick":"svg"}` and `{"pick":"raster"}` in the session
  JSONL) to the provider. Evidence:
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/verify/omp-tools-ask-media-20261117-103728/`.
- 2026-11-16, English coach acceptance: compiled OMP 18.20.3, headless Tern
  0.9.23 (`35c63ab`), fresh isolated agent directories, and a local SSE
  provider for the main, `@tiny`, and Side question roles. Both Tern and
  `PI_TUI_NATIVE=0` showed a correction, `No mistakes`, the over-300-token
  skip, a checked sentence above 500 fenced code lines shown as one
  `[code block, 500 lines]` marker, a coached `/btw` beside its Side question
  answer, and no coach panel or tiny request for `/model`. At 900 × 650 the
  long Tern correction stayed above the composer in a capped scroll box;
  wheel scrolling reached its last mistake. Classic ended with
  `… 4 more lines`. No paid model was called. The first drive's multiline
  input was invalid; its captures are excluded from acceptance proof.
  The repaired drive used bracketed paste. Two proof gaps remain: the smoke
  covers one real startup order, and real tiny-model correction quality is
  not assessed. Recipe: `features/english-coach.md` in the Verify skill.
  Evidence: the `63/native-retry/` and `63/classic/` runs under
  `/Users/vanguyen/.vstack/tmp/omp-tools-4663ab/implement-spec/coach-20261116-1343/`.
- 2026-11-16, OMP 18.20.3 and Tern 0.9.23, local SSE provider: a Submit
  review with two answers and a Note on a long option label keeps every value
  inside the Picker at 1200px and 900px pane widths. A fresh native window
  with the user's dark theme and Iosevka fonts also passes at 1741px.
  Before the fix, the label column grew beyond the pane and answers had zero
  width. The headless drive submits both picks and the Note unchanged.
- 2026-11-12, final acceptance of the HTML `ask` migration: OMP source at
  `8ed79a8`, headless Tern 0.9.16, local SSE provider, fresh agent dir. In
  both renderers: a mixed form with context blocks; Submit refused on a
  number above `max`; `ask.timeout` sending an empty required field and an
  out-of-range number marked not the user's choice; an image Note on an
  unpicked option, `Other`, and the Submit note; Esc then F5 restoring the
  answers and the Picker btw thread; Ctrl+R in a textarea; a ratchet
  `askDialog` with a Note. Side question requests after compaction, after
  `/tree` with and without a new prompt, and during a pending `ask` hold the
  selected saved history. RPC-UI hands the form to native `ask`; RPC and
  print return `Native ask tool unavailable for delegation`.
- OMP 18.18.8, headless Tern 0.9.16, local SSE provider: Ctrl+R in a Picker
  note, `Other` answer, and Picker btw question puts the picked history entry
  in that editor; a second Ctrl+R opens over the same editor, Esc keeps its
  text, and the answer stays out of prompt history.
- OMP 18.14.2, headless Tern 0.9.9: Esc then F5 on an `ask` replays the same
  call id with no model request between, and the Picker restores picks, option
  notes, and the Picker btw turn.
- OMP 18.13.3, Tern 0.9.7: in both renderers, Side question model selection,
  role thinking, retry countdowns, fallback switches, terminal failure, and Esc
  in `/btw` and the Picker btw; host `askDialog` picks, notes, Other, draft,
  and timeout; eager and deferred `generate_image` precedence; each mode's
  schema, a live Codex card, and OpenAI error cards (no live OpenAI request);
  over compiled RPC, Side question images, the five-tool limit, privacy, and
  the shared cost gate.
- OMP 18.12.x, Tern 0.9.4–0.9.5: every surface in both renderers (Picker
  keys, `Other`, notes, Submit, pointer, `ask.timeout`; Picker btw, also in an
  `ask` started by a subagent's IRC message; `/btw`; `generate_image`
  generate and edit), the Picker label's computed font, and Picker Cmd+C and
  Cmd+V in native Tern.
- 2026-11-05: the three live OpenAI checks passed in 45 seconds.
