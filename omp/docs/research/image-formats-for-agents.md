# Image formats for agents

Measured on 2027-01-02 for [issue 98](https://github.com/daandden/tern-plugins/issues/98) with the omp 19.9.1 SDK, `anthropic/claude-opus-5-6` and `openai-codex/gpt-6.3-astra`, both at low thinking. [ADR 20270102-image-format-follows-the-kind-of-image](../../../docs/adr/20270102-image-format-follows-the-kind-of-image.md) records the decision.

## Results

- Lossless WebP is smaller than quality 90 for UI, terminal, diagram and transparent images. Lossy formats help only renders, photos and contact sheets.
- Format and quality do not change the image tokens. Width and height do: an image at 75% of each side costs 42% fewer image tokens on Claude and 44% fewer on Codex.
- Claude read every kind except photos without an error at every quality at full size. Codex lost small text and thin edges first.
- At 50% of each side, both models misread small text in most kinds.
- Codex accepted 112 MB of inline images in one request. The 24 MB limit belongs to omp.
- The replay of old sessions gives no reason to change `images.evictionStep` from 25.

## Method

The test has 24 images of 1568 by 980 px, three of each kind. At this size neither omp nor the providers scale an image down. Each image has eight questions: four about small text, two about thin edges, and two about small color differences. The text has font sizes of 16, 12, 10 and 8 px, in renders 1.35 times as much because the letters of Blender's font are smaller. The photos have the text that they have. A script draws all images but the photos, so the right answers are known. It renders the noisy scenes with 6 samples and no denoising, and the clean ones with 192 samples and denoising. Blender's sampling differs a little between GPUs, so your renders can differ by a few bytes.

Seven versions of each image went to each model three times, which makes 1,008 replies. Each request held one image and all its questions. The runner compared the hash of the image in the outgoing request with the file, so omp did not change any of them. We fixed the questions, the answers and the scoring before the first request. The scores below use that scoring.

A version passes when, on each model alone, it has no fewer right answers than `lossless-full` over the three passes. The smallest version that passes wins. We changed this pick for clean renders after a look at the images. If a model failed most questions on `lossless-full`, the kind would stay lossless. That did not happen.

### Requests

The approval was for 1,200 requests. We know of 1,101 that left before the change was committed:

| Use | Requests | How we counted |
| --- | --- | --- |
| Model test, 1,008 replies | 1,087 | The proxy |
| Codex size check | 4 | The proxy |
| Agents with the new and the old rule | 10 | Replies in their sessions. A retry inside omp would not show. |

The model test sent 79 more requests than it has replies. omp sends a Codex request again after a stream error, also when `maxHttpAttempts` is 1. After Claude had all its replies, 261 requests brought the last 230 Codex replies. The proxy does not count by model, so some of the earlier extra requests can be Claude's. We set aside 30 more requests for later checks of the rule.

## Right answers

"Right of 72" is the sum of three passes with 24 questions each. The last column of each model splits it into 36 text, 18 edge and 18 color answers. `q90-75` means quality 90 at 75% of the width and height.

### Noisy renders: `q90-75`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 1715 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 916 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-full | 321 | 72 | 24, 24, 24 | 36, 18, 18 | 70 | 23, 24, 23 | 36, 16, 18 |
| q80-full | 179 | 72 | 24, 24, 24 | 36, 18, 18 | 70 | 24, 23, 23 | 36, 16, 18 |
| q60-full | 109 | 72 | 24, 24, 24 | 36, 18, 18 | 70 | 23, 24, 23 | 36, 16, 18 |
| q90-75 | 143 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-50 | 54 | 68 | 23, 23, 22 | 32, 18, 18 | 57 | 18, 19, 20 | 21, 18, 18 |

### Clean renders: `q60-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 846 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 581 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-full | 78 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q80-full | 52 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q60-full | 39 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-75 | 53 | 72 | 24, 24, 24 | 36, 18, 18 | 71 | 24, 23, 24 | 35, 18, 18 |
| q90-50 | 32 | 72 | 24, 24, 24 | 36, 18, 18 | 63 | 21, 21, 21 | 27, 18, 18 |

The test picks `q60-full`, but the rule uses `q90-full`. Close-ups at 3x zoom show ragged edges on spheres and cubes at quality 60, slight roughness at 80, and smooth edges at 90. All three have every answer right, because no question asks about edges.

### UI screenshots: `lossless-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 51 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| lossless-75 | 98 | 72 | 24, 24, 24 | 36, 18, 18 | 66 | 22, 22, 22 | 30, 18, 18 |
| q90-full | 88 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| q80-full | 67 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| q60-full | 54 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| q90-75 | 61 | 72 | 24, 24, 24 | 36, 18, 18 | 64 | 22, 21, 21 | 28, 18, 18 |
| q90-50 | 32 | 62 | 20, 21, 21 | 29, 18, 15 | 53 | 17, 18, 18 | 17, 18, 18 |

### Terminal and code: `lossless-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 61 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 140 | 72 | 24, 24, 24 | 36, 18, 18 | 66 | 22, 22, 22 | 30, 18, 18 |
| q90-full | 120 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 24, 23, 22 | 33, 18, 18 |
| q80-full | 91 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| q60-full | 72 | 72 | 24, 24, 24 | 36, 18, 18 | 67 | 22, 23, 22 | 31, 18, 18 |
| q90-75 | 82 | 72 | 24, 24, 24 | 36, 18, 18 | 65 | 21, 22, 22 | 29, 18, 18 |
| q90-50 | 41 | 60 | 21, 20, 19 | 30, 12, 18 | 42 | 13, 15, 14 | 11, 13, 18 |

### Diagrams: `lossless-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 38 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 130 | 69 | 23, 23, 23 | 33, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-full | 110 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q80-full | 86 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q60-full | 70 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-75 | 83 | 72 | 24, 24, 24 | 36, 18, 18 | 71 | 24, 24, 23 | 35, 18, 18 |
| q90-50 | 41 | 57 | 19, 19, 19 | 30, 9, 18 | 47 | 16, 16, 15 | 20, 9, 18 |

### Photos: `lossless-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 1548 | 61 | 21, 20, 20 | 31, 17, 13 | 69 | 23, 23, 23 | 33, 18, 18 |
| lossless-75 | 958 | 54 | 18, 17, 19 | 32, 12, 10 | 63 | 20, 22, 21 | 30, 16, 17 |
| q90-full | 239 | 55 | 20, 17, 18 | 29, 12, 14 | 69 | 23, 23, 23 | 33, 18, 18 |
| q80-full | 149 | 62 | 20, 21, 21 | 29, 15, 18 | 66 | 22, 22, 22 | 30, 18, 18 |
| q60-full | 103 | 58 | 20, 19, 19 | 30, 15, 13 | 64 | 21, 22, 21 | 28, 18, 18 |
| q90-75 | 155 | 60 | 21, 20, 19 | 33, 14, 13 | 64 | 22, 21, 21 | 29, 17, 18 |
| q90-50 | 90 | 47 | 16, 14, 17 | 23, 12, 12 | 52 | 15, 19, 18 | 20, 16, 16 |

### Contact sheets: `q80-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 544 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 531 | 72 | 24, 24, 24 | 36, 18, 18 | 68 | 22, 23, 23 | 32, 18, 18 |
| q90-full | 259 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q80-full | 186 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q60-full | 140 | 72 | 24, 24, 24 | 36, 18, 18 | 71 | 24, 24, 23 | 35, 18, 18 |
| q90-75 | 164 | 72 | 24, 24, 24 | 36, 18, 18 | 67 | 22, 23, 22 | 31, 18, 18 |
| q90-50 | 85 | 58 | 20, 20, 18 | 30, 10, 18 | 52 | 17, 16, 19 | 22, 12, 18 |

### Transparency: `lossless-full`

| Version | KB | Claude, right of 72 | by pass | text, edge, color | Codex, right of 72 | by pass | text, edge, color |
| --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 45 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| lossless-75 | 133 | 72 | 24, 24, 24 | 36, 18, 18 | 69 | 23, 23, 23 | 33, 18, 18 |
| q90-full | 106 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q80-full | 91 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q60-full | 81 | 72 | 24, 24, 24 | 36, 18, 18 | 72 | 24, 24, 24 | 36, 18, 18 |
| q90-75 | 85 | 72 | 24, 24, 24 | 36, 18, 18 | 67 | 23, 22, 22 | 31, 18, 18 |
| q90-50 | 45 | 66 | 22, 22, 22 | 30, 18, 18 | 53 | 17, 18, 18 | 17, 18, 18 |

On photos, Claude also missed questions in lossless, and its total at full size moved between 55 and 62 without a trend. Codex misread one shelf label in all three passes at quality 80 and 60.

The scoring counts an answer with a note, such as "red (uncertain)", as wrong. If such notes are ignored, eight Claude answers on photos become right: three at `lossless-75`, one at `q90-75` and four at `q90-50`. The choices stay the same.

## Input tokens

Providers report the input tokens of a whole request. Each image version had the same count in all three passes, and the four formats at full size had the same count. Without the questions, the counts match the formulas that [Claude](https://platform.claude.com/docs/en/build-with-claude/vision) and [OpenAI](https://developers.openai.com/api/docs/guides/images-vision) document:

| Width and height | Claude image tokens | Codex image tokens |
| --- | --- | --- |
| 1568 by 980 | 1,960 | 1,823 |
| 1176 by 735 | 1,134 | 1,022 |
| 784 by 490 | 504 | 480 |

Mean input tokens per request, questions included:

| Model | Version | noisy-render | clean-render | ui | terminal | diagram | photo | contact-sheet | transparent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Claude | all four at full size | 2307 | 2307 | 2306 | 2302 | 2306 | 2372 | 2304 | 2306 |
| Claude | both at 75% | 1481 | 1481 | 1480 | 1476 | 1480 | 1546 | 1478 | 1480 |
| Claude | q90-50 | 851 | 851 | 850 | 846 | 850 | 916 | 848 | 850 |
| Codex | all four at full size | 2063 | 2063 | 2060 | 2060 | 2059 | 2090 | 2062 | 2062 |
| Codex | both at 75% | 1262 | 1262 | 1259 | 1259 | 1258 | 1289 | 1261 | 1261 |
| Codex | q90-50 | 721 | 721 | 718 | 718 | 717 | 748 | 720 | 720 |

## File size

Mean KB per image:

| Version | noisy-render | clean-render | ui | terminal | diagram | photo | contact-sheet | transparent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 1715 | 846 | 51 | 61 | 38 | 1548 | 544 | 45 |
| q95-full | 494 | 118 | 111 | 148 | 141 | 359 | 339 | 125 |
| q90-full | 321 | 78 | 88 | 120 | 110 | 239 | 259 | 106 |
| q80-full | 179 | 52 | 67 | 91 | 86 | 149 | 186 | 91 |
| q70-full | 130 | 42 | 58 | 77 | 75 | 116 | 153 | 84 |
| q60-full | 109 | 39 | 54 | 72 | 70 | 103 | 140 | 81 |
| q40-full | 76 | 32 | 47 | 60 | 59 | 82 | 116 | 76 |
| lossless-75 | 916 | 581 | 98 | 140 | 130 | 958 | 531 | 133 |
| q95-75 | 226 | 78 | 79 | 103 | 106 | 229 | 216 | 99 |
| q90-75 | 143 | 53 | 61 | 82 | 83 | 155 | 164 | 85 |
| q80-75 | 79 | 36 | 45 | 61 | 59 | 100 | 115 | 73 |
| q70-75 | 55 | 30 | 39 | 51 | 51 | 79 | 94 | 68 |
| q60-75 | 45 | 27 | 36 | 47 | 47 | 70 | 85 | 66 |
| q40-75 | 33 | 23 | 30 | 39 | 39 | 56 | 70 | 62 |
| lossless-50 | 362 | 238 | 56 | 72 | 76 | 447 | 217 | 72 |
| q95-50 | 85 | 45 | 42 | 53 | 54 | 122 | 107 | 53 |
| q90-50 | 54 | 32 | 32 | 41 | 41 | 90 | 85 | 45 |
| q80-50 | 31 | 22 | 23 | 29 | 28 | 57 | 57 | 38 |
| q70-50 | 23 | 18 | 19 | 24 | 23 | 45 | 46 | 36 |
| q60-50 | 20 | 17 | 17 | 22 | 22 | 41 | 42 | 34 |
| q40-50 | 16 | 14 | 14 | 17 | 18 | 32 | 34 | 32 |

## Encoding time

Mean ms to encode one image with `Bun.Image` on an M4 Pro. Each image counts with the median of five runs. The machine also ran other work, so small differences mean nothing.

| Version | noisy-render | clean-render | ui | terminal | diagram | photo | contact-sheet | transparent |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| lossless-full | 1210 | 1134 | 63 | 60 | 59 | 1523 | 2104 | 79 |
| lossless-75 | 617 | 673 | 67 | 58 | 363 | 586 | 1000 | 387 |
| q90-full | 250 | 194 | 80 | 84 | 86 | 219 | 378 | 403 |
| q80-full | 197 | 129 | 83 | 81 | 84 | 177 | 274 | 433 |
| q60-full | 176 | 115 | 118 | 77 | 81 | 189 | 688 | 492 |
| q90-75 | 121 | 101 | 70 | 56 | 73 | 140 | 218 | 309 |
| q90-50 | 72 | 52 | 35 | 30 | 39 | 119 | 154 | 81 |

## Documented limits

| Limit | Claude | OpenAI API | Codex |
| --- | --- | --- | --- |
| Images per request | 600, or 100 on models with a 200k context | 1,500 | Not documented |
| Request size | 128 MB | 512 MB | Not documented |
| Width and height | 8,000 px | 65,535 px for GPT-6 Astra | Not documented |
| Scaled down above | 2,576 px or 4,784 tokens, since Claude 4.7 | Not at `original` detail, which omp asks for | Not documented |
| omp's own limit for inline images | 120 MB and 600 images | | 24 MB and 2,000 images |

## What Codex accepts

The requests held noise images, which do not compress, and a UI screenshot as the last image. Right answers about that one show that Codex read the whole request. omp compresses the body with zstd, so fewer bytes go over the network.

| Images | Base64 | Sent | Status | Right answers about the last image |
| --- | --- | --- | --- | --- |
| 4 | 21.1 MB | 15.8 MB | 200 | 7 of 8 |
| 5 | 28.1 MB | 21.1 MB | 200 | 8 of 8 |
| 9 | 56.1 MB | 42.1 MB | 200 | 7 of 8 |
| 17 | 112.2 MB | 84.2 MB | 200 | 8 of 8 |

omp's own catalog calls 24 MB a policy, because Codex documents no limit. A larger limit would help long Codex sessions more than any format. This is a proposal for an issue at `can1357/oh-my-pi`, not filed yet: raise `inline-image-byte-budget` for `openai-codex`, with the table above as evidence. One request per size does not show that large requests stay reliable.

## Eviction step

The replay covers 3,826 sessions with images and 240,939 requests on this machine. It ran every session against both limits. It reproduced all 2,605 images that omp recorded as dropped. A drop adds a cache miss unless the request would miss anyway, for example after a compaction or a model change. Resent tokens are an estimate from the recorded usage, low to high.

| Limit | Step | Sessions that reach it | Drops | Added cache misses | Images dropped | Resent tokens |
| --- | --- | --- | --- | --- | --- | --- |
| Claude | 0 | 12 | 144 | 144 | 397 | 25.1M to 30.8M |
| Claude | 10 | 12 | 57 | 57 | 455 | 9.7M to 13.2M |
| Claude | 25 | 12 | 34 | 34 | 612 | 5.6M to 7.4M |
| Claude | 50 | 12 | 24 | 24 | 861 | 3.4M to 4.5M |
| Claude | 100 | 12 | 22 | 22 | 1,556 | 2.0M to 2.4M |
| Codex | 0 | 79 | 1,343 | 1,318 | 4,583 | 127.6M to 210.2M |
| Codex | 10 | 79 | 922 | 899 | 4,787 | 74.2M to 136.6M |
| Codex | 25 | 79 | 590 | 572 | 5,291 | 41.1M to 84.5M |
| Codex | 50 | 79 | 380 | 361 | 6,054 | 22.1M to 49.6M |
| Codex | 100 | 79 | 241 | 222 | 8,311 | 10.6M to 25.4M |

Smaller images help more than any step. With every image at a quarter of its bytes, no session reaches the Claude limit and 15 reach the Codex limit. Keep 25: a larger step resends fewer tokens but drops more images, and the sessions do not show how often an agent needs a dropped image again. Pool sessions hold 91% of the resent tokens in the Claude row for 25. They ran with a limit of about 5 images then, so that row is the weakest.

## Limits

- The result needs omp's `images.noAutoResize: true`. With `false`, omp 19.9.2 encodes noisy renders and contact sheets a second time when an agent opens them, for example from 146 KB to 82 KB. The test did not measure that version. Clean renders at quality 90 pass unchanged.
- No question covers smooth edges, fine texture, banding or shading, so a full score does not rule out visible damage there.
- The renders are simple scenes. Renders with more texture will save less.
- Each kind has 24 questions, and the three passes repeat them. A rare loss can stay unseen.
- The drawn questions are harder on text and lines than most real images, and easier to find.
- All images have one size. The result for 75% says nothing about renders that are much smaller or larger.
- The photos are three CC0 pictures that we chose for their small text.
- Both models ran at low thinking. Higher thinking may read more.

## Run it again

From `omp/`, with Chrome and Blender installed:

```sh
bun test/image-formats/make-images.ts <images>
bun test/image-formats/versions.ts <images>
bun run live-images <images> <runs>/run-1 [most requests]
bun test/image-formats/report.ts <images> <runs>/run-1
bun test/image-formats/codex-size.ts <images> <runs>/size-1
```

The two live commands spend quota. Get approval first, and write `<runs>/requests.json` with `allowance: "images"`, `model`, `maxRuns`, `earlier: []` and `runs: []`. The request proxy stops at 1,200 requests over all runs in that file, and a run that starts again sends only what has no reply. `test/image-formats.test.ts` rehearses the runner against a local server.

## Photos

All three are CC0 from Wikimedia Commons: [WebDesignBooks](https://commons.wikimedia.org/wiki/File:WebDesignBooks.JPG), [Crackers trader Joe's grocery store](https://commons.wikimedia.org/wiki/File:Crackers_trader_Joe%27s_grocery_store_United_States.jpg), and [Cockpit at the Luftfahrtmuseum](https://commons.wikimedia.org/wiki/File:Cockpit_seen_at_the_Internationales_Luftfahrtmuseum_Manfred_Pflumm,_pic1.JPG). `photos.ts` holds their hashes.
