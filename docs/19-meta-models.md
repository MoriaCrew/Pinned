# 19. Meta models in Pinneds

Pinneds uses five Meta models. Four run inside the app, behind six capability ports in
`src/gateway/`; the fifth ran at build time to translate the UI. Per model: what goes in,
what comes out, which Policy keys govern it, what happens when it fails, and what we
measured. Spec: `docs/11-studio.md` §3 and §5.2; decisions:
`docs/adr/003-studio-architecture.md`; cost accounting: `docs/16-ai-usage.md`.
Visitors get the plain-language version in the app at `/models`: the cat
showcase set step by step, then what each model sees and never sees. Its claims follow
this page: change both together.

| Model | Runtime ID (env) | Port or entry point | Prompt | Billing unit (estimate) |
| --- | --- | --- | --- | --- |
| Muse Spark | `muse-spark-1.3` (`META_MODEL_SPARK`) | `ElementNamer`, `TapNamer`, `ChipSuggester` | `elements.v1`, `tap-name.v1`, `chips.v2` | $1.25 in / $4.25 out per 1M tokens |
| SAM 3.1 | `sam-3.1` (`META_MODEL_SAM`) | `Segmenter` | none: the concept is the prompt | $2.50 per 1,000 images |
| Muse Image 2 | `muse-image-2.0` (`META_MODEL_IMAGE`) | `SceneComposer` | `scene.v2` | flat $0.01 per returned image |
| Muse Voice Transcribe | `muse-voice-transcribe-1.0` (`META_MODEL_VOICE`) | `SpeechTranscriber` | none: speech to text | $3 per 1,000 audio-minutes |
| Muse Spark Open (Baseten) | `meta-models/muse-spark-open-1026` (`I18N_MODEL`) | `scripts/i18n-translate.mjs`, build time only | `translate-ui.v1`, `review-ui.v1` | tokens, capped by `--max-usd` |

Runtime IDs come from `src/config.ts` (`DEFAULT_META_MODELS`, overridable by env);
`Policy.models` only labels the AI call log. Prices live in `src/gateway/costs.ts` (Meta
list prices, Oct 30; Muse Image 2 checked Dec 25). Every dollar figure here is an estimate; the provider dashboard is
authoritative.

## The shared path for every runtime call

```mermaid
flowchart LR
  code["Product code"] --> ports["Decorated ports<br/>(src/server/ai-ports.ts)"]
  ports --> t["Timeout"]
  t --> r["Retry once on 429 or 5xx"]
  r --> b["Reserve budget, fail closed"]
  b --> c["Call"]
  c --> l["Log estimated cost"]
  l --> o["Outcome: ready, failed or refused"]
  c --> meta["Meta adapter<br/>(meta-gateway.ts)"]
  c --> mock["Mock adapter<br/>(AI_MOCK=1)"]
  c --> fix["Fixture adapter<br/>(contract tests)"]
  meta --> api["Meta Model API"]
```

_Six ports (`ElementNamer`, `Segmenter`, `SceneComposer`, `ChipSuggester`, `TapNamer`, `SpeechTranscriber`) share one chain; each call goes to one of three adapters._

- **Adapters.** `getCapabilityPorts` (`src/gateway/index.ts`) returns the mock adapters
  under `AI_MOCK=1`, the default, and the Meta adapters otherwise (plain `fetch` to
  `META_API_BASE_URL`, no provider SDK). `fixture-ports.ts` replays the PIN-50 spike
  (`eval/fixtures/studio/fixtures.json`) for contract tests.
- **Decorators.** Product code only gets the decorated ports. `decoratePorts`
  (`src/gateway/decorators.ts`) reads Policy `timeoutsMs`, `retries`, `retryBackoffMs`,
  `dailyBudgetUsd`, `dailyCallLimit` and the per-port caps below (`src/gateway/budget.ts`).
  Each row in the AI call log carries units, `promptVersion` and estimated cost.
- **Refusals.** `classifyPortError` maps refusal and content-policy codes to `refused`.
  Callers turn `failed` and `refused` into a friendly line or a fallback, never a 500.
- **Images out** leave as inline `data:` URLs built from the stripped working copy or a
  stored cut-out: never a signed URL, never the original upload (`docs/06-photo-intake.md`).
- **Prompt versions** come from `Policy.promptVersions` and are stored with what they
  made: `DecomposeJob` (elements), `Scene` and `SceneJob` (scene), the chips cache entry,
  and every `AiCallLog` row (`src/domain/board.ts`, `src/domain/chips.ts`).

## Muse Spark (`muse-spark-1.3`)

Three calls, all `POST /chat/completions` with a system prompt filled from Policy and a
JSON-only reply.

**Name the things in a photo (`ElementNamer`).** Prompt `prompts/elements.v1.md`
(`elementsSystemPrompt`, `normalizeElements`), called by `src/server/decompose-job.ts`.

- Policy: `elementsPerPhoto` (1–6), `conceptMaxWords` (3), `elementLabelMaxChars` (60),
  `maxTokens.sparkElements` (4,000), `timeoutsMs.spark` (30 s),
  `photosPerParticipantPerDay` (20), `faces` (`note`).
