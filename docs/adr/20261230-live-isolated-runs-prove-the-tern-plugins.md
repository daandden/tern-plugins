# Live runs in an isolated Tern prove the Tern plugins

The Tern plugins have no automated tests. A change is proven by driving a separate Tern instance with the recipes in the Verify skill, because the plugins depend on Tern's real layout, focus and CSS. The user chose live runs on 2026-10-10 and confirmed them on 2026-10-21. omp-tools has a test suite and uses the same launcher for its live checks.

A run must not take the user's focus, which the user asked for on 2026-12-01. A step that needs native input is skipped, unless omp's `computer.takeover` setting is `refuse`. That condition is the agent's design.

## Considered options

- Add a Luau test runner beside the live runs. Not chosen by the user.
- Drive the user's own Tern window. A run would change the user's tabs and take focus.

## Consequences

- Proof takes longer than a unit test, and a skipped step stays unproven until someone presses the real key.
- When a Tern update changes startup or state, one launcher needs the fix for both plugins' recipes.
