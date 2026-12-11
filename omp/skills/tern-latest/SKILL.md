---
name: tern-latest
description: After a Tern, ovnfs or omp update, move idle omp panes to the installed builds and reload the Tern plugins.
disable-model-invocation: true
---

# Move panes to the installed builds

After an update, programs that already run keep the old build. An omp pane started by an old Tern session daemon stays its child after `tern restart`, and omp's `/restart` keeps the same process and parent. Moving the pane is the fix: a new pane in the same place reopens the same omp session under the current daemon, with the installed omp.

The user asked for this run, so act without asking. Moving a pane ends its omp process. The transcript survives. Session-only settings, eval state and running subagents do not, so only idle panes move.

## Run

Run the script in this skill's `scripts/` folder:

```sh
bun <skill dir>/scripts/tern-latest.ts run
```

It prints one JSON report. Run it once per invocation: each run starts its own waiter for this pane. With `plan` in place of `run`, it reports the same plan and changes nothing. Use `plan` only when the user asks what a run would do.

The run works in this order:

1. It restarts the ovnfs daemon when its build differs from the `ovnfs` command's build.
2. It moves each idle stale pane, checking idleness again right before each move. A pane is stale when its parent daemon is not the installed Tern, or its omp is an older build than the installed one. No pane moves when the ovnfs restart failed, because a moved pane needs a working mount, or when no Tern session daemon runs the installed Tern; `stopped` then says why.
3. It reloads every linked Tern plugin with `tern plugin reload <id>`, also when no pane was stale or moves stopped.
4. It leaves the pane running this skill to a detached waiter, which moves it after this turn ends.

## Report

Reply with a short report from the JSON. Group the panes by `action`, and name each pane by its `title`:

- `moved`: moved, with `newPane`.
- `busy`: left in place. List what `busy` names, and say that a run after that work ends moves the pane.
- `floating`: a floating pane has no place in the split tree to keep. The user can dock it (`tern dock <pane>`) and run the skill again.
- `no-session`: Tern names no session file for it, so there is nothing to restore.
- `failed`: give `detail`.
- `after-this-turn`: this pane. It moves once this reply ends, and the waiter writes to `log`.
- `current`: count these only.

When `checkedBy` is `Tern and processes`, that omp started before omp-tools reported its own work, so a background subagent there was not visible. Say so for each such pane that moved.

Also report `ovnfs.state`, any `stopped` text, the plugins that reloaded, and each plugin whose `status` is `failed`, with its `detail`. When `stopped` names `tern restart`, tell the user to run it and then the skill again.

End the turn after the report. Its end lets the waiter move this pane.
