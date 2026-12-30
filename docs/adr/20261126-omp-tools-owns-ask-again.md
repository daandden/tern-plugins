# omp-tools owns ask again, with a card that looks native

The user wants three things native `ask` lacks on omp 19.2.1: Notes with line breaks, one general note for the whole ask, and pictures in that general note (native `ask` already accepts pasted pictures in option Notes). omp-tools therefore overrides `ask` again with its own card, which copies native ask's look in a plain terminal and in Tern. The card takes the composer while it waits, as the retired Picker did, so focus, keys and pasted pictures reach it directly. To keep `/btw` usable while an ask waits, the card accepts `/btw` itself and answers in the same Side question thread as `/btw` from the composer. This supersedes ADR 20261123-retire-the-picker-for-native-ask for the `ask` tool.

## Considered options

- Add the features to native `ask` upstream in omp. Three independent design attempts recommended it, because it keeps native placement, `/tree` re-answer and the Flow panel with no plugin card to maintain. Rejected by the user in favour of a card the plugin controls now.
- An optional `<textarea>` in each form. Rejected: no pictures, and option Notes stay single-line.
- The card as a widget above the composer, with emulated focus. Rejected: omp 19.2.1 gives extensions no real focus switch or Tern image-paste target there.

## Consequences

- `/tree` re-answer still runs native `ask` and shows the native card, without the general note or multiline Notes.
- The card holds omp's waiting status itself (`holdBlockedStatus`), and vstack's Flow panel needs an explicit hook, because the card does not go through `ui.formDialog`.
- Each omp release needs a look-parity check of the card in both clients, the upkeep that retired the Picker.

Amended on 2026-12-30. The decision to own the card stands, but some reasons and the copied look do not:

- Radio and checkbox questions start empty, and the agent's choice is tagged Recommended (user, 2026-12-01, #52). With native's preselection, an ask looked answered when it was not. A timeout still returns the Recommended options of empty questions.
- The card no longer copies native's look (user, 2026-12-29, #63). It has one neutral surface and small key buttons, and Notes, the General note and Side questions share one text area. The check at each omp release now covers that the card works, not that it matches.
- Native `ask` has had multiline Notes since omp 19.7.0. The General note, Side questions from the card and empty starting choices are what native still lacks.
- In the card, `?` opens a Side question, and the user types it without `/btw`.
- vstack ships the hook for its Flow panel (vstack#629).
- omp's automatic forms also open in the card (ADR 20261230-automatic-forms-open-in-the-ask-card).
- An Other answer uses the same text area, so it can have several lines (user, 2026-12-30). The user chose this over a growing row. omp's plain-terminal painter would show line breaks in such a row as spaces.
