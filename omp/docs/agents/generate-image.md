# `generate_image`

A new mode is an `ImageMode` entry (label, schema, card facts, card warnings,
`run`), not a branch in `generate-image.ts`. Each entry owns its argument
rules, credential, client, details, and error wording, and neither entry
imports the other. `generate-image.md` is the one model-facing description,
rendered with the Default image generation mode.

- **Per-call mode.** One `generate_image` carries both entries' arguments plus
  `mode` (`openai` or `codex`). A call without `mode` uses the Default image
  generation mode (`../../../docs/adr/20261117-agent-chosen-image-generation-mode.md`).
  omp 19.4.0 strips the placeholder values `null`, `""`, and `"null"` from
  `mode` before the plugin sees them, so those calls also use the default.
  omp validates the `mode` enum before `execute`. If a call supplies
  both a non-placeholder mode outside the enum and an unknown key, the host
  rejects the mode before the plugin can list accepted arguments. Once the
  host accepts a call, `execute` rejects unknown keys, checks the mode,
  rejects arguments that mode does not take, and checks the mode's own
  schema. Reference image limits are 5 in Codex mode and 16 in OpenAI mode.
  The mode gets the arguments without `mode`. No call falls back to the
  other mode or retries a request
  (`../../../docs/adr/0003-explicit-image-generation-modes.md`).
- **Mode setting.** The async initializer reads `defaultImageGenerationMode`
  with `getPluginSettings("omp-tools", process.cwd())`. Project overrides
  beat global values. The old `imageGenerationMode` key blocks every call
  with the migration fix unless the new key is present. With neither key or
  with the new key set to `null`, the default is `openai`. An invalid new
  value, `""` included, blocks every call with the fix, even a call that names
  a `mode`. The error points to the project's `.omp/plugin-overrides.json`
  as well as the global command. Saved cards still render without a valid
  default. OMP runs the initializer once per process, so `session_switch`
  (`/new`, `/resume`, `/fork`) reads the setting again from `ctx.cwd` and
  registers the tool anew. The host refreshes a re-registered name, and a
  running call keeps the definition and mode it started with.
- **Precedence.** omp 19.9.0 removed its own `generate_image` tool, so the
  name is free. Its replacement is the `media` namespace in eval, which can
  generate with another model on another bill. omp has no order between the
  two. The user keeps `media` on for video, speech, music and 3D, and the
  shipped [media-models skill](../../skills/media-models/SKILL.md) tells agents
  to make pictures with `generate_image`. A skill is an instruction, so the
  README names `media.enabled: false` as the way to rule out `media` pictures.
  `/update-media` (`.omp/skills/update-media/`) refreshes the skill's picks.
  With `media` off, an `@media` mention turns it on for one session. The old `generate_image.enabled` key does nothing.
- **Schema.** Keep the schema open: OMP's validator deletes unknown keys from
  closed schemas (`pi-ai` `coerceArgsFromIssues`). The shared schema joins an
  argument both modes take with `.or()`, so it accepts what either mode
  accepts, and labels mode-only arguments `OpenAI mode only.` or
  `Codex mode only.`.
- **Cards and approval.** Since omp 19.2, `renderCall` and `renderResult`
  return pi-tui nodes, which omp shows under its generic card head (the tool
  and its arguments). The card body starts with a muted facts line
  (`omp-tools.image.facts`) whose first fact is the mode label: the call's
  mode for the call card and error cards (omp 19.4.0 stores a thrown error
  with `details: {}`), `details.mode` for results and previews, and Codex
  mode for results saved before modes (no `mode`). With invalid settings, a
  call that omits `mode` has no mode label on its call or error card because
  there is no valid default.
  For direct calls, omp 19.4.0 shows the arguments in the approval
  prompt only through the tool's own `formatApprovalDetails`, which the
  extension `ToolDefinition` type omits; the plugin attaches it like
  `mergeCallAndResult`. It shows `Mode: <label>` (with `the Default image
  generation mode` when `mode` is omitted) and the host's
  `formatApprovalArguments` output.
  Since OMP 19.1, a session with `tools.commands` on (the default) runs
  `generate_image` as a tool command inside a `bash` call. The command passes
  the tool's own approval, so it shows the same `Mode: <label>` line as a
  direct call. OMP moves the `bash` call to the background while the
  approval waits, and a denial arrives in the job's result. OMP keeps the
  argument key order and truncates the formatted arguments at 2,000
  characters. The tool description and prompting skill tell the agent to put
  `mode` first so a long `prompt` cannot hide it.
  After the mode, the facts line holds the reference count, mode settings
  such as `transparent`, and each image's size and quality (or the image
  count). Below it are the saved path links, any Codex near-limit warning,
  and the folded long prompt. A stream shows the latest preview as in
  progress. An error shows its message in the error color.
