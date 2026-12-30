# Model Pools

`extensions/pools.ts` offers the user's Pools as models and runs each conversation on the real model and Plan that the Balancer picks. ADR 20261230-model-pools-are-names-and-conversations-run-on-real-models records the choice of shape. The terms Pool, Plan and Balancer are in `GLOSSARY.md`.

## Parts

| File | Owns |
| --- | --- |
| `pool-file.ts` | `~/.omp/agent/pools.yml`: parsing it into Pools, each with its models or its mistake. Nothing else reads the file. |
| `pool-balancer.ts` | The ranking, the choice that a session holds, and recent picks and refusals. It does not know who asks. |
| `pool-provider.ts` | The `pool` provider: the names in the model list, and forwarding of helper requests. |
| `pool-chat.ts` | What a transcript says: the chat's Pool, whether its cache can still be live, and who can read its last compaction. |
| `pool-advisor.ts` | The in-memory override of the `advisor` role. |
| `pools.ts` | omp's events for chats and subagents. It wires the parts together. |

`/reload` imports the extension again, and so can a subagent. Recent picks and refused Plans are therefore under `Symbol.for("omp-tools.pool-ledger")`. They cover one omp process, without its worker threads.

## Ranking

A Plan's rate is its weekly share left divided by the hours until the weekly reset, the same rate that omp's `rank.ts` uses between accounts of one priority. omp's own ranking strategies for Claude and Codex pick the windows that count for a model. The rate comes from `usage.reports()`, because `health.model()` gives a healthy account no reset time. `health.model()` says which accounts are blocked or spent.

The order is: Plans by rate, then Plans whose short window is at least 85% used, then models with unknown usage in the Pool's order. A Plan's rate is divided by one plus the picks made since its usage was fetched, so a batch is shared in proportion. `#pick` scores and records a pick without waiting on anything, so parallel spawns see each other's picks.

## When a conversation can move

- Chat: `before_agent_start`. `pi.setModel` there applies to the same turn and writes no settings, but resets the thinking level, so the level is set after it. The chat moves only when `chatState` says that its cache is gone.
- `chatState` follows omp's own branch scan (`scanBranchPromptCache`). omp marks Codex's cache as persistent (`isPromptCachePersistent`), so only a compaction, a shake or `/clear` ends it. For a provider whose lifetime omp does not know, it counts five minutes. A remote Codex compaction can be read by Codex alone (`canReplayRemoteCompaction`), so such a chat stays on Codex until Codex refuses it.
- The chat's Pool is in a session entry, `omp-tools.pool`. A later `model_change` that omp did not make itself (`fallback`, `prewalk`) is a pick by hand and ends it. `/new` starts an empty transcript on the same model, so the Pool is read before the switch and entered in the new transcript.
- Subagent: `before_subagent_spawn`, once, when it starts. The child moves off its parent's account in its first `before_agent_start`. From nine subagents at a time, omp runs them on worker threads, which share the account store but no memory. So the parent parks the account in that store under a session id made from the child's agent id, and the child inherits it from there. A child that finds nothing parked keeps its account.
- Advisor: there is no hook, so `modelRoles.advisor` is overridden at runtime with the real model. A preset switch or role edit drops the override, and a listener sets it again. The override also hides the user's own role, so `wantedPool` reads that one through `previewSessionModelPreset`, which leaves runtime overrides out. Each live advisor on the chosen model is pinned once to the chosen account, through the session id in `getAdvisorStats()`. The entry `omp-tools.pool-advisor` keeps the model for a resume. The advisor's cache age comes from the time of its `__advisor*.jsonl` transcript.
- Helper: a single request that the `pool` provider forwards. It keeps one choice per session id until a usage limit. It gets a session id of its own, because pinning an account to the chat's id would move the chat.

## Accounts

`sessions.pin(..., { restoredAtMs })` is the call omp uses to restore a saved session's account. omp treats it as its own choice, so it still leaves a blocked account. Without `restoredAtMs` the pin counts as the user's and stays. The test "lets omp leave the chosen account when it hits its limit" guards this. Check it after an omp update.

With different priorities in `auth.accountPolicies`, omp ranks by priority before the rate, and `reclaimAbovePct` undoes a soft pin on the next request.

## Failures

- A mistake in a Pool ends the turn before a request, also for a chat that already runs on a real model of that Pool, with a notice, or on stderr with exit code 1 in print mode. omp then hands the prompt back to the composer and redraws the chat, which drops earlier notices, so the notice waits for `waitForIdle()`. An extension's `abort()` cannot carry a reason. omp ends a print run with its own exit code, 0 for a dropped prompt, so print and JSON mode quit through `postmortem.quit(1)`. It must not reach the provider: `retry.fallbackOn: any` would move the chat to a fallback model.
- A chat whose Pool is no longer in the file goes on where it is.
- With every Plan empty, the Pool name stays, and the `pool` provider answers with a 429 usage-limit error. That starts omp's normal fallback.
- A usage limit on a forwarded request keeps the Plan out of the ranking for five minutes, the time after which omp fetches usage again.

## Imports

The value imports are served by the compiled omp 19.9.0: the roots of `pi-ai`, `pi-agent-core`, `pi-catalog` and `pi-utils`, `compat/prompt-cache-persistent` of `pi-catalog`, and `config/model-resolver`, `config/model-selector`, `config/model-settings` and `session/cache-warmer` of `pi-coding-agent`.
