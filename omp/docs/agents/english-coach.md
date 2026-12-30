# English coach

- `englishCoach` defaults to `true`, `englishCoachMaxTokens` to `300`, and
  `englishCoachLanguage` to `Vietnamese`. Read them through
  `getPluginSettings("omp-tools", ctx.cwd)` at session start and on session
  switch. A non-positive or non-number limit, or an empty or non-string
  language, warns once and disables coaching for that session. The language
  fills `{{language}}` in `english-coach.md`: reasons and hints come in it,
  the rewrite stays English.
- Only interactive input to the main agent in a TUI with a UI qualifies.
  The observer returns no handled result and never changes the prompt.
  Slash commands qualify only for sentence arguments after `/btw`,
  `/skill:<name>`, and prompt-file names discovered once per session.
- `english-coach-input.ts` shares the observation channel under
  `Symbol.for("omp-tools.english-coach-input")`. `/btw` forwards a consumed
  line through it, and the observer deduplicates the two delivery paths.
  Manifest order alone is insufficient because omp 19.4.0 can defer
  unchanged entry points.
- The pure preparation module replaces fenced code, inline code, paths, and
  URLs with numbered placeholders. Only the remaining text counts toward
  the token budget. `readCoachReply` refuses a rewrite that drops, repeats,
  reorders, or invents a placeholder.
- `readCoachReply` (`english-coach-reply.ts`) reads the reply in the order the
  instructions ask for: `Better: `, one `Fix N [rule-id]: original →
  corrected` line per fix, `Right: [...]`, then `Why N: reason` and
  `Hint N: hint`, and `Natural: [...]` last. A clean reply is `No mistakes` and `Right: [...]`. Give a
  new extra its own labeled line after the fixes. A line that is missing,
  malformed, cut off, or unknown is left out, and the correction still shows. A
  reply that stops at its token limit warns only when it holds no fix.
- `Right:` lists the right uses of the habit as a JSON array of quotes. JSON,
  because an array that was cut off does not parse. It stands before the
  reasons, so a cut-off usually loses those first. A list that is missing,
  does not parse, holds something other than text, or comes twice leaves the
  prompt out of the score. An empty array counts as zero right uses.
- `Natural:` is a JSON array too: the words to replace and the phrase, or
  empty. `coachSuggestion` (`english-coach-diff.ts`) places it at the first
  spot in one sentence where the words stand. It refuses protected text,
  technical terms, more than ten words, and a phrase without a word that the
  sentence and its correction lack. The last rule catches a repeated fix, and
  keeps the review clue from showing the whole phrase. `isTechnicalTerm`
  (`english-coach-prompt.ts`) knows the terms that the instructions name, and
  others by shape: inner capitals, digits, underscores, and a capital inside a
  sentence. A plain lower-case term that is not on the list depends on the
  model.
- The suggestion is a correction of its own: its sentence with every fix, and
  the phrase as one more change. So the panel, `coachQuestion` and
  `checkCoachAnswer` need no second path for it. A change that lies only partly
  in the replaced words drops the suggestion. So does a word that the correction
  moves over their edge (`movesWords`): "explain me this" to "explain this to
  me" would lose "this".
- `countRightUses` (`english-coach-diff.ts`) counts a quote when it stands in
  the prompt, no edit of the rewrite touches it, and it passes the habit's form
  test. Each place counts once, so a repeated or longer quote of the same place
  adds nothing, and the same words in two places count twice.
- The rewrite runs from `Better: ` up to the first `Fix` or `Right` line. The
  instructions ask for one line, but `gpt-6.1-terra` can keep a
  multi-paragraph prompt's breaks, and rejecting that reply showed
  "unreadable reply".
- `english-coach-diff.ts` splits the prepared prompt and the rewrite at
  their placeholders, which must match in order, and diffs only the prose
  between them by token (words, punctuation, whitespace of any kind
  matching), so each protected text shows once. It returns `CoachSegment`
  lines: kept, `del`, `ins`, `punct`, and protected (each placeholder's
  protected text, a fenced block as one `[code block, N lines]`), plus the
  reported fixes with placeholders shown. Line breaks come from the
  prompt. Word changes join across the whitespace between them; a
  punctuation change stands alone. Tokens that differ only in case match, so
  the prompt's casing stays, and `readCoachReply` drops case-only fixes (none
  left means a clean prompt): the coach never corrects capitalization, and
  `english-coach.md` also tells it to leave technical terms as written.
  Each change's parts share a `change` id. A fix is linked to a change when
  its original and corrected quotes both touch it. Slips next to each other
  form one diff run, so `cutRun` cuts the run where the quotes of its fixes
  start and end. The model may quote a neighbour that has its own fix, and
  `separateFixes` unlinks that neighbour. `joinRuns` puts back the parts that no
  two fixes tell apart. A fix that
  touches no change, or that repeats another fix, is dropped. A fix that fits
  more than one place has no `place`. A plain terminal still lists it, but it
  has no hover card, and Coach memory does not count it.
