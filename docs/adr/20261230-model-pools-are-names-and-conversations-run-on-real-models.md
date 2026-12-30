# Model pools are names, and every conversation runs on the real model

The user wants omp to spread its work across Claude and Codex by the usage left on each, for every role, including custom ones. omp-tools therefore offers each Pool as a model name, such as `pool/strong`, that works wherever omp takes a model. The user asked for the real model in every role where omp needs it. omp needs it where a role holds a conversation, because it adapts tools, compaction and cache refresh to the model it sees. So a chat, a subagent and the advisor each run on the real model that the Balancer picked. Helper roles send single requests, and the Pool forwards each one to a real model.

This relies on omp 19.9.0 behavior: `setModel` in `before_agent_start` applies to the same turn, `before_subagent_spawn` can replace a subagent's model, a runtime override of `modelRoles.advisor` gives the advisor its real model, and a registered provider can forward a request to a real model.

## Considered options

- The Pool serves every request, and omp only ever sees the Pool. It needs one path instead of two. Rejected by the user: omp adapts tools, compaction and cache refresh to the model it sees, and chats and subagents were 95% of 14 days of usage.
- A runtime override for every role. Rejected: an override hides the Pool name, so a subagent on that role can no longer be balanced. Only `advisor` gets one, because omp has no advisor event, and the advisor compacts its own conversation with data that only its provider can read.
- omp's `retry.usageAwareFallback`. Rejected: it uses the first model until 10% is left, then moves to the next one, so it does not balance.
- Pools built from each role's fallback list. Rejected by the user, who wants Pools separate from roles and fallback lists.

## Consequences

- A preset switch or a role edit can drop the advisor override, so the plugin has to apply it again.
- Work changes model only when it has no prompt cache to lose, because a cache cannot move between models.
- omp treats a Codex cache as never expiring, so a Codex chat does not move because of idle time. It moves only after a compaction that the new model can read, or when Codex refuses it.
- The Balancer steers the account with a soft pin, `sessions.pin` with `restoredAtMs`, which omp may override when the account reaches a limit. That call exists to restore saved sessions, so each omp update needs a check that it still holds.
- The Claude accounts must have equal priority in `auth.accountPolicies`. A higher priority with `reclaimAbovePct` undid the soft pin at once.
- If omp-tools does not load, a role set to a Pool name has no working model, or omp starts it on another model.
