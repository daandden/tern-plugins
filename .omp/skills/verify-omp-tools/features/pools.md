# Model Pools

A Pool from `~/.omp/agent/pools.yml` shows in omp's model list as `pool/<name>`. Work set to it runs on the real model and account that must be used fastest to avoid losing quota. A chat changes model only when its cache is gone, and a notice says so. When every account of a provider refuses the work, it goes on at the Pool's next model in the same turn.

## Sub-features

- `pools-list`: every Pool is in the model picker, also one with a mistake.
- `pools-chat`: a chat on a Pool runs on a real model. The status line names that model, and the request carries the Pool entry's thinking level.
- `pools-switch`: a chat with a live cache stays. After the cache lifetime it moves, and a notice names both models and the reason.
- `pools-subagents`: four subagents started together use more than one account, each on a real model, and show the reason. Twelve, four of them on worker threads, do the same.
- `pools-advisor`: the advisor's requests are not forwarded by the Pool provider.
- `pools-refusal`: a refused chat, subagent, advisor and helper request each go on at the Pool's other model and its level. The chat stays there. The user's own lists do not change the model or the level.
- `pools-mistake`: work on a Pool with a mistake ends with a notice that names it, and sends no request.
- `pools-revive`, `pools-cycle`, `pools-wake`: after a restart, a role change or a finished job, the session runs on a real model. A revived subagent keeps the images that fit.
- `pools-advisor-return`, `pools-advisor-toggle`: the advisor can move back inside its Pool. Its record names the model that runs after a restart of the advisor.
- `pools-plan`, `pools-interrupt`: plan mode keeps the Pool. A reply interrupted before it reads or writes a cache does not keep the chat on its old model.
- `pools-model-limit`, `pools-short-limit`: a helper can use another model or the same model after the limit resets.
- `pools-disabled`, `pools-empty`: the first pick skips disabled providers and accounts with no quota left.

## How to get to it (user POV)

Write `~/.omp/agent/pools.yml`, start omp, and pick `pool/<name>` with `/model`, or set a role to it.

## Driving it with tern ctl

Start omp as the parent skill says, with `HTTPS_PROXY=http://127.0.0.1:9` in front of `isolated-omp` and without `--offline`, because that flag keeps omp from moving to another provider. The stand-in answers both providers. The closed proxy port stops omp's own requests to the real ones, which would carry the made-up tokens. The stand-in refuses to load without it.

### Readiness

