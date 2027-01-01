# Model Pools

`extensions/pools.ts` offers the user's Pools as models and runs each conversation on the real model and Plan that the Balancer picks. ADR 20261230-model-pools-are-names-and-conversations-run-on-real-models records the choice of shape. The terms Pool, Plan and Balancer are in `GLOSSARY.md`.

## Parts

| File | Owns |
| --- | --- |
| `pool-file.ts` | `~/.omp/agent/pools.yml`: parsing it into Pools, each with its models or its mistake. Nothing else reads the file. |
| `pool-balancer.ts` | The ranking, the choice that a helper holds, and recent picks and refusals. It does not know who asks. |
| `pool-provider.ts` | The `pool` provider: the names in the model list, and forwarding of helper requests. |
| `pool-chat.ts` | What a transcript says: the chat's Pool, whether its cache can still be live, and who can read its last compaction. |
| `pool-advisor.ts` | The in-memory override of the `advisor` role, and where a refused advisor goes. |
| `pool-fallback.ts` | omp's fallback lists: what the user's own ones give some work, and the Pools' lists over them, in memory. |
| `pool-move.ts` | The move of a refused chat or subagent. |
| `pools.ts` | omp's events for chats and subagents. It wires the parts together. |

`/reload` imports the extension again, and so can a subagent. Recent picks and refused Plans are therefore under `Symbol.for("omp-tools.pool-ledger")`, and the choices that helpers hold under `Symbol.for("omp-tools.pool-held")`. They cover one omp process, without its worker threads.

omp keeps one handler per provider API for the process, and each load of the plugin replaces it. So the handler can belong to another session than the one that sends a helper request. It takes the model registry and settings of the live session whose id starts the request's session id, because a subagent can be limited to some accounts. A request that names no live session, such as some title requests, gets those of the chat that started last, under `Symbol.for("omp-tools.pool-sender")`. Before any chat has started, a subagent takes that place.

## Ranking

A Plan's rate is its weekly share left divided by the hours until the weekly reset, the same rate that omp's `rank.ts` uses between accounts of one priority. omp's own ranking strategies for Claude and Codex pick the windows that count for a model. The rate comes from `usage.reports()`, because `health.model()` gives a healthy account no reset time. `health.model()` says which accounts are blocked or spent. It answers from the usage that omp already has, so `usage.reports()` is awaited first.

A provider in `disabledProviders` counts as signed out. The registry hides such a provider only when it has settings of its own, so the Balancer also reads those of the session. Its models are not a mistake in the Pool.

The order is: Plans by rate, then Plans whose short window is at least 85% used, then models with unknown usage in the Pool's order. A Plan's rate is divided by one plus the picks made since its usage was fetched, so a batch is shared in proportion. `choose` ranks and records a pick in one step without waiting on anything, so parallel spawns see each other's picks. `rankAll` ranks all models of a Pool for a refusal and records nothing. It puts models that cannot be used now last instead of leaving them out, because the refusal can come much later.

## When a conversation can move