- **Results.** Raster images go in `content` only, never `details.images`
  (the TUI would show them twice). SVG returns a saved path and an instruction
  to read it, without image content. `details.outputs` lists each path, MIME
  type, size, and quality. Policy `lossless-webp` re-encodes (Bun's encoder
  drops the color under alpha 0 and keeps visible pixels and alpha);
  `as-returned` keeps the provider's bytes, GIF and SVG included. GIF content
  stays `image/gif`. Streamed previews go through `onUpdate` with
  `details.stage: "preview"` and are never saved.
- **Artifacts.** `image-artifacts.ts` encodes every output before writing any.
  On a write failure or cancellation it lets all writes settle, then removes
  the files.
- **References.** `reference-images.ts` reads absolute paths or the active
  branch (`getBranch()`, including images that eval results hold). Codex mode keeps
  JPEG and WebP and sends the rest as lossless WebP. OpenAI mode keeps PNG,
  JPEG, and WebP and sends the rest as PNG. `image-codecs.ts` sniffs formats
  and encodes WebP.
  Lossless WebP was about 25% smaller than PNG at the same image-token cost.

## Codex mode

`codex-images.ts` posts to `chatgpt.com/backend-api/codex/images/generations`
(no references) or `/edits` with Codex's exact body and headers and the
`openai-codex` credential. It derives the account id and residency from the
token's JWT claims.

- Keep the request guards: the 64 MB body cap (larger bodies get false
  `moderation_blocked` or silently dropped references), the 0-image-token
  dropped-references check on edits, and the 5-minute timeout combined with
  the tool signal.
- The endpoint returns PNG with a signed C2PA manifest whatever
  `output_format` says (checked 2026-10-08), and the local re-encode drops the
  manifest. Only the hosted `/codex/responses` image tool returns WebP, but it
  puts a chat model in the loop and drew on the weekly `premium` limit instead
  of the daily `imagegen_premium` one.
- `details` keeps `x-codex-imagegen-request-id`, `generation_id`, and
  `usage.output_tokens`; errors append the request id.
- Success text warns at 80% of a limit window. The endpoint reports its image
  window as `x-codex-primary-*` under
  `x-codex-active-limit: imagegen_premium`, so limit-named headers come first
  and `x-codex-*` is the fallback. Zero-minute windows are skipped.

## OpenAI mode

- The `openai` key from `getApiKeyForProvider` goes only to
  `https://api.openai.com/v1`. A different `getProviderBaseUrl("openai")`, or
  `OPENAI_BASE_URL` when OMP reports none, fails the call.
  `OpenAI-Organization` and `OpenAI-Project` come from
  `getProviderHeaders("openai")`, else `OPENAI_ORG_ID` and
  `OPENAI_PROJECT_ID`.
- It always sends `gpt-image-2.6-sunburst`. Size checks keep only `auto` or
  multiples of 16 with aspect ratio 1:3 to 3:1. The undocumented 2.6 edge and
  pixel limits are left to the API.
- Registration reads `svgAuthorModel` at session start and on session switch;
  absent or empty means `gpt-6.1-sol`. SVG requests always send
  `svg: { model }`, and a call's `svg` settings override it.
- `sunburst-images.ts` sends one JSON request to `/v1/images/generations` or
  `/v1/images/edits` without retries. It decodes JSON or SSE
  (`*.partial_image`, `*.completed`, `error`). A stream needs `n`
  completions. The client keeps `x-request-id`, and the five-minute
  timeout covers the stream.
- Mask and markup bytes go out unchanged. Local files and data URLs are
  checked first (`image-checks.ts`: alpha from the file header, transparency
  from decoded pixels, sizes from `Bun.Image` metadata with EXIF
  orientation). No Codex guard applies.
- `details.requested` holds the sent settings, never the identifiers.
  `details.reported` holds what the API reported, and `details.svgUsage` the
  SVG author's `svg_usage`.

## Prompting skill

Use the [generate-image skill](../../skills/generate-image/SKILL.md) for the
pre-call checklist. It covers both modes: purpose and concrete subjects,
counts and placement, exact final strings, data and logos, reference roles,
scoped edits and what to keep, transparency, and output review. Keep the
checklist generic, with no examples. Its sources are in
[image research](../research/), including the prompting criteria and format,
the current GPT Image 2.6 reference, and the earlier GPT Image 2.5 checks.
