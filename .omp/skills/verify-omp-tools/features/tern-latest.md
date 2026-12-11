# tern-latest

`/skill:tern-latest` moves each idle omp pane that runs an old Tern daemon or omp build to a new pane in the same place, which restores the same session. A busy pane, with a turn, background job or subagent running, stays and is named. The pane that runs the skill moves after its turn. omp-tools' busy report tells the script which panes are idle.

## Sub-features

- `tern-latest-busy-report`: each omp with omp-tools writes `$TMPDIR/omp-tools/busy/<pid>.json`, and it names a background job that runs after the turn ended.
- `tern-latest-move`: an idle stale pane moves. The new pane takes the old leaf of the split tree, has the same `omp_session_file`, shows the old transcript, and its omp is a child of the run's daemon.
- `tern-latest-busy`: a pane with a background job stays, named in the report, and a run after the job ends moves it.
- `tern-latest-again`: a pane that tern-latest made moves again with the same omp flags.
- `tern-latest-self`: the pane whose turn runs the script reports `after-this-turn`, and its waiter moves it once the turn ends.

## How to get to it (user POV)

After an update, type `/skill:tern-latest` in an omp pane and submit. The agent runs the script and reports what moved, what stayed busy, and which plugins reloaded or failed.

## Readiness

1. Run `(cd "$CHECKOUT/omp" && bun run check)`. It must exit 0.
2. Run `(cd "$CHECKOUT/omp" && bun test test/busy-report.test.ts test/tern-latest.test.ts)`. Every test must pass.
3. Set up the disposable omp with `OMP_BIN="$OMP_BIN" "$H/native-ask-omp" "$VERIFY_RUN_DIR" setup >"$VERIFY_RUN_DIR/candidate.txt"`. `candidate.txt` must list `./extensions/busy-report.ts`.
4. Start `bun "$H/tern-latest-provider.ts" "$VERIFY_RUN_DIR"` as an owned process and wait for `ready:`.
5. Run `"$H/tern-latest-omp" "$VERIFY_RUN_DIR" "$OMP_BIN"`. It prints the wrapper path.
6. Start a native window with `"$V" start "$VERIFY_RUN_DIR" --profile omp-tools --dir "$VERIFY_RUN_DIR/data/project"` and run Doctor.

## Driving it with tern ctl

Define the omp command and a way to run the script against the run's Tern, with the wrapper first in `PATH`:

```sh
T() { "$V" tern "$VERIFY_RUN_DIR" "$@"; }
OMPCMD="'$VERIFY_RUN_DIR/bin/omp' -e '$VERIFY_RUN_DIR/tern-latest-provider.ts' --offline --model vtl/main --session-dir '$VERIFY_RUN_DIR/data/sessions'"
SOCKS=$(cat "$VERIFY_RUN_DIR/instance/sockets")
tl() {
	env -u TERN_PANE -u TERN_PANE_SOCKET -u TERN_WINDOW_KEY -u TERN_WINDOW_SOCKET -u TERN_IDENTITY -u TERN_EXE -u TERN_BLOB_DIR \
		PATH="$VERIFY_RUN_DIR/bin:$PATH" TMPDIR="$VERIFY_RUN_DIR/data/tmp" SHELL=/bin/zsh \
		TERN_CONFIG_DIR="$VERIFY_RUN_DIR/instance/config" TERN_DAEMON_SOCKET="$SOCKS/daemon.sock" \
		bun "$CHECKOUT/omp/skills/tern-latest/scripts/tern-latest.ts" "$@"
}
```

1. In the first pane, `"$V" type "$VERIFY_RUN_DIR" "cd '$VERIFY_RUN_DIR/data/project' && $OMPCMD"`, then send `Say hello` (`$C type '"Say hello"'`, `$C key Enter`).
2. `B=$(T split 5 down --cwd "$VERIFY_RUN_DIR/data/project" --json | jq -r .block)`, `T focus "$B"`, start `$OMPCMD` there, and send `Start a background job`. Save `T inspect --json`, `T ls --json`, the files in `data/tmp/omp-tools/busy/`, and a shot. B's report must name `bash job: sleep 40` while `working` is false.
3. `tl run > run1.json`. The first pane must read `moved` with `checkedBy: "busy report"`, and B `busy`. Check the new pane's leaf in `T ls --json`, its `omp_session_file`, the `ok` reply in `T capture <new> --surfaces`, and its omp's parent chain up to `daemon.pid`.
4. After the job ends (40 s), `tl run > run2.json`. B and the moved pane must both read `moved`, with their transcripts and split tree kept.
5. Split a third pane, start `$OMPCMD`, and send `Run tern-latest`. Its turn runs the script from inside the pane. `self-run.json` must show that pane as `after-this-turn` with a `log`. Within about 10 s of the reply, the log must show `moved`, and the new pane must hold the reply.

## Gotchas

- Every omp in the run is stale on purpose: the wrapper's inode differs from the real omp binary's. Without it, nothing reads stale, because the run's daemon and omp are the installed builds.
- `tl` must unset the agent pane's `TERN_PANE*` variables, or the script moves panes of the user's own window.
- The script and the omp in a pane must share `TMPDIR`, or the script finds no busy report and falls back to Tern's flag and child processes (`checkedBy: "Tern and processes"`).
- The wrapper sets `TERN_CONFIG_DIR` to the run's `instance/config`. A login zsh in a run pane can export the user's own `TERN_CONFIG_DIR` (from `~/.zprofile`), and the script in the self step would then reload the user's Tern plugins.
- `tern wait --until prompt` timed out in the run's zsh on Tern 0.9.51 while typed commands still ran, so do not wait on it.
- The isolated run forces omp-build staleness, not Tern-daemon staleness. The live proof log records a move off a daemon left by a real update. A read-only `plan` can identify this case on an affected window without moving panes.
