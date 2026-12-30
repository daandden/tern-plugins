# tern-latest moves idle panes and leaves busy ones

After a Tern or omp update, `/skill:tern-latest` reopens each idle omp session that still runs an old build in a new pane at the same place. It names the busy panes and leaves them alone. `tern restart`, Tern's Relaunch and omp's `/restart` all keep the program under the old Tern daemon, which can lose access to the ovnfs mount (#55). Only a new pane gets the new daemon.

Tern's own working flag misses background jobs and subagents that outlive a turn. So omp-tools writes a small busy report for each omp session, and the skill moves a pane only when that report says it is idle. On 2026-12-11 the user asked that a move never stop running agents.

## Considered options

- Judge from outside, by Tern's flag and the process list. It would end background subagents.
- Move floating panes too. The new pane would lose its corner and size, so the user chose to leave and report them.
- Check for old builds at window start. Out of scope in #55.

## Consequences

- omp-tools writes the busy report in every session, also when nobody runs the skill.
- The report's file format is a contract between the extension and the skill's script.
- Settings that live only in the session, and eval state, do not survive a move.
- Only the user starts the skill. Issue #55 set that, not a separate question to the user.