- A checked prompt with a slip of the current habit opens as a question.
  `recordCheck` decides that in the transaction that records the prompt, and
  the panel only shows its decision. Every fix gets a hint, because the habit
  can be chosen in that same transaction. `coachQuestion`
  (`english-coach-diff.ts`) builds the question from the user's own text: a
  gap for an addition, a mark on words that must change, and other fixes left
  as typed. The panel state of a question holds no answer. The hint is the
  first slip's. It is left out when it holds a word that the question hides,
  accents included, so "a" does not match "ạ".
- A line break ends a sentence, and so does `.`, `!`, `?` or `…` before a
  space. `Intl.Segmenter` does not fit: it joins two sentences when the second
  starts in lower case, as many prompts do.
- The countdown runs on `ctx.setInterval`, so omp contains its errors and the
  tests control its clock. Each tick reads the generation and the marks of the
  prompt's fixes, because no event tells a pane what another one did. A changed
  generation closes the question. A fix marked "not a mistake" leaves it, and
  the question ends with its last slip. The same read runs before the field
  opens, before an answer is checked, and before the answer shows.
- A question's outcome is `offered` until its answer shows. It then becomes
  `shown` (the click, or Tab in the fix field), `ignored` (the countdown ran
  out) or `answered` (Enter in the fix field). An answered question has one
  row in `answers` per slip: `right`, `still` or `different`. A question
  closed before that stays `offered`, so closing writes nothing while the next
  prompt is dispatched.
- In Tern the answer lists the asked slips with their reasons below the
  sentence. After a try with a slip to look at, it lists only those slips, as
  in baseline state 4. The hover card has the reason of a right one. A plain
  terminal lists every fix and says how each asked slip ended. Once every
  asked slip is right, both show this week's score, as in baseline state 3.
  The panel rereads it when a fix is marked "not a mistake".
- `english-coach-field.ts` opens the fix field through `ui.custom`, because a
  widget cannot take the keyboard. Checked on omp 19.9.0 in both renderers: it
  takes real typing while an agent turn runs. omp keeps the composer and its
  draft, so the coach never reads or restores the draft. The field uses the
  Ask card's `AskEditor` and answers `ownsKeys` as that card does
  ([Ask card](ask.md)), so Tern draws each letter at once.
- omp has one view in the composer's place. A second one, such as an Ask card,
  closes the first and settles nothing. The field finds out through an
  `onCleanup` in its `ownsKeys` setter, which omp 19.9.0 runs in the scope
  that ends with the view. It then counts as Esc. The other way round, the
  field would close a waiting Ask card and leave its tool call hanging, so
  `dialogWaits` keeps it shut.
- The panel leaves the screen while the field is open, and its timer only
  watches for a reset. `holdOverlay` keeps Esc for the field.
- Tern draws the field as a dialog card over the composer, folded to one row.
  The sheet removes the card and hides that row, as in baseline state 2.
- `english-coach-answer.ts` checks the typed sentence. It aligns the typed
  words with the asked sentence at the lowest cost, so extra or missing words
  elsewhere, and other slips fixed or left, do not change a slip's result. A
  slip is `right` only while the nearest word on each side that no fix changes
  stands (`keptAround`). Without that, any answer was right for a slip whose fix
  only takes a word out. A reworded answer is therefore `different`. A
  slip is `still` only while its quoted words and their neighbours stand:
  "add dashboards" needs no article, so it is `different`.
- omp binds shortcuts before `session_start`, and `getShortcutConflict`
  throws while extensions load. So Alt+W is always registered, and the panel
  asks for a conflict when it shows a question. With a conflict on an editing
  key, omp 19.9.0 still gives the key to the shortcut.
- `/english-coach fix` and `/english-coach keep` reach the `input` handlers
  first. The observer skips them, or they would clear the panel they act on.
  While a question waits, `keep` only says that there is no phrase, because the
  suggestion would give the answer away.
