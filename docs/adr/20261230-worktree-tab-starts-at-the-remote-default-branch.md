# The worktree agent tab makes its own worktree from the remote default branch

Ctrl+Shift+T starts a git worktree at `origin/<default branch>`, whatever branch the main checkout is on, and opens omp there. omp's `/wt` branches from the current HEAD, so the first version, which used it, had to refuse on a feature branch. The user decided the behavior between 2026-10-19 and 2026-11-23.

The press stops when the main checkout has uncommitted changes, or when the local default branch has commits that `origin` lacks, so no work is left behind without notice. It moves a local default branch that is only behind forward to `origin`. When the fetch fails, it goes on with the `origin` branch that git already has.

omp applies `worktree.onExit` only to worktrees it made itself, and it has no API to add one. So the tab starts omp with `--own-worktree <commit>`, and omp-tools applies omp's own exit prompt and removal to that worktree. The user asked for the same cleanup as `/wt`. The flag is the agent's design, and no question about it was put to the user.

## Considered options

- Guard `/wt` and refuse on a feature branch. Replaced on 2026-10-21, because the user wants to press the key from any branch.
- Let unpushed or uncommitted work ride along. Rejected by the user, who gave no reason for uncommitted changes.
- omp's `worktree.onStart`. It also branches from the current HEAD.
- An environment variable instead of the flag. Nested omp processes would inherit it.

## Consequences

- `zellij-keys` needs omp-tools linked, or omp rejects the flag and the tab fails to start.
- Only a normal quit offers to remove the worktree. Closing the tab, a crash and `/restart` keep it.
- Stopping when the fast-forward fails was the agent's choice, which the user committed.
