---
name: update-media
description: Refresh the media model picks from today's rankings and today's omp pass catalog.
disable-model-invocation: true
---

# Refresh the media model picks

The picks live in the `media-models` skill that omp-tools ships, so every project of a user with the plugin can use them. `SKILL.md` has one row per job, `SOURCES.md` has the evidence, and `catalog.txt` lists the models that the pass served at the last refresh. All three are in `omp/skills/media-models/` of this checkout. Edit them there: `skill://media-models` reads the linked checkout, which can be another one. The repo is public, so keep the user's accounts, billing and preferences out of them.

The user asked for this run, so edit those files without asking. Arguments narrow the run to the jobs they name, such as `video` or `voice-over`.

## 1. Compare the catalog

In a JavaScript eval cell, list what the pass serves now. Listing is free.

```js
const ids = [];
for (const kind of ["image", "video", "audio", "tts", "3d", "stt"]) {
	let cursor;
	do {
		const page = await media.job.models(undefined, { kind, cursor, limit: 200, silent: true });
		ids.push(...page.models.map(m => `${kind}\t${m.id ?? m.model}\t${m.name}`));
		cursor = page.nextCursor;
	} while (cursor);
}
```

Add the models outside fal: `omp models stencil --kind image` lists rows without the `fal/` prefix, such as `xai/grok-imagine-image-2.0`.

Compare the sorted list with `catalog.txt`. Done when you have every added and every removed id. If `media` is missing in eval, tell the user to turn on `media.enabled`, and stop.

## 2. Read the rankings

Read each board live (`max_age_hours: 0`) with the Keenable fetch command:

- `artificialanalysis.ai/image/leaderboard/text-to-image` and `/image/leaderboard/editing`
- `artificialanalysis.ai/video/leaderboard/text-to-video`, `/image-to-video` and `/video-editing`
- `artificialanalysis.ai/text-to-speech/leaderboard` and `/speech-to-text`
- `artificialanalysis.ai/music/leaderboard/instrumental` and `/vocals`

For every other job, open the source that `SOURCES.md` names, then search for a newer independent test. Done when each row of `SKILL.md` has a score read today or a note that no newer test exists.

## 3. Choose

For each job, take the best-ranked model that the pass serves.

- **Match the version.** A board row counts only for the same model version. Note a preview or a dated snapshot in `SOURCES.md`.
- **Treat overlapping margins as a tie.** Keep the present pick in a tie.
- **Search the catalog for every model of a job before you name a winner.** Search by job word, such as `lipsync` or `upscale`, because a name search misses vendors.
- **Grade the evidence** as strong, medium or weak, as `SOURCES.md` does. Name the maker when a vendor tested its own model.
- **Replace a pick only on evidence of the same grade or better.** Report a weaker test that disagrees as a contested alternative.
- **Look for GPT Image 2.6 Sunburst.** The user prefers it on the pass over OpenAI API credits. If it arrived, make it the picture pick and ask whether `generate_image` should still use the API.

## 4. Check and save

1. Run `media.job.schema(model)` for each changed pick. It is free. Confirm that it takes the inputs of its row.
2. Test a changed picture, voice, sound or transcript pick once. For video, music and 3D, ask before a paid test.
3. Update `SKILL.md`, `SOURCES.md` with today's date, and `catalog.txt`.
4. If the best picture model changed, update `modelRoles.image` in `~/.omp/agent/config.yml`, in the main block and in every preset.

## 5. Report

Give a table of the changed picks: job, old model, new model, both scores and the evidence grade. Then list notable new models on the pass, the gap to the best model overall for pictures and video, and what you did not test. If nothing changed, say so in one line.
