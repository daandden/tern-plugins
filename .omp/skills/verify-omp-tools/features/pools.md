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

## How to get to it (user POV)

Write `~/.omp/agent/pools.yml`, start omp, and pick `pool/<name>` with `/model`, or set a role to it.

### Readiness

1. Run `(cd "$CHECKOUT/omp" && bun run check)`. It must exit 0.
2. Run `(cd "$CHECKOUT/omp" && bun test test/pools.test.ts test/pool-refusal.test.ts)`. Every test must pass.
3. Set up the disposable omp from [the parent skill](../SKILL.md#set-up-disposable-omp) with `PROVIDER="$H/pools-provider.ts"`, `MODEL=pool/strong`, `SMOL_MODEL=pool/strong` and `TINY_MODEL=anthropic/claude-sonnet-5-6`. `candidate.json` must list `./extensions/pools.ts`.
4. Add the roles, the Pools and the first usage:

```sh
printf '  task: pool/strong\n  advisor: pool/strong\n' >>"$OMP_CONFIG"
printf 'strong: [anthropic/claude-opus-5-6:high, openai-codex/gpt-6.3-astra:medium]\nbroken: 5\n' >"$VERIFY_RUN_DIR/data/agent/pools.yml"
U="$VERIFY_RUN_DIR/data/home/pools-usage.json"
R="$VERIFY_RUN_DIR/data/home/pools-requests.jsonl"
echo '{"claude":{"week":0.9,"hours":5},"claude-2":{"week":0.2,"hours":10},"codex":{"week":0.2,"hours":10}}' >"$U"
```

`modelRoles` must be the last key of the seeded config, so that the two roles land under it.

The stand-in signs in made-up accounts when the first session starts. With the proxy from [Driving it](#driving-it-with-tern-ctl), start omp once, wait for the composer, and quit it with `/exit` before the drive, so that the models are signed in from the start.

## Driving it with tern ctl

Start omp as the parent skill says, with `HTTPS_PROXY=http://127.0.0.1:9` in front of `isolated-omp` and without `--offline`, because that flag keeps omp from moving to another provider. The stand-in answers both providers. The closed proxy port stops omp's own requests to the real ones, which would carry the made-up tokens. The stand-in refuses to load without it.

1. Open the picker with `/model` and search for `pool`. Both Pools must be listed. Press Escape.
2. Send `Hello long ago`. The reply must be `answered by Claude Opus 5.6 on claude`, and the status line must name Opus. `tail -1 "$R"` must show `effort` `high` and `forwarded` false.
3. Write `{"claude":{"week":0.1,"hours":160},"claude-2":{"week":0.1,"hours":160},"codex":{"week":0.9,"hours":5}}` to `$U`. Send `Hello again`. The reply must come from GPT-6.3 Astra on `codex`. The transcript must show the notice `Pool strong: moved this chat from Claude Opus 5.6 to GPT-6.3 Astra (90% of its week left, reset in 5.0 h)`.
4. Put the first usage back into `$U` and send `And again`. The chat must stay on Astra, because a Codex cache does not expire by the clock, and no second notice may appear.
5. Write `{"claude":{"week":0.4,"hours":10},"claude-2":{"week":0.2,"hours":10},"codex":{"week":0.2,"hours":10}}` to `$U` and send `Delegate this`. `grep '"kind":"subagent"' "$R"` must show four requests on at least two accounts, none forwarded. Open the card with `$C click .sf-work-label`, then `$C click .sf-work-row`, and take a shot: each subagent must show a reason such as `Pool strong: 40% of its week left, reset in 10 h`.
6. In a fresh session, send `Delegate a dozen`. omp runs the ones beyond eight on worker threads. `$R` must show twelve subagent requests on all three accounts, none forwarded, and none with the account `unknown`.
7. For `pools-advisor`, set `advisor.enabled` to true in `$OMP_CONFIG`, start a fresh session, and send `Hello`. The `advisor` line in `$R` must have `forwarded` false.
8. Open `/model`, type `broken`, and press Enter twice: the first opens the role menu, the second assigns `default`. Press Escape until the picker closes. Send `Hello broken`. The prompt must return to the composer, the notice `Pool broken: its value must be a list of models` must stay below the transcript, and `$R` must get no `chat` line for it. Take a shot: the notice must be on the screen after the prompt has returned.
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

## Gotchas

- The stand-in's replies are not corrections, so the English coach shows `Check failed: unreadable reply`. That is expected here.
- After step 8, clear the composer before you type anything else. The returned prompt is still there, and new text is appended to it.
- The stand-in refuses by model id or account. A kind of request beside a model id limits the refusal to that kind, and does nothing alone.
- omp sends two `chat` requests for each prompt, also without a Pool.
- `$R` counts requests of every kind. Compare line counts before and after a step.
- omp dates the stand-in's reply to `long ago` two hours back only in the transcript. Send that prompt first: a later reply without it makes the cache live again.
- A log line `Codex model discovery skipped an account denied by the backend` with status 401 means that a request reached the real backend. Check the proxy.
- Real models spend quota. Get the user's approval before driving a Pool without the stand-in.
