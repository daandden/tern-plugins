# Lossless images

`extensions/lossless-images.ts` keeps the images that agents see lossless. `rules/omp-tools-images.md` tells agents how to view an image from eval, and in which format to save it ([Saved images](#saved-images)). omp 19.9.0 passes most eval output and every `tab.screenshot()` through `resizeImage`. For an image over about 125 KB, or one it resizes, that function compares PNG with lossy JPEG and WebP and keeps the smallest. It never tries lossless WebP. `images.noAutoResize` does not reach either path.

## Image routes

| Route | What omp-tools does |
| --- | --- |
| Tool result | `tool_result` re-encodes a PNG as lossless WebP when that is smaller. |
| Tool called from an eval cell (`tool.read`, MCP tools) | The nested `tool_result` has a `parentToolCallId`. The hook marks its images `detail: "original"`, and eval passes those on unchanged. |
| `tab.screenshot()` | The hook rebuilds the image from the full-size PNG that omp saved, at the size omp showed. |
| Image printed by the cell (Pillow, figure, image object) | No plugin event carries the original. The rule sends agents to `tool.read` instead. |

`detail: "original"` also skips eval's resize. So an image with a side under 200 px stays unmarked, because providers reject tiny images and eval enlarges them. An image over 1568 px stays unmarked unless `images.noAutoResize` is on. A model that cannot decode WebP still gets another format, because omp converts WebP at the provider boundary.

## Saved images

The rule gives renders and contact sheets a lossy format, because Claude and Codex read those versions as well as lossless. [ADR 20270102-image-format-follows-the-kind-of-image](../../../docs/adr/20270102-image-format-follows-the-kind-of-image.md) holds the formats, and the [research note](../research/image-formats-for-agents.md) the test. Run that test again before you change a format.

The hook passes lossy WebP through, so it does not undo the rule. It stays lossless itself, because it cannot tell a render from a screenshot.

## Screenshots

omp saves the full-size PNG only when `browser.screenshotDir` is set. If you have not set it, `session_start` overrides it for the process with `$TMPDIR/omp-tools/screenshots`. Subagents read the main session's settings, so the override reaches them. The override also adds the saved path to each screenshot line and makes `tab.screenshot()` return that path.

The hook reads the paths from the `Screenshot WxH, full size saved to <path>.` lines. Web pages and MCP tools can return the same text, so the hook opens a path only for an `eval` or `wait` result whose image has `detail: "original"`, and only when it is a regular file. It accepts any folder, because `tab.screenshot({ path })` saves where the agent chooses. File names have only millisecond precision, so two captures can share one. The hook encodes the saved PNG as omp does, at quality 70, and uses the file only when the bytes equal the lossy image. A screenshot that omp encoded below quality 70 to fit 500 KB therefore stays lossy. So does one captured with `format: "webp"` or `"jpeg"`, because its saved file is lossy too.

`test/lossless-images.test.ts` runs omp's own `emitScreenshot`, so an SDK update that changes the line or the encoding fails the test.

## Imports

`modes/settings`, `tools/browser/settings`, and `config/settings` are package exports of `@oh-my-pi/pi-coding-agent`. The compiled omp 19.9.0 registry serves them.