- Sent: the stripped, resized working copy (WebP data URL). Back: per thing a label, a
  SAM concept, a one-clause description and `faceFlag`; a flagged face shows the consent
  note and never blocks.
- Failure: the photo job ends `failed` or `refused` with a friendly line; a budget denial
  shows the budget line.
- Evidence (`eval/studio-findings.md` T3, 14 synthetic photos): 40 of 43 named things
  became usable pins (93%); 13 of 14 photos gave at least two; `faceFlag` was set on
  exactly the two photos with people.

**Name a tapped cut-out (`TapNamer`).** Prompt `prompts/tap-name.v1.md`.

- Policy: `conceptMaxWords`, `elementLabelMaxChars`, `maxTokens.sparkTapName` (1,200),
  `timeoutsMs.spark`, `tapNamesPerParticipantPerDay` (100).
- Sent: only the tapped cut-out flattened on white (JPEG data URL), not the photo.
- Failure: any non-ready outcome keeps the generic label ("My find") with
  `faceFlag: false`; naming never fails the tap. Live cost about $0.003 (PR #100).

**Suggest scene ideas (`ChipSuggester`).** Prompt `prompts/chips.v2.md`, service
`src/server/scene-chips.ts`. Since PIN-214 the chips follow the viewer's UI language:
the route passes `getLocale()` down, and the prompt names the language
(`LOCALE_ENGLISH_NAMES` in `src/i18n/locales.ts`) and keeps pin labels as given.
`chips.v1` (English only) is kept for history.

- Policy: `chipsMax` (4), `chipsCacheTtlHours` (24), `maxTokens.sparkChips` (1,200),
  `timeoutsMs.spark`, `sceneChipsCount` (4, how many fixed chips show; their text is
  the `make.chip.*` catalog keys).
- Sent: the picked pins' labels as JSON text and the UI language code. No images, no
  display names.
- Failure: the fixed chips show at once in the viewer's language and stay if generation
  fails, is refused or is over budget. Results are cached per prompt version, language
  and label set. The mock answers with the fixed chips in the request's language; the
  fixture builds English chips from the labels (`templateChips`).

## SAM 3.1 (`sam-3.1`, `Segmenter`)

- Prompt: none. A concept call sends the Spark concept; a tap sends a point prompt built
  with `buildObjectPrompt` from `@meta-sam/parser` (`buildSegmentPromptText`).
- Policy: `samConcurrency` (4 at once), `timeoutsMs.sam` (20 s), `usableMaskFrameFraction`
  (0.5%–60% of the frame), `samMinConfidence` (0), `segmentsPerPhoto` (18),
  `segmentsPerParticipantPerDay` (150). It reserves budget per attempt, so failing taps
  cannot drain the pool (PIN-92).
- Sent: `POST /responses` with the model, mask metadata (`mask_encoding`,
  `include_confidence`) and one user message: the prompt text and the working copy.
- Selection: `selectUsableSegment` (`src/server/decompose-job.ts`) keeps masks inside the
  usable window and above the confidence floor, then takes the most confident, with mask
  size as tiebreak (PIN-188). The cut-out PNG and a white-flattened JPEG go to `elements/`.
- No match: empty output means no pin for that concept, not an error. The mock returns a
  synthetic mask; the fixture replays the recorded box with a placeholder mask.
- Evidence: one concept call bills one image (`usage.images_processed=1`, T5); photo to
  pins took 10.6 s mean, 17.2 s max locally (T4) and 13.2 s mean on hosted dev (PIN-67);
  about $0.02 a photo with Spark naming (T5).

## Muse Image 2 (`muse-image-2.0`, `SceneComposer`)

Since Dec 25 2026 (PIN-296); before that, `muse-image-1.0` with `scene.v1` on `/responses`.

- Prompt: `prompts/scene.v2.md`, built by `buildSceneEditBody` (`sceneElementLabel`,
  `scenePromptText`, `PARENT_SCENE_LABEL`); job in `src/server/scene-job.ts`.
- Policy: `pinsPerScene` (1–4), `sceneInputMode` (`flattened`), `sceneSize`
  (`1280x1920`), `timeoutsMs.scene` (120 s), `scenePromptMaxChars`
  (500), `flattenedMaxPx` (1,024), `scenesPerParticipantPerDay` (10),
  `scenesPerBoardPerDay` (40), and `credits.*` when credits are on.
- Sent: `POST /images/edits` with only `model`, `prompt`, `images` and `size`. The
  flattened cut-outs go in `images` as inline data; the prompt has one line per picture,
  "@ImageN - Element N (from <display name>): label" (plus the description when it differs
  from the label), and the idea last. Owners' display names reach Muse Image only as these
  credit labels. An `@Image1` someone typed themselves loses its `@`.
- Storage: **the endpoint has no `store` option**, so unlike Muse Image 1 we cannot ask
  Meta not to store a scene request. What Meta keeps follows its terms, which name no
  period. `/privacy` says this; change both together. Zero data retention exists only for
  teams Meta has approved for it; we do not claim it.
- Not sent: `safety_identifier` (Meta recommends a hashed user id; we would rather not
  send an id at all). Meta answers 400 if it ever makes one mandatory for the team.
- Remix: the parent scene goes first with the base-scene line, then the new pins. The API
  keeps no history between requests.
- Refusal: HTTP 400 `content_policy_violation` (or a 200 with no image) is `refused`: a
  friendly line, priced $0. Over budget, AI off or no creations left: a free collage of the cut-outs made
  with sharp (`kind: "collage"` plus a `collageReason`), never debited. Under `AI_MOCK=1`
  every scene is a collage; the fixture adapter replays recorded scenes, refusals included.
- Evidence for Muse Image 2 (`eval/studio-findings.md`, PIN-296): the same 12 scenes from
  the same cut-outs on the dev site, 27 of 27 picked things recognisable, none refused, 9.7 s
  mean against 14.8 s for Muse Image 1. That was at 1024x1536; six scenes at today's
  1280x1920 took 12.8 s mean, with 13 of 14 things recognisable.
- Evidence for Muse Image 1 (`eval/studio-findings.md`): fidelity 4.86/5 over 14 composed things, judged
  by Spark as a proxy (T1); flattened inputs 5.00 against 4.89 for transparent and
  whole-photo (T2); 14.4 s mean, 27.2 s max over 25 scenes (T4); 0 of 10 harmless prompts
  refused, 3 of them with synthetic people (T6); a live remix in 27.9 s (PIN-79).
- Showcase photos: Muse Image 1 made the source photos of the try-on and cat landing
  sets, text to image through `POST /images/generations`, run by the operator outside the
  app (`docs/17-showcase-sets.md` §2). Their cut-outs and scenes came from this app's
  pipeline: 8 of 8 scenes ready, 15.9 s mean (`eval/showcase/README.md`).

## Muse Voice Transcribe (`muse-voice-transcribe-1.0`, `SpeechTranscriber`)

- Prompt: none. Service `src/server/dictation.ts`, route
  `src/app/api/boards/[slug]/transcribe/route.ts`.
- Policy: `dictationMaxSeconds` (30), `dictationMaxBytes` (1 MiB),
  `dictationsPerParticipantPerDay` (50), `timeoutsMs.voice` (60 s), `scenePromptMaxChars`
  (caps the transcript).
- Sent: `POST /asr/transcribe`, multipart: a JSON part (`mode: PUSH_TO_TALK`, model,
  `audioEncoding: WAV`) and the clip (mono 16-bit PCM WAV, encoded in the browser). The
  server checks the WAV header against the caps first. The audio stays in memory for the
  call and is never stored.
- Failure: silence or a refusal is a friendly "Nothing was heard" (400); budget denials
  answer 429; provider failures a friendly 503. The mock returns a fixed transcript.
- Evidence: billed per whole audio-second; about $0.00015 for a 2.5 s clip (PR #106).

## Muse Spark Open on Baseten (build time only)

- Entry: `npm run i18n:translate` (`scripts/i18n-translate.mjs`), run by hand by the
  operator with `BASETEN_API_KEY`. Never called by the running app, never in CI.
- Prompts: `prompts/translate-ui.v1.md` translates batches of
  `src/i18n/messages/en.json` with the glossary (`src/i18n/glossary.json`) and register
  rules; a second Spark Open pass with `prompts/review-ui.v1.md` fixes register, terms and
  placeholders. Each `<locale>.lock.json` hashes the English text with the prompt version,
  so only new or changed strings are sent.
- Sent: UI strings only, no user data. `--max-usd` (default 5) stops before a call could
  pass it.
- Evidence: six languages, first pass $0.98 in all, about $0.16 each (`docs/18-i18n.md`).
  No native-speaker review yet.

## What leaves the server

| Call | Sent to Meta | Never sent |
| --- | --- | --- |
| Name things | stripped working copy | the original upload, EXIF |
| Tap name | one flattened cut-out | the rest of the photo |
| Chips | pin labels, the UI language code | images, display names |
| SAM cut | working copy + concept or point | the original upload, EXIF |
| Compose | flattened cut-outs (plus the parent scene for a remix), labels with owners' display names, the idea | original photos, board links |
| Dictation | the WAV clip, held in memory only | anything stored afterwards |

Every runtime call runs in Standard mode: not used for training, which is not the same as
not stored (`docs/11` §4). No call sends `store: false` today: Muse Image 2 has no such option,
and SAM cuts could through `Policy.samStore` (unset), once a live probe shows SAM accepts it
(`docs/16`). We make no "zero data retention" claim.

## Not made with Meta models

The classic landing set (`public/landing/sets/classic/`), the `/new` look-picker samples
(`public/start/`), the board theme art (`public/themes/`) and the eval fixture photos
(`eval/fixtures/studio/`) are Higgsfield images; SAM 3.1 cut out the classic and sample
stickers in the PIN-50 spike (`public/landing/README.md`, `public/start/README.md`).
