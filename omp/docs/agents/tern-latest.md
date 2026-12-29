# tern-latest and the busy report

`/skill:tern-latest` moves omp panes that still run an old build after a Tern, ovnfs or omp update. The skill is user-invoked (`disable-model-invocation: true`). Its work is in `skills/tern-latest/scripts/tern-latest.ts`, which prints one JSON report that the skill turns into a reply. `extensions/busy-report.ts` tells the script which panes are idle.

## Why moving a pane

Tern's upgrade in place hands the session daemon to the new build, but each pane's program stays a child of the old daemon process. On 2026-12-10 that old daemon ran from a deleted copy in Tern's update cache, and its omp children got `Operation not permitted` on the ovnfs mount (issue #55). `tern restart`, Tern's Relaunch and omp's `/restart` all keep the old parent. A pane that the current daemon creates has the right parent, so the script opens a new pane and restores the session there.

## Stale panes

The script reads `tern inspect --json` for each pane's `omp_session_file` and `working` flag, and `tern process <pane> --json` for its child and foreground processes. A pane is an omp pane when its foreground process, or a descendant of it, runs `omp` (a path ending in `omp`, or any `.../omp/versions/<version>` path).

A pane is stale when its child's parent is not a daemon whose executable is the installed `tern`, or its omp is an older build than the installed `omp`. The daemon comparison uses the inode from `lsof -d txt`, because a deleted update-cache copy keeps its path in `ps` but not its file. For omp, the script compares the versions in both executables' paths (`.../omp/versions/19.4.11`), so a newer or development build stays. When either path names no version, any other file counts as stale. The installed builds are the real paths of `tern` and `omp` on `PATH`.

No pane moves when no `tern daemon` process runs the installed Tern, because a new pane would land under the old daemon; the report's `stopped` tells the user to run `tern restart` first. The ovnfs check and the plugin reloads still run.

## The move

`tern split <pane> right --cwd <cwd> -- $SHELL -l -c <relaunch> tern-latest <old omp pid> <keep shell> <omp argv>`, then `tern close <pane>`. Closing the old pane leaves the new one in its slot with the same split ratio (checked on Tern 0.9.51). The relaunch script waits for the old omp to exit, so two processes never write one session, then runs the installed omp with `--restore <session file>` (`--resume` for an omp without `--restore`). A pane whose own program was omp gets omp by `exec`; a pane that ran omp from a shell gets that shell back after omp exits.

The new omp keeps the old process's flags. Flags that choose a session (`--continue`, `--resume`, `--restore`, `--fork`, `--session-id`, `--no-session`, `--goal`) and positional messages are dropped. `omp --help` says which flags take a value. A flag it does not list, such as an extension's `--own-worktree`, keeps the next word when that word is not a flag.

In a pane that tern-latest made, Tern names the `sh -c` as the foreground, not omp. The script finds omp among the shell's descendants. It takes omp's exact argv from the tail of the shell's argv while `ps` shows omp running with those words; an omp the user later started in that shell gets its argv from `ps`, split at spaces.

Floating panes are left alone: they have no leaf in the split tree to keep. Panes with no session file are left alone too.

## Busy report

A move ends the omp process, so the script moves only idle panes. Tern's `working` flag covers turns and open asks, and is false while a background job or subagent runs after the turn ended (checked on Tern 0.9.51). omp exposes that work only inside the process: `ctx.isIdle()`, `ctx.hasPendingMessages()` and `ctx.getAsyncJobSnapshot()`.

`busy-report.ts` writes `$TMPDIR/omp-tools/busy/<pid>.json` for the main session: `{pid, sessionFile, busy}`, where `busy` names each turn, queued messages and running job (`bash job: sleep 40`, `task job: Reviewer`). It writes on session start and switch, on turn and tool events, and from a managed `ctx.setInterval` every 500 ms when the content changed or 2 s passed, and removes the file on shutdown. Subagent sessions in the same process leave it alone. The write is a rename, so a reader never sees half a file. A failed write is dropped and retried at the next tick; the managed timer keeps any other throw from ending omp. The write runs off the main thread, one at a time: while macOS clones a repo for a new worktree, writes elsewhere on the disk wait, and a synchronous write froze omp for up to 2.4 s (`ui.loop-blocked` in omp's log). Shutdown waits for a write under way before it removes the file.

The script trusts a report only when it is at most 10 s old, its `pid` matches, and its `sessionFile` matches the pane. Such a report alone decides, because it sees everything Tern's `working` flag sees, and Tern's flag stays on after an Esc cancel in omp. A pane without a fresh report, such as an omp started before omp-tools had the extension or one whose writes fail, falls back to Tern's flag and omp's child processes, skipping omp's idle eval interpreters. That fallback cannot see a background subagent, and the report says `checkedBy: "Tern and processes"` for those panes.

The script and the omp in the pane must share `TMPDIR`. They do when the skill runs in an omp pane, because both inherit Tern's environment.

## The pane running the skill

Moving it during the run would end the run. The script starts a detached waiter (`tern-latest.ts await-self <pane>`, log in `$TMPDIR/omp-tools/tern-latest-<pane>.log`) after the other moves and the plugin reloads. The waiter checks every 500 ms and moves the pane once its turn has ended, for up to 15 minutes.

## Order

1. ovnfs: when `ovnfs status --json`'s `build_version` differs from `ovnfs version`, `run` restarts the daemon and checks again. When the restart fails, no pane moves.
2. Idle stale panes move, each checked again right before its move, unless step 1 failed or no daemon runs the installed Tern.
3. Every linked Tern plugin (`*.path` in `tern plugin dir`) is reloaded with `tern plugin reload <id>`, also when nothing was stale or moves stopped.
4. The waiter for the skill's own pane starts.

## Tests

`test/busy-report.test.ts` drives the extension's events and reads the report file. `test/tern-latest.test.ts` runs the script against `test/helpers/fake-host.ts`, which stands in for `tern`, `ovnfs`, `omp`, `ps` and `lsof` over one world file. The isolated Tern proof is in [the live proof log](live-proof.md).
