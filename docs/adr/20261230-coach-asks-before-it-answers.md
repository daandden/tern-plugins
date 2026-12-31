# The English coach asks you to fix a slip before it shows the answer

After five weeks, the share of prompts that needed a fix showed no downward trend, and practice in the dashboard was almost never used. The coach corrected but did not teach. So the correction panel now marks a slip of the user's current habit and asks for the fix first, while the agent already works on the prompt. It shows the answer after 10 seconds, on request, or after the user's try. Coach memory chooses one habit at a time, counts its right uses as well as its slips, keeps the sentence around each slip for review, and keeps phrases the user picked.

This record extends [20261126-english-coach-memory](20261126-english-coach-memory.md). It replaces that record's limit on stored words: Coach memory now keeps the one sentence around a slip or a kept phrase, with code, paths and URLs removed. It keeps sentences one by one, not prompts. When every sentence of a prompt has a slip or a kept phrase, the kept sentences together cover the whole prompt. A sentence with only spelling or punctuation slips is not kept, because review never uses it. The single global store, the fixed rule list and the one background call per prompt stay.

ADR [20261231-english-coach-shows-the-fix-at-once](20261231-english-coach-shows-the-fix-at-once.md) supersedes the question: the panel shows the fix at once again. The habit, its score, review, and kept phrases stand.

## Considered options

- A daily session built from the week's prompts, with quiet corrections. Rejected by the user: it teaches only on days the user opens it, and practice that needed opening was almost never used.
- Keep showing the answer at once. Rejected by the user: reading corrections did not change the numbers.
- Keep only the changed words. Rejected by the user: "with an" cannot be reviewed without its sentence. omp already keeps the full prompt in its session files on the same machine.
- Narrow habits below the 12 rules, such as "seems like". Not taken: the rule IDs carry five weeks of history, and the panel already shows the exact words.
- A separate lesson planner. Not taken: Coach memory owns the evidence, so a second owner of progress would have to agree with it.

## Consequences

- The model marks right uses for the current habit only, so a habit has no score for the time before it became current.
- Scores before and after a change of the checking model are not comparable.
- The two fixed exercises per rule and their schedule go away. Review replaces them.
