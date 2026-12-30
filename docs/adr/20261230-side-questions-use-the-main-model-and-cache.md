# Side questions use the main model and its prompt cache

A Side question sends its request through the main session, with the main model, system prompt, tool list and cache key, so the provider reads the conversation from the main prompt cache. A private restricted session runs the allowed reads, and it takes over with omp's retries and backup model when the main request fails. The user chose this on 2026-12-12 (#57, #58). A measured request read 46,311 of its 46,313 prefix tokens from the cache.

A cache works only within one model, and only while the prefix matches exactly. So `/btw` cannot use a cheaper model or a shorter tool list. The request offers tools that a Side question may not use, and the plugin refuses them when they are called.

This replaces three earlier choices by the user: a session of its own that accepted a cache miss (2026-10-16), the `@smol` role (2026-10-29), and the `sideQuestionModel` setting.

## Considered options

- A cheaper model with its own cache. It can never read the main cache.
- A setting that picks either path. Two answer paths to maintain.
- Share the cache without a backup model. An outage would leave the question unanswered.
- A separate agent that copies the main prompt. Its bytes may still differ, and then the cache misses.

## Consequences

- A Side question costs the main model's rate, less the cache discount.
- `lsp` joined the allowed reads on 2026-12-30 at the user's request, limited to its read-only actions.
- A question can take any number of tool steps, and the user cancels one that runs too long. The user asked for this on 2026-10-13. An agent later added a limit of ten steps without asking, and the user had it removed on 2026-12-30.