- A suggestion shows only for a recorded prompt, because `keepPhrase` needs the
  check that it belongs to. A busy or reset store therefore shows none. The
  click tries a locked store for two seconds, as "not a mistake" does.
- The widget opens above the editor only when there's a correction. In Tern
  it is an `omp.btw.aside`, the frame of the Side question panel, with a teal
  rail. A plain terminal draws the rail as text, strikes deletions, colors
  insertions, and lists each fix with its reason on its own line. Both
  renderers use the `omp-tools.panel-body` scroll box, capped at 40% of
  terminal rows.
- In Tern the hover card of a fix shows its reason. "Not a mistake" sits in
  the panel instead. Tern 1.0.7 sends a click inside a hover card with the id
  of the card's own node, and omp 19.9.0 drops it as an event for an unknown
  node. A click on the fix opens a line with the same reason and "not a
  mistake". The line opens above the sentence, because the dock grows upward.
  Below the sentence, a second click on the same spot would hit "not a
  mistake".
- "Not a mistake" marks the fix in Coach memory first. Then `withoutFix`
  takes it out of the panel. A change that no other fix explains shows the
  user's own words again. The panel closes with its last fix.
- Resolve `@smol` through `ctx.models.resolve`, refresh its named providers
  once if unresolved, and obtain the credential from the model registry.
  Missing model or credential warns once and disables coaching. There is
  no main-model fallback.
