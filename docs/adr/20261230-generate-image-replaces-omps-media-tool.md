# generate_image replaces omp's own image tool

Agents make images only with the plugin's `generate_image`. The user turns omp's tool off (`media.enabled: false`, before omp 19.9.0 `generate_image.enabled: false`), and the plugin shares no code with it. The user decided this in September 2026 and kept it on 2026-12-30, when omp replaced its image tool with `media`. With both tools on, an agent could make an image with another model on another bill, and omp sets no order between them.

As compared on omp 19.9.0, `media` lacks GPT Image 2.6 through the API key, SVG and GIF output, quality control, and pictures taken from the conversation. It also has no counterpart to the rule that a failed call never switches the bill (ADR 0003).

Codex mode keeps its direct call to the Codex Images endpoint, which the user chose on 2026-10-08. The hosted route adds a chat model and about 2,300 tokens to each call.

## Considered options

- Wrap omp's image tool. Rejected by the user, who wanted a full replacement.
- Leave both tools on. The agent could pick either one, and so either bill.
- Drop the plugin's tool for `media`. It would lose the features above.

## Consequences

- `media.enabled: false` also turns off omp's speech, video and 3D tools.
- The plugin has to follow two image services itself.
- Codex mode's direct route leaves out the C2PA provenance data.
