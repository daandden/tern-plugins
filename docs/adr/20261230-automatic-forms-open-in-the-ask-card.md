# omp's automatic forms open in the Ask card

omp 19.9.0 can turn the end of an agent's reply into a form when the reply seems to ask the user something (`features.yieldToAsk`, on by default when a native judge model is available). omp opens that form itself, without an `ask` call, so the user saw omp's native form instead of the Ask card. On 2026-12-30 the user decided to keep the automatic forms and show them in the Ask card. omp-tools takes over omp's shared form function (`formDialog`), but only while omp reports that it is building or showing such a form, and only for a call with the options that omp passes itself. Every other call still gets omp's own form.

ADR 0004 rejected replacing `formDialog`, partly because its result has no place for the General note. This decision reverses that for automatic forms only: the General note goes back as one more Note, labelled "General note".

## Considered options

- Turn `features.yieldToAsk` off. Recommended by the agent, because agents are already told to open the card. The user wants the automatic forms.
- Leave omp's native form. The user expects the Ask card.
- Take over every native form. It would change `/tree` re-answer and other plugins' dialogs, which nobody asked for.

## Consequences

- The Ask card takes the composer, so the user cancels it before typing another message. omp's native form leaves the composer free.
- A yes/no swipe deck (`<booldeck>`) still opens in omp's own view.
- The takeover depends on omp internals. When omp changes them, the native form has to appear again rather than no form.