- Chat: `before_agent_start`, for a prompt. `pi.setModel` there applies to the same turn and writes no settings, but resets the thinking level, so the level is set after it. The chat moves only when `chatState` says that its cache is gone.
- Any work on a Pool name: a before-model-call hook (`agent.addBeforeModelCallHook`), set at `session_start` for chats and subagents. It puts the work on a real model before the request. These paths reach a model call without `before_agent_start`: a turn that omp starts itself when background work ends, a role or model change during a run, prewalk, and a subagent that is woken. The hook does nothing for work on a real model. If omp rebuilt the history for the new model, the call gets the new history.
- The hook is not part of omp's documented extension API. It was verified on omp 19.9.1. If omp changes it, the tests in `describe("a model call on a Pool name")` fail, for example "gets its real model in a turn that omp starts itself". A switch in the hook must also keep the identity of Codex's cache, or the next request pays for the full history. The test "keeps one Codex cache identity from the first request on, also with a helper between" guards that.
- `chatState` follows omp's own branch scan (`scanBranchPromptCache`). omp marks Codex's cache as persistent (`isPromptCachePersistent`), so only a compaction, a shake or `/clear` ends it. A reply that read and wrote no cache, such as one interrupted at once, changes nothing. Codex can leave out what it wrote, so there a reply with input counts. For a provider whose lifetime omp does not know, it counts five minutes. A remote Codex compaction can be read by Codex alone (`canReplayRemoteCompaction`), so such a chat stays on Codex until Codex refuses it.
- The chat's Pool is in a session entry, `omp-tools.pool`. A later `model_change` that omp did not make itself (`fallback`, `prewalk`) is a pick by hand and ends it. omp writes the role `temporary` for a pick by hand and also for plan mode's own model. Only plan mode adds a `mode_change` entry with `prePlanModelIdentity`, the model that it puts back. So `membership` ends the Pool while the plan model runs, and resumes it when omp puts that model back. The plan model can come from a Pool too, and then omp may have no model to put back, so the end of plan mode also resumes it. Without that entry, a `temporary` change ends the Pool for good. `/new` starts an empty transcript on the same model, so the Pool is read before the switch and entered in the new transcript.
- Subagent: `before_subagent_spawn`, once, when it starts. A subagent that is revived on a Pool name gets its real model from `before_agent_start` or the hook. The switch goes through `applyAgentModelChange`, which keeps the spawn's effort ceiling and model grants. The child moves off its parent's account in its first `before_agent_start`. From nine subagents at a time, omp runs them on worker threads, which share the account store but no memory. So the parent parks the account in that store under a session id made from the child's agent id, and the child inherits it from there. A child that finds nothing parked keeps its account.
- Advisor: there is no hook, so `modelRoles.advisor` is overridden at runtime with the real model. A preset switch or role edit drops the override, and a listener sets it again. The override also hides the user's own role, so `wantedPool` reads that one through `previewSessionModelPreset`, which leaves runtime overrides out. Each live advisor on the chosen model is pinned once to the chosen account, through the session id in `getAdvisorStats()`. The entry `omp-tools.pool-advisor` keeps the model for a resume. The advisor's cache age comes from the time of its `__advisor*.jsonl` transcript.
- Helper: a single request that the `pool` provider forwards. It keeps one choice per session id until a usage limit, until the request no longer fits the model, or until the model leaves the Pool. omp can use a subagent's name as that id, so the choice also belongs to the chat that sent it. Images and tools count toward the size. The provider cuts images to the count and byte limits of the chosen model, and the Pool's own image limit is the smallest of its models. It gets a session id of its own, because pinning an account to the chat's id would move the chat.

## Accounts

`sessions.pin(..., { restoredAtMs })` is the call omp uses to restore a saved session's account. omp treats it as its own choice, so it still leaves a blocked account. Without `restoredAtMs` the pin counts as the user's and stays. The test "lets omp leave the chosen account when it hits its limit" guards this. Check it after an omp update.

With different priorities in `auth.accountPolicies`, omp ranks by priority before the rate, and `reclaimAbovePct` undoes a soft pin on the next request.

## Failures

- A mistake in a subagent's Pool ends the subagent with the mistake as the reason, so its parent reads it.
- A mistake in a Pool ends a chat's turn before a request, also for a chat that already runs on a real model of that Pool, with a notice, or on stderr with exit code 1 in print mode. omp then hands the prompt back to the composer and redraws the chat, which drops earlier notices, so the notice waits for `waitForIdle()`. An extension's `abort()` cannot carry a reason. omp ends a print run with its own exit code, 0 for a dropped prompt, so print and JSON mode quit through `postmortem.quit(1)`. It must not reach the provider: `retry.fallbackOn: any` would move the chat to a fallback model.
- A chat whose Pool is no longer in the file goes on where it is.
- With every Plan empty, the Pool name stays, and the `pool` provider answers with a 429 usage-limit error. That starts omp's normal fallback to the user's own list.
- A usage limit on a forwarded request keeps the account out of the ranking. omp blocks the account itself, with the reset time and the models that the limit covers, and `health.model()` reports that. The ledger adds only limits without a reset time, for five minutes, the time after which omp fetches usage again. Its keys use the `blockScope` of omp's ranking strategy, so a limit on Fable does not stop Opus.

## Refusals

omp retries refused work itself. It tries the provider's other accounts, and then the models of `retry.fallbackChains`. The plugin gives it the list: the Pool's other models by rank with their levels, then the entries that the user's own list gives this work. An own list is the one for the work's role or model, or `default`. A list that omp would borrow from another role on the same model does not count.

