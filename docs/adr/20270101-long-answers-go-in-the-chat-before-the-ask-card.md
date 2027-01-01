# Long answers go in the chat, and the Ask card opens after them

The Ask card holds the questions and at most one or two sentences of context. A longer answer is a normal chat reply. The agent calls `ask` with `after_reply: true`, which checks and keeps the form, then writes the reply. omp-tools opens the card when the reply ends and sends the answers as the next user message. The user asked for this on 2027-01-01, because the card is small and the chat draws richer content.

The earlier guidance put the whole answer in the form. After it, 38 of 84 asks had more than 80 words before the first question, against 10 of 160 before.

## Considered options

- Tell agents to write the answer first and then call `ask`. Claude Opus 5.6 text before a tool call reaches the session shortened: in 10,409 such messages over two weeks, none had more than 74 words.
- Give `ask` a Markdown field and draw it in the tool row. Built and rejected: Tern's Reader folds tool rows, so the text was hidden.
- Add the text to the assistant message. omp 19.9.1's `assistant_message` hook can only rewrite text blocks that exist, and a custom message sent during a tool call waits until the call ends.
- Leave it to omp's automatic forms. They skip end-of-work questions, such as whether to commit, and a small model writes the options.

## Consequences

- The answers are a user message, not the tool's result, and the reply takes one more model request.
- The card has no time limit, like an automatic form.
- A blank submit is sent too, with the questions left blank, so it differs from a cancel.
- The card sends omp's ask notification when it opens (`ask.notify`), but omp does not speak its questions (`speech.enabled`).
- vstack's Flow hooks do not see such a form. The guidance tells agents to pass on a form they were given without `after_reply`.
