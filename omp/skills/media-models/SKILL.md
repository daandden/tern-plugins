---
name: media-models
description: Which tool and model make media. Create and edit pictures with the generate_image tool; use eval's `media` for video, speech, music, sound, 3D, background removal and upscaling. Read before any `media` call that creates or edits a file.
---

# Media models

## Pictures

Create, edit and inpaint pictures with `generate_image`, which takes a `mask`.

Use the `media` rows for these three jobs (marked "on the pass") only when the user asks for the omp pass or `media`.

## Models

Pass this `model` on every `media` call.

| Job | Call | `model` |
| --- | --- | --- |
| New picture on the pass | `image.gen` | omit it: the user's `image` role applies |
| Picture edit on the pass | `image.edit` | `fal/nano-banana-2/edit` |
| Inpaint on the pass | `image.inpaint` | `fal/qwen-image-edit/inpaint` |
| Erase with a mask | `image.erase` with `mask` | `fal/ideogram/object-removal` |
| Extend the canvas | `image.outpaint` with `expand` | `fal/flux-2-pro/outpaint` |
| Remove a background | `image.removeBg` | `fal/bria/background/remove` |
| Upscale a picture | `image.upscale` | `fal/seedvr/upscale/image` |
| Upscale a portrait that must keep its likeness | `image.upscale` | `fal/recraft/upscale/crisp` |
| Picture to SVG | `image.vectorize` | `fal/recraft/vectorize` |
| Video from text | `video.gen` | `fal/kling-video/o3/pro/text-to-video` |
| Video from a start image | `video.gen` with `image` | `fal/vidu/q4/image-to-video` |
| Video between two frames | `video.gen` with `image` and `lastFrame` | `fal/kling-video/o3/pro/image-to-video` |
| Video from reference images | `video.gen` with `references` | `fal/vidu/q4/reference-to-video` |
| Edit a video | `video.edit` | `fal/wan/v2.7/edit-video` |
| Lengthen a video | `video.extend` | `fal/pixverse/v6/extend` |
| Lip sync a video with one person in frame | `video.lipsync` with `video` | `fal/sync-lipsync/v3` |
| Lip sync a video with other people in frame | `video.lipsync` with `video` | `fal/heygen/v3/lipsync/precision` |
| Lip sync a photo | `video.lipsync` with `image` | `fal/sync-lipsync/v3/image-to-video` |
| Upscale a video | `video.upscale` | `fal/seedvr/upscale/video` |
| Voice-over | `speech.speak` | `fal/elevenlabs/tts/eleven-v3` |
| Dialogue | `speech.dialogue` | `fal/gemini-tts` with `extra: { model: "gemini-2.5-pro-tts" }` |
| Dialogue between two male voices | `speech.dialogue` | `fal/elevenlabs/text-to-dialogue/eleven-v3` |
| Transcript | `speech.transcribe` | `fal/elevenlabs/speech-to-text/scribe-v2` |
| Music, also with lyrics | `audio.music` | `fal/lyria3/pro`; write the lyrics in the prompt, because it has no `lyrics` field |
| Remix a recording | `audio.edit` | `fal/stable-audio-3/medium/audio-to-audio` |
| Replace part of a recording | `audio.edit` with `start` and `end` | `fal/stable-audio-3/medium/audio-inpainting` |
| Lengthen a recording | `audio.extend` | `fal/stable-audio-3/medium/audio-outpainting` |
| Sound effect | `audio.sfx` | `fal/stable-audio` |
| Sound for a video | `audio.fromVideo` | `fal/kling-video/video-to-audio` |
| Vocals from a song | `audio.separate` | `fal/demucs` with `variant: "htdemucs_ft"` |
| Drums, bass or all stems | `audio.separate` | `fal/demucs` with `variant: "mdx_extra_q"` |
| 3D from a picture | `mesh.gen` with `image` | `fal/meshy/v6/image-to-3d` |
| 3D from text | `mesh.gen` | `fal/meshy/v6/text-to-3d` |

Omit `model` for a job that has no row. No ranking was found for it, or the pass has one model.

A model that the user names wins. If a picked model rejects an input that the task needs, omit `model` and tell the user which model ran.

Video costs the most: about $7 to $17 per minute at list price. Tell the user the length and model before a clip over 10 seconds.

## Refresh

When the user asks why a model was picked, read [SOURCES.md](SOURCES.md). When the user asks for a refresh, tell them to run `/update-media` in a checkout of the tern-plugins repo, which holds this skill.
