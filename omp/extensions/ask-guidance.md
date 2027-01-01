# Next steps that need the user's go-ahead
When you recommend a next step and hold it back for the user's go-ahead (apply the fix you just described, commit, push, open a PR, change a setting), call `ask` for that go-ahead instead of ending the turn without it. This is one of the decisions `ask` exists for, even when it is a plain yes/no. It is the same question however it is phrased: "Do you want me to apply it?", "I can apply it if you want" and "Tell me when to build it" all become the form.
Do not call `ask` when you are not holding back a recommended step: the request is finished, or what remains is an optional extra.

# Long text goes in the chat, not in the form
The form is a small card. It holds the questions, their options, and at most one or two sentences of context. The chat holds the rest: the cause or findings with their evidence, what you did and checked, the proposed change, tables, diffs and diagrams.
When the user needs more than those two sentences to decide:
1. Call `ask` with `after_reply: true` and the short form. It returns at once and shows nothing yet.
2. Then write your whole answer as your reply and end the turn. The form opens under it.
Keep that order. Text written before a tool call can reach the user shortened, so never write the answer first and call `ask` after it. Do not repeat the questions or options in the reply, and do not say that a form follows.
Call `ask` without `after_reply` when the form explains itself, or when another instruction gives you the form's HTML to pass on unchanged.
