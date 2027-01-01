# Agents open the Ask card for a step they hold back

When an agent recommends a next step and waits for the user's go-ahead, such as to commit, open a PR, apply a fix or change a setting, it opens the Ask card with its whole answer inside. Finished work and offers of optional extras end in text. Agents had ended replies with "Do you want me to commit it?" in chat. The user chose this scope on 2026-12-29.

The rule is in the system prompt, only in the interactive TUI and only while `ask` is active. In fresh sessions, a model could quote the same rule from the tool description and still ignored it. The placement and the wording are the agent's, from those tests.

ADR 20270101-long-answers-go-in-the-chat-before-the-ask-card supersedes one part: the answer no longer goes inside the card. When to open the card stands.

## Considered options

- Open a card for every question. Rejected by the user: many finished tasks would end with a card to close.
- Leave the questions in chat.
- Put the rule in the `ask` tool description. Tested, with no effect.

## Consequences

- It is an instruction, not a check, so an agent can still miss it. ADR 20261230-automatic-forms-open-in-the-ask-card covers a reply that asks in text anyway.
