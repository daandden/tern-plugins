---
description: Keep images lossless when you capture or view them
alwaysApply: true
---

# Keep images lossless

- View an image from an eval cell with `tool.read({ path })`. omp can re-encode a printed Pillow image, figure, or image object as lossy.
- Save an in-memory image as lossless WebP, then read it: `img.save(path, lossless=True)` in Pillow, `new Bun.Image(bytes).webp({ lossless: true })` in Bun.
- Call `tab.screenshot()` without `format` or `quality`. Its `webp` and `jpeg` formats are both lossy.
