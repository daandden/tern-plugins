# The English coach stays out of the conversation

The English coach checks each typed prompt in the background and shows its corrections only to the user. The main agent never sees them, and the prompt is sent at once and unchanged. The user decided this on 2026-11-16. A correction in the conversation would add 50 to 150 tokens, billed again on each later request.

The coach is part of omp-tools and on by default. It removes code, paths and URLs before the check, and it skips a prompt over 300 tokens.

ADR 20261126-english-coach-memory covers what the coach stores.

## Considered options

- Put the corrections in the conversation. Rejected for the cost above.
- Let the main model write them. It costs more and fills the main context.
- A separate plugin. The agent recommended it, and the user chose omp-tools.
- Check only the first part of a long prompt. It would cut sentences.

## Consequences

- The agent cannot use a correction, also when it would make an unclear prompt clear.