The lists are runtime overrides, so no setting is saved. omp does save a subagent's list in its transcript, for a revive. omp has one set of lists for a session, and a running subagent reads its parent's through its own, so a Pool's list must not stay where other work finds it. omp also copies all visible lists when it installs a subagent's role. So the plugin keeps the previous model lists beside each temporary one, including whether the user had a list at all. A subagent restores its copy at `session_start`, before its first prompt. When it is refused, it sets its own list, because it could still read its parent's.

- Chat and subagent: `pool-move.ts` sets the list when a reply ends in an error, and removes it at `auto_retry_start`. A chat also drops it when it pauses for background work, even without a retry. Before a turn, `begin` ranks the Pool. It waits for usage reports only when the Pool has more than two models. It is keyed by the model, and replaces the user's keys for that model, because omp prefers a model key to a role's. The error arrives through `AgentSession.subscribe`, which calls listeners at once. An extension handler for `message_end` can run after omp has read the lists.
- A subagent gets its models from `before_subagent_spawn`, and omp keeps them as the list `subagent:<id>`. With more than one model omp no longer adds the user's list, so the answer carries it. omp also holds a subagent to the effort of its parent (`task.capEffortAtParent`), so an entry can run at a lower level there. The parent writes that a subagent is Pool work as a key of the same in-memory setting, `omp-tools.pool-spawn:<agent id>:<pool>`, with the subagent's list as its value. The child copies it when it starts, also on a worker thread. omp's own list for the subagent cannot say it, because omp may run any entry there, and copies the user's own list to a subagent on a real model. omp does not save the key, so a subagent that is revived in a later omp session gets its Pool from the `omp-tools.pool` entry in its transcript. Its next move inside the Pool stays in effect and updates that entry.
- Advisor: omp gives no sign before it moves the advisor, so its list stays in place, under the role `advisor`. If the user has a list for the advisor's model, omp would prefer that one, so the exact model and level get the Pool's list too. The user's own versions stay beside them under `omp-tools.pool-own-advisor` and `omp-tools.pool-own-advisor-model`, and `pickedList` gives them back to other work that would find the advisor's.
- A moved advisor keeps the original role, so that omp keeps its conversation. Its current model gets a list of its own: the Pool's other models, then the user's list. So it can return to its first model, also in a Pool of two models without a fallback list of the user.
- A mistake in the advisor's Pool gives the role an empty list, so the provider's error starts no fallback.
- `pickedList` also serves a chat on a real model whose list belongs to a role on a Pool. omp counts the role's own model as the first entry of its list, and would try the Pool.
- Helper: the `pool` provider holds back the start of a reply. If a usage limit ends it before any content, the next model answers. Each model is tried once for a request.

omp takes work back to its first model when the limit resets, which would lose the new cache.

- Chat and subagent: omp waits for `retry_fallback_applied` handlers before it retries. There the plugin sets the new model with `pi.setModel`, which ends omp's own fallback, and sets the level again. A chat also gets a new `omp-tools.pool` entry. A chat on a model of the user's own list is not in its Pool's models, so omp takes it back as usual.
- Advisor: a new value of the `advisor` role would restart it without its conversation. So the role keeps the first model. Turning the advisor off and on rebuilds it on that model, and the plugin restores that choice and Plan before the next review. While the advisor is on another model of its Pool, `retry.fallbackRevertPolicy` is `never` in memory. This setting covers the whole session, so it is lifted while the chat runs on a model of the user's own list. The plugin checks the chat's `resolvedModelIsFallback` flag at `turn_start`, after omp can return the chat to its first model. A subagent would read the override too, so each one sets the user's value for itself when it starts. The key `omp-tools.pool-own-return` tells it that `never` is not that value.

An advisor with a remote Codex compaction cannot move to Claude, because omp blocks that.

## Imports

The value imports are served by the compiled omp 19.9.1: the roots of `pi-ai`, `pi-agent-core`, `pi-catalog`, `pi-coding-agent` and `pi-utils`, `compat/prompt-cache-persistent` and `compat/request-size` of `pi-catalog`, and `config/model-resolver`, `config/model-selector`, `config/model-settings`, `session/cache-warmer`, `session/provider-image-budget`, `session/retry-fallback-chains` and `session/settings` of `pi-coding-agent`.