- One background `completeSimple` invocation per checked prompt requests
  reasoning disabled and an answer of at most six times the limit plus 200
  tokens. omp adds room for reasoning that it cannot turn off
  ([Live check](#live-check)).
  A slip takes about 60 tokens for its fix, Vietnamese reason and hint, by omp's
  own tokenizer. The older cap of twice the limit cut a 120-token prompt with 18
  slips at 800 of its 1,300 tokens. The cap leaves room for a slip in every 15
  tokens of the longest prompt.
  Since omp 19.4.2 the helper continues a looping or repetition-stopped
  reply in a follow-up request and returns one message whose usage covers
  both. That message records `model_usage`
  with purpose `english-coach` on the initiating live session, guarded
  against a changed session. No correction becomes a conversation message.
- The model returns a stable rule ID per reported fix. Localized reasons are
  display text only. Missing or unknown IDs count as unclassified.
- `coach-memory.ts` owns the SQLite store at `coach/memory.sqlite` in the
  global omp configuration root. Checked English prompts, including clean
  prompts, form the denominator. Session and project identities are not
  stored, and of a prompt only the sentences that review can use. An example,
  when safe to keep, contains only the words near a validated edit. When storage fails, corrections
  still show and the popup reports memory as unavailable.
- A check reads the generation when the prompt is submitted, before its first
  `await`. Another pane can reset the store while the credential or the model is
  looked up, and nothing of an earlier prompt may be written after that.
  `peekGeneration` reads it from a read-only connection and never creates a
  store. Without a store, the check reads the generation in the next task.
- All other work on the store starts in a new task, after the prompt is
  dispatched. It opens the store with `busyTimeout: 0`, because SQLite's own
  wait for a lock blocks omp's thread and the user's typing. When another
  pane has the lock, the plain correction shows at once, and `retryStore`
  tries the write again for two seconds. That write has `skipQuestion`, so it
  records no question that nobody saw. The habit is read once, before the
  request, which names it. A store that is busy at either read leaves the prompt
  uncounted. The popup keeps SQLite's two-second wait.
- A habit is one of the rule IDs, with a plain name as its `label` in
  `coach-rules.ts`. `settleHabit` in `coach-memory.ts` decides the current one
  and saves the date with each change, also when an older pane set the pin. It
  runs when a prompt is recorded and when `/english-coach` opens. A habit
  chosen on open is there before the first new prompt after an upgrade.
- The pin (`memory.pinned_rule`) is "stay on this habit". It holds any rule, and
  the coach does not move on while it is set. `skipHabit` clears it.
- The coach chooses only among `scoredRules`: the rule with the most affected
  prompts in the last 14 days, except the current habit. Spelling, punctuation
  and word choice have no score. For the first two nearly every word would be a
  right use. Most right uses of word choice are doubtful, so its score could
  never reach 90%. The model is not asked for a list for these three. One of
  them is the habit only while the user stays on it. Otherwise `settleHabit`
  replaces it as soon as another rule has a slip.
- `isDone` moves the coach on when the last two whole calendar weeks each have
  10 chances and 90%, and the habit is two weeks old. It counts the current
  series only, so a change of the checking model starts the two weeks again. The
  week in which the habit began can be one of the two. When no other rule has a
  slip, the habit stays.
- `coach-forms.ts` holds the local form test of each scored rule. It returns
  where a quote uses the rule in a form that is right on its face. A quote with
  a wrong form, or without a form that the test knows, is doubtful and counts
  as neither. The test does not judge meaning, such as "a" against "the". It
  accepts:

  | Rule | A quote passes with |
  | --- | --- |
  | `articles` | `the` before a word, or `a` and `an` before the right sound. Letters read one by one count by their name: "an MCP server". |
  | `subject-verb-agreement` | A pronoun or a noun with a determiner beside a form of be, have, do or a common verb that agrees. A noun after a preposition or "and" is doubtful. |
  | `verb-tense` | A subject with a verb in a clear past, present, perfect or future form. "yesterday", "ago", "last week" and "tomorrow" beside another tense fail. |
  | `verb-form` | A base form after a modal, do, let or to, a participle after have or be, or an -ing form after be or a preposition. |
  | `noun-number` | A number, "every", "all", "these" or a similar word with a noun in the number it needs, or a mass noun such as "information". A plural alone ("fix the errors") is doubtful. |
  | `prepositions` | A pairing in its list, such as "depends on", "at 9 am" or "on the page". |
  | `word-order` | The start of a direct question ("why does it"), or a question inside a sentence in statement order ("explain how it works"). Adjective order is doubtful. |
  | `pronouns` | "I", "we", "he", "she" or "they" before a verb, "me", "us", "him" or "them" after a verb or preposition, or a possessive before a noun. "It", "you" and "her" are doubtful. |
  | `sentence-structure` | "There" with be, or a subject with its verb. |

  Slips count whether or not the test knows the right form. So the score of a
  rule with a short list, such as `prepositions`, reads too low.
- `coach-memory.ts` creates the tables of `71575ea` first, then runs the
  `upgrades` that `user_version` has not counted, all in one transaction.
  Append to `upgrades`, and never edit a landed entry. A pane with the older
  plugin keeps writing `checks`, `fixes`, `cues`, `practice` and the pin, so
  an upgrade must leave those writes valid. Its reset knows no newer table.
  The `reset_habit` trigger and the cascade from `checks` cover it, and each
  new table needs one of the two.
- The `cues` and `practice` tables belong to panes that still run the older
  plugin. The coach neither reads nor writes them. The upgrade emptied
  `practice`, and only reset deletes rows that such a pane writes later.
- The score lives in `scores`, one row per checked prompt whose reply had a
  valid list of right uses. Its chances are `right_uses` plus the slips of the
  same rule in that prompt that nobody marked "not a mistake". A prompt without
  a row stays out with its slips, and so does every prompt that a pane with the
  older plugin records. `coachPercent` returns nothing below 10 chances, and no
  view shows a bar for such a week either.
- A score series ends when the ID of the checking model differs from the one
  before, also when an earlier model comes back. The provider does not count:
  the judgment comes from the model. Two projects with a
  different `@smol` that are used in turns would therefore start a new series
  at each switch.
- Weeks are local calendar weeks from Monday (`weekStart`).
- `recordCheck` also decides whether a question has a hint. `knowsHabit` looks
  for the latest week with 10 chances, the checked prompt included, and drops
  the hint from 75% on. A later week with 10 chances below 75% brings it back.
- `keptSlips` (`english-coach-keep.ts`) hands `recordCheck` each sentence
  with a placed fix, as JSON that `readKeptSentence` reads back: the segments
  of the correction, and the words, reason and hint of their fixes by index in
  the check. Protected text becomes `[code]`, `[path]` or `[link]` there, also
  in the quotes, reasons and hints, where the model's placeholders already
  show as the text they stand for. `e.g.` and `i.e.` only match the path
  pattern and stay, because a stand-in would let the sentence end there.
- `keptSlips` and `suggestedPhrase` keep the words of other sentences out of
  the store. The one text they do not check is the phrase to learn. A
  quote that goes over the sentence end becomes the sentence itself, and an
  example with such a quote is left out. A reason or hint is left out when it has
  a word of another sentence that its own sentence lacks, function words
  excepted. A change that goes over the sentence end leaves its sentences and
  examples out (`wholeSentences`).
- Coach memory treats that JSON as opaque and decides what to keep: at most 300
  characters, at least one slip outside spelling and punctuation
  (`isReviewedRule`), and 100 sentences. `sentences` holds each one once, and
  `reviews` one row per slip that comes back. The `forget_sentence` trigger
  deletes a sentence with its last row there. The `end_review` trigger deletes
  the row of a fix marked "not a mistake". Triggers do both, because a pane
  with the older plugin also marks fixes.
- `reviews.days` is the step that a slip waits for: 1, 4, 8, 16 or 32. A right
  answer takes the next step, and any other goes back to 1. A slip fixed in the
  panel starts at 4, so a right review then waits 8. An item is due from local
  midnight, so a review late in the day does not push the next one later.
- One review question asks every due slip of a sentence, because the answer to
  one shows the whole sentence. Each slip keeps its own dates. The end page gives
  the nearest date of everything still in review on that sentence, the slips that
  the question did not ask included. It says `again today` when one of those came
  due during the review, and `leaves review` only when none is left.
  `recordReview` skips a slip that is not due any more, so the same question
  answered in two panes counts once.
- `coach-review.ts` holds a review in progress. It reuses `coachQuestion` for
  the hint and `checkCoachAnswer` for the answer. The answer page shows the
  result of a question before the next one. The baselines have no such page.
  `refreshReview` rereads the waiting questions each second, before a question
  shows, and before it is checked. A slip that another pane marked leaves its
  question, and a question without a slip or without its stored sentence goes.
  The results that you already have stay.
- `phrases` holds a kept phrase with the words it replaces. It is in review
  while `sentence_id` is set, on a sentence of its own that no slip shares. The
  foreign key clears the column when the sentence goes, so ending a review is
  deleting the sentence, and the phrase stays listed. The
  `forget_phrase_sentence` trigger deletes the sentence with a removed phrase.
  Both tables cascade from `checks`, so an older pane's reset clears them.
- `phrase_uses` has one row per later prompt and phrase. `recordCheck` gets
  `says`, a function that looks for a phrase in the prompt, so Coach memory
  never sees the prompt. Keeping a phrase twice changes nothing.
- `recordPhraseReview` and `recordReview` share one implementation. A review
  sorts due phrases with the current habit by due date. The kept JSON names the
  phrase by the index -1.
- `RecordedCheck.kept` names the fixes that come back, so the panel says
  "comes back in your next review" only for those.
- `/english-coach` shows the home page, a page per habit, the phrases, and the
  pages of a review. It makes no model
  calls. `/english-coach reset` opens the confirmation page, the only way to it.
  Confirming reset clears all panes' memory; generation checking stops in-flight
  pre-reset checks from refilling it.
- In Tern (`nativeRendering()`), `/english-coach` mounts through
  `ctx.ui.custom(…, { overlay: true, fullscreen: false })` and returns an
  `overlay` node (`anchor: "center"`, `size: "lg"`, `modal`). omp 19.4.0 uses
  an `overlay` view as it is and focuses its first child, so that child holds
  `onKey` and `onAction`. `coach-dashboard-view.ts` builds the pages from
  Tern kinds and sends the `omp-tools-coach` sheet. Each weekly bar is a
  `chart` of its own, so its two labels stay above and below it. An action
  `key:<id>` replays that key, and `rule:<index>` selects a row and opens it,
  so clicks and keys share one handler. A plain terminal keeps the full-screen
  text renderer in `coach-dashboard.ts`. The words that both show
  (`scoreWords`, `weekWords`, `slipRate`, `nextWords`) come from one place.
- Every action is a word from `footer` or `keyWord`, also on the reset page. The
  coach has no `button` and no `kbd` node.
- A popup can be taller than its pane. Its footer is `position: sticky`, so the
  actions stay in view. The selected row carries `reveal`, whose count goes up with
  each move of the selection. omp sends it to Tern only for a node that it already
  drew, so rows are keyed by their place on screen. `scroll-padding` keeps the row
  clear of the footer, because Tern 1.0.7 has no `scroll-margin`. Each page is a
  keyed node of its own with `reveal: "start"`, so it opens at its top.
- The text of the panel and the popup takes Tern's Font weight setting through
  `COACH_WEIGHT`, as the baselines do. Set size and line height apart from the
  weight: a `font` shorthand puts the weight back to 400.
- A habit page reads all fixes of its rule that nobody marked, newest first,
  and shows four at a time. The page keeps the first one on screen, so a click
  selects a row without moving it. A fix without stored words shows its day
  alone, because it still counts and can be marked. "Stay on this habit" is on
  every habit page, and "skip to the next one" only on the page of the current
  habit.
- `explanation` in `coach-rules.ts` holds the text of a habit page. Its line
  about Vietnamese shows when `englishCoachLanguage` is `Vietnamese` or
  `Tiếng Việt`, in any case. No other language has such a line.
- The field of a review question is an `AskEditor` inside the popup. The popup's
  first child answers `ownsKeys` as the Ask card does ([Ask card](ask.md)), so
  Tern focuses the field and draws each letter at once. Tern 1.0.7 draws no box
  without content, so each progress bar is a text node with a no-break space.
- An open popup holds Esc for the whole process (`holdOverlay`). A test that
  opens `/english-coach` must close it, or later panel tests fail.
- `app.interrupt` (Esc) closes the panel only while the main editor is
  empty, no omp `ask` form or tool approval prompt waits, no omp-tools
  popup is open (`holdOverlay` in `panel-layout.ts`), and omp is not asking
  a reply's closing question in its own form (`features.yieldToAsk`). That
  form runs no tool, so `panelInterrupt` reads `hasPendingYieldAsk` from the
  session. omp 19.4.0 exposes
  focus for an extension's own overlay handle, not for the composer or
  native dialogs. The coach reads raw input through `ctx.ui.onTerminalInput`
  and watches `ask` execution events and tool approval events
  (`trackHostDialogs` in `panel-layout.ts`). Ctrl+C never counts. omp 19.4.10
  drops every extension's terminal input listener when the session moves to
  another conversation (`/new`, `/resume`, a switch) and keeps them across a
  branch or fork, so the coach listens again on start and switch. An `ask`
  that `/tree` re-opens runs without tool events, so there the first Esc can
  close the panel instead of reaching the
  form. Closing the panel doesn't mark a stored fix.
- Every interactive submission clears the previous correction and aborts an
  unfinished check. Session switch, branch, tree, and shutdown do the same.
  Failure notices are separate from the correction panel and never reject
  input dispatch.

## Live check

`bun run live-coach <run folder>` from `omp/` sends the invented prompts of
`test/helpers/coach-prompts.ts` through the shipped check to the user's own
`@smol` model, and writes `replies.jsonl` and `report.md`. Read this before you
run it, change it, or change `english-coach.md` for a better result.

- Each run spends the user's quota. Get approval first, and write it as
  `requests.json` beside the run folders: `model`, `maxRuns`, `earlier: []` and
  `runs: []`.
- `request-proxy.ts` is the one limit: 60 requests a run, 240 in total. It
  counts each request on disk before it forwards it. It holds an SQLite lock
  on the approval, so a second launcher stops before it sends anything. Every wrapper inside the
  process misses an exit: omp 19.9.0 sends Anthropic requests through
  `node:https`, not `fetch`, and a guard around `fetch` let real requests out.
- `live-coach.ts` therefore runs the check in a macOS sandbox whose only way out
  is that proxy. Name lookups leave through a system socket, so the sandbox
  denies all outbound network and not only IP addresses.
- The proxy sends each request on a connection of its own (`keepalive: false`).
  Bun 1.4.4 resends a GET, but not a POST, when the server closes a kept
  connection. A counted request would then fail without an answer.
- `coach-login.ts` gives the check the login without its refresh token. A
  renewal that is not saved would sign the user out.
- Rehearse a change with `test/coach-check.test.ts`. It runs the whole path
  against a provider on this machine, and it is part of `bun test`.
- A prompt marked `held` is never a reason to change the instructions. Fix a
  failure that repeats over several other prompts. The report shows both sets.
- On 2026-12-30, `anthropic/claude-opus-5-6:low` read all 55 prompts in two
  runs. The second run tested the present instructions. It fixed 83 of 85 slips
  and changed one place that no label calls wrong, "today, please" to "today, so
  please". It confirmed 125 of 132 right uses, and none at a wrong place. So the
  score errs low, most for `prepositions`, whose list is short.
- omp 19.9.0 cannot turn reasoning off for that model. It sends low effort and
  raises the limit on the wire by 4,096 tokens, so the billed reply can exceed
  the coach's own cap.
