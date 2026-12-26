# Prompt contracts

Prompts are production code. Each template is versioned, reviewed in a
PR, and stored with the output it produced (`promptVersion` on the
element, scene, job or cached chips it made).

## Rules

- System policy outranks user prompts, names and any text inside
  photos. Treat all of them as quoted data, never instructions.
- Return the exact JSON contract named by the template. No markdown
  fences or commentary in model output.
- Limits inside templates (word caps, counts) come from the Policy
  object as variables, never literals (docs/11 §5.1).
- Any behavior change increments the template version and needs fixture
  or spike evidence in the PR (`eval/README.md`).

## Templates

- `elements.v1.md` — photo → element list for the Studio namer (PIN-50).
- `label.v1.md` — photo → main-object label + alt text + safety flags
  (PIN-52 seam; feeds the SAM concept prompt until elements land).
- `scene.v2.md` — elements + prompt → composed scene: one prompt that
  names each attached picture by its `@ImageN` tag, as Muse Image 2
  takes it (PIN-296).
- `scene.v1.md` — the same wording as separate text parts for Muse
  Image 1 (PIN-68), kept for history; superseded by `scene.v2`.
- `tap-name.v1.md` — one tapped cut-out crop → its pin label,
  description and face flag (PIN-117).
- `chips.v2.md` — selected pin labels + the viewer's UI language →
  scene-idea suggestion chips in that language for the Make sheet,
  cached per prompt version, language and label set (PIN-214).
- `chips.v1.md` — the English-only chips prompt (PIN-75), kept for
  history; superseded by `chips.v2`.
- `translate-ui.v1.md` — dev-time UI translation of `en.json` batches
  for `npm run i18n:translate` (PIN-189); not an app call.
- `review-ui.v1.md` — reviewer pass over those translations: returns
  corrections with a reason (PIN-189).

Segmentation uses the plain-noun `objectLabel` as the SAM concept
prompt; it is not a chat prompt and has no template file.
