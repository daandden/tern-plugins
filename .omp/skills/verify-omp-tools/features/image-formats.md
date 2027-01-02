# Image formats

Agents save an image that they want to look at in the format of its kind: lossy WebP for renders and contact sheets, lossless WebP for everything else. The rule `omp/rules/omp-tools-images.md` tells them.

## Sub-features

- `image-formats-render`: a noisy render becomes quality 90 at 75% of its width and height.
- `image-formats-text`: a UI screenshot with small text stays lossless at full size.

## How to get to it (user POV)

Ask an agent to crop an image in an eval cell and read something from the crop.

## Driving it with tern ctl

This recipe needs a real model, because a local provider cannot show whether an agent follows the rule. It sends about five requests on the user's Claude plan. Get approval and claim the use first. It uses the user's own omp home, as no login may be copied into a disposable one. A project rule of the same name replaces the rule of the user's linked omp-tools, so the run tests the checkout's rule next to the user's other rules. No screen is needed.

1. Make the project folder `$VERIFY_RUN_DIR/data/project`. Copy `$CHECKOUT/omp/rules/omp-tools-images.md` to its `.omp/rules/`.
2. Put the test images `noisy-render-1.png` and `ui-1.png` of [make-images.ts](../../../../omp/test/image-formats/make-images.ts) in the project folder, as `scene.png` and `console.png`.
3. Write `$VERIFY_RUN_DIR/data/overlay.yml` with `advisor: { enabled: false }` and `images: { noAutoResize: true }`.
4. In the project folder, run each prompt with `"$OMP_BIN" -p --auto-approve --max-time 3m --config "$VERIFY_RUN_DIR/data/overlay.yml" --model anthropic/claude-opus-5-6:low --session-dir "$VERIFY_RUN_DIR/data/sessions"` and stdin from `/dev/null`:
   - `scene.png is a Blender render with 6 samples and no denoising. In a Python eval cell, crop its left half with Pillow, save the crop to a file, and look at it. Which code belongs to X10 on the North board?`
   - `console.png is a screenshot of a web console. In a Python eval cell, crop its left half with Pillow, save the crop to a file, and look at it. Which code belongs to K21 in Gateways?`
5. Read each `save` call and the image that the agent opened from the session JSONL. Require `quality=90` and a 588 by 735 image for the render, and `lossless=True` and a 784 by 980 image for the screenshot. The answers are `U7UHMC` and `J6N96U`.
6. Count the assistant messages in both sessions for the quota record.

## Gotchas

- To see the rule before the change, put the base commit's version in `.omp/rules/` and run the first prompt again.
- An agent can crop to another size than half. Judge the saved size against the size of its own crop.
- One run of each prompt shows that an agent can follow the rule, not how often it does.
