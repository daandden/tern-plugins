# Model Pools

`extensions/pools.ts` offers the user's Pools as models and runs each conversation on the real model and Plan that the Balancer picks. ADR 20261230-model-pools-are-names-and-conversations-run-on-real-models records the choice of shape. The terms Pool, Plan and Balancer are in `GLOSSARY.md`.

## Parts

| File | Owns |
| --- | --- |
| `pool-file.ts` | `~/.omp/agent/pools.yml`: parsing it into Pools, each with its models or its mistake. Nothing else reads the file. |
| `pool-balancer.ts` | The ranking, the choice that a session holds, and recent picks and refusals. It does not know who asks. |
| `pool-provider.ts` | The `pool` provider: the names in the model list, and forwarding of helper requests. |
| `pool-chat.ts` | What a transcript says: the chat's Pool, whether its cache can still be live, and who can read its last compaction. |
| `pool-advisor.ts` | The in-memory override of the `advisor` role, and where a refused advisor goes. |
| `pool-fallback.ts` | omp's fallback lists: what the user's own ones give some work, and the Pools' lists over them, in memory. |
| `pool-move.ts` | The move of a refused chat or subagent. |
| `pools.ts` | omp's events for chats and subagents. It wires the parts together. |

`/reload` imports the extension again, and so can a subagent. Recent picks and refused Plans are therefore under `Symbol.for("omp-tools.pool-ledger")`. They cover one omp process, without its worker threads.

omp keeps one handler per provider API for the process, and each load of the plugin replaces it. A starting subagent loads the plugin before its `session_start`, and its parent can ask for the subagent's title in that gap. The handler therefore takes the model registry of the session that started last, under `Symbol.for("omp-tools.pool-registry")`.

## Ranking

A Plan's rate is its weekly share left divided by the hours until the weekly reset, the same rate that omp's `rank.ts` uses between accounts of one priority. omp's own ranking strategies for Claude and Codex pick the windows that count for a model. The rate comes from `usage.reports()`, because `health.model()` gives a healthy account no reset time. `health.model()` says which accounts are blocked or spent.

The order is: Plans by rate, then Plans whose short window is at least 85% used, then models with unknown usage in the Pool's order. A Plan's rate is divided by one plus the picks made since its usage was fetched, so a batch is shared in proportion. `choose` ranks and records a pick in one step without waiting on anything, so parallel spawns see each other's picks. `rankAll` ranks all models of a Pool for a refusal and records nothing. It puts models that cannot be used now last instead of leaving them out, because the refusal can come much later.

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
- With every Plan empty, the Pool name stays, and the `pool` provider answers with a 429 usage-limit error. That starts omp's normal fallback to the user's own list.
- A usage limit on a forwarded request keeps the Plan out of the ranking for five minutes, the time after which omp fetches usage again.

## Refusals

omp retries refused work itself. It tries the provider's other accounts, and then the models of `retry.fallbackChains`. The plugin gives it the list: the Pool's other models by rank with their levels, then the entries that the user's own list gives this work. An own list is the one for the work's role or model, or `default`. A list that omp would borrow from another role on the same model does not count.

The lists are runtime overrides, so no setting is saved. omp does save a subagent's list in its transcript, for a revive. omp has one set of lists for a session, and a running subagent reads its parent's through its own, so a Pool's list must not stay where other work finds it.

- Chat and subagent: `pool-move.ts` sets the list when a reply ends in an error, and removes it at `auto_retry_start`. Before a turn, `begin` ranks the Pool. It waits for usage reports only when the Pool has more than two models. It is keyed by the model, and replaces the user's keys for that model, because omp prefers a model key to a role's. The error arrives through `AgentSession.subscribe`, which calls listeners at once. An extension handler for `message_end` can run after omp has read the lists.
- A subagent gets its models from `before_subagent_spawn`, and omp keeps them as the list `subagent:<id>`. With more than one model omp no longer adds the user's list, so the answer carries it. omp also holds a subagent to the effort of its parent (`task.capEffortAtParent`), so an entry can run at a lower level there. The parent writes that a subagent is Pool work as a key of the same in-memory setting, `omp-tools.pool-spawn:<agent id>:<pool>`, with the subagent's list as its value. The child copies it when it starts, also on a worker thread. omp's own list for the subagent cannot say it, because omp may run any entry there, and copies the user's own list to a subagent on a real model. omp does not save the key, so a subagent that is revived in a later omp session still has omp's list, but can go back to its first model when the limit resets.
- Advisor: omp gives no sign before it moves the advisor, so its list stays in place, under the role `advisor`. If the user has a list for the advisor's model, omp would prefer that one, so the exact model and level get the Pool's list too. The user's own versions stay beside them under `omp-tools.pool-own-advisor` and `omp-tools.pool-own-advisor-model`, and `pickedList` gives them back to other work that would find the advisor's.
- omp puts the role's own model first in the advisor's list, and starts after the advisor's present model. So after a move the list is set again without the present model, and a second refusal starts with the first model. With three or more models, that one comes before a better one.
- A mistake in the advisor's Pool gives the role an empty list, so the provider's error starts no fallback.
- `pickedList` also serves a chat on a real model whose list belongs to a role on a Pool. omp counts the role's own model as the first entry of its list, and would try the Pool.
- Helper: the `pool` provider holds back the start of a reply. If a usage limit ends it before any content, the next model answers. Each model is tried once for a request.

omp takes work back to its first model when the limit resets, which would lose the new cache.

- Chat and subagent: omp waits for `retry_fallback_applied` handlers before it retries. There the plugin sets the new model with `pi.setModel`, which ends omp's own fallback, and sets the level again. A chat also gets a new `omp-tools.pool` entry. A chat on a model of the user's own list is not in its Pool's models, so omp takes it back as usual.
- Advisor: a new value of the `advisor` role would restart it without its conversation. So the role keeps the first model, and `retry.fallbackRevertPolicy` is `never` in memory while the advisor is on another model of its Pool. This setting covers the whole session, so it is lifted while the chat runs on a model of the user's own list. A subagent would read it too, so each one sets the user's value for itself when it starts. The key `omp-tools.pool-own-return` tells it that `never` is not that value.

An advisor with a remote Codex compaction cannot move to Claude, because omp blocks that.

## Imports

The value imports are served by the compiled omp 19.9.0: the roots of `pi-ai`, `pi-agent-core`, `pi-catalog` and `pi-utils`, `compat/prompt-cache-persistent` of `pi-catalog`, and `config/model-resolver`, `config/model-selector`, `config/model-settings`, `session/cache-warmer`, `session/retry-fallback-chains` and `session/settings` of `pi-coding-agent`.
