Compose these exact elements into one new photorealistic scene, keeping each element recognisable: {{PROMPT}}

---
Prompt: scene.v2 (PIN-296), the form Muse Image 2 takes. Its endpoint
(`POST /v1/images/edits`) wants one `prompt` string and an ordered list
of images, where scene.v1 alternated text and image parts. The wording
is scene.v1's; only the way a text is tied to its picture changed.

The builder (`buildSceneEditBody` in `src/gateway/ports.ts`) writes one
line per picture, in the order the pictures are sent, then the line
above the rule LAST with the user's prompt in the {{PROMPT}} slot:

    @Image1 - Element 1 (from X): label — description
    @Image2 - Element 2 (from Y): label
    Compose these exact elements into one new photorealistic scene, ...

`@ImageN` is how the model is told which picture is meant (counted from
1, case-sensitive). Every mention counts toward its limit of 10 images,
so each picture is named exactly once, and the `@` of any `@Image1` a
person typed into an idea, a pin name or a display name is dropped.

Remix (PIN-79, docs/11 section 5.7): the parent scene is `@Image1`,
with the text "Base scene: keep this exact scene recognisable and
compose the new elements into it."; the NEW elements follow from
`@Image2`. The API keeps no history between requests.

The request carries only `model`, `prompt`, `images` and `size` (from
Policy). The endpoint has no `store` field. The image comes back as
base64 in `data[0].b64_json`; HTTP 400 `content_policy_violation` is the
typed `refused` outcome. Evidence: `eval/studio-findings.md`, PIN-296.