1. Run `(cd "$CHECKOUT/omp" && bun run check)`. It must exit 0.
2. Run `(cd "$CHECKOUT/omp" && bun test test/pools.test.ts test/pool-refusal.test.ts)`. Every test must pass.
3. Set up the disposable omp from [the parent skill](../SKILL.md#set-up-disposable-omp) with `PROVIDER="$H/pools-provider.ts"`, `MODEL=pool/strong`, `SMOL_MODEL=pool/strong` and `TINY_MODEL=anthropic/claude-sonnet-5-6`. `candidate.json` must list `./extensions/pools.ts`.
4. Add the roles, the Pools and the first usage:

```sh
printf '  task: pool/strong\n  advisor: pool/strong\n' >>"$OMP_CONFIG"
printf 'strong: [anthropic/claude-opus-5-6:high, openai-codex/gpt-6.3-astra:medium]\nbroken: 5\n' >"$VERIFY_RUN_DIR/data/agent/pools.yml"
D="$VERIFY_RUN_DIR/data/home"
U="$D/pools-usage.json"
R="$D/pools-requests.jsonl"
X="$D/pools-refusing.json"
echo '{"claude":{"week":0.9,"hours":5},"claude-2":{"week":0.2,"hours":10},"codex":{"week":0.2,"hours":10}}' >"$U"
```

`modelRoles` must be the last key of the seeded config, so that the two roles land under it.

Apply any case-specific settings now. When a case says to start on a different model, change both `MODEL` and `modelRoles.default`. The stand-in signs in made-up accounts when the first session starts. Start omp once with the closed proxy, wait for the composer, then quit it with `/exit`.

5. `pools-controller`: allow 15 seconds for each launch. Run `command -v bun jq "$OMP_BIN"` and `test -x "$V"`. For `pools-revive`, also run `command -v magick`. No separate Restore is needed with the checkout's locked dependencies. Run the parent's plugin link check against the checkout and an empty directory:

```sh
link=$(realpath "$D/.omp/plugins/node_modules/omp-tools")
wrong=$(mktemp -d "$VERIFY_RUN_DIR/data/not-omp-XXXXXX")
test "$link" = "$CHECKOUT/omp" && test "$link" != "$wrong" && rmdir "$wrong" && test ! -e "$wrong"
test -s "$VERIFY_RUN_DIR/candidate.json"
```

Start the disposable omp again. Send `$C type '"/model"'` and `$C key Enter`. Type `pool` and save `$C tree`. Require both Pool names, then press Escape. Quit with `/exit`. On failure, remove the empty probe directory if it remains. Keep the tree and `candidate.json` after the parent's cleanup.

### Picking and moving

1. Open the picker with `/model` and search for `pool`. Both Pools must be listed. Press Escape.
2. Send `Hello long ago`. The reply must be `answered by Claude Opus 5.6 on claude`, and the status line must name Opus. `tail -1 "$R"` must show `effort` `high` and `forwarded` false.
3. Write `{"claude":{"week":0.1,"hours":160},"claude-2":{"week":0.1,"hours":160},"codex":{"week":0.9,"hours":5}}` to `$U`. Send `Hello again`. The reply must come from GPT-6.3 Astra on `codex`. The transcript must show the notice `Pool strong: moved this chat from Claude Opus 5.6 to GPT-6.3 Astra (90% of its week left, reset in 5.0 h)`.
4. Put the first usage back into `$U` and send `And again`. The chat must stay on Astra, because a Codex cache does not expire by the clock, and no second notice may appear.
5. Write `{"claude":{"week":0.4,"hours":10},"claude-2":{"week":0.2,"hours":10},"codex":{"week":0.2,"hours":10}}` to `$U` and send `Delegate this`. `grep '"kind":"subagent"' "$R"` must show four requests on at least two accounts, none forwarded. Open the card with `$C click .sf-work-label`, then `$C click .sf-work-row`, and take a shot: each subagent must show a reason such as `Pool strong: 40% of its week left, reset in 10 h`.
6. In a fresh session, send `Delegate a dozen`. omp runs the ones beyond eight on worker threads. `$R` must show twelve subagent requests on all three accounts, none forwarded, and none with the account `unknown`.
7. For `pools-advisor`, set `advisor.enabled` to true in `$OMP_CONFIG`, start a fresh session, and send `Hello`. The `advisor` line in `$R` must have `forwarded` false.
8. Open `/model`, type `broken`, and press Enter twice: the first opens the role menu, the second assigns `default`. Press Escape until the picker closes. Send `Hello broken`. The prompt must return to the composer, the notice `Pool broken: its value must be a list of models` must stay below the transcript, and `$R` must get no `chat` line for it. Take a shot: the notice must be on the screen after the prompt has returned.
   omp shows the same text as a warning at startup. Take a shot before you send the prompt as well. After it, the notice must be an error with a red cross.
9. In a shell, run `HTTPS_PROXY=http://127.0.0.1:9 "$H/isolated-omp" "$VERIFY_RUN_DIR" "$OMP_BIN" -p -e "$H/pools-provider.ts" --model pool/broken --no-session hello </dev/null`. It must print the mistake on stderr and exit 1. With `--model pool/strong` it must exit 0.
10. For `pools-refusal`, quit omp and set up a fresh run directory. In `$OMP_CONFIG`, replace the `retry` block with this one. Its lists share models with the Pool at other levels:

    ```yaml
    retry:
      enabled: true
      modelFallback: true
      fallbackChains:
        slow: [anthropic/claude-opus-5-6:xhigh]
        default: [openai-codex/gpt-6.3-astra:high]
        task: [openai-codex/gpt-6.3-astra:high]
        advisor: [anthropic/claude-opus-5-6:high]
    ```

    `X="$VERIFY_RUN_DIR/data/home/pools-refusing.json"` holds what the stand-in refuses. Use the usage of step 3, which puts Codex first. omp remembers a refused account in its store, so use a fresh run directory for each of the steps 3 to 5. Otherwise the work starts on Opus and nothing is refused. None of the lines named below may be forwarded, unless the step says so.
    1. Send `Hello`. The chat must run on Astra at `medium`. Write `["gpt-6.3-astra"]` to `$X` and send `Again`. In `$R`, a refused `chat` line on Astra must be followed by one on Opus at `high`. The transcript must show omp's fallback message, and the status line must name Opus.
    2. Write `[]` to `$X` and send `Third`. It must stay on Opus. No notice from `Pool strong` may appear.
    3. Write `["gpt-6.3-astra","subagent"]` to `$X`, start a fresh session, and send `Delegate this`. Four `subagent` lines on Astra must be refused, and four on Opus must be answered, at `medium`, because omp holds a subagent to the effort of its parent chat. In another fresh session send `Delegate a dozen`. omp runs the ones beyond eight on worker threads: `grep -h 'kept on the worker' "$VERIFY_RUN_DIR"/data/home/.omp/logs/*.log | jq -r .sessionId | sort -u` must print four ids. All twelve refused lines must be answered on Opus.
    4. Set `advisor.enabled` to true, write `["gpt-6.3-astra","advisor"]` to `$X`, start a fresh session, and send `Hello`. A refused `advisor` line on Astra must be followed by one on Opus at `high`.
    5. Write `["gpt-6.3-astra","helper"]` to `$X`, start a fresh session, and send `Hello there my friend`. A refused, forwarded `helper` line on Astra must be followed by a forwarded one on Opus at `high`.

### Checking the fixes against the base

Use the same stand-in for both revisions. Start each case in a fresh run directory with the first usage, unless the case says otherwise. Run `touch "$D/pools-trace"` before the first launch to record the session's model as omp builds each request. Set `T` to the chat's JSONL file directly under `data/sessions`. Read the model changes and the session model in order:

```sh
jq -c 'select(.type=="model_change" or .customType=="verify.pool-model" or (.customType//""|startswith("omp-tools.pool"))) | [.type,.role,.model,.customType,.data]' "$T"
```

Use the `verify.pool-model` entries for the session model. A forwarded request in `$R` names a real model even when the session is still on `pool/strong`. Keep only the new lines of `$R` for each action. Save the transcript and the request lines on both revisions.

#### A subagent after a restart, #90

For `pools-revive`, add `images: {noAutoResize: true}` at the top level of `$OMP_CONFIG`. Make ten different pictures in the disposable home:

```sh
for i in {1..10}; do
	magick -size 840x840 xc:white -seed "$i" +noise Random -define webp:lossless=true "$D/picture-$i.webp"
done
```

1. Send `Delegate images`. Wait for One to finish. In `One.jsonl`, require `session_init` with `modelRole` `task` and ten successful reads. In `$R`, the last `subagent` line must show Opus and ten `images` whose lengths total more than 24,000,000 bytes. Save that line and the current line count of `One.jsonl`.
2. Quit with `/exit`. Restart omp with `--session "$T"` for the **chat** file. Send `Revive One`. Require `Queued for One (was parked; revived)` in the write result. Wait for the reply before quitting. In the new lines of `One.jsonl`, the first session model must be Opus. The new `subagent` request must keep its account and all ten images, without forwarding.
3. Repeat in a fresh directory with the usage of step 3 of Picking and moving, which puts Astra first. Require ten reads in the transcript, not ten images in the request. On both sides of the restart, require Astra and `codex`. In each request after the reads, require more than five images and at most 24,000,000 encoded bytes. Check with `jq 'select(.kind=="subagent") | [.model,.account,.forwarded,(.images|length),(.images|add)]' "$R"`.

On the base, the revived session runs on the Pool name and forwards its first request with at most five images. That alone stays below Codex's byte limit. The count and session model distinguish the fix.

#### A role change and a job, #90

Start on `anthropic/claude-opus-5-6` instead of `pool/strong`. Set `modelRoles.default` to that same Opus, keep `smol: pool/strong` and set `cycleOrder: [default, smol]` at the top level. Use `$C key ctrl+p` once to cycle. Require a `model_change` to `pool/strong` before the next request.

1. `pools-cycle`: send `Cycle during job`. Cycle while the ten-second shell command runs.
2. `pools-wake`: send `Delegate wake` in a new session. Wait for the chat's first answer. Cycle while One is still running. Send nothing else. Require the `async-result` for One with `job-complete` in the chat transcript. An ordinary prompt is not a wake.

In both cases the stand-in asks omp to read the usage file, then answers. By the second chat request after the switch, the session must be on a real model. Require the same model and account as the first request and no second forwarding. On the base both requests are forwarded, and the session stays on the Pool name.

#### The advisor, #96

Use the usage of step 3 of Picking and moving. Start the chat on `anthropic/claude-sonnet-5-6`. Keep `modelRoles.advisor: pool/strong`. Replace the `advisor` and `retry` blocks with these:

```yaml
advisor: {enabled: true, syncBacklog: off}
retry: {enabled: true, modelFallback: true, fallbackChains: {advisor: []}}
```

Write `["gpt-6.3-astra","advisor","retry-after-ms=5000"]` to `$X` and send `Hello`. Require a refused Astra review followed by an Opus review. In the chat transcript the last `omp-tools.pool-advisor` entry must name Opus.

1. `pools-advisor-return`: after the five-second limit ends, replace `$X` with `["claude-opus-5-6","advisor"]`. Send `Review again`. Require a refusal on Opus, then an answer on Astra at `medium`. On the base the advisor stays on Opus and fails.
2. `pools-advisor-toggle`: repeat the first move in a fresh directory. Write `[]` to `$X`. After the limit ends, submit `/advisor off`, then `/advisor on`. Send `Another review`. Compare the last successful `advisor` line in `$R` with the latest `omp-tools.pool-advisor` entry in the chat. Require the same model. On the base the advisor can run on Astra while the entry still names Opus.

#### Two ways to lose a cold chat, #94 and #95

Start each case with `Hello long ago` on `pool/strong`. Require Opus.

1. `pools-plan`: set `modelRoles.plan: openai-codex/gpt-6.3-astra` before launch. Submit `/plan` twice. Wait for the status line to change each time. Require two `temporary` model changes, to Astra and back to Opus.
   Repeat in two fresh directories with `modelRoles.plan: pool/planner`. While plan mode is on, send `Plan this` and wait for the reply, because a Pool picks its model only when a prompt is sent.
   1. The same model as the chat: add `planner: [anthropic/claude-opus-5-6:high]` to `pools.yml`. Require the planning reply from Opus.
   2. Another model: add `planner: [anthropic/claude-sonnet-5-6:low]`. Require the planning reply from Sonnet. Do not use Astra here. The chat's last reply would then already come from Astra, so the later move shows no notice.

   In both, the reply to `Hello again` must come from Astra at `medium`. Its notice must start with `Pool strong: moved this chat from` and name the planning model. The last `omp-tools.pool` entry must name the Pool `strong`.
2. `pools-interrupt`: send `Cycle during job` but do not change roles. While the shell command runs, write `["abort-chat"]` to `$X`. Wait for the command to finish and for the next `chat` request in `$R`. Press Escape. Require an assistant entry with `stopReason: "aborted"`, a current timestamp and zero `cacheRead` and `cacheWrite`. Write `[]` to `$X`. Check that the next turn descends from that entry. If you interrupt the first request of a prompt instead, omp returns the prompt to the composer and leaves the aborted reply off the active branch.

After each case, give Astra the lead with the usage of step 3 of Picking and moving. Send `Hello again`. Require a move notice and an Astra reply. On the base, plan mode ends the chat's Pool membership and the interrupted reply extends the old cache. Both leave the chat on Opus.

#### A helper after a usage limit, #93

Before the first launch run `touch "$D/pools-single-claude"` so only `claude` signs in to Claude. Start the chat on `openai-codex/gpt-6.3-astra`. Add these lines to `pools.yml`:

```yaml
fable: [anthropic/claude-fable-5-2:high]
opus: [anthropic/claude-opus-5-6:high]
```

1. `pools-model-limit`: set `modelRoles.smol: pool/fable`. Write `["claude-fable-5-2","helper","retry-after-ms=3600000"]` to `$X`. Send `Hello there my friend`. Require a refused helper request on Fable. Open `/model`, type `pool/opus`, press Enter, move down to `smol` and press Enter. Close the picker with Escape. Send `Please check this sentence`. Require a successful forwarded Opus helper request on `claude`. On the base the Pool reports that every Plan is empty and sends no Opus request.
2. `pools-short-limit`: in a fresh directory set `modelRoles.smol: pool/opus`. Write `["claude-opus-5-6","helper","retry-after-ms=60000"]` to `$X`. Send `Hello there my friend`. Note the time of the refused helper request. Write `[]` to `$X` and leave the same process running. After 66 seconds, before five minutes, send `Please check this sentence`. Require a new Opus helper request on `claude`. On the base the Pool refuses it for five minutes.

#### The first pick, #87 and #92

1. `pools-disabled`: send `Hello` on `pool/strong` in each of these fresh runs. Keep the stand-in accounts signed in. On omp 19.9.1 the registry hides disabled models. The base blocks the first two Pools with `is not a model and thinking level that omp knows`. No request reaches the enabled model in the first case.
   1. Set `disabledProviders: [anthropic]` at the top level. Keep the two-model Pool. Require an Astra reply without a Pool mistake notice and no Claude chat request.
   2. After the sign-in launch, set `disabledProviders: [openai-codex]` and replace `strong` with `strong: [openai-codex/gpt-6.3-astra:medium]`. Require no Codex request. The Pool must give the same `usage limit reached on every Plan it can use` error as `strong: [google/gemini-3-pro-preview]`, the signed-out control.
   3. Repeat the second case with `gpt-6.3-astrax` in place of `gpt-6.3-astra`. Both revisions must name the misspelling in the mistake notice. When the prompt returns to the composer, save the tree. There may be no transcript or request file.
2. `pools-empty`: add `solo: [anthropic/claude-opus-5-6:high]` to `pools.yml`. Start on `pool/solo` and set `smol` to a real model so that the coach does not warm the Pool. Set `$U` to `{"claude":{"week":0,"hours":20,"delayMs":20},"claude-2":{"week":0,"hours":20,"delayMs":20}}`. Send `Hello`. Require the session to stay on `pool/solo` with the usage-limit error and no chat request to Claude. On the base a cold pick can move to Opus before health reflects the report. A warm report that already excludes both accounts does not reproduce the fault.

## Gotchas

- The stand-in's replies are not corrections, so the English coach shows `Check failed: unreadable reply`. That is expected here.
- After step 8, clear the composer before you type anything else. The returned prompt is still there, and new text is appended to it.
- The stand-in refuses by model id or account. A kind of request beside a model id limits the refusal to that kind, and does nothing alone.
- omp sends two `chat` requests for each prompt, also without a Pool.
- `$R` counts requests of every kind. Compare line counts before and after a step.
- omp dates the stand-in's reply to `long ago` two hours back only in the transcript. Send that prompt first: a later reply without it makes the cache live again.
- A log line `Codex model discovery skipped an account denied by the backend` with status 401 means that a request reached the real backend. Check the proxy.
- Real models spend quota. Get the user's approval before driving a Pool without the stand-in.
