# The English coach shows what was wrong at once

The user tried the question of ADR [20261230-coach-asks-before-it-answers](20261230-coach-asks-before-it-answers.md) and does not want it: "just show what wrong". So the correction panel shows every fix of a prompt as soon as the check ends. The question, its countdown, the fix field, Alt+W, and `/english-coach fix` are gone. This record supersedes only the question of that ADR. The habit, its score, review, and kept phrases stay.

The panel also has one text size, the size of the chat. The user rejected a sentence larger than the chat text. Weight and color now separate the parts of the panel.

## Considered options

- Turn the question off with a setting. Not taken: the user wants it gone, and a setting would keep all of its code.
- Remove the questions of a review too. Not taken: the user opens a review, and it asks nothing during other work.
- Make the popup of `/english-coach` one size as well. Rejected by the user: only the panel changes.

## Consequences

- The earlier finding stands that reading corrections did not change the numbers. Only a review now asks the user to write a fix.
- Every slip is first due for review the next day. Fixing a slip in the panel used to move it to 4 days.
- Coach memory keeps the `questions` and `answers` tables, because a pane that still runs the plugin from before this change writes to them. A reset still deletes their rows.
