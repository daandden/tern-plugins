# Sources for the model picks

Read on 2027-01-01. Each pick is the best-ranked model among those that Stencil Cloud serves, listed in [catalog.txt](catalog.txt). The `/update-media` command of the tern-plugins repo refreshes them.

The pass did not have GPT Image 2.6 Sunburst, the model of `generate_image`'s `openai` mode, on 2027-01-01.

## Strong: large blind votes or a standard test set

| Job | Pick and score | Next on the pass | Source |
| --- | --- | --- | --- |
| New picture | Grok Imagine Image 2.0, Elo 1166 | Nano Banana 2, 1146 | artificialanalysis.ai/image/leaderboard/text-to-image |
| Picture edit | Nano Banana 2, 1128 | Grok 2.0, 1119 (a tie) | artificialanalysis.ai/image/leaderboard/editing |
| Video from text | Kling 3.0 Omni Pro (O3), 1013 | Kling 3.0 Pro, 1000 | artificialanalysis.ai/video/leaderboard/text-to-video |
| Video from an image | Vidu Q4 Preview, 1025 | Kling O3 Pro, 1002 | artificialanalysis.ai/video/leaderboard/image-to-video |
| Video edit | Wan 2.7, 1082 | Kling O3 Pro, 1000 | artificialanalysis.ai/video/leaderboard/video-editing |
| Voice-over | Eleven v3, 1200 | MiniMax Speech 2.8 HD, 1174 | artificialanalysis.ai/text-to-speech/leaderboard |
| Transcript | Scribe v2, 2.11% word errors | Whisper Large v3, 3.93% | artificialanalysis.ai/speech-to-text |
| Music | Lyria 3 Pro, 1074 instrumental, 1049 vocal | Eleven Music, 1017 and 1002 | artificialanalysis.ai/music/leaderboard |
| Stems | htdemucs_ft, 9.19 dB vocals; mdx_extra_q, best on the rest | htdemucs, 8.53 dB vocals | huggingface.co/datasets/StemSplitio/stem-separation-benchmark-2026 |

The text-to-video board also lists a June snapshot, Wan2.7-260612, at 1029. The pass does not say which Wan 2.7 it serves.

## Medium: independent votes or raters, smaller or indirect

| Job | Evidence | Source |
| --- | --- | --- |
| 3D | 3D Arena Elo: Meshy 6 1348, TRELLIS 1303, Hunyuan3D-2 1283, TRELLIS.2 1129. Rodin was not listed. Contested: in Top3D's blind votes of September 2026, Rodin 2.5 led Meshy 6 by 1066 to 1041 with textures (9,848 votes for 21 tools) and 999 to 988 on geometry (3,434 votes). Top3D gives no margins, so the pick stays. In Rapidata's image-to-3D test with 522,918 votes, TRELLIS.2 had 992, Rodin 2.5 High 944 and TRELLIS 669. It did not test Meshy 6. No test scored text-to-3D apart. | vi3w.in/guides/top-3d-ai-tools-leaderboard, top3d.ai/leaderboard/seasons/sep-26, huggingface.co/datasets/Rapidata/image-to-3d-single-object-human-feedback-benchmark |
| Picture upscale | Blind votes: SeedVR 1224, Recraft Crisp 1186. In another test, Recraft kept a face and SeedVR invented skin detail. | lumenfall.ai/arena/image-upscaling, cellcog.ai/blog/ai-image-upscalers-tested |
| Dialogue | Three blind raters, 48 scripts: Gemini 2.5 Pro TTS 4.12, Eleven v3 3.90. For two male voices, speaker separation was 2.77 against 4.33. | hume.ai/blog/evaluating-multi-speaker-tts |
| Video lip sync | 102 videos, automated. The speaker's original mouth left in place, lower is better: Sync v3 0.265, Kling 0.266, HeyGen Precision 0.396. A listener's mouth made to talk, lower is better: HeyGen Precision 0.037, Sync v3 0.130, Kling 0.199. HeyGen Precision also beat Sync v3 on the other three listener measures, by small margins. Contested: no overall winner, and nobody judged the results by eye. | thefamiliarlab.com/benchmark/visual |

## Weak: a vendor's own test, one listener or a few samples

| Job | Evidence | Source |
| --- | --- | --- |
| Sound effect | One listener, 8 cues: Stable Audio Open 75%, MMAudio V2 74%, ElevenLabs v2 64% | northnoir.com/blog/sound-effects-models-ranked |
| Sound for a video | One listener, 8 clips: Kling 64%, PixVerse 63%, MMAudio V2 30% | northnoir.com/blog/video-to-sfx-models-ranked |
| Background removal | Bria's own test, 234 images: RMBG 2.0 beat Ideogram and BiRefNet. A four-image test put Ideogram first by 4 of 80 points. | bria.ai/blog/best-ai-background-remover, sceneos.io/kb/remove-background-battle |
| Erase with a mask | Ideogram's own test on the public RemovalBench pictures, same masks for each model. FID, lower is better: Ideogram 27.77, Nano Banana 2 31.93, FLUX Erase 38.06. Contested: in Black Forest Labs' own test of 198 images, FLUX Erase tied Nano Banana 2. That test left out Ideogram. | ideogram.ai/blog/best-ai-object-remover-tools, bfl.ai/blog/flux-erase-remove-anything-leave-no-trace |
| Inpaint | Three pictures: Qwen followed the wording and FLUX Fill did not | pickframe.app/guides/inpaint-with-ai |
| Extend the canvas | Three pictures: FLUX.2 Pro kept the original sharper than Bria Expand | pickframe.app/guides/extend-image-with-ai |
| Vectorize | Recraft was the only served model with a published score | samsa.ai/benchmarks/vectorization |

## No direct ranking

- Two frames: Kling O3 Pro is the best-ranked image-to-video model that takes an end frame. No test of the served models with two frames was found.
- Reference images: Vidu Q4, from its image-to-video rank. No test of the served models with reference images was found.
- Lengthen a video: PixVerse V6, from its text-to-video rank. Veo 3.1's extend is reported to take only clips that Veo made. A one-clip test without scores also suggests starting with PixVerse V6 (video-extend.com/blog/ai-video-extension-models-compared).
- Photo lip sync and video upscale: omp's default. The tests found were too small or did not compare the served models.
- Noise removal: tests disagree between ElevenLabs and DeepFilterNet3, so omp's default stays.
- Audio edit and extend: Stable Audio 3 Medium, from its instrumental music rank. It has 989, and the Small model that omp uses by default has 939. No listening test of remixing, replacing or lengthening a recording was found.
- Frame interpolation: omp's default, RIFE. In one tester's eye test, 8 checks on 7 clips, RIFE 4.25 had 24 of 40 points and FILM 18 (cosmo-edge.com/rtx-frame-generation-vs-rife-vs-film). The pass does not say which RIFE it serves.
- Voice conversion, retexturing, rigging and motion: no ranking found.
