# The image format follows the kind of image

Agents saved every image as lossless WebP. Noisy renders took 1.7 MB each that way, and omp drops the oldest images once a request holds 24 MB of them for Codex or 120 MB for Claude. Each drop makes the prompt cache miss. We measured eight kinds of images with Claude Opus 5.6 and GPT-6.3 Astra ([research note](../../omp/docs/research/image-formats-for-agents.md)). The user decided that a kind becomes lossy only where the test shows no loss: on each model alone, no fewer right answers than lossless at full size, over three passes. Among the versions that pass, the smallest wins, except for clean renders. There the smallest had visible damage that no question asked about, so the user chose quality 90.

| Kind of image | Format | Mean size, before and after |
| --- | --- | --- |
| Clean or denoised render | WebP quality 90, full size | 846 KB to 78 KB |
| Noisy render | WebP quality 90, 75% of width and height | 1,715 KB to 143 KB |
| Contact sheet of renders or photos | WebP quality 80, full size | 544 KB to 186 KB |
| UI, terminal or code, diagram, transparency | Lossless WebP, full size | unchanged |
| Photo | Lossless WebP, full size | unchanged |

Only the rule for agents changes. The `tool_result` hook stays lossless, because it sees bytes and cannot tell what kind of image they hold. We recommend keeping omp's `images.evictionStep` at its default of 25.

## Considered options

- Quality 90 for every image. Rejected: for UI, terminal, diagram and transparent images it is larger than lossless, and Codex misread small terminal text that it reads in lossless.
- Quality 60 for clean renders, 39 KB. It passed every question. Rejected by the user after a look at close-ups: the edges of spheres and cubes are ragged, and an agent could take that for a fault in the render. Quality 80 leaves slight roughness.
- One format for all renders. Rejected: at full size, Codex missed a small gap in a thin line of a noisy render at qualities 90, 80 and 60. At 75%, it misread a small code in a clean render.
- A lossy format for photos. Rejected by the rule: each smaller version lost answers on at least one model.
- A larger eviction step. In a replay of 3,826 sessions, 50 resent about 40% fewer tokens than 25 but dropped 14% to 41% more images. The sessions do not show what a dropped image costs.

## Consequences

- An agent has to name the kind of image before it saves one. An image that fits no kind stays lossless.
- Lossy formats apply to copies that an agent looks at. A file that the user asked for stays lossless.
- The result needs omp's `images.noAutoResize: true`. Otherwise omp compresses noisy renders and contact sheets again when an agent opens them.
- A new model or a new omp image path can change the result. Run the test again before you change a format, and look at close-ups of the version it picks. The questions do not cover smooth edges, fine texture or shading.
