# Take over /btw through the input event

The plugin answers `/btw <question>` with its own Side question, which can use read-only tools. OMP has no way to replace a built-in command: it skips an extension command whose name is a built-in name. So the plugin catches the text in an `input` handler, which OMP runs before it dispatches built-in commands in the main editor, and marks the input as handled. We chose this over a new command name because `/btw` is the command the user already types.

## Consequences

- Native /btw still owns `/btw` with no question (its history browser), the `/btw` autocomplete entry, the b/c/f keys on its answers, `/btw` typed while a subagent's transcript has focus, and the RPC `btw` command. Plugin answers do not appear in native BTW history.
- If OMP starts to dispatch built-in commands before `input` handlers, `/btw` falls back to native /btw without an error.

Amended on 2026-12-30: native /btw has had read-only tools since omp 19.8.2, and web search and read-only LSP since 19.8.15. Tools alone no longer set the plugin's `/btw` apart. The takeover stays for search through Keenable, automatic switching to a backup model, and one Side question thread that the Ask card shares. The agent compared both and recommended keeping it. The user then asked for LSP in the plugin's version, without a separate "keep it". ADR 20261230-side-questions-use-the-main-model-and-cache says how it answers.
