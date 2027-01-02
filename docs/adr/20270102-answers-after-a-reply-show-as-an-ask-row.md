# Answers to a form after the reply show as an Ask row

A form that the agent opens after its reply (`after_reply: true`) sends its answers as a message, because the agent's turn has ended. That message was a plain user message, so Tern drew it as a chat bubble, like text the user typed. omp's automatic forms send the same kind of bubble, so the chat did not show which form an answer came from. On 2027-01-02 the user compared omp's own `ask` row, the bubble and a draft in Doop, and picked the draft: the look of the native `ask` row, always open.

omp-tools now sends the answers as a custom message that it draws itself. The card of an automatic form says `ask auto`, and its answer stays a bubble, because omp sends that message.

This changes one consequence of [the decision to put long answers in the chat](20270101-long-answers-go-in-the-chat-before-the-ask-card.md): the answers are a custom message, no longer a plain user message. The rest of that decision stands.

## Considered options

- The native row as it is. omp folds it, so the chat shows the question and hides the answer.
- Keep the bubble. It looks like text the user typed.
- Write the whole sentence "omp made this form from the reply above" in the card. The user picked the single word `auto`.

## Consequences

- omp gives a custom message to the model with the developer role. A `context` hook in omp-tools gives these messages the user role, because an answer can be the user's consent. Without omp-tools, a resumed session sends them with the developer role.
- omp's `/branch` list leaves these answers out, because it skips an extension's custom messages.
- The `ask` call itself leaves an empty `Ask` row above the reply. omp-tools hides it only when omp's `extensionRenderers.transcriptPresenters` setting is on, and that setting is off by default.
