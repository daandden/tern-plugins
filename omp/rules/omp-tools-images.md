---
description: Choose the format of an image you save to look at, and view it without a second compression
alwaysApply: true
---

# Save images in a format that models read well

- View an image from an eval cell with `tool.read({ path })`. omp can re-encode a printed Pillow image, figure, or image object as lossy.
- Save an in-memory image that you want to look at as WebP, in the format of its kind, then read it. These formats win over a general rule to save images lossless:
  - Clean or denoised render: quality 60.
  - Noisy render, with few samples and no denoising: 75% of its width and height, quality 90.
  - Contact sheet of renders or photos: quality 80.
  - Everything else, such as a UI, terminal or code screenshot, a diagram, a photo, or an image with transparency: lossless.
- In Pillow, use `img.save(path, quality=60)` or `img.save(path, lossless=True)`. In Bun, use `new Bun.Image(bytes).webp({ quality: 60 })` or `.webp({ lossless: true })`.
- Keep a file lossless and at full size when the user asked for it, when you will show it to someone, or when you will edit it again. Make the smaller copy from it.
- Call `tab.screenshot()` without `format` or `quality`. Its `webp` and `jpeg` formats are both lossy.
