# Server status (apps/server)

_Living document for the web and desktop agents. Last update: 23 Sept 2026, 23:55 — all planned routes live._

## Running now (dev)

| | |
|---|---|
| URL | `http://localhost:8787` (Vite should proxy `/api` → here; cookies, media and SSE are all same-origin under `/api`) |
| Started with | `npm run dev -w @producer/server` (tsx watch; restarts on server/core source changes) |
| PIDs | npm `50800` → tsx watch `1412` → server `53728` (the server PID changes on every watch restart) |
| Log | `apps/server/.data/logs/dev.log` (JSON lines) |
| Seed user | **demo@producer.studio / demo-password-1** (workspace "Demo's space": 2 processed sample videos, "Sample project", "Studio Dark starter") |
| Data | PGlite at `apps/server/.data/pg`, files at `apps/server/.data/storage` |

Stop it: `taskkill /PID 50800 /T /F`. Re-seed (idempotent; PGlite is single-process, so stop the server first): `npm run seed -w @producer/server`.
Tests: `npm test -w @producer/server` (63 tests). Typecheck: `cd apps/server && npx tsc --noEmit -p .`

## Endpoints

Everything in `packages/core/src/api.ts` is implemented with those shapes. Status: ✅ verified live with curl · 🧪 unit/integration-tested · ⚠️ needs credentials.

| Area | Route | |
|---|---|---|
| Health | `GET /api/health` (adds `storageStatus` ok/error/unknown; never gates the 200; the reason is only in `/api/system` `storage`, for signed-in people) | ✅🧪 |
| System | `GET /api/system` → `SystemInfo` (public) | ✅🧪 |
| Auth | `POST /api/auth/signup`, `/login`, `/logout`, `GET /api/auth/me` | ✅🧪 |
| Workspaces | `GET/POST /api/workspaces`, `GET /:id/members`, `POST /:id/invites` (owner), `GET /:id/invites` + `DELETE /:id/invites/:token` (owner: pending list, withdraw), `PATCH /:id/members/:userId {role}` (owner), `DELETE /:id/members/:userId` (owner removes; anyone leaves; never the last owner, never someone's own personal space; their pending invites are withdrawn), `GET/PUT /:id/brand` | ✅🧪 |
| Invites | `GET /api/invites/:token` → `InviteInfo`, `POST /api/invites/:token/accept`; the web page is `/invite/:token`. Only the invited email can accept, once, within 7 days | ✅🧪 |
| Projects | `GET /api/projects?workspaceId=&trashed=&templates=`, `POST`, `GET/PUT/PATCH/DELETE /:id`, `POST /:id/duplicate` | ✅🧪 |
| Uploads | `POST /api/uploads` → ticket; `PUT /api/uploads/:assetId/data` (local storage; S3 gets a presigned URL); `POST /api/assets/:id/complete` (also re-runs processing for an `error` asset whose file is in storage); `POST /api/assets/:id/abort {reason}` (the browser's PUT failed) | ✅🧪 |
| Assets | `GET /api/assets?workspaceId=&kind=`, `GET/PATCH/DELETE /api/assets/:id` | ✅ |
| Media | `GET/HEAD /api/media/:assetId/:variant` (`source`, `proxy`, `thumb`, `filmstrip`, `audio`); Range/206/416; S3 → 302 signed URL | ✅🧪 |
| Jobs | `GET /api/jobs/:id`, `GET /api/jobs?projectId=|workspaceId=`, `POST /api/jobs/:id/cancel` | ✅🧪 |
| Events | `GET /api/events?workspaceId=` SSE: `job`, `asset`, `project`, `workspace` (rename, delete, `members: true`), plus `: keepalive` every 20 s. Access is re-checked every 20 s and after every `workspace` event (membership, session, device token); the stream closes when it's gone. At most 20 streams per user; a reader 2,000 events behind is dropped | ✅🧪 |
| Transcribe | `POST /api/ai/transcribe` → Job `{assetId, transcript}` (whisper.cpp, word timings) | ✅ |
| Clean up a recording | `POST /api/ai/recording/cut-plan {projectId, itemId, assetId, start, end}` → Job `ai.recording.cut` `{plan: CutPlan}` (editor role; no text AI needed) | ✅🧪 |
| Graphics over footage | `POST /api/ai/recording/graphics-plan {projectId, from, lines: [{start, end, text}], sound?}` → Job `ai.recording.graphics` `{plan: BeatPlan, sounds: GraphicSound[]}` (editor role; lines in timeline seconds; 400 with no words) | 🧪 |
| Polish the voice | `POST /api/assets/:id/voice {}` → Job `media.voice` `SmartJobResult` with `voice: VoiceReport` (the whole file; editor role; 501 when ffmpeg lacks the filters) | ✅🧪 |
| Shorts from a recording | `POST /api/ai/recording/shorts {assetId}` → Job `ai.recording.shorts` `{plan: ShortsPlan}` (editor role; the space's AI picks moments by line; none without it, with a note) | ✅🧪 |
| Cut-out still | `POST /api/assets/:id/cut-out-still {at}` → `{at, width, height, cutout, frame, ms, note?}` at once (one frame cut out by the built-in model; editor role; 501 without the model, 429 when busy, 504 after 60 s) | ✅🧪 |
| A space's recording look | `GET /api/ai/recording/look?workspaceId=` → `{look: string \| null}` (viewer) · `PUT /api/ai/recording/look {workspaceId, look: filterId \| null}` (editor; 400 for a look that doesn't exist) | 🧪 |
| TTS | `POST /api/ai/tts` → Job `{asset, duration}`; `GET /api/ai/voices`; `GET /api/ai/voices/:id/sample` (cached WAV) | ✅ |
| AI writer | `POST /api/ai/write` SSE `delta`/`done`/`error` | ⚠️ 503 without a key (verified) |
| Producer | `POST /api/ai/produce/script` (⚠️ AI key; `assetIds` may be empty when `brief.source = 'idea'`), `POST /api/ai/produce/assemble` (✅ no text AI needed; idea scenes may make images/clips on the space's own key), `GET /api/ai/produce/capabilities?workspaceId=` → `ProduceCapabilities` | 🧪 |
| Assistant | `POST /api/ai/assistant` SSE `text`/`tool`/`done`/`error` | ⚠️ tools 🧪 |
| Export | `POST /api/projects/:id/export` → Job `ExportResult`; `GET /api/exports?projectId=` | ✅🧪 |
| Finish check | `POST /api/exports/:id/check` (editor) → Job `FinishCheckResult` (`export.check`) | ✅🧪 |
| Finish check: the AI's look | `POST /api/exports/:id/look` (editor; 503 without a usable script AI, 400 for a sound file) → Job `LookResult` (`export.look`) | ✅🧪 |
| Rules for the AI ("Memory") | `GET /api/workspaces/:id/rules` (viewer) → `{rules, canAdd}`; `POST` `{text, where?, from?}` (editor); `PATCH /:ruleId {text?, where?, on?}` and `DELETE /:ruleId` (an owner, or whoever saved it); `POST /rules/word {text}` → `{text}` (editor; the writer AI, metered). 409 past 30 rules or 2,000 characters for the rules that are on. Part 4c: `POST /rules/corrections` `{kind:'note', text, where?, occasion?, from?}` or `{kind:'graphic-off', graphics, occasion?, from?}` → `{kept, suggestion?}` (editor); `GET /rules/suggestions` → `{suggestions}` (none for a viewer); `POST /rules/suggestions/dismiss {ids}` (editor); `POST /rules` takes `corrections` (ids put aside) | ✅🧪 |
| Graphics library ("Memory") | `GET /api/workspaces/:id/graphics` (viewer) → `{graphics, canAdd}` (a picture with its `asset` while the file is there, `canRender` when its drawing was kept; never the code); `POST /graphics/keep {projectId?, projectName?, graphics: KeepGraphic[]}` → `{added, used, full}` (editor); `PATCH /:graphicId {name}` and `DELETE /:graphicId` (an owner, or whoever kept it). `POST /api/ai/recording/graphics-picture/render` also takes `savedId` in place of `stillJobId` | ✅🧪 |
| A website as B-roll (part 6c) | `GET /api/website` → `{available, why?}`; `POST /api/website {projectId, url, confirmed: true, width, height, duration ≤ 60, words?, ai?}` (editor; the address checked before queueing) → job `media.website` → `{asset, title, url, holds}` | ✅🧪 |
| Names (step 22) | `GET /api/workspaces/:id/names` (viewer) → `{names, canEdit}`; `POST {right, heardAs?}` (editor) → `{name, added}` (a name with the same letters gets the new heard-as added to it); `PATCH /:nameId {right?, heardAs?}`, `DELETE /:nameId` (any editor). 400 for under 2 letters, over 60 characters, over 12 heard-as or a heard-as that is the name; 409 past 400 names or for a spelling already listed | ✅🧪 |
| Write it for me (step 10b) | `POST /api/record/script {workspaceId, topic (3–400), minutes 0.5–10, note?}` (editor) → job `ai.record.script` → `{script, words, rules?}` | ✅🧪 |
| Publisher link (step 12b) | `GET/PUT/DELETE /api/publisher/spaces/:ws` (`PUT {url, token}`, owner; never answers the token) · `POST /api/publisher/spaces/:ws/check` (owner) → `{link: PublisherLinkView \| null}` | 🧪 |
| Send to Publisher (step 12b) | `POST /api/publisher/exports/:id/send` (editor) → job `publisher.send` → `{exportId, published}` · `GET /api/publisher/exports/:id/file?exp&sig` (no sign-in: the signature) | 🧪 |
| Recipes (step 15) | `GET /api/workspaces/:id/recipes` (viewer) → `{recipes, canEdit}` · `POST` `{name, steps: RecipeSteps}` (editor; 409 past 20) · `PATCH`/`DELETE …/:recipeId` (an owner, or whoever saved it) · `POST …/:recipeId/run {assetIds (1–20)}` (editor) → `{batch, jobIds}`, a job `recipe.run` each → `RecipeResult` · `GET /api/workspaces/:id/recipe-runs` → `{runs}` | ✅🧪 |
| Agents (step 13a) | `POST /api/mcp` (an agent key; MCP) · `GET /api/agents/spaces/:ws` · `POST /api/agents/spaces/:ws/keys {name, access}` → `{key, secret}` · `DELETE …/keys/:id` | 🧪 |
| Signing an AI app in (step 13c) | `GET /.well-known/oauth-protected-resource[/api/mcp]` · `GET /.well-known/oauth-authorization-server` · `POST /api/oauth/{register,token,revoke}` (the app) · `POST /api/agents/connect/{ask,yes} {query,…}` (the person, from `/connect`) | 🧪 |
| Dub captions (step 11c) | `POST /api/captions/dub {workspaceId, projectId?, language, voice (core DUB_VOICES), lines: [{id, text, start, end}] (1–2000)}` (editor) → job `ai.dub` → `{asset, language, lines, sped, over, model}` | 🧪 |
| Translate captions (step 11a) | `POST /api/captions/translate {workspaceId, language, from?, lines: [{id, text}] (1–3000)}` (editor) → job `ai.captions.translate` → `{language, lines: {id: text}, missing, rules?}` | 🧪 |
| Cutaways (step 9a, 9b) | `GET /api/cutaways[?workspaceId]` → `{available, why?, sources?: {stock, library, ai?: {provider, model, pricePerSecond?, maxSeconds}}}`; `POST /api/cutaways {projectId, search, said?, seconds ≤ 12, avoid?, source?: stock\|library\|ai}` (editor) → job `media.cutaway` → `{asset, credit?, passedOver, url, photo?, source, clipId?, title?}` | ✅🧪 |
| What's new | `GET /api/account/whats-new` → `{seenAt}` (when they last closed it; the account's creation if never); `POST /api/account/whats-new/seen {at?}` → `{seenAt}` (only forward, never past now) | ✅🧪 |
| Share | `POST /api/projects/:id/share {exportId?}` → `ShareLink` (that export or the latest; reuses its link; 409 before any export); `GET /api/projects/:id/shares`; `DELETE /api/share/:token` (editor: stop sharing); `GET /api/share/:token` → `SharedVideo` (public: name, size, duration only) and `/api/share/:token/video` (public, Range). Links made before 26 Oct are pinned to their export on first view | ✅🧪 |
| Templates | `GET /api/templates?workspaceId=` (8 built-in `tpl:<look>` + workspace templates); `GET /api/templates/tpl:<id>/preview` (PNG) | ✅🧪 |
| Devices | `POST /api/devices {name}` (session cookie, or `{name, email, password}`; a device token can't create another) → `{deviceId, token}`; `GET`; `DELETE /:id`. A token unused for 90 days stops working | ✅🧪 |
| Sync feed | `GET /api/sync/changes?since=<cursor>&limit=` → `SyncChanges` | ✅🧪 |

Timings on this machine: a 6 s 720p upload processes in ~3 s; TTS of 2 sentences ~2 s warm; whisper small.en on 9 s ~3 s;
export of a 20 s 1080p project at 720p draft ~50 s.

## Behaviour notes for clients

- **Auth**: `ps_session` httpOnly cookie (30-day sliding). Any route also accepts `Authorization: Bearer <device token>`.
  401 `{code:'unauthorized'}` when signed out; non-members get **404** on workspace resources, viewers get **403** on writes.
  Login is rate-limited (429 `{code:'quota'}`): 8 failures in 15 min per IP+email, 30 per email, 50 per IP. The client IP is
  the `TRUST_PROXY_HOPS`-th X-Forwarded-For entry from the end (the hop Railway appends), never the client-chosen first one.
- **Hardening (25 Oct 2026, evaluation phase 0)**: cloud responses carry a CSP (`script-src 'self'`, `frame-ancestors 'none'`),
  nosniff, `X-Frame-Options: DENY`, HSTS in production (`security.ts`). Request bodies are capped before they are read: 64 MB
  for project create/save and the assistant, 8 MB for `/api/ai`, `/api/voice`, `/api/sync`, 1 MB for everything else (413
  `{code:'quota'}`); the local upload stream keeps its `MAX_UPLOAD_MB` cap. Uploads must be video, audio or an image
  (415 for HTML, scripts, documents; an unknown type with no media extension is kept as octet-stream for processing to
  judge), and media is served inline only for video, audio and raster images. SVG (logos) keeps its type, so `<img>`
  draws it, but is `attachment` + `CSP: sandbox`; anything else stored goes out as `application/octet-stream`,
  `attachment`, `CSP: sandbox`. Abuse limits (`limits.ts`, env in `.env.example`):
  AI writing per user per day/minute, sign-ups per IP/hour, device tokens per user/hour, and queued exports / voiceovers /
  transcriptions / Producer AI runs per workspace (429 `{code:'quota'}`; upload processing is never capped). Source maps are
  built hidden and `.map` files are never served.
- **Hardening, phase 1 (26 Oct 2026)**: S3 upload URLs sign the declared length (the bucket takes no other size), and
  `complete` refuses (and deletes) anything over `MAX_UPLOAD_MB`; processing always checks a declared sha256 on S3 and fails
  the clip on a mismatch. Of two concurrent `complete`s only one queues processing; concurrent duplicates that hit a
  unique key answer 409 instead of 500. Another workspace's project/asset id gets a plain 409 (no `exists` detail), and
  a `projectId` naming another workspace's project is refused (404). A workspace's saved AI key that can't be decrypted
  answers 503 "enter it again" instead of falling back to the server's key. Desktop voice-profile pushes: only the
  creating device or user may update, consent is written once at creation, timestamps are clamped to server time.
  The worker prunes expired sessions, finished jobs older than 30 days and spent invites older than 30 days
  (`services/retention.ts`, 3 min after start, then every 6 h).
- **Asset URLs**: in asset records and in `project.assets`, `src`, `proxySrc`, `thumbnail` and `filmstrip.src` are already
  `/api/media/...` URLs. `GET /api/projects/:id` refreshes `project.assets` from the assets table (proxy/filmstrip/transcript
  appear there once processing finishes).
- **Uploads**: after `complete`, the asset is `processing`; watch SSE `asset` events (thumb + filmstrip + waveform arrive first,
  then the proxy, then status `ready`). `audio` = AAC extract of a video's soundtrack (falls back to source).
  asset.process job events carry `assetId`, so a client can show per-clip progress (`message`, `progress`).
- **Stuck clips** (23 Oct 2026, `services/asset-recovery.ts`): an asset never stays `uploading`/`processing` for good. The client
  reports a refused PUT (`/abort`); the worker sweep (30 s after start, then every 5 min) fails uploads older than 2 h and
  processing clips whose latest asset.process job ended after the clip last changed (error, cancelled, or the stale-recovery
  give-up, which now fails the clip too). `error` holds a sentence for a person (`friendlyProcessingError`: no server paths).
- **Storage self-check** (`services/storage-health.ts`, cloud mode): writes (through the streamed `putFile` path that proxies and
  renders use), reads and deletes `_health/<instance>.txt` on start and every 5 min; the result is in `/api/health` and `/api/system` (`storage`), and the editor shows a banner while it fails.
  Signed URLs are computed locally, so a revoked bucket key is otherwise invisible to the server.
- **Saving**: `PUT /api/projects/:id {project, baseVersion}` → `{version, updatedAt}`; stale → 409
  `{code:'conflict', details:{version, project, summary}}` (`project` = current server doc, for merge / keep-both).
  Every save emits SSE `project {id, version}` (server-side jobs such as assemble also save and emit).
- **Create**: `POST /api/projects` accepts optional `id` (client-generated, `[A-Za-z0-9_-]{6,80}`; a retry in the same workspace
  returns the existing project; the id existing in another workspace → 409 `details.exists`) and optional `project`
  (a full document to create with — extension used by desktop pushes). `templateId: 'tpl:<look>'` builds a starter project
  (title card, subtitle, lower third, close card in the look's palette/fonts/aspect); a workspace template id deep-copies with fresh ids.
- **Uploads for replicas**: `POST /api/uploads` accepts optional `assetId` and `sha256`; if that asset id exists → 409
  `{code:'conflict', details:{exists:true, asset?, sha256?}}`. `sha256` is computed on `complete` (local storage) or in `asset.process` (S3);
  a declared hash that doesn't match the bytes → 400.
- **Change feed**: DB triggers stamp a global `change_seq` on every insert/update of projects, assets, brand kits, workspaces and
  memberships; hard deletes of projects/assets write tombstones. `cursor` = last change_seq returned; page while `more`.
  Joining a workspace re-stamps its content so the new member's replicas receive it. `workspaces` lists every workspace on `since=0`,
  otherwise only changed ones.
- **Jobs**: `progress` 0..1; `message` is a short human status. Cancel works for queued and running jobs (running ones are killed
  between steps / child processes killed). Worker concurrency 2.
- **Export**: `quality` draft|standard|high → HyperFrames draft|looks|delivery; renders at project size then ffmpeg-scales to the
  requested short side. `draft` renders from proxies. The result `url` is `/api/media/<assetId>/source`; the export also appears
  as an asset with `origin:'render'`.
- **Assemble** (`/api/ai/produce/assemble {projectId, scenes}`): TTS per scene (brief voice; reuses a scene's voice when the narration
  is unchanged), whisper word timings for captions, then rebuilds the timeline: title card, per-scene footage cut to
  `voice + 0.5 + 1.4 s` (1.8 s close) with slow-down or held last frame, voice track at +0.5 s, headline per scene (look styles,
  brand colours), crossfades (slide-up into the close), caption track, close card. Saves `project.ai.status = 'assembled'`.
- **Videos from an idea** (26 Oct 2026; `ai/scenes.ts`, `ai/scene-layout.ts`, `ai/generate/*`): with `brief.source = 'idea'` the
  script job skips transcription and the writer plans each scene's `visual` (`SceneVisual`): `motion` (headline + up to 4 points),
  `diagram` (steps, cycle, hub, bars, compare, timeline, stat), `image` (AI still + Ken Burns), `stock` (Pexels clip), `aiVideo`
  (AI clip). Motion and diagrams are built from editable shape/text items on shared "Graphics n" (overlay) and "Graphic text n"
  (text) tracks, each part revealed when the narration's word timings say it. Images and clips are made during assembly on
  the workspace's own key (OpenAI or Gemini stills; Gemini Omni or Wan-on-fal.ai clips, at most 3 per video; Pexels stock via `PEXELS_API_KEY`),
  stored as assets with `meta.generated` and reused while the prompt/search is unchanged; a scene whose visual can't be made
  falls back to motion and the job result carries `notes`. Model ids and fallbacks: top of `ai/generate/capabilities.ts`.
  **Your own clips and images** (1 Nov 2026): in idea mode the script request's `assetIds` are the person's library media,
  not recordings: never transcribed, listed for the writer as m1…mN (name, kind, length, any stored transcript) with a
  picture of each (the image, or three frames across a clip), and offered as a `media` visual (`{ kind: 'media', assetId,
  start?, end? }`). Assembly looks them up with the footage (in the project's space only; one that's gone becomes a card) and
  places a clip like a stock clip (filling the frame, from `start`) and an image like an AI still (slow pan and zoom).
  **Free stock, photos and animations** (2 Nov 2026): stock clips and the new `photo` visual (`{ kind: 'photo', query }`,
  a still with a slow pan) search free libraries in turn (`ai/generate/stock.ts`): Pexels and Pixabay when the server has
  their free keys (`PEXELS_API_KEY`, `PIXABAY_API_KEY`), then Openverse (photos) and Wikimedia Commons (clips and photos),
  which need no key (`FREE_MEDIA=off` turns those off). Only licences allowing commercial use and changes are kept (CC0,
  public domain, CC BY, CC BY-SA; no NC/ND, nothing with Commons restrictions); a CC BY / BY-SA file sets `credit.licence`
  and the scene gets an editable credit line in the top corner. The `animation` visual (`{ kind: 'animation', style,
  objects: [{ name, label? }] }`, styles row · journey · orbit · grow · burst · change) is built in `scene-layout.ts` from
  image items with keyframes (editable, identical in preview and export): each object's illustration comes from Iconify's
  open-source colour sets (Fluent Emoji MIT, Noto Apache 2.0; `ai/generate/icons.ts`, mirrors tried), drawn to a 1024 px
  PNG with sharp, stored with `meta.generated.kind = 'illustration'` and reused across the space; an object with none
  found is a labelled disc. `GET /api/ai/produce/capabilities` adds `stockSources`.
  **AI-drawn animation** (2 Nov 2026): the `drawn` visual (`{ kind: 'drawn', prompt, code?, assetId? }`) is a scene the
  space's AI draws in code (`ai/drawn.ts`): from the writer's note, the narration and the voice's word timings it writes
  `function draw(ctx, t, env)` (canvas 2D + Rough.js; rules distilled from explainroo and video-director, both MIT);
  `media/drawing.ts` runs it in headless Chrome (the export's `CHROME_PATH`) with a CSP that allows only inline script,
  the network APIs removed, a dead proxy for every request, WebRTC off UDP, seeded randomness and the frame's time as
  the clock; a frame over 8 s (an endless loop) stops it. A failing run gets one fix round with the error, then the model
  looks at four of its frames once and may fix what it sees (a fix that breaks keeps the working code). The frames are
  encoded to an mp4 asset (`meta.generated.kind = 'drawn'`, keyed on code + length + frame + word timings, so an unchanged
  scene reuses it and a changed narration re-renders the same code); assembly places it like a stock clip. At most
  `MAX_DRAWN` (6) per video; offered when the export browser exists.
  **Drawing media and styles** (9 Nov 2026): the sandbox also loads anidoodle's art core (github.com/alexgreensh/anidoodle,
  Apache-2.0, three files vendored unchanged in `vendor/anidoodle/src` at a pinned commit, bundled to
  `vendor/anidoodle/anidoodle.js` by `scripts/build-anidoodle.mjs`; a test fails when the bundle is stale; LICENSE,
  NOTICE and PROVENANCE.md beside it). Drawings get `env.doodle(ctx, t, medium)` (pencil, ink, riso, chalk and marker
  lines that draw on and boil, watercolour washes, shaded forms, hatching, layer groups with paper tooth and multiply
  registration, paper grain), `env.shapes` (point lists, halftone dots, noise), `env.marks` (strokes, contours and
  hatching built once and laid down in order with `env.marks.play`), `env.memo` (built once per page, keyed) and
  `env.image(name)` (pictures passed as data URLs in `DrawingEnv.images`, decoded before the first frame). A brief's
  `drawingStyle` (core's `DRAWING_STYLES`: clean, pencil sketch, pencil and watercolour, ink and wash, storybook,
  risograph, newsprint, blueprint, chalkboard, whiteboard; absent = clean) adds that style's recipe to the drawing
  prompt (`DRAWING_RECIPES`, ours) and draws on its own paper and ink with the brand's accent; a scene keeps the style
  its code was written for (`visual.style`), so changing it redraws.
  **Sketch it in** (9 Nov 2026): `POST /api/assets/:id/sketch` (`{ style: pencil|ink|charcoal|chalk, colour, seconds }`,
  editors, pictures only, 501 without the export browser) queues `media.sketch` (`media/sketch.ts`): the picture is
  drawn in, stroke by stroke, by fixed code in the same sandbox (no AI): anidoodle's photo fields give its edges and the
  direction its texture runs, our tracer walks the strong edges into contour lines (biggest first), anidoodle's
  hatching shades the darks in two directions (the lights, for chalk), and with `colour` the picture fades up under the
  lines at the end. The video is made at the picture's shape (long side 960 to 1920) and saved like the other smart
  copies (`derivedFrom.tool = 'sketch'`); the editor's Smart tab puts it in the image clip's place as a muted video clip
  with the same framing, look and keyframes (core `applySketch`, one undo step). Same idea as Sketch2Motion (photo →
  line drawing → drawing-on animation), written fresh: that repo has no licence.
  **AI clips with Wan on fal.ai** (10 Nov 2026; `ai/generate/fal.ts`): a space can store a **fal.ai** key
  (`PUT /api/ai/keys/fal`, a `MediaKeyProvider`: clips only, never a writing provider, so it isn't in `providers`,
  `defaultProvider` or `perFeature`; `AiSettings.media.fal` reports it). The key test is fal's price list
  (`GET api.fal.ai/v1/models/pricing`, free), which also gives the price the card shows. Clips go through fal's queue
  (submit → poll `status_url` → `response_url` → download from fal's CDN without the key; `cancel_url` on stop or after
  15 min); the key is only sent to `*.fal.run` over https. Models in order: Wan 2.2 A14B (`num_frames` at 16 fps, 2–10 s,
  720p) then Wan 2.7 (2–15 s, 720p), used when fal answers 404 for 2.2 (fal says 2.2 goes on 4 Jan 2027). With Gemini and
  fal keys both stored, `AiSettings.videoProvider` (`PUT /api/ai/settings`, Settings → AI → "AI video clips") picks who
  makes clips; automatic is Gemini first, and a key whose last test failed hands clips to the other.
  **Professional animation** (11 Nov 2026). *Animation model*: AI-drawn scenes are their own AI feature, `animation`
  (`perFeature.animation`), and on a key-backed provider they run on `AiSettings.animationModel` (`PUT /api/ai/settings`,
  Settings → AI → "Animation model"; must be on that provider's model list) or, when none is chosen, the most capable
  model on the key's list (core `strongestModel`: the tier its name says, then the highest version; image, audio, mini
  and similar ids passed over). Writing keeps the provider's own model. On the built-in provider nothing changes.
  *Review rounds*: a drawing gets up to `MAX_FIXES` (2) fixes when it doesn't run and up to `MAX_LOOKS` (3) looks at its
  own frames, each fixing what it sees, until the model says nothing more needs changing (a fix that breaks it keeps the
  last working version). *3D*: three new drawing styles, `clay3d`, `studio3d` and `isometric3d`, draw with three.js r186
  (MIT, vendored as `vendor/three/three.js`, rebuilt with `scripts/build-three.mjs`, a test checks it) on a lit stage the
  sandbox builds (`env.stage3d`: key light with soft shadows, fill, rim, RoomEnvironment reflections, a shadow-only
  ground, a camera; `env.material3d` for clay, plastic, glossy, metal, glass, matte and glow; `stage.project` pins 2D
  labels to 3D things); `THREE_GUIDE` in `ai/drawn.ts` is what the model is told. Only code that uses it loads three.js
  and gets WebGL, on Chrome's software renderer (`--use-angle=swiftshader --enable-unsafe-swiftshader`: no GPU, the same
  frames everywhere); every other drawing has WebGL refused in the page as well as by flags. A 3D frame takes about a
  quarter of a second at 1080p after ~25 s to start, so 3D pages get 90 s per frame, 15 min per render, and are tried at
  4 frames a second. *Look*: a brief's `aiLook` (core `AI_LOOKS`: cinematic, 3D animated film, 2D cartoon, anime,
  claymation, motion graphics, watercolour, paper cut-out; absent/`auto` = none) is added to every generated image and
  clip prompt (`withAiLook`), so the scenes look like one film; the writer is told not to name a style, and to describe
  a recurring person, place or thing in the same words every time. *Picture first*: when Wan on fal makes the clips and
  the space has an image key, each clip starts from its opening frame painted by the image AI (`firstFramePrompt`),
  sent to Wan's image-to-video (`FAL_IMAGE_VIDEO_MODELS`: 2.2 A14B, then 2.7) as a data URI; a picture that can't be
  made leaves the clip to the words. Gemini clips stay text-to-video. `ProduceCapabilities.video.fromPicture` says so,
  and `pricePerSecond` comes from fal's price list (only while it names the model in use). *Full motion*: a brief's
  `motion: 'full'` makes every scene a clip (the writer is told so, scenes of 12-24 words, about one per 8 s) and allows
  `MAX_AI_CLIPS_FULL_MOTION` (16) clips; the wizard shows an estimate of the clips and their cost before assembly.
  **Blender scenes** (12 Nov 2026). A drawing style, `blender`: the space's animation model writes a Blender 5.2 Python
  script (`def build(scene, env)`, `BLENDER_SYSTEM` in `ai/drawn.ts`) that builds, lights and keyframes the scene; the
  same write, fix (2) and look (3) loop tries it as half-size test renders. `media/blender.ts` runs it on this
  computer's Blender (desktop edition, or `BLENDER_LOCAL=1`; found at `BLENDER_PATH` or where Blender installs) and
  `media/runpod.ts` on a graphics card rented from RunPod with the space's own media key (`runpod`, Settings → AI, web
  edition; needs S3 storage): one pod per video (`RUNPOD_GPUS`, RunPod's CUDA image, Blender 5.2.4 from blender.org
  checked against its SHA-256), deleted when the video's visuals are done; the pod deletes itself after 30 min without
  a job or 4 h in all. The server never connects to the pod and gives it no key: one presigned manifest link, jobs
  written to presigned slots in storage, results uploaded through presigned links (`blender/boot.sh`, `blender/pod.py`).
  Blender always runs `blender/harness.py`: the script is parsed and refused if it imports anything beyond bpy, bmesh,
  mathutils, math, random, colorsys, names exec/eval/open/getattr and the like, touches `_` attributes, file, path,
  script, handler or driver-expression APIs, or bpy.ops outside modelling; while it runs an audit hook refuses files,
  imports, processes and the network (processes and network stay refused while rendering); Blender starts with factory
  settings, auto-run scripts off, a throwaway folder and no secrets in its environment. Renders: EEVEE, falling back to
  Cycles (OptiX/CUDA, else CPU). Without Blender or a key the style is not offered (`ProduceCapabilities.blender`), and
  a brief that asks for it is drawn in `studio3d` with a note. ⚠ Windows with Smart App Control on blocks the blender.org
  zip (its `blender_cpu_check.dll` is unsigned) and blender.org's MSIX is unsigned too: install Blender from the Microsoft
  Store there (found through its `WindowsApps\blender.exe` alias). Not yet run against a real Blender or a real RunPod key.
  **Lottie motion graphics and rigged characters** (13 Nov 2026). *Lottie*: a drawing style, `lottie`; the AI builds the
  scene with `env.motionGraphics(name, s => ...)` (`sandbox/lottie-mg.js`: text, rect, ellipse, circle, path and group
  layers with fadeIn, slideIn, move, pop, scaleTo, spin, drawOn and keyframes), compiled to standard Lottie (bodymovin
  v5) JSON and rendered frame by frame by lottie-web 5.13 (MIT, `vendor/lottie`, the light canvas build: no
  expressions, so an animation can't run code). lottie-web's canvas renderer only draws text from exported glyphs, so
  text layers stay in the JSON as real text layers but are drawn by the sandbox in the brand's fonts, in their place in
  the stacking order. `LOTTIE_GUIDE` is what the model is told. *2D people*: Open Peeps (Pablo Stanley, CC0) from
  react-peeps (MIT), built into `vendor/peeps/peeps.json` by `scripts/build-peeps.mjs` (33 faces, 51 hairstyles, 16
  facial hair, 9 accessories, 26 standing, 10 sitting and 28 bust poses; the bike pose left out). `env.peep(name,
  opts)` (`sandbox/peeps.js`) is a cut-out puppet: body pose swaps with a squash, a head on a neck pivot (nod, shake,
  tilt, idle life), expressions, a drawn mouth that opens and shuts on the narration's words (on faces with a no-mouth
  version; others swap to an open-mouth face), enter/exit/move/walk; heads are placed on each body at its shoulders,
  measured once from the art (react-peeps never aligned standing and sitting bodies with heads). Every 2D style's
  prompt carries `PEEPS_GUIDE`. *3D characters*: `env.character(name, opts)` (`sandbox/rig.js`) on the 3D stage, a
  jointed toy figure with a motion library (walk, run, idle, talk, dance, sit, wave, nod, shake, point, jump, cheer,
  clap, shrug, turn); the 3D styles' prompts carry `CHARACTER_GUIDE`. Each add-on loads only on pages whose code uses
  it (`usesLottie`, `usesPeeps`, `uses3d`).
  **The same characters in every clip** (15 Nov 2026, found by a real Full motion film on production: five Gemini
  clips, each a good shot, but the fox had green eyes in one and amber in the others and the bird was twice the size
  with another beak in the fourth). Every AI picture and clip is made on its own, from its own words, so nothing
  tied the clips to one design. *The cast* (`ai/cast.ts`): the idea script writer now lists the characters seen in
  more than one generated picture or clip (`cast` in `IdeaScriptSchema`: a name and a look "two painters would paint
  the same way", at most 4) and calls them by those names in the scene prompts; it is kept on the script
  (`ai.script.cast`, `ScriptCharacter` in core; the wizard's draft saves and an assembly leave it there). *In words*:
  at assembly every `image` and `aiVideo` request that shows a character (`castIn`: its name, or the last word of it)
  ends with the cast's own description of it (`withCast`), the same sentence every time. *In pictures*: where the clip
  model takes reference pictures (`GeminiVideoModel.references`: Omni 1.2 takes 6, three per character for two
  characters; `ProduceCapabilities.video.references`) and the space can paint, one picture of each character that is in
  more than one clip (at most `MAX_REFERENCED`, 2) is painted first (`characterPicture`: the whole character alone on a
  plain ground, in the video's look), kept with the project as "Character · <name>" (`meta.generated.kind`
  `character`, found again by its description, so the next assembly uses the same picture) and sent with every clip
  the character is in: image parts before the words, with `generation_config.video_config.task` `reference_to_video`
  so a picture is never taken for the clip's first frame, and the words say which picture shows whom. Only Google's
  guide vouches for that request shape, so a 400 naming the task has the pictures sent without it, and a 400 naming
  the pictures has the clip made from the words as before (`start` in `generate/video.ts`); a picture that can't be
  painted leaves its character to the words and the video says so. A script with no cast (written before this, or
  with no returning character) is asked for exactly as it was. Wan on fal.ai gets the words (its clips start from a
  first frame, which is painted from the same words).
  *Sizes* (16 Nov 2026, from the film that proved the above: the same fox and bird in every clip, but the bird the size
  of the fox's head in the two-shots and small again on its back). Each reference picture shows its character filling
  the frame, so nothing said how big one is beside the other. The cast now also says how tall each character stands
  (`heightCm`, true to life: a fox cub 30, a songbird 8); every prompt that shows two of them says how their heights
  compare in plain words (`sizesLine` / `tallAs` in `ai/cast.ts`: "the tiny blue bird is about a quarter as tall as the
  small orange fox ... never enlarge a smaller character so that it reads better"); and a clip that shows all the
  pictured characters is sent one more reference picture after theirs, the characters side by side on one line at those
  heights (`media/size-chart.ts`: each cut out of its own picture with sharp's trim, scaled, composited; made from the
  pictures already painted, so nothing more is paid for and nothing is added to the Library). A cast written before
  this has no heights and is asked for as it was.
  **A drawing that goes quiet no longer costs the video** (15 Nov 2026, found by a real video on production: three 3D
  scenes, one finished, then 20 minutes with no progress report, the watchdog stopped the job and nothing it had drawn
  was kept). *Why it went quiet*: the keep-alive of 14 Nov listened for stream events, and a model that is thinking
  sends none (thinking text isn't streamed on the strongest models, and the SDK drops the server's `ping` events; its
  request timeout only covers the wait for the first byte). Trying a drawing's frames in the sandbox reported nothing
  either. *Every step reports and has its own limit* (`ai/drawn.ts`): `stepReporter.during` says the step under way
  again every 20 s by the clock, with the minutes it has taken ("Drawing s02: Writing the animation (4 min)"), so the
  watchdog is no longer what bounds a drawing; `DRAWING_LIMITS` is (write 12 min, written again or fixed 8, a look 6,
  no new look after 15). An answer over its limit is given up, not the scene: the code is asked for once more at low
  effort (`TooSlowError`), a slow look is skipped because the code already runs. The sandbox (`media/drawing.ts`)
  bounds a try-out (90 s, 3D 4 min) and tells a drawing whose full render could not finish in time
  ("Too slow to render: a frame takes about … Build everything once …"), which goes back to the model as a fix
  while it can still be made lighter; a render reports at least every 5 s and says when it ran out of time.
  *One scene never costs the run* (`makeSceneVisuals` → `withinLimit`): a drawing that still isn't done after
  `DRAWN_LIMITS.sceneMs` (30 min: a hang nothing above caught) is given up and stood in for like any scene that
  can't be drawn, and the rest of the video is made. *Finished drawings are kept*: a drawn clip's asset row holds the
  code that draws it and what it was asked for (`meta.generated.code` / `.ask`, the note and the style hashed), so a
  later assembly of the same project uses a drawing an earlier run finished (`earlierDrawing`; the clip itself while
  the timing is the same, else the code is rendered again): a run that was stopped, failed or restarted pays only for
  the scenes it hadn't finished, as it already did for voices. A clip in the trash isn't picked up. *An honest bar*:
  the visuals' share of the job's progress (0.6 to 0.9) is what is done of all the scenes together, not the furthest
  scene's slot (the last scene finishing first read as 90% with "less than a minute left" for 20 minutes), and caption
  timing no longer moves the bar into that share and back.
  **Animated videos that actually get made** (14 Nov 2026, found by a real video on production). *Room to answer*: a
  structured answer on an Anthropic key (the script, every AI-drawn scene's code, its fixes and reviews) was asked for
  with `max_tokens: 16000`, which the model's thinking shares: on the strongest models every drawn scene came back
  "cut off" and the film was text cards. `AnthropicApiProvider.structured` now streams the request with
  `STRUCTURED_MAX_TOKENS` (64,000); a model that allows less refuses with a 400 naming `max_tokens` and is asked again
  within `STRUCTURED_MIN_TOKENS` (16,000) from then on. An answer that still runs out says so in plain words
  (`CUT_OFF`, all three providers). *Instead of a text card*: a scene whose visual can't be made is no longer left as
  animated text while something else can show it (`makeSceneVisuals` → `instead`): an AI clip that fails or is over the
  clip limit is drawn by the animation AI from the clip's own description, in the brief's drawing style (always in a
  full-motion film; otherwise when the brief's kinds include drawn), and a scene that can't be drawn becomes an AI
  picture when the brief's kinds include images; only then is it text. The note says what stands in and why
  ("s01, s02: The AI drew this scene because its clip couldn’t be made. …"). *The writer knows the drawing style*:
  the script prompt's `drawn` line (`drawnGuide` in `ai/scenes.ts`) names the brief's style and what it can show (2D
  styles: illustrated people who act; 3D styles: jointed 3D characters and a camera; Lottie: no characters; Blender),
  and tells the writer not to name a style of its own, so a 3D video is no longer described as "soft flat
  illustration". *Tone*: a new brief's tone follows the idea (`toneForIdea` in the wizard: calm, playful, energetic,
  professional, friendly, else confident), so a gentle story no longer gets the product-pitch voice and music.
  *Time*: a drawing takes 5 to 17 minutes on a strong model, nearly all of it waiting for the model, so
  `makeSceneVisuals` now runs in three passes: everything but the drawings in order, then the drawings
  `DRAWN_AT_ONCE` (2) at a time (Blender one by one), then what couldn't be drawn. While an answer streams in, its step
  is reported again every 20 s (`StructuredRequest.onActivity` → `stepReporter` in `ai/drawn.ts`), so the 20-minute
  no-progress watchdog doesn't stop a long answer; the wizard's estimate counts 5 / 9 / 17 minutes a drawing (Lottie /
  2D / 3D, `drawnSeconds`), two at a time, where it used to say 75 seconds. Where only text could stand in, the script
  keeps the visual it asked for (`asked`), so the next assembly tries again.
  *One film*: what the first real video showed (a coral "orange fox", built differently in every scene, small in pale
  studio sets, with an emoji scene between the 3D ones) is now said to the models. The drawing AI: a colour the
  director's note names is that thing's colour (the palette is for what the note leaves open), a named place is
  built in its own colours, the main character is at least a quarter of the frame's height, and a later scene is
  shown an earlier scene's code and told to build what appears again the same way (`reference` in
  `buildDrawingPrompt`; in `makeSceneVisuals` the first drawing leads and the others start when its code first runs,
  `onWorking`, or from a scene drawn in an earlier assembly). The script writer: a story is drawn in every scene, never
  an emoji animation between drawn scenes; and the word budget subtracts each scene's pauses (1.9 s) and the cards
  (6.5 s), so "30 seconds" comes out near 30 instead of 49. The wizard's "Just the animation" keeps whichever of the
  two animated kinds the person had ticked.
  *Settings documents*: `normalizeDoc` returns a copy of its own; before, every space that had saved nothing shared one
  `providers` / `perFeature` object in memory, so one space's first key test or per-feature choice showed in the others.
  **Shared AI keys** (13 Nov 2026, migration v19). An owner of two spaces can let one use a key stored in the other:
  `PUT /api/ai/keys/:provider/shares/:toWorkspaceId {workspaceId}` and `DELETE …?workspaceId=` (every stored key: the
  three writing keys, fal.ai and RunPod; cloud only, 404 on the desktop). Only owners, and only between spaces the
  caller owns (403 otherwise, 404 for a space they aren't in): the receiving space's work goes through the key's
  provider account. The share is a row in `ai_key_shares` (to, provider → from), never a copy: `keyMeta` and `readKey`
  in `ai/store.ts` follow it when the space has no key of its own, so replacing the key reaches every space that uses
  it and removing the key or the share ends their use at once. `AiSettings` shows it as `sharedWith` on the key (owners
  of the sharing space) and `shared` (whose key it is, no `keyLast4`) in the space that uses it. The receiving space
  keeps its own model and provider choices, gets the key's model list and last test (`ai/shares.ts`: `seedRecipient`,
  `mirrorTest`), and takes the key as its default when it had no AI at all. There, `DELETE /api/ai/keys/:provider`
  stops using it and saving a key of its own replaces it. A shared key can't be passed on (409), a space with its own
  key isn't overridden (409), and one key goes to at most `MAX_KEY_SHARES` (50) spaces. Both spaces get an audit entry
  (`ai.key.shared`, `ai.key.unshared`). Use is metered on the space that made the request; the provider bills the
  key's account. Settings → AI: "Shared with" on each key's card, "Shared by" on the card of a space that uses one.
  **Music and sound effects** (3 Nov 2026): a brief's `music` (`'auto'` = a style that suits the tone, one of core's
  `MUSIC_STYLES`, or `'off'`/absent = none) and `soundEffects` (absent = none; the wizard defaults new briefs to `'auto'`
  and on). The music is composed for the video on its scene cuts by huashu-motion's score engine (MIT), vendored in
  `scripts/music/` (dsp.js and score.js unchanged; soundtrack.js is the music half of its sound.js; samples.js a stub,
  so every instrument is synthesized). It runs as its own process (`scripts/music/compose.mjs`, about a minute per minute
  of video on one core, stopped after 15 min), levelled to `MUSIC_LUFS` (-30; Kokoro narrates near -22.5), encoded to AAC and stored as an asset
  (`meta.generated.kind = 'music'`, keyed on style + cuts + length, so an unchanged video reuses it). It goes on its own
  `Music` track that ducks `MUSIC_DUCK_DB` (10) under the voice in the editor, so moved or re-recorded narration stays
  ducked. The effects are earshot's kits (MIT): `launch`, `calm`, `crisp` and `minimal`, rendered once from its bank
  (at most 3 takes a role) and shipped as Ogg Opus in `sfx/` (~300 KB, `manifest.json` gives each take's sync point:
  its onset, or its peak for a whoosh). `ai/soundtrack.ts` puts a landing on the title, a whoosh on each cut, up to
  three spaced pops per scene as graphics appear (not on a cut), and a ding on the close card, each an ordinary clip
  on a `Sound effects` track; the kit follows the music style. Each take is copied into the space once
  (`kind = 'sfx'`). Neither stops an assembly: what can't be made is left out and said in the job's notes. The desktop
  build copies `scripts/music` and `sfx` (stage.mjs).
  **Videos without some parts** (5 Nov 2026): a brief's `narration`, `captions`, `onScreenText` and `cards` (false: left
  out; absent: kept; read through core's `videoParts`: only an idea can go without narration, and captions need it). No
  narration: no voices are made, a scene lasts as long as its `narration` text (then a description of what happens) would
  take to say, the writer and the animator are told nobody speaks, and the music is levelled to `MUSIC_ALONE_LUFS` (-18)
  with no duck. No words: headlines, chapter labels, animation labels and the stand-in discs' names go, motion and
  diagram leave the writer's choices, and the animator draws no text; a scene with nothing else to show keeps its
  headline, and a credit line a licence requires stays. No cards: the first scene starts at 0, and no whoosh goes into a
  close that isn't there. The wizard's "Just the animation" sets all four and asks for animation and drawn visuals.
  Since 16 Nov 2026 it keeps the moving kinds the person ticked (`animationKinds` in the wizard's `wizardLogic.ts`):
  animations, AI-drawn scenes and AI clips stay; with none of those, stock footage stays; only with nothing that moves
  ticked does it set animation and drawn. Undoing it puts the visuals back to the usual choice only when they are those
  two; it never sets the tone (that follows the idea when the first step is left, `toneForIdea`).
  **Found on the live site on 15 Nov 2026** (fixed 16 Nov): the preset above; the Assemble step's line now comes from
  `assembleLine` (no "narrated" without narration, "1 scene"); several drawings under way are one status line naming
  them all in scene order (`inWorkLine` in `ai/drawn.ts`: "Drawing s01 (checking, 3 min) and s02 (writing, 1 min)"; one
  scene alone reads as before), where each scene's own line used to replace the other's every 10 to 20 s; the wizard's
  estimate for three.js 3D drawn scenes is 12 minutes and 80,000 tokens in / 55,000 out a scene, about a quarter above
  the one run measured at medium effort (three studio3d scenes on claude-fable-5-2: 14.9 minutes, 221,054 in / 123,016
  out, $6.69), where it had said 26 minutes and $13 (`estimates.ts` says where each number comes from; 2D, Lottie and
  Blender are unchanged, having no measurement at medium effort); and AI clip seconds are on the Usage page
  (architecture.md → "Usage and limits").
  **Reported from the live site on 19 Nov 2026** (two bugs, one video of fourteen AI clips).
  *"Remove…" for clips not on the timeline did nothing.* Its menu opened 4 px below the bottom of the window: the
  menu's own class (`.ed-unusedpop`, position: absolute under its bar) lost to the general `.ed-menu` rule further down
  the stylesheet (position: fixed), so it was fixed at `top: 100%` of the window. The brand-colours popover of a colour
  field (`.ed-color-pop`) had the same fault. Both are now `.ed-menu.<class>`; a menu class that positions itself must
  outrank `.ed-menu` (`unused-media.test.tsx` reads the rule, since jsdom lays nothing out). With the menu in reach:
  "Move to the media trash" now takes the clip off the project's list first (`trashUnused`; a clip only trashed stayed
  listed, still counted); the bar no longer counts what the app keeps for itself, the project's exports
  (`origin: 'render'`) and its characters' reference pictures (`AssetRecord.reference`, from `meta.generated.kind ===
  'character'`): trashing an export from that bar would have lost the finished video, and a removed character picture is
  painted again, differently, at the next assembly; and the brand logo counts as used there as it does in
  `unusedAssetIds` (one `usedAssetIds` in core).
  *The export stopped at 18%, "ffmpeg couldn't decode it".* Four exports each lost four to six of the fourteen clips,
  different ones each time, within 25 s; the files were fine and 44 of 46 GB were free. `extractionFailure` said
  "couldn't decode" of every cause it didn't know, and what ffmpeg said was thrown away. The gate
  (`scripts/hf-ffmpeg.mjs`) had limited only the decoder's threads: ffmpeg's filter graph and frame encoder still sized
  themselves for every core the container reports (48), about seventy threads an extraction. Now all three pools get
  `PS_FFMPEG_THREADS`; an extraction that fails for no reason of its file (not killed, not a full disk, not a file
  ffmpeg can't read) is run again while it holds its slot, up to `PS_FFMPEG_RETRIES` (2) more times; HyperFrames' own
  one retry of a passing fault is on (`HF_VIDEO_EXTRACTION_MAX_RETRIES`); the gate's log records the failed try, its
  number of tries, `ok` when a later try worked, and the container's process count (`pids.current/pids.max`); a cause
  the export doesn't know is given in ffmpeg's own words (`ffmpegSaid`: its last line that reads like an error, without
  paths or log tags), "out of memory" is told by the kill signal and not by a 137 somewhere in the output, and
  everything ffmpeg and the renderer said goes on the job for an operator (`error_detail`, through `HttpError.details`
  and `rawJobError`). An export that only succeeded on a later try logs a warning with what the first try met. **Not
  known yet:** which fault the first tries met on production (nothing kept it); the next export that needs a second try
  says so in the server log.
  **Asked for on 19 Nov 2026** (the owner): sounds heard before they are used, a music library, and caption choices.
  *Music library*: 20 tracks composed by the server, replaced on 21 Nov by AI songs (below). The editor's Audio panel
  lists the library under the project's own sounds: Listen (a spinner until it plays) and + (adds it at the playhead).
  The editor's Help (?, the rail's and the top bar's Help buttons; it was the Keyboard shortcuts dialog) explains it;
  the app's Help → About points to it. *Hearing the brief*: Music has "Listen to <style>" (since 21 Nov a sample of
  that style composed by the server, `GET /api/music/style/:style/preview`, kept in `<dataDir>/style-samples`; another
  style picked stops it) and Sound effects "Listen to the effects" (whoosh, pop and ding of the kit that
  goes with the music, `sfxKitFor`, `GET /api/music/sfx/:kit/:role`). The Audio panel's play buttons now say when a
  sound is still on its way and when it can't be played. *Captions in the brief*: with Captions on, a look
  (`CAPTION_PRESETS`), a font (`FONTS`, else the brand's body font), a size (small/medium/large, `CAPTION_SIZES`) and a
  place (top/middle/bottom, `CAPTION_PLACES`; bottom is the look's own place), beside a sample frame of the video's shape;
  stored on the brief (`captionPreset`, `captionFont`, `captionSize`, `captionPosition`) and applied at assembly by
  `captionStyleForBrief` (absent: the brand kit's look in its body font, as before). The editor's Captions panel already
  turns a video's captions on and off and restyles them.
  **Asked for on 21 Nov 2026** (the owner): "remove the current music samples and create 20 additional music clip
  samples (a mix of genres) as well as 10 different animation video clips, and 10 different full motion video clips".
  The *media library* (`MUSIC_LIBRARY`, `CLIP_LIBRARY` in core `mediaLibrary.ts`; `services/media-library.ts`): 20
  instrumental songs of 20 genres from Google's Lyria (`ai/generate/music.ts`: Interactions API, `lyria-3.5` then
  `lyria-3-pro-preview`, MP3, billed per song), 10 animations drawn by the space's animation AI in ten drawing styles
  (8 s, 1920×1080, no words; two are 3D) and 10 full-motion Gemini clips (8 s, 16:9, 720p; Gemini only, whatever the
  space's video choice: `generateVideo({provider})`). Made once, on the cloud server, with the keys of a space an
  operator owns: Operator → Media library ("Make what's missing…", which says what it spends first; audit
  `operator.library.make`), as `library.make` jobs, one at a time (each queues the next, music, then full motion, then
  animations; a failed item doesn't stop the rest, and the next go makes only what is missing). Kept in storage under
  `library/music/<id>.v<version>.*` and `library/clips/<id>.v<version>.mp4|.jpg`, each with a `.json` saying its file,
  length, model and the space that paid; shared by every space. Routes: `GET /api/music` and `GET /api/clips` (each
  item with `ready` and `seconds`), `GET /api/music/:id/preview`, `GET /api/clips/:id/preview|poster` (from storage,
  Range), `POST /api/music|clips/:id/add {workspaceId, projectId?}` (the space's own copy, `meta.generated.kind
  'library'`, reused when added again), `GET /api/operator/library`, `POST /api/operator/library/make {workspaceId,
  kinds?}`. In the editor: Audio → Music library (made songs only, genre · mood · length) and Media → Clip library
  (Animations | Full motion, poster frames, plays on hover, + at the playhead); the Help's Media library tab explains
  both. The old composed tracks (`<dataDir>/music-library`) are deleted at start-up; spaces keep copies they added.
  *Making an item your own* (the owner, same day: "customize based on their needs/brand/topic", then "the branding
  doesn't need to affect the animations so much as the Narrative Text, Titles, Thumbnail, company stamp/logo"): the wand
  on a song or clip opens Make it your own (`editor/LibraryCustomize.tsx`). *In your brand* (clips): the clip goes on
  the timeline with an optional title (a lower third in the brand's headline font on its background colour), an
  optional line of narrative text (its body font on its accent) and the kit's logo stamped bottom-right over the whole
  clip on its own overlay track (the brand's name while the kit has no logo); free, made in the editor
  (`editor/libraryBrand.ts`), every piece editable. A recolouring of the animations from their kept code was tried on
  production first and dropped: the AI writes most colours into a drawing as fixed values, so a new palette barely
  changed them. *For your topic*: any item remade about the video's topic on the space's own keys (an animation redrawn
  by its animation AI from the library's drawing, a clip filmed again in the video's shape on its video key, a song
  written again in the same genre on its Gemini key); it says what it costs first (`libraryCustomCost`); a
  `library.custom` job (`POST /api/clips|music/:id/customize {workspaceId, projectId?, mode: 'topic', topic, aspect?}`).
  A library song added at the playhead is cut to end with the video's last picture, with a 2 s fade out
  (`fitSongToVideo`). Every clip (the library's and the space's own) has Watch: a player with sound before it is added.
  *A branded cover* (22 Nov, the owner's "Thumbnail" among the brand's places): Export → Cover → "Brand the cover"
  with a title (the project's name to start with; `ExportRequest.coverBrand {title}`). The export draws the cover
  frame with a dark fade, the title in the brand's headline font (up to two lines) over an accent bar, and the logo
  (else the brand's name) top right, at 720 px on the short side, by fixed code in the export's sandboxed browser
  (`render/cover.ts`, `testDrawing`); it becomes the export's thumbnail and share-page poster, and Exports & sharing
  shows each export's own cover with a Thumbnail download. A cover that can't be drawn leaves the plain 360p frame.
  Not in the desktop app (made on the cloud server; the panels say so there). All 40 items were made on production
  on 21-22 Nov (Lyria 3.5 songs, Gemini Omni clips).
  *Producer uses the library* (23 Nov): a new brief's music is `'library'` (the library song that suits the tone:
  `librarySongFor`, `LIBRARY_SONGS_BY_TONE`), or `'library:<id>'` for one picked in the brief and heard there first;
  `musicChoice` falls back to the tone's composed style where no song is made (a desktop). The song is fitted per
  video (`ai/soundtrack.ts` `fitSong`/`makeLibraryMusic`: cut, or looped with a 3 s crossfade, faded out over 2.5 s,
  two-pass loudnorm to the composed music's level; reused for the same length) and the effects use `libraryKitFor`.
  Scenes may show a library clip (visual kind `library {id, assetId?}`, on by default once clips are made: the writer
  gets them by id and in words, `readyLibraryClips`; the space's copy is made by `addLibraryItem` at assembly and
  fills the frame like a stock clip; one that can't be added shows the scene's words and the script keeps the pick).
  The brief's `logoStamp` (on for new briefs) puts the kit's logo, or its name while it has none, small in the
  bottom-right corner through the scenes (`stampCorner`/`logoStamp` in core brand.ts, shared with the editor's In your
  brand), and a kit's logo also goes above the title and on the closing card. The export of a video Producer made
  starts with Brand the cover ticked and the brief's title.
  Same day, after a real run: a title card's heading of two or more lines moves up by half a line per extra line
  (`headingLines`, an estimate at 0.6 em a character) so the name under it is never covered, and the logo above it
  moves up with it; and a motion scene's points are revealed in place (`wipeRight`) instead of sliding in from the
  left across their dots. The full-motion clips' sound (made by the video model, "out of tune" to the owner) is
  replaced by a stretch of a library song that suits each clip (`LibraryClip.song`, `CLIP_SOUND_VERSION`;
  `scoreClip`/`scoreLibraryClips` run once by the cloud server 20 s after it starts: picture copied untouched, the
  song from a quarter of the way in, faded, at -16 LUFS, `media/fit-song.ts`). The file as made is kept
  (`LibraryInfo.sound.original`); a space's copies added before keep their old sound (the copy key gains ` s1`).
  *A video's music changed to a library song* (24 Nov, the owner: the composed music in recent projects is "out of
  tune"): `POST /api/music/:id/use {projectId}` queues a `project.music` job (`services/project-music.ts`): the song
  fitted where the old music played (`musicSpan`), at the composed music's level under a narrator (louder without
  one), as the only item on the Music track (ducked when voiced); other music clips come off (`isMusicItem`: the Music
  track, or an asset named "Music · …"); saved with the version before kept (`before-ai`, note "Music changed to …");
  `ai.brief.music` becomes `library:<id>` so assembling again keeps it. No editor button yet.
  *The composer retuned* (24 Nov, same complaint): huashu-motion's synth voices only stand in for its sample pack,
  which Producer doesn't ship, so they are all anyone heard. Their chorus detuning (copies of a note up to ~20 cents
  apart) is now about 1-3 cents, struck voices' overtones sit on harmonics (marimba 4th partial was 24 cents flat;
  kalimba, glockenspiel, bell, glass), the piano's stretch is a quarter, the cowbell's fifth is 3:2 (`scripts/music/
  score.js`, `dsp.js`, headers say what changed). Measured by `scripts/music/tuning.js` (`node scripts/music-tuning.mjs
  [styles] [--no-drums]`): tonal energy more than 4 cents off, before → after: mallet 56% → 5%, funk 41% → 10%,
  ambient 20% → 9%, pulse 65% → 24%, cinematic 75% → 22% (9% without drums); what remains in rhythmic styles is
  repeated-note and sidechain sidebands, not detuning. `MUSIC_VERSION` 2: music composed before is composed again.
  *Stock pictures looked at* (24 Nov; a real run's "person stretching by window morning" scene got a water tower):
  `ai/stock-check.ts` `findStock` downloads each library's first results and has the space's AI (server key or the
  space's own; `effort: 'low'`, one small call each) look at a 512 px JPEG of the photo, or of a clip's typical frame
  in its first 8 s, against the search, headline and narration; one that doesn't show it is passed over, at most
  `STOCK_LOOKS` (6) per scene, then the scene stands in as a failed visual does, the note naming what they showed.
  Without an AI the first that downloads is used, as before. The editor's music library has a swap button (Use as
  this video's music → `POST /api/music/:id/use`, confirm, then the editor adopts the new version).
  **Failed clips in the editor**: the tile says why (`failedReason`), Retry shows only when the file reached storage,
  failed clips sort last, and two or more get "Remove all" (to the media trash).
  **Sign-up from meyousocial.com** (26 Nov 2026): `/api/provision/*` (signed with `PROVISION_SECRET`, HMAC-SHA256 over
  "<timestamp>.<body>"; off and 404 without it), `POST /api/auth/link` (one-time sign-in links, `/link/:token` in the app),
  `GET|POST /api/workspaces/:id/membership[/claim]`, `workspace_plans` (migration v21). An active membership turns the
  server's AI on for the space; any other status turns it off and the owner can't turn it back on; `seats` caps members
  plus pending invites. Since 26 Nov the server's AI is members-only: `PUT /api/usage/builtin-ai {enabled:true}` needs an
  active membership or an operator (`builtinAiRefusal`; `GET /api/usage` says why in `builtinAi.whyNot`); spaces that
  already had it on keep it. The full contract: docs/integrations/meyousocial.md.
  **Flow-style clips** (asked for on 24 Nov 2026: "add the Flow-style features"; Google's Flow app has no API, and it is
  built on Gemini Omni, which Producer already uses). Two brief options under Full motion, both off by default:
  *Flowing scenes* (`brief.flow`): an AI clip whose scene follows another AI clip starts on that clip's frame at its
  scene's cut, its last frame when the clip is no longer than the scene (`produce.ts` `frameAt`: ffmpeg on the stored
  original, JPEG; see "Flowing joins cut" below). Gemini gets the frame as the only
  picture, task `image_to_video`, its words prefixed with `FROM_FRAME`, and no reference pictures (two pictures read as
  first and last frames; the cast is still described in words); Wan on fal takes it as its first frame instead of a
  painted one. The clip records `meta.generated.from` (the clip it follows): turning flow on remakes the clips that
  follow another, a changed clip remakes the ones flowing on from it, and turning it off keeps them. Google refusing
  the picture makes the clip from the words, with a note. *Long shots* (`brief.longShots`, Gemini only:
  `capabilities.video.extendTo`, 30 for Omni 1.2): a scene 2 s or more past one generation (15 s) is extended 3–10 s a
  turn with `previous_interaction_id` (`generate/video.ts` `extendShot`, task `extend`, `EXTEND_WORDS` before the words)
  up to its length or 30 s. Google's guide doesn't say whether a turn returns the whole shot or only what it adds, so
  each turn's measured length decides: the whole shot replaces the file, a continuation is joined after it
  (`genDeps().join`, ffmpeg concat, re-encoded). Interactions are deleted once the shot is saved. A failed turn keeps
  the shot as far as it got (`notExtended`, a note on the assembly); `meta.generated.long` keeps a long clip when long
  shots are turned off and remakes a short one when they are turned on. The Usage page counts the whole shot's
  seconds. Neither request shape has been tried on a live key yet: only Google's docs vouch for them.
  **Flowing joins cut, on the frame handed on** (26 Nov 2026, the owner: the paper boat film's joins showed "a slight
  blur"; the frames inside each 0.5 s crossfade were measurably softer, the long shot's ffmpeg joins were clean). A
  crossfade over a flowing join laid two near-identical moving pictures over each other, so a scene whose clip the next
  one continues now has no transition: a straight cut. The next clip starts on the frame at the scene before's cut
  (`handOffAt`: its length, or the clip's end when the clip is shorter; `frameAt` takes the first frame from there),
  recorded as `meta.generated.fromAt` (and `fromFrame: false` when the model wouldn't use it). The timeline ends the
  clip before on that frame (`AssembleInput.flows`): a clip made before `fromAt` (from its last frame) starts later,
  or, when its own start continues the scene before's, plays up to `FLOW_SPEEDUP` (1.12×) faster. Captions from whisper
  now say the script's words at whisper's times (`scriptWords`: the two word lists lined up; "a wide, calm pond" had
  been captioned "a wide compound").
  **OpenRouter** (asked for on 27 Nov 2026 in all four apps; the shared spec is
  `C:\Users\Admin\meyousocial-knowledge\openrouter-spec.md`). A space's own OpenRouter key is used first; without one,
  a space that picks OpenRouter runs on the server's shared key (`OPENROUTER_API_KEY`, set by the owner on Railway),
  which is the server's AI: members only, the same gate as the server's Claude (`resolve.ts` `gated`). All text AI can
  run on it; pictures, clips, music and voices keep their providers. Models come from OpenRouter's own
  `GET /models` (no key, cached three hours: `GET /api/ai/openrouter/models`); Settings → AI offers only the ones whose
  endpoints list tools or a JSON schema (`answersInShape`), with the price per million tokens, and the default is the
  newest Claude Sonnet that takes tools (`defaultOpenRouterModel`, read from the live list; `anthropic/claude-sonnet-5.5`
  on 27 Nov). `structured()` sends `response_format` json_schema with `provider.require_parameters` where the list says
  the model takes it, and asks with the schema in words when the model turns it down; `runAgent()` streams tool calls.
  A key is checked with `GET /key` ("$12.50 left on its limit"). Every response's usage carries its cost, recorded as
  `ai.cost_microusd`; the Usage page shows those dollars instead of a list-price estimate. Errors keep OpenRouter's own
  message (401 wrong or revoked key, 402 out of credit, 429 and 5xx retried before the answer starts, twice). The
  server's AI for spaces that chose none is a platform setting (migration v22 `platform_settings`, Operator → AI,
  `services/platform-ai.ts`): Claude until the operator switches it, which needs `OPENROUTER_API_KEY` first.
  **Clean up this recording** (Edit my recording, part 1a; asked for on 6 Dec 2026, plan in `plans/edit-my-recording.md`
  on the `reports` branch). A clip's right-click menu → "Clean up this recording…". The `ai.recording.cut` job
  (`ai/recording.ts`, a quick job) transcribes the media once if it has no transcript, then
  `packages/core/src/retakes.ts` finds the cuts in the part the clip shows: a line said again (the takes chain, up to
  four lines and 20 s apart), a few words said twice in a row inside one line, pauses of 0.5 s or more (0.12 s kept at
  each side) and filler words. The space's AI is asked once, from text only (the lines around each repeated line, the
  whole transcript under 4,000 words), which take of each repeated line stays, or -1 when the repeat was meant; without
  a usable AI, or when it fails, every repeated line keeps its last take and the plan's `note` says so. Nothing is saved
  by the job: the editor lists every cut with its reason ("said again at 0:14", “um”, "pause, 1.9 s"), each can be
  switched off or heard in place, and Apply runs `applyCutPlan` (`cutSourceRanges`: the main track ripples) as one
  undoable change. The plan is refused for a clip whose media changed meanwhile.
  **Polish the voice** (part 1b, 6 Dec 2026): step 2 of the same dialog (or "Skip to the sound"). The `media.voice`
  job (`media/voice.ts`, a smart tool) copies the recording's whole sound, so it lines up exactly (the picture is
  copied untouched): it measures the loudness and the noise in the pauses the transcript knows (`volumedetect` over
  them; ffmpeg's `astats` noise floor without a transcript), cuts rumble under 80 Hz, removes steady noise with
  `afftdn` only above -60 dB (`nr` and `nf` from the measured level), brings the speech to level, evens it out
  (`acompressor`, ratio 1.8), lowers the pauses by up to 10 dB (`agate`), and sets -16 LUFS / -1.5 dBTP by two
  passes of loudnorm. Tuned on speech-like bursts under pink noise and hum: the gap between words and pauses grew
  from 30 dB to 45 dB. The result carries a `VoiceReport` (noise, whether it was removed, loudness before and after,
  six seconds with the most words); the dialog plays that stretch before and after at the same loudness
  (`matchedVolumes` turns the louder one down) and "Use the polished voice" puts the copy into every clip of that
  recording (`applyWholeFileCopy`; locked clips keep the original; one undo).
  **The look and captions** (part 1c, 6 Dec 2026): steps 3 and 4 of the same dialog, then a list of what was done.
  The look offers three of the editor's filters on stills of the recording's own frame (its `thumb`, through the same
  CSS filter the preview draws): the space's last choice first (`space_settings.doc.recordingLook`, no migration),
  then Clean Pop, Soft Skin and Warm Gold (`core/recordingLook.ts lookChoices`). The one picked goes on one adjustment
  layer at 80 % over the span of the recording's clips, nothing past it (`applyRecordingLook`). A sound recording skips
  the look. Captions are `generateCaptions` on the recording's clips in the brand kit's caption preset and body font
  (`brandCaptionStyle`); a polished copy with no words yet gets the recording's (they line up exactly).
  **New video → Edit my recording** (Create new menu, and a third choice under New from recording): the recording is
  uploaded or picked, a project its own size is made (`EditRecording.tsx`), and `/edit/:id?recording=<assetId>`
  puts it at 0 on the main track and starts step 1 (`startRecordingEdit`); the parameter is dropped so a reload
  doesn't add it again. The editor's Help has an "Edit a recording" tab.
  **Graphics over footage** (roadmap step 2, part 2a, 6 Dec 2026; plan in `plans/graphics-over-footage.md` on the
  reports branch): from a clip's right-click menu ("Add graphics…") or "Add graphics next" at the end of Edit my
  recording (`editor/GraphicsOverFootage.tsx`). The editor sends the recording's words as they now play (cuts made,
  `core/beats.ts recordingWords` → `wordLines`), so a graphic can never belong to cut words; a file with no transcript
  is transcribed first. The job finds candidates in code (`beatCandidates`: numbers as said, spoken lists, announced
  lists, comparisons), asks the space's AI once, from text only, which moments get a graphic and its few words
  (`ai/graphics.ts`, stat / list / compare / bars / timeline / term), cleans the answer (`normalizeGraphic`) and keeps
  graphics 15 s apart and out of the first 2 s (`spaceBeats`; the person's own are never switched off). Without a
  usable AI the numbers and spoken lists code found are offered, with a note. It also returns the space's copies of
  the kit's three "pop" takes, 9 dB under a built video's level. The dialog: the moments (switch off, change kind or
  words, add one at the playhead), stills of each graphic on the person's own frame drawn by the preview renderer, then
  one change that puts them on (`core/overlays.ts applyGraphics`): shape and text tracks above the footage and below
  the captions, each graphic a card in the brand kit's colours with its rows laid out for the card (`panelRows`: text
  sized to the canvas, 30 at 1080p the smallest, shrunk to fit no further than three quarters; one text per row with
  its number or bullet coloured in it, so a list adds a handful of tracks; `revealTimes` from `core/sceneLayout.ts`,
  moved from the server so both use it, times each row to its words), a side panel (a third of a
  landscape frame, either side) or a band low down, shown from just before its words for 4–12 s and never into the
  next; a sound track lands each take on a graphic's arrival. The editor's Help has a "Graphics over footage" tab.

  **Part 2b, where the person is** (6 Dec 2026): the editor sends the recording's first video file (`look.assetId`);
  the job asks the space's AI once, with the file's filmstrip (ten frames from across it, made on upload), where the
  person is (`FramingSchema`: head-and-shoulders box as fractions of one frame) and keeps the answer on the asset
  (`meta.framing`, no migration: the JSON column). Without an AI, or one that can't read pictures (OpenRouter is text
  only), `core/framing.ts framingFromFrames` guesses from the filmstrip in grey: detail plus change between frames, so
  a still bookshelf loses to a moving person; a 'picture' guess is redone each time, an 'ai' answer reused.
  `beatsForFraming` puts side panels on the free side (`freeSideOf`; neither free: a lower band); the stills say where
  the person is and flag one covering the head (`faceCovered` over `headOf`, the upper 55 % of the box, more than
  `COVER_LIMIT` 15 %; only when the recording has the canvas's shape). A third layout, **whole screen**: an opaque card
  over the footage with the same rows 1.45× larger in a centred column; the AI may set `whole_screen` for a graphic with
  parts (never a number or a term), at most one in two minutes (`SCREEN_GAP`), and the person can pick it on any still.

  **Part 2c, pictures drawn by the AI** (7 Dec 2026): a beat kind `picture` (`{description}`) for something you can
  picture but not write. The beat-map AI may suggest two at most (`MAX_PICTURES`), offered **off** (they cost money);
  the person can also make any moment one. On the stills, "Draw it" posts `/api/ai/recording/graphics-picture`
  (`ai/graphicPicture.ts`, job `ai.recording.picture`): the space's **animation** model writes the drawing with
  `writeDrawing(..., { overlay: true })` (`OVERLAY_GUIDE`: the canvas is clear, no background, a sticker's halo so it
  reads over any picture, no headline or caption bands) on `env.transparent` (`media/drawing.ts`: the canvas is cleared,
  not filled; the frames the model looks at are composited on grey), at `core pictureSize` (its box's shape, ≤ 1080),
  and `stillOfDrawing` returns one frame at 82 % as a small WebP that keeps its alpha. The code and environment stay in
  the job's result (`dto.ts jobDto` leaves them out for this kind). Putting the graphics on posts
  `/graphics-picture/render` (job `ai.recording.picture.render`): the still job's drawing (this space's only, else
  "draw its still again") rendered at the graphic's length to **VP9 with alpha** (`renderDrawing` on a transparent env
  pipes PNG frames, `yuva420p`), made a project asset (`meta.generated.kind 'drawn'`, `meta.alpha` from processing) and
  placed by `core/overlays.ts pictureItems`: a silent video item fitted into `pictureBox` straight over the footage in
  a side panel, on an opaque card on the whole screen (never a band: `layoutsFor`; neither side free: the whole screen).
  The price shown is `drawnTokens('clean')` on the space's animation model (an estimate; overlay drawings are unmeasured).
  The sandbox needs the export's Chrome; without it the still job fails with the usual 503.
- **A finish check** (roadmap step 3, part 3a, 7 Dec 2026; plans/finish-check.md on the reports branch): after an export,
  what is wrong with the finished video, each at its second, with a fix for that second only. Two halves:
  `core/finishCheck.ts checkProject` (pure, free, run **in the editor** on the project as it is now, so a fix takes its
  finding away at once): a gap of 1–5 frames where no clip fills the picture or a clip under 3 frames (`flash-gap`,
  `flash-sliver`), a clip edge inside a word of its transcript (`cut-mid-word`, fixed by trimming to the nearer pause
  the clip can reach), a caption over 20 letters a second or under 0.7 s (`caption-fast`), a caption of 3+ words whose
  words aren't heard there (`caption-words`, compared with the transcripts of the clips heard, not a new transcript of
  the export: its words, or removed when nothing is said), text off the frame or, on a 'shorts' preset export
  (`ExportRequest.preset`, new) or a vertical project, outside what TikTok, Reels and Shorts all leave clear
  (`core/safeZones.ts`, moved from the editor; `text-outside`, `text-unsafe`, `caption-unsafe`; text size is estimated
  from the font size), letters `glyphReport` can't draw (`missing-glyph`), a graphic over the head in a recording whose
  framing is kept (`face-covered`; the graphic's pieces mirrored to the other side), a caption over a graphic, and a
  scene of a video made from an idea whose made visual has no asset (`stand-in`, located by its narration's asset
  name `s01 · …`). `applyFixes` makes the ticked fixes latest-first (a main-track trim moves what follows), one commit,
  one Undo. The server's **`export.check`** job (`render/finishCheck.ts`): the export file read locally, one ffmpeg pass
  (`scale=320`, `blackdetect`, `freezedetect` ≥ 1 s, `silencedetect` -50 dB ≥ 0.6 s, `astats`) plus `measureLoudness`
  when the export didn't normalise; `core fileFindings` keeps black and still picture only where the timeline's main
  picture is a clip at full opacity (not a fade, a dip or a freeze frame; still stretches minus black ones), silence only
  where 0.3 s+ of transcript words should be heard, clipping (peak ≥ -0.1 dBFS) and a mix under -24 or over -9 LUFS
  (those two fixed by exporting again with the loudness set). Up to 8 black or still stretches are looked at again in
  their clip: its proxy first, then, when that isn't, the file the export was made from (`renderMediaKey`; since 22 Dec
  2026: a proxy's half-second keyframes flicker in a still picture, so a recorded website's hold was called a fault). A
  clip black or still there drops the finding. The result carries the export's
  request (Export again), the framing of the project's recordings, `changedSince` and notes; no database change. Web:
  `editor/FinishCheck.tsx` (Export ready's Check this video, the export dialog's "Check it when it's done" →
  `startExport(..., {check})`, the previous exports' check button, the Exports page → `/edit/:id?check=<exportId>`,
  Producer's "Open and check it" → `?check=timeline`, the timeline alone); a reframed export's placement findings are
  measured in its shape and have no fix. Not in 3a: the AI's look (3b), rendering only the changed seconds (3c), sound
  effects louder than the voice.
  **Part 3b, the AI's look** (7 Dec 2026): `POST /api/exports/:id/look` → job **`export.look`** (`render/finishLook.ts`).
  `core lookPlan`: a frame every 2 s from 1 s in (spread further on a long video to fit 40 sheets), nine to a sheet;
  one ffmpeg pass (`-ss every/2`, `fps=1/every`, each frame fitted in a 480×270 box (a tall one 270×480, square
  360×360), `tile=3x3`) makes the sheets, each labelled with its frames' seconds. They go to the space's **script** AI
  (`requireProvider(ws,'script')`, metered in Usage like every call; `effort: 'low'`) with what is said by the second,
  what `checkProject` already found ("don't report these"), and a fixed answer (`LookAnswerSchema`: second, kind
  unreadable / spelling / picture / colour / other, one sentence, sure, and for spelling the word as shown and as it
  should be). `core lookFindings` shifts by the export's range, keeps a thing said twice at one second once, drops one
  past the end, and gives a misspelt word found as a whole word in exactly one shown text or caption on screen then
  its fix (a `text` / `caption-text` op); unsure = "worth a look". Price: `core lookPrice` (tokens from the sheet
  count, ~1,600 a sheet; about $0.28 for ten minutes on Opus 5.5, $0.08 for one), shown on the button; the web treats
  the space's script AI as usable only when its provider can run (`usableScriptAi`: the server's own AI named without a
  key isn't). The dialog's "Have the AI look at the frames" row, its progress, "The AI looked at N frames", a failure
  said plainly with "Ask the AI again"; a fixed look finding is hidden until Undo (`lookFixed`). Not on a sound file or
  the timeline alone.
- **Rules for the space ("Memory", roadmap step 4, part 4a, 7 Dec 2026)**: a person saves a correction once and every
  AI in the space follows it. Migration **v23** `space_rules` (words, `where` = everywhere / writing / graphics /
  cutting / drawings / check, `on`, `source` jsonb = where it was saved from, `created_by`); `routes/rules.ts`,
  `services/spaceRules.ts`, pure rules in `core/spaceRules.ts` (`rulesFor`, `rulesBlock`, `withRules`, `similarRule`,
  `rulesProblem`). **One door:** `getProvider` / `requireProvider(scope, feature, { rules: area })` wraps the provider
  (`followRules`, `ai/provider.ts`): every `structured` / `runAgent` call gets the block after its `system`, and
  `write` gets it through `WriteRequest.rules` (added by the server; a client's is stripped by the route's schema), which
  `writePrompt` appends. The block is "Rules this space has set. Follow them, unless the person's request here says
  otherwise:" and the rules numbered, oldest first; `provider.rulesFollowed` is the count, returned as `rules` on the
  writer's `done` event, the assistant's result, the script job's result, `BeatPlan`, `CutPlan` and `LookResult`.
  Areas: writer route, idea and recording scripts → writing; graphics plan → graphics; cut of a recording → cutting;
  drawn scenes and pictures over footage → drawings; the AI's look → check; the assistant → every rule that is on.
  Not given rules: the framing look, stock checks, the operator's shared media library, "Word it as a rule". The
  assistant's tool `offer_rule` saves nothing: its offers come back as `AssistantResult.offers`, cards the person
  presses. Bounds: 30 rules a space, 240 characters a rule, 2,000 characters for the rules that are on together
  (refused on saving or turning one on, never cut in silence). The web: "Save as a rule" (`shell/rules/SaveRule.tsx`)
  beside the rewrite box, each assistant message, the brief's notes and Voice Studio's writer; Settings → Rules for the
  AI (`shell/rules/RulesSettings.tsx`); "Followed this space's N rules"; Help → What Producer remembers.
- **The graphics library ("Memory", part 4b, 7 Dec 2026)**: every graphic put on with Add graphics is kept in the space's
  library, once. Migration **v24** `space_graphics` (`key` = core `graphicKey`: the kind and words with case and
  punctuation set aside, a term by its words, a picture by its description; unique per space; `graphic`, `layout`,
  `picture` = its animation's asset, still and rendered length, `drawing` = the picture's code and env copied from the
  still's job, since jobs are pruned; `source`, `uses`, `last_used_at`); `routes/spaceGraphics.ts`,
  `services/spaceGraphics.ts`, pure parts in `core/spaceGraphics.ts`. Putting the same graphic on again (by its id, or
  the same key) counts a use. Up to 500 a space; past that `full` counts what wasn't kept (the editor says so). **Offered
  first:** the graphics plan (`ai/graphics.ts`) reads the library, shows the AI the 40 most used as G1… (`saved` in its
  answer), reuses a pick only when it fits what is said (`savedFits`: a number only when that number is said, most of
  its words heard), and matches the rest by code (`offerSaved`, also with no AI). A matched moment carries
  `Beat.library` and `replaced` ("Make a new one"); a saved picture comes on, drawn, with its asset, and is rendered
  again at another length from the library's drawing (`savedId`, no AI), else used at its own length. Cards are data,
  drawn in the brand's current palette wherever they go. The web: "From your library: saved 3 Dec" in Add graphics,
  the Done step says what was kept; Media → Graphics in the editor (`editor/LibraryGraphics.tsx`, + puts one at the
  playhead); Library → Graphics (`shell/library/GraphicsTab.tsx`, rename and remove). Rules and graphics are removed
  with their space (`purgeWorkspace`).
- **Rules suggested from corrections ("Memory", part 4c, 7 Dec 2026)**: migration **v25** `space_corrections` (`kind`
  `note` | `graphic-off`, `text` = the words as typed (≤ 500) or the graphic kind, `where`, `occasion` = what was
  corrected, `source`, `dismissed`); `services/spaceCorrections.ts`, routes in `routes/rules.ts`, pure parts in
  `core/spaceCorrections.ts`. Kept by the web where a person corrects the AI: the rewrite box (typed words, and the quick
  rewrites as ready-worded rules; occasion = project + scene), Voice Studio's writer (occasion = the script, new after
  Clear), a brief's notes when the script is written (occasion = the project), and in Add graphics a kind of graphic
  every one of which was turned off (occasion = the project). `suggestRules` groups them by code (no AI): a note given
  on 2 different occasions (`sameNote`: the words that say what is asked, "less"/"more"/"not" kept with the word they
  turn), a graphic kind turned off on 3; the last 90 days of the space's last 300; never a group with one put aside
  (`dismissed`: "Not now", or a rule saved from it with `corrections` ids) or like a rule already there, on or off.
  `POST /rules/corrections` answers with the suggestion the correction belongs to, shown where it was made
  (`shell/rules/SuggestRule.tsx`); `GET /rules/suggestions` lists them for Settings → Rules for the AI (none for a
  viewer). The assistant's messages are not kept (most are edits, not corrections); it still offers a rule itself when
  asked to remember, or on a repeat in the conversation (4a). Removed with the space.
- **Named shots ("Motion-graphics breadth", part 5a, 8 Dec 2026)**: eight shots (`core/shots.ts` `SHOTS`: push-in,
  pull-back, orbit, build-up, count-up, side-by-side, follow-path, hero), each for the drawing families it suits (2D,
  the 3D stage, Blender; Lottie has no camera, so no push-in, pull-back or orbit). A drawn scene's visual carries
  `shot` (absent: the drawing AI chooses, as before). The idea writer is shown the style's shots (`drawnGuide`) and
  answers one per drawn scene (`shot`, caught to `auto` when missing); `varyShots` keeps them where the style can use
  them and never the same twice in a row. The drawing prompt gets a SHOT block (`ai/drawn.ts` `shotBlock`: the shot's
  direction and how to call its camera), none for a drawing over footage. The camera moves are ready-made and the same
  every time: `env.camera2d(t, shot, { start, end, focus, path, amount })` (a scale and offset that never show past the
  frame's edge) and the 3D stage's `s.shot(shot, t, { start, end, target, camera, path, amount })`, both from
  `media/shotCamera.ts` (`SHOT_JS`, put in every drawing page); Blender's `env.shot(st.camera, shot, …)` keys the
  camera from the same table (`blender/harness.py` `SHOT_POSES`, held equal by a test via `harness.py --shot`). A
  drawing's `ask` (how an earlier one is found again) includes its shot when it has one, so another shot is drawn
  again and the same one is found. Producer's script has a Shot choice per drawn scene (`ProducerWizard.tsx`
  `VisualEditor`; `withShot` drops the drawing). No AI cost beyond a few lines of prompt.
- **Finish: glow and depth of field for 3D ("Motion-graphics breadth", part 5b, 8 Dec 2026)**: three finishes
  (`core/finish.ts` `FINISHES`: Clean, Soft glow, Cinematic; `FINISH_LOOK` gives each a glow and a focus strength).
  Each 3D style has its own (studio3d Cinematic, clay3d Soft glow, isometric3d Clean, Blender Soft glow); 2D and Lottie
  have none. A drawn visual carries `finish` only when the person chose one (`finishFor` falls back to the style's).
  The finish is applied after the drawing, at render time: produce.ts puts `env.finish` (absent for Clean) in the
  drawing's env and in its `drawnKey`, so another finish renders the same code again with no AI, and Clean and every
  older clip keep their key. In the 3D stage (`media/drawing.ts`, `FIN`, `finishPasses`, `finishFrame`): the frame is
  drawn to the canvas as before and copied; the scene is drawn once more at a quarter for both effects (each material
  as the light it gives off, emissive x intensity, black otherwise, with a depth picture beside it; lines, points and
  sprites only hold depth); glow is that light blurred once and added; depth of field is one pass writing the soft
  colour, its weight and the least blur round each spot (three outputs, GLSL3), one blur round of the first two, and
  the final pass mixing by the third, with the focus on `stage.focus(obj)`, else the shot's target, else the middle of
  what the stage holds; the painted backdrop softens through a quarter-size 2D blur. `s.glow(k)` scales the glow for a
  frame. three's EffectComposer was measured and left out: its base pass alone doubled 1080p frame time on the
  software renderer (bloom 1255 ms, bokeh 1910 ms against 396 plain). Measured the same way (a small studio scene at 1080p, ms per frame, finishes interleaved; runs vary by about 50 ms, so the long run's three rounds count): Clean 422, Cinematic 620, 1.47x (rounds 1.54, 1.43, 1.44); Soft glow 1.17x (two shorter rounds). The approved limit is 1.5x. A first version with separate passes measured Cinematic at 1.9x; what brought it down was fewer passes and a lighter final pass, not lower resolutions. A small scene is the hard case: the passes cost about the same whatever the scene holds, so a fuller scene should come out nearer Clean. Blender
  (`blender/harness.py` `apply_finish`): a Glare node in the compositor for glow, the camera's depth of field on
  `env.focus(obj)`, else the shot's target, else the stage's middle; the harness prints `PS_FINISH` when it skipped
  either (not yet run in real Blender). The drawing prompt gets a FINISH block (`ai/drawn.ts` `finishBlock`: only
  'glow' materials glow; how to set the focus; don't build the effects yourself). 2D drawings get `env.glow(ctx,
  colour, px, paint, strength)`, the canvas's blurred shadow in a colour (Neon in 5d is built on it). Producer's script
  has a Finish choice per 3D scene (`VisualEditor`, `withFinish` keeps the drawing); Help → Shots and finish explains it.
- **On the beat ("Motion-graphics breadth", part 5c, 8 Dec 2026)**: when a video has music, the parts of a diagram,
  a motion scene, an animation or a graphic over footage appear on the music's beat near the word that names them,
  moved at most 0.15 s (`core/onBeat.ts` `BEAT_WINDOW`) so the words still lead. `onTheBeat(times, beats, { from, to,
  gap })` moves each time onto the nearest beat within the window, else leaves it, and undoes any move that would bunch
  two reveals closer than `revealTimes`' 0.35 s or take one before the scene settles or past its last reveal.
  `revealTimes` applies it when its `SceneFrame` has `beats`, and records each reveal's time on the words and where it
  went (`frame.reveals`); `markReveals` stamps each laid-out part with `item.reveal = { at, off, t, lo, hi }` (its
  leader's time on the words, its offset after the leader, where it was put, the scene's bounds). Where the beats come
  from: composed music keeps the composer's own grid (`ai/soundtrack.ts` `composerBeats`: quarter notes at its bpm,
  starting again on each section it wrote, from the compose reply's `bpm` and `sections`), saved in the asset's
  `meta.beats` and given to the editor as `Asset.beats`; anything else (library songs, uploads, music composed before
  5c) has its beat read from the waveform (`detectBeats`, then `beatGrid`: a tempo fitted 60–180 bpm, the even grid when
  at least 70% of the gaps between onsets are whole beats and most onsets are near it, else the onsets as they are).
  `musicBeats(p)` is every music clip's (the Music track, or an asset with beats), trim and speed applied. Assembly now
  makes the music before the visuals (`makeVideoMusic`; the cuts depend on the voices alone) so drawings get it:
  `sceneBeats` gives each drawn scene its beats from the scene's start as `env.beats`, with `env.beatNear(t, within =
  0.15)` in the sandbox, and the drawing prompt says to land entrances on the beat near the word and keep any pulse
  small. The beats are not in `drawnKey`: a drawing keeps the timing it was drawn with until it is drawn again, and its
  visual carries `beat: true` (the script's card says so). The brief's `onBeat` (default on with music; accepted by the
  assemble route's schema) and the project's `onBeat` (the music clip's switch) turn it off. In the editor
  (`editor/beatActions.ts`): the music clip's panel has the switch (off: every part back on its word, `retimeReveals(p,
  null)`; the brief follows) and a Retime button; its menu has "Retime to the music" (`retimeReveals(p, musicBeats(p))`),
  which moves only reveals still where Producer put them (`untouchedReveal`: start equals `reveal.t`). Graphics over
  footage get the project's music beats in `applyGraphics`. Help → "Shots, finish and the beat". Scene cuts are not
  moved to the beat (not in this step).
- **New drawing styles ("Motion-graphics breadth", part 5d, 8 Dec 2026)**: Pixel art (`pixelart`), Neon (`neon`),
  Papercut (`papercut`) and 3D chart (`chart3d`) in `DRAWING_STYLES`, each with its paper, ink and recipe in
  `DRAWING_RECIPES` (`ai/drawn.ts`). 3D chart is a 3D style (`is3dDrawingStyle`: the 3D stage and guides, the 3D shots,
  its own finish Soft glow); the other three are 2D drawings with the people guide. New sandbox helpers
  (`media/drawing.ts`, told to every drawing): `env.pixels(ctx, cols, paint)` (a small canvas laid over the frame with
  no smoothing, cleared each frame), `env.steps(t, fps)` (motion in steps), `env.beatPulse(t, len = 0.2)` (1 on a beat
  falling to 0; Neon multiplies its light by 0.88 + 0.12 × pulse), `env.countUp(t, start, value, dur = 1.2, decimals)`
  (eases out to the value, its last tick on the beat near the end; the Count up shot names it) and
  `env.papercut(ctx, depth, paint, { pan, shadow })` (a paper layer's shadow, softness and parallax by depth). No fonts,
  images or other assets are bundled. Help → "Shots, finish and the beat" lists them.
- **Maths in drawings ("Cut-outs, websites, physics and maths", part 6a, 9 Dec 2026)**: drawn scenes can write formulas
  and draw graphs, in every style but Blender. `env.math(tex, { size, inline })` turns TeX into shapes with MathJax 3
  (`mathjax-full` 3.2.2, Apache-2.0, bundled to `vendor/mathjax/mathjax.js` by `scripts/build-mathjax.mjs`; its own glyph
  outlines, no fonts) and draws them on the canvas: `f.draw(ctx, x, y, { align, baseline, progress, color })`, `progress`
  writing it on symbol by symbol, left to right. A TeX mistake (a missing brace, an unknown command) throws with
  MathJax's reason, so the AI's fix loop corrects it rather than a red error showing. `env.graph([x0, x1], [y0, y1], box)`
  maps a graph into a box (axes with ticks, `plot` drawn on from the left with gaps where f isn't finite, `dot`, `line`,
  `area`, `X`/`Y`); `env.tracker(t, start, from, to, dur)` slides a value, landing on the beat. The page loads MathJax
  only when the code says `env.math` (`usesMath`; ~1.7 MB). New style **Blackboard maths** (`mathboard`: chalk on
  #1f2b28, the accent for what changes). The script writer is told a drawn scene can show a formula or graph; the
  drawing is told never to invent a number. Help → "Shots, finish and the beat" → "Maths in drawings".
- **Physics in drawings ("Cut-outs, websites, physics and maths", part 6b, 9 Dec 2026)**: drawn scenes can move things
  with real physics, in every style but Blender. matter.js (2D) and cannon-es (3D), both 0.20.0 and MIT, are bundled
  with our recorder (`vendor/physics/entry.js`) to `vendor/physics/physics.js` by `scripts/build-physics.mjs` (212 KB,
  loaded only when the code says `env.physics` or `env.physics3d`, `usesPhysics`). Frames are drawn in any order, so the
  simulation never runs frame by frame: `env.physics(name, build, { seconds, gravity })` runs the whole of it once, the
  first time a frame asks (named, like `env.memo`), at a fixed 60 steps a second, records every body's pose at each step,
  and answers `body.at(t)` from the record (interpolated between steps): the same motion every time, at any frame size
  (the 2D world is always 1080 units high inside). 2D is in the frame's pixels: `w.box`, `w.ball`, `w.poly`,
  `w.ground(y)`, `w.walls()`, `w.pin` (a pendulum), `w.link`; `w.drop(body, at)` holds a body until its time, then lets
  it go, `w.spawn(body, at)` makes it appear then, `w.push(body, at, vx, vy)` sets its speed, all times usually from
  `env.wordAt` (a time that isn't a number throws, so a missed word is fixed rather than everything falling at 0).
  `world.draw(ctx, t, paint?)` fills each body (the accent, an ink outline) or calls the drawing's own paint at the pose.
  3D is in metres on the stage (`w.box([w, h, d], pos)`, `w.ball`, `w.cylinder`, `w.ground()`), and
  `body.apply(mesh, t)` poses a three.js mesh. Up to 300 bodies and 60 s; a simulating drawing's first frame may take
  30 s (it runs the simulation). The script writer is told a drawn scene can show things falling and bouncing.
  Help → "Shots, finish and the beat" → "Physics in drawings".
- **What's new (asked for on 9 Dec 2026)**: a banner at the top of the app lists the changes made since the person
  last closed it, and a window ("See what's new", or the account menu → What's new) has two views, "Since you were
  last here" and "This week", each change with when it went live and where to find it. The changes are a list in
  `packages/core/src/whatsNew.ts` (add an entry with every release people would notice: `at` is the deploy commit's
  time); when they last closed it is `users.whats_new_seen_at` (migration v26), so it follows them between devices.
  Closing the banner, or Got it in the window, marks everything shown as seen. `shell/WhatsNew.tsx`.
- **A website as B-roll ("Cut-outs, websites, physics and maths", part 6c, 9 Dec 2026)**: a public page the person
  gives, recorded as a smooth scroll that holds on the headings and pictures the narration names as it names them (by
  code by default, free: `planScroll` matches the narration's words to the page's h1–h3 and pictures' alt text or captions, only
  ever scrolling down, at most every 1.2 s; with no match it reads down the page holding on headings; or, with `ai`
  ticked, the space's AI names part/word pairs, `ai/webSections.ts`, that code turns into the scroll by the same rules,
  choosing itself when the AI isn't there). A scene's **Show a
  website** visual (`SceneVisual` kind `website`, recorded inside the assembly at the video's size for the scene's
  length, reused while the address and narration stay the same; never chosen by the writer) and a graphic over footage
  (`BeatGraphic` kind `website`, the person's only, never kept in the library; `POST /api/website` → job
  `media.website`, recorded when the graphics are put on). The person must tick that the page is theirs or one they have
  the right to show (`confirmed`; refused without). `media/webCapture.ts` opens the page in its **own** headless Chrome
  (not the drawing sandbox): downloads denied, pop-ups and dialogs closed, only http(s)/data/blob requests, a cookie
  banner's Reject/Only necessary clicked (in frames too) or the banner hidden, a sign-in wall or human check refused
  with a plain sentence, 15 screens at most, 8 minutes and 150 MB in all; frames are screenshots piped to ffmpeg (H.264,
  30 fps). Safety is `media/webGuard.ts`: the address is checked before Chrome starts and every request goes through a
  loopback proxy that resolves the name itself, refuses loopback, private, link-local (cloud metadata), CGNAT,
  multicast and documentation ranges (IPv4 inside IPv6 unwrapped), other ports than 80/443/8080/8443, user names in
  addresses and plain WebSockets, and connects to the address it checked (no DNS rebinding). Needs the export's
  Chrome (`GET /api/website` says; the capabilities list `website` only then). Help → "Graphics over footage" →
  "Showing a website".
- **Cutaways (step 9, part 9a, 11 Dec 2026)**: a moment of graphics over footage can be a cutaway, `BeatGraphic`
  `{kind:'cutaway', search}` (core `beats.ts`): a few seconds (`CUTAWAY_SECONDS` 3–6) of footage over the whole screen,
  silent, the voice going on. The graphics AI picks them in the same answer as the graphics (`AI_BEAT_KINDS`; `search` is
  two to six plain words of what is literally in the shot); `spaceBeats` keeps them out of the first 5 s and 30 s apart
  (`CUTAWAY_LEAD`, `CUTAWAY_GAP`), on top of the graphics' own spacing. `POST /api/cutaways {projectId, search, said?,
  seconds, avoid?}` (editor) → job `media.cutaway` (`media/cutaway.ts`): `findStock` (the stock libraries in order, the
  space's AI looking at up to six results, `avoid` skipping the addresses already used for Another), a clip first, else a
  photo; kept in the project's media with its credit and what was passed over → `{asset, credit, passedOver, url,
  photo?}`. `GET /api/cutaways` → `{available, why?}`. The footage sits on the beat (`Beat.footage`, used while its
  `search` is the graphic's); `cutawayItems` in `overlays.ts` lays a clip as a cover-fit silent video from 0.5 s in, or a
  photo with a slow push (scale 1 → `CUTAWAY_PUSH`). In the window, the stills' **Find it now** / **Another**, else found
  when the graphics go on; never kept in the graphics library. A cutaway turned off again and again is offered as a rule.
  **Part 9b (11 Dec 2026)**: the graphic keeps a `source` (`library` | `ai`; absent = stock) and footage counts only while
  its words and source are the graphic's (`footageFor`). `source: 'library'`: the media library's made clips ranked by the
  plain words their titles and prompts share with the search (`libraryClipsFor` in core `mediaLibrary.ts`, a title word
  twice), skipping `avoid`'s `library:<id>`; none sharing a word is a 404 before any job (no unrelated clip), else the
  space's copy (`addLibraryItem`). `source: 'ai'`: 400 without a video model (`generationCapabilities`), else
  `makeAiClip(cutawayPrompt(search))` at the cutaway's whole seconds and the project's shape, origin `ai`, counted on Usage
  by `generateVideo`. The window offers each only where the space has it (`GET ?workspaceId` → `sources`) and says an AI
  clip's price first (fal's price a second × seconds; Gemini: billed to the space's Google key).
  **Part 9c (11 Dec 2026)**, web and core only: Edit my recording's Done step has **With cutaways** (off to start) beside
  Add graphics next; unticked, `openGraphics({cutaways: false})` lists the AI's cutaways switched off. Make shorts opened
  from a clip's menu takes the edit's cutaways over that recording (`cutawaysOver` in core `shorts.ts`: items named
  `Cutaway · …`, placed by the source second they start over) and `shortProject({cutaways})` lays those inside each
  moment over the same words (`timelineAtSource` on the cut pieces) on a `Cutaways` track under the captions and hook,
  cut at the short's end, none under 1.5 s.
- **Record in Producer (roadmap step 10, parts 10a and 10b, 11 Dec 2026)**: New video → Edit my recording → **Record now**
  (`shell/RecordNow.tsx`, `lib/recorder.ts`): camera, screen with the microphone, or screen with the camera drawn into a
  round bubble (a canvas fed by a worker's timer, so it keeps drawing behind other windows). MediaRecorder in the first
  format the browser has (WebM VP9/VP8, else MP4), 5 Mb/s, a piece a second kept in IndexedDB (`producer-recordings`) so a
  closed tab offers what was left; at most 60 minutes. Use this recording is the ordinary upload, then Edit my recording.
  The teleprompter scrolls at a set pace (core `prompter.ts`; Space holds it, ↑ ↓ change it). Write it for me is job
  `ai.record.script` (`ai/recordScript.ts`, `routes/record.ts`): one structured answer from the space's script AI with the
  writing rules, `tidyScript` keeps only the words to say; the price is shown first (`scriptPrice`). Browser-only: the
  server sees an ordinary upload.
  **Part 10c (11 Dec 2026), the desktop app (0.9.1)**: `apps/desktop/src/capture.ts` lists screens and windows
  (`desktopCapturer`, the app's own windows left out) for Record now's chooser (`shell/ScreenChooser.tsx`), hands the
  chosen one to the page's getDisplayMedia (`setDisplayMediaRequestHandler`, local pages only, only what was chosen),
  and answers where the mouse is as a share of a chosen whole screen. The camera is now allowed for local pages.
  Record now polls it ten times a second while a Screen recording runs (by the recording's own seconds); core
  `cursorZoom.ts` finds where it settled (`focusSpans`) and makes the zoom (`zoomCurve`, 1.8×, eased, pans between
  close spans), which `editor/cursorZoomActions.ts` puts on the recording when Edit my recording opens on it
  (`applyCursorZooms`, keyframes by source time, so the cut keeps them in place). Clicks aren't seen: Electron has no
  global mouse-click event without a native module.

**Other languages, part 11a (11 Dec 2026): captions translated.** The Captions tab's Translate… (`editor/TranslateCaptions.tsx`)
sends the shown track's lines (core `linesToTranslate`) to `POST /api/captions/translate` (`routes/captions.ts`), one
`ai.captions.translate` job per language (`ai/translateCaptions.ts`): batches of 40 lines with their ids to the space's
script AI (writing rules), each answer checked by core `checkTranslation` (every line once, with words; nothing it didn't
ask for), the missing lines asked once more. The editor makes the language's caption track with the original's timing
(core `addTranslatedTrack`, long lines split over their own time by `splitForWidth`), one undoable edit per language.
Exports (unless captions are left out) keep a caption file per language (core `languageCaptions`, asset meta
`captionLanguages`), and the post kit adds them as "name.<lang>.srt".

**Other languages, part 11b (11 Dec 2026): the server hears other languages.** Production keeps the English-only
`ggml-small.en.bin` for English and adds `ggml-small-q5_1.bin` (multilingual, 190 MB) as `WHISPER_MODEL_MULTI`
(`config.ts`, the Dockerfile's whisper stage). `ai/whisper.ts`: `multiModel()` is the main model if it is multilingual,
else the second one; a language asked for that isn't English goes to it; none asked for, whisper.cpp `-dl` on the first
30 s (`detectLanguage`, `heardLanguage`) says which, English then goes to the English model, anything else (or a
language it couldn't tell) to the multilingual one. `/api/ai/transcription` names both models. Shorts and Ready to post
tell the AI the recording's language and to write in it (`ai/spokenLanguage.ts`).

**Other languages, part 11c (11 Dec 2026): dubbing.** The Captions tab's **Dub…** (`editor/DubCaptions.tsx`, shown on a
caption track whose language isn't one the recordings speak) sends the track's lines with their times (core
`dubLines`) to `POST /api/captions/dub` (`routes/captions.ts`) → job `ai.dub` (`ai/dub.ts`). Each line is spoken by
Gemini's speech model on the space's own Gemini key (`ai/generate/speech.ts`: the Interactions API with
`response_format: {type: 'audio'}` and `generation_config.speech_config: [{voice}]`; `gemini-3.8-flash-tts`, then
`gemini-3.8-flash-lite-tts`; the `speech` kind in `generate/capabilities.ts`, reported as `speech` in
`/api/ai/produce/capabilities`). A line longer than its caption is sped up (`atempo`, at most core `DUB.maxSpeed` 1.15),
then runs on. One ffmpeg `filter_complex` delays every line to its time and mixes them into an AAC asset whose
transcript is the lines as placed. The editor places it with core `placeDub`: a new audio track "Dub · <Language>",
tracks with someone speaking on them duck under it (`DUB.duck` 20 dB, a deeper duck kept), earlier dubs muted, the
language's captions shown, one edit. The price (core `dubPrice`, words → seconds → 25 audio tokens a second at Google's
rate, $9 per million until 1 Jan 2027, then $18) is on the button. Not on the Usage page yet. Twelve of Gemini's 30
prebuilt voices are offered (core `DUB_VOICES`); cloned voices stay in desktop Voice Studio. `withoutKey` now also
strips the key from an SDK's own errors (Lyria's too).

**Publish through Publisher, part 12b (11 Dec 2026).** A space owner connects the space to MeYouSocial Publisher in
**Settings → Publisher** (`shell/publisher/PublisherSettings.tsx`): Publisher's address (an https origin, core
`publisherOrigin`) and a write token Publisher made (`mys_…`, core `publisherTokenProblem`), sealed with SECRETS_KEY and
bound to the space (`publisher_links`, migration v29; `apps/server/src/publisher.ts`). Saving and **Check** call
Publisher's `GET /api/v1/social-posts` (its workspace's name and connected accounts) and keep the answer or the reason
on the link; every call to Publisher goes through the address guard (`media/webGuard.ts` `checkAddress`: a public name,
every address public) with `redirect: 'error'`. **Send to Publisher** in Ready to post (`shell/publisher/SendToPublisher.tsx`;
`GET /api/exports/:id/post` now also answers `send: {connected, problem, published}`, null on desktop) →
`POST /api/publisher/exports/:id/send` (editor) → job `publisher.send`, which posts core `publisherBody` (`externalId`
`producer:<exportId>`, the first title, the description + hashtags it lacks, the platforms' captions, `videoUrl`) to
Publisher's `POST /api/v1/social-posts` and keeps Publisher's answer on the export (`exports.published`, v29; the post's
address is Publisher's own only when it is on Publisher's origin). `videoUrl` is a link this server signed for an hour
(HMAC with a key derived from SECRETS_KEY, `derivedKey`): `GET /api/publisher/exports/:id/file?exp&sig` serves the file
itself (never a redirect to storage: Publisher refuses redirects), 30 fetches an hour. Its address is PUBLIC_URL, else
the https host the Send was asked on (`publicBase`). Publisher takes MP4/WebM up to 60 MB (core `sendProblem`); the
desktop edition can't send (Publisher couldn't reach it). Make shorts' **Send all to Publisher**
(`shell/publisher/SendAll.tsx`, after Export all with Write their posts) sends each short that has its words in turn. Connecting and disconnecting are on the space's Audit tab.
The contract is `docs/integrations/publisher.md`.

**Let an agent drive Producer, part 13a (12 Dec 2026).** **Settings → Agents** (`shell/agents/AgentSettings.tsx`) makes
keys that let Claude, or any AI app that speaks MCP, read and edit one space as the person who made them
(`agent_keys`, migration v30). `POST /api/mcp` (`routes/mcp.ts`, before the session middleware) speaks the 2026-07-28
protocol and the ones before it; the tools (`agents/tools.ts`) are the editor assistant's with a project id, plus listing,
reading transcripts by numbered lines, making a project and putting media on it. Every change is one version named after
the key; nothing spends the space's AI or deletes a project or media. Part 13b (`agents/finish.ts`): shorts from the agent's own
moments, exports, share links, the words to post and Send to Publisher. Part 13c (`agents/oauth.ts`, migration v31): Claude, ChatGPT and Claude Code sign
the person in on `/connect` instead of taking a key. All of it: `docs/integrations/agents.md`.
- **The speaker cut out ("Cut-outs, websites, physics and maths", part 6d, 9 Dec 2026)**: Remove background works with
  nothing installed. `media/matting.ts` runs MODNet (portrait matting, Apache-2.0, `vendor/modnet/modnet.onnx`, float32,
  hash tested; it measured faster than the 8-bit export on the processor) through `onnxruntime-node` on the server's CPU
  whenever `BG_REMOVAL_CMD` is unset (a command, when set, still wins). One pass, nothing per frame on disk: ffmpeg
  decodes the part at the model's small size (short side 384, or 256 when the first masks show a slow machine), the
  model works out a mask every few frames (timed on the first frame so the model takes about 3 s per second of video,
  at most 8 frames apart), the masks between are blended, each new one keeps a quarter of the one before (no shimmer),
  and a second ffmpeg scales the masks up, merges them in as alpha and encodes VP9 with alpha at the realtime preset
  (the good preset alone took 10× the clip's length). Measured: 10 s of 1080p in 33 s on a busy 4-core laptop, so a
  minute in about 3.3 minutes (target 5). The job's result has a `note` (how often the edge was worked out; one person
  filling the picture works best; hair and fast hands are the weak spots), shown in the editor's toast.
  `GET /api/smart-tools` says `removeBackground.available` when the model and runtime are there. Two editor uses lay
  the cut-out over the recording instead of in its place (`core/cutOut.ts` `applyCutOut`, one undo): **New background**
  (a video clip's Smart tab: brand colour, the recording blurred, or a project picture between the recording and a muted
  "Person" track) and **Put the person in front** (right-click a graphic, title or picture over a recording, or the tick
  for whole-screen graphics in Graphics over footage: the recording's pieces for those seconds go on a track above the
  graphics). Refused on reversed, frozen or speed-ramped clips. Help → "Cutting out the person". The desktop stages
  `vendor/modnet` with the other vendored files.
  **The still preview (10 Dec 2026):** `POST /api/assets/:id/cut-out-still {at}` (editor role, video clips, seconds into
  the file, kept inside it) cuts one frame out with the same model at the same mask size (`cutOutStill` in
  `media/matting.ts`) and answers in a second or two with `{at, width, height, cutout, frame, ms, note?}`: `cutout` a
  PNG with transparency and `frame` the frame as a JPEG, both data: URLs at most 960 px on the long side. ffmpeg seeks
  the file where it is (a short-lived bucket link on S3, so only that part is read). One still at a time per process,
  four may wait (then 429), 60 s limit (504); 501 without the built-in model; with `BG_REMOVAL_CMD` set, `note` says
  the preview is the built-in model's. The editor's New background section has **Preview on a still**
  (`editor/CutOutStill.tsx`): the frame under the playhead (else the clip's middle), shown over the chosen background
  (the blur as the export draws it), a before/after toggle; nothing is added to the project.
  **Shorts from one recording** (roadmap step 7, part 7a, 10 Dec 2026; plan in `plans/next-roadmap.md` on the `reports`
  branch). `POST /api/ai/recording/shorts {assetId}` (editor role; a ready video with sound; whisper or a stored
  transcript; queue room and the AI rate limit) starts the quick job `ai.recording.shorts` (`ai/shorts.ts`): the
  transcript is made once if missing, split into lines as Clean up this recording splits them (`shortLines` in
  `core/shorts.ts`), and the space's AI (the 'cutting' rules) is asked once, from text only (`L12 [0:49] …`, at most
  24,000 words; a longer recording's first part, and the note says so), for whole-line moments, best first, each with a
  title, a hook and why. `checkMoments` makes them safe: lines inside the transcript, lengthened to 15 s with the lines
  after (or before), shortened to 75 s from the end, none overlapping one listed before, at most 10. Without a usable AI,
  or when it fails, the plan has no moments and its `note` says why. Nothing is saved by the job. The browser's **Make
  shorts** window (`shell/MakeShorts.tsx`; Create new, the New from recording tiles, a video clip's right-click menu)
  lists the moments to tick, rename, play and nudge a line at a time (`nudgeMoment`, 5–120 s), and makes one project per
  ticked moment with `shortProject`: 1080×1920, the moment's part of the recording `fit: cover`, Edit my recording's
  cut plan applied (pauses, fillers, every repeated line's last take), karaoke captions inside the platforms' safe area,
  and the hook as a title for the first 2.5 s, each switchable.
  **Follow the speaker** (part 7b). `POST /api/assets/:id/track {ranges: [{start,end}]}` (editor role; a ready video;
  at most 12 parts of 3 min, 20 min in all; 501 without the built-in cut-out model; queue room) starts `media.track`
  (`media/track.ts`): each part is decoded on its own (a presigned link, so only those seconds are read) at the
  cut-out model's small size (256 on the short side), every `step` seconds (0.5, longer past 600 samples), and MODNet's
  mask gives the head (`headFromMask` in `core/follow.ts`: the run of person columns around the highest point, so a
  second person beside them doesn't pull it). Result `{samples: [{t, head: {x,y}|null}], step}`, in source seconds;
  nothing is saved. `GET /api/smart-tools` says `follow.available`. In the browser `applyFollow` turns the samples into
  a camera (`followCamera`: holds while the head stays in the middle 40% of what is shown, pans after 0.75 s out of it
  to where it settles, eased, 0.5–1.2 s) and into `keyframes.x` on every piece of the clip after the cut; Make shorts
  runs it for the ticked moments before making the projects, and makes them from the middle, with a note, when it fails.
  **Punch-in zooms** (part 7c; browser only, no server call). `core/punchIn.ts`: `jumpCuts` (a piece straight after
  another of the same recording that skips part of it), `punchMoments` (the beat map's code-found moments, `beatCandidates`
  over `recordingWords`: a number, a list, a comparison; held at most 3 s, one per 6 s), and `applyPunchIns(p, assetId,
  {style, faceY})`: smooth (every other shot 1.08 after a jump cut, a key moment eased to 1.12), quick (1.10 / 1.15,
  `hold` keyframes), slow (each shot creeps 1.2% a second, at most 1.10), none (takes them off). Scale and y keyframes
  on every piece, y keeping the face (`faceY`, from the tracked head's height, else 0.38) where it is on screen and the
  picture filling the frame; existing x keyframes are pulled back inside the picture at the new scale. Shorts get it
  before following (smooth unless chosen); Edit my recording's cut step offers it, none to start; a video clip's
  right-click menu → Punch-in zooms… (`editor/PunchIns.tsx`) restyles or removes it for the whole recording in one undo step.
  **Export all** (part 7d). `GET /api/usage/export-room?workspaceId=` (viewer) → `{waiting, limit, minutesUsed,
  minutesLimit}`: exports, voiceovers and AI runs queued or running against `QUEUED_JOBS_PER_WORKSPACE`, and the month's
  processing minutes against `JOB_MINUTES_PER_MONTH_PER_WORKSPACE` (0 = no limit; always 0 outside cloud mode).
  `core/exportAll.ts` `exportAllPlan` says before anything starts how many fit; `shell/exportAll.ts` exports each short
  with the Shorts preset (`shortExportRequest`) through `POST /api/projects/:id/export`, holding a short refused for room
  (429 "…waiting") until one of its own finishes (or 15 s when none is running), refusing the rest by name once the
  month's minutes are used, and, when asked, running `POST /api/exports/:id/check` on each and counting the file's and
  the timeline's findings. The tab holds the waiting ones: closing it before they start leaves them unstarted.
  Shorts are now made with captions and hook clear of the right-hand button column (the vertical safe area isn't
  centred), and the finish check offers **Make the captions narrower** (`caption-width` fix op) when captions overhang a
  side, where moving them up or down couldn't help.
  **Ready to post** (roadmap step 8, part 8a; migration v27 `exports.post`). `POST /api/exports/:id/post {note?}`
  (editor; not a GIF or a silent export; AI-limited) → Job `ai.export.post` (`ai/postWords.ts`): the export's own
  transcript (kept on its file, so chapter times are the export's), numbered lines, one structured question to the
  space's AI with the `posts` rules (a new rule area): three titles each tied to a line, a description, chapters by
  line, hashtags, captions for TikTok, Instagram Reels and LinkedIn. `core/postWords.ts` `checkPostWords` checks it:
  titles deduped and quoted from their line, hashtags moved off caption ends and cleaned, chapters by `checkChapters`
  (whole seconds at line starts, the first at 0:00, ≥ 10 s apart and from the end, ≥ 3 or none with the reason, none
  under 3 minutes). Kept on the export (`GET` → `{post}` or null, viewer; `PUT` the person's edits, editor); a failed
  rewrite keeps the words there were. `postProblems` (run in the browser on every edit) flags numbers the video never
  says (`numbersNotSaid`: digits, and numbers said in words, years in halves included), lengths over `POST_LIMITS`
  (one table: YouTube title 100 / description 5,000 / 3 hashtags; Instagram 2,200 / 5; TikTok 2,200 / 5; LinkedIn
  3,000 / 5) and chapters YouTube would refuse. Export lists carry `hasPost` without loading the words.
  `shell/ReadyToPost.tsx` (from the export window, its previous exports and the Exports page): copy per platform
  (`postText`), one Save, "Write them again" with a note kept as a correction (where `posts`, source `ready-to-post`).
  **Thumbnails** (step 8, part 8b; migration v28 `exports.thumbs`). `POST /api/exports/:id/thumbs {frameAt?, words?,
  newWords?, background?: make|keep|none}` (editor; not a sound-only export; AI-limited when the AI writes words or a
  picture is made; `make` refused 503 with the reason when the space has no picture key) → Job `ai.export.thumbs`
  (`ai/thumbnails.ts`): six frames, once per export (`core/thumbnails.ts` `thumbFrameTimes`: the beat map's number /
  list / comparison moments, then evenly; 480 px JPGs under the export's asset, `thumbs/frames/`); the frame cut out by
  the built-in model (`cutOutStill` with `long`, `render/thumbnail.ts` `personBox`); two to five words from the space's
  AI with the `posts` rules (`THUMB_WORDS_SYSTEM`, the first option that doesn't only repeat the title or say a number
  never said), else the person's, else the title's; an optional AI picture behind (`generateImage`, kept as
  `thumbs/bg.png`). One sandboxed drawing (`thumbCode`) paints the three designs (cutout, brand, headline; no cut-out
  design without a person), each as four layers (the thumbnail; its words, the person, everything over the picture,
  white on black); the layers shrunk to list width (170 px, a cover 120) are checked by `checkThumbnail`: each line of
  words ≥ 8 px, the words ≥ 3:1 against the ring of pixels around them (10th percentile), ≤ 4% of the face covered,
  nothing in YouTube's bottom-right length corner (a cover: nothing along the bottom, words inside the middle 3:4).
  JPGs 1280×720 (a portrait export: 1080×1920) at the best quality under 2 MB, `thumbs/<madeAt>/<design>.jpg`; the
  last run's are deleted. `GET /api/exports/:id/thumbs` → `{thumbs, picture: {provider, cents} | {why}}`; `GET
  …/thumbs/frame/:n`, `…/thumbs/design/:design` (`?download=1`); `POST …/thumbs/choose {design}` copies it to the
  asset's `thumb.jpg` (the library picture and the share page's poster). Export lists carry `chosenThumb`.
  `shell/Thumbnails.tsx` (export window, previous exports, Exports page, Ready to post).

  **The post kit and Write their posts** (step 8, part 8c; no migration). `GET /api/exports/:id/kit` (viewer) streams one
  zip: the video (`<name>.<ext>` from the asset's source), the thumbnails (the chosen design as `thumbnail.jpg`, the
  others as `thumbnail - <design>.jpg`; with none made, the export's own picture), the caption file if the export has
  one, and `words to post.txt` (`postSheet`) once its words are written. The zip is written as it streams by
  `core/zip.ts` (stored entries, CRCs worked out on the way past, a data descriptor after each file), so nothing is held
  in memory and the download starts at once; its exact length is worked out from the files' sizes first and sent as
  Content-Length. Plain zip, no zip64: past 4 GB it answers 413. It is built on the server, not in the browser, because
  production media redirects to S3 (which the browser may not read across origins) and a long video would not fit in a
  tab. "Post kit" links: Exports page rows, the export window, Ready to post, Thumbnails, and each short after Export all.
  At the end of Make shorts, **Write their posts** (unticked; the price shown is two questions to the space's AI per
  short) runs `ai.export.post` then `ai.export.thumbs` for each exported short, one short at a time so the AI stays under
  its rate limit (a full queue is asked again), and chooses the first design that passes its checks
  (`shell/exportAll.ts`). Tools → Thumbnails replaces the Design studio tile and opens the Exports page.
- **Cuts you can trust** (roadmap step 14, 12 Dec 2026; no migration). **Word times**: whisper.cpp runs with
  `-dtw <preset>` (`ai/whisper.ts` `dtwModel`; run again without it if that fails) and every token's `t_dtw`, about where
  it ends, becomes `endsAt` while the words are placed. `ai/alignWords.ts`: `soundLevels` streams the 16 kHz WAV into a
  level 0..1 per 10 ms, relative to the loudness of the 20 s around it; `alignWords` (dynamic programming, seconds for an
  hour) puts each word on sound and each gap on quiet, near its `endsAt` and as long as its letters take at that
  speaker's pace. `Transcript.sounds` is what is heard between the words that isn't one (a laugh, music); its presence
  means the times follow the sound (`wordsNeedTiming`). Whisper's own times leave no gaps: a word runs on over the pause
  after it. Scripts without spaces keep Whisper's times.
  **Transcripts from before** are heard once more when something is about to cut by them (`ensureTranscript(…, {exact:
  true})`: Clean up, Make shorts, the assistant's and agents' cutting tools) and `wordsAtTimes` puts their words, with the
  corrections and speakers, at the new times. Clips already cut don't move.
  **Cuts**: pauses are gaps less `sounds` (`quietParts`), in the cut plan and Remove pauses; a kept take leaves up to
  0.08 s of quiet before it; a filler with no gap on either side is listed but off; a caption stays up over a gap under
  0.6 s (`captionLines.ts` `HOLD`).
  **The joins** (`core/joins.ts`, `render/listenJoins.ts`, in `export.check`): the 5 s either side of each cut of the
  export are spliced into one WAV (at most 15 minutes) and heard once, greedily. `clippedJoins` lists a join (kind
  `join-clipped`) when there is sound at the cut and either the transcript has a pause there or the word also came back
  wrong. Fix = FixOp `room`, 0.15 s of what was cut away, the captions after it moving along; none where the words run
  together. `fileFindingsNow` drops the ones changed since. Agents: `check_video`, `fix_findings`.
  Measured on twelve public-domain recordings, the first 100 s of each (the numbers are in the weekly write-up).
- **Recipes** (roadmap step 15, 12 Dec 2026; migration v32 `space_recipes`). `core/recipes.ts`: what a recipe keeps
  (`RecipeSteps`, always read through `cleanSteps`), the choices read back from an edited project (`recipeFromProject`),
  the parts of a run that need no server, and the price (`recipeTokens`, `recipePriceWords`: an estimate from each
  recording's length, the looks at stock footage included). `ai/recipes.ts` is the job `recipe.run`, one per recording: it
  calls the same code as Clean up this recording, Polish the voice, Graphics over footage and Make shorts, then writes the
  projects last, all at once, with ids made from the job's (`p_<jobId>_<k>`), so a run that fails or restarts leaves
  nothing half made and nothing twice. A step that fails is left out and said in `look`; the rest goes on. Cuts Producer
  isn't sure of are left in and counted there. AI-drawn pictures are never drawn (each needs a yes to its price); a
  graphic already in the space's library is used.
  **Starting** (`startRecipe`, `routes/recipes.ts`): every recording is checked first, then a job for each or none.
  Where the space has no AI, code picks the takes and the steps that need one are left out and said. **The queue**: recipes wait behind other work and never
  take the last slot (`recipeSlots`), so twenty recordings don't hold up someone's export; `queue-info.ts` says the same.
  **Windows**: `shell/recipes/SaveRecipe.tsx` (from Clean up's last step, a clip's menu, or the Recipes page),
  `RunRecipe.tsx` (the Library's selection bar, or the page), `shell/pages/RecipesPage.tsx` (recipes, runs followed live,
  Export all: the whole edit at its own shape, shorts with the Shorts preset, and the words to post if the recipe says
  so). `/recipes?run=<id>&on=<asset ids>` opens the run window ready to start.
  **Agents** (`agents/recipes.ts`): `list_recipes`, and `run_recipe`, which starts only a recipe that asks no AI; for the
  rest it answers with the price and that link, and the person presses Run.
- **Conversations** (roadmap step 16, 13 Dec 2026; no migration: kept in `assets.meta.conversation`). Who speaks when,
  where each sits, and the cut to whoever is talking. `GET/POST/PATCH /api/assets/:id/conversation` and
  `POST /api/assets/line-up`; one job, `media.conversation` (`media/conversation.ts`): transcribe if needed, tell the
  voices apart (`media/diarize.ts`: pyannote segmentation-3.0, then WeSpeaker embeddings grouped by likeness), find the
  faces in up to a few hundred pictures (`media/faces.ts`: YuNet), and match each voice to the mouth that moves while it
  talks (`match: 'sure' | 'guess'`). All on the CPU in `vendor/voices` and `vendor/yunet` (licences and checksums in
  their `PROVENANCE.md`; WeSpeaker's CC-BY-4.0 asks for the credit kept there). Nothing goes to an AI, and nobody is
  recognised: the person names each voice. The names go on the transcript's segments, and a rename in the transcript
  comes back (`followNames`); transcribing again keeps who said what (`ai/speech.ts`).
  **Several cameras** (`media/lineup.ts`): each file's loudness curve is matched in stretches across the recording, which
  gives its offset and its clock's drift; one with nothing in common starts with the others (`heard: false`) and the
  window says so. The sound heard (the clearest, or all together) becomes a new audio asset, `as_<jobId>`, which owns
  the transcript and the conversation. The job is refused past 3 hours or 6 files.
  **Framing** is core's, with no server: `core/conversation.ts` `planShots` then `frameConversation`. A shot is an
  ordinary piece of the recording with a `crop` and a `shot` mark; a split view's other half is a muted piece linked to
  it on the track "Split view". `unframeConversation` joins up only what it cut and nobody has changed. Clean up first,
  then frame: a cut made later splits a shot, which is harmless, and framing again re-plans it. Each shot keeps the
  faces it was framed around (`shot.view`), so `setAspect` can frame it again for another shape (`reshapeShots`).
  **Windows**: `editor/Conversation.tsx` (a clip's menu → Frame the conversation…; the Shot buttons in Properties),
  `shell/EditConversation.tsx` (Create new → Edit a conversation; opens `/edit/:id?conversation=` or `?cameras=`).
  Make shorts, recipes and the agents' `make_shorts` frame whoever is talking when the recording's people are known.
- **Find it in your footage** (roadmap step 17, 14 Dec 2026; migration v33 `footage_index`). Every uploaded, stock or
  AI video and picture is looked at once and can be found by what it shows. `GET /api/footage` (how much can be
  searched) and `GET /api/footage/search` (moments: `seen`, `said`, `named`), viewers and up. Rules in
  `core/footage.ts`, the model's process in `media/look.ts` + `scripts/look-worker.mjs`, the index, the search and
  cutaways' choice in `services/footage-index.ts`, the list in `apps/web/src/footage/`.
  **Looking** isn't a job: a loop in the worker process takes the newest clip nobody has looked at, makes way for real
  jobs (at most 2 minutes a part), and a deploy may stop it (no try is counted; it is taken up again). So it is not in
  `/api/health`'s `running`. The proxy's key frames are sampled every 0.5–2 s (at most 900 a clip), a picture hardly
  different from the last is passed by, and stretches that look alike are kept once, as 768 one-byte numbers. A file
  seen before (same sha256) isn't looked at again; a replaced file is. Nobody is recognised: “me” is “a person”.
  **The model** is SigLIP 2 base/16 at 224 px (Google, Apache-2.0), as ONNX on the CPU; the Dockerfile fetches it
  pinned and checked. Use its 4-bit picture half: on 300 COCO photographs the 8-bit one finds the right picture first
  56% of the time, the 4-bit one 79%, the whole model 81%. A match needs 0.078 likeness and 70% of the best one found
  (`LOOK_CUT`, `LOOK_SHARE`): on 1,000 photographs and 63 searches, 82% of what is shown is right and 68% of what is
  there is found. Measure again before changing the model or the wording. Without the files (a dev machine without
  `LOOK_MODEL_DIR`, a desktop before 0.10.0), names and words are still searched and the answer says so. The desktop app
  carries the model since 0.10.0 (step 30a; docs/desktop.md → Sync behaviour for what a linked computer looks at).
  **Cutaways**: `source: 'auto'` (the window's default, recipes too) tries up to three moments of their own uploads,
  the space's AI looking at each, then stock; `'own'` only theirs; a request with no source still means stock. Never
  the recording being edited, a copy of it, or a stretch already on screen (`footageInUse`, `footageToUse`). Their
  clip itself is used from that moment (`BeatFootage.at`): nothing is copied, and Another never trashes it.
  **Agents**: `search_footage` gives the `assetId` and `in` that `add_media` takes.
- **Review and approve** (roadmap step 18, 14 Dec 2026; migration v34 `share_decisions`, `share_links.ask_approval`,
  `exports.pieces`, `comments.anchor`). A share link can ask for a decision: Approve or Ask for changes, with a typed
  name and no account. Contract and rules in `core/review.ts`, `services/review.ts`; the page in `routes/share.ts`
  (`POST /api/share/:token/decision`, 30 an hour per address) and `shell/ShareDecision.tsx`.
  **What counts**: each person's last answer (by the name they typed, spaces and case aside) on the export the link
  shows; one Ask for changes outweighs approvals. Asking for changes has to say what: words there join the notes, or
  an open note from that link. A word with an approval is for the team only. `GET /api/projects/:id/review` is the
  newest export a working link asks about or somebody answered on, with `newer` (a later video export) and `edited`;
  project lists carry it as a badge. An approval is of that export: after an edit it reads “Earlier version approved”.
  **Notes follow the edit**: a note keeps the clip and the moment in it (`anchor`), and each export where its items
  were (`pieces`, so a note left on an older export lands right). `placeNotes` puts them on the timeline as it is now;
  one whose moment was cut says so and sits at the join. Notes from before v34 keep their time.
  **The new version** goes to the same link: `POST /api/projects/:id/review/again` (every asking link of the review) or
  `PATCH /api/share/:token {exportId}`, and it is asked afresh. The page sends back which video it was showing
  (`SharedPage.video`): an answer or a note about the old one gets a 409 and an offer to load the new one, and the mark
  in the video's address keeps a cached old video from showing as the new one.
  **Telling people**: a `review` live event (`to`: the link's and the project's makers) is a toast and a browser
  notification anywhere in the app; whoever has the project open hears too. Email to the link's maker when the server
  sends mail (Account → Email when a video is approved, on by default; at most 10 a day per link; a visitor's words are
  never in it). **Agents**: `get_review_notes`, `finish_note`, and `share_export` with `askApproval` or `sameLink`.
  A linked desktop reads a cloud project's review (`auth.ts` `DEVICE_ROUTES`); what a link shows is changed on the website.
- **Takes that were given up** (roadmap step 20a, 14 Dec 2026; `core/retakes.ts`). A line said whole, then begun again
  and dropped, is a repeat whose finished take stays (it was left in twice, or the broken go was kept); four words at
  least, stopped mid-sentence, and the next line starts a new sentence. A line said in two breaths and then again keeps
  its first words (one repeated line's cut took the start of the other's good take). 174 repeats put into eight real
  recordings: said once and whole 156 times (was 78); the untouched recordings are cut exactly as before.
- **Crash reports** (roadmap step 20b, 14 Dec 2026; migration v36 `crash_groups`, `crash_people`). When a page breaks in
  somebody's browser the app tells its own server: `POST /api/crashes` (anyone, signed in or not; 20 an hour per person
  or address, 600 in all; 204). Sent by the three error screens and, for what no page catches, the window's `error` and
  `unhandledrejection` (`web/lib/crash.ts`), from a built app only, each fault once and five per page load; the
  desktop's server keeps none.
  **What a report may hold** is `core/crash.ts`, applied in the browser and again on arrival. It lets through what is
  known to be safe: an error's message only when a browser made it about code (its property names dropped), a plain
  `Error`'s never, the page as a pattern (`/edit/…`), the built file, line and column, the browser's name and version.
  **One row per fault** (`services/crashes.ts`): the place is looked up in the source maps the image keeps (never
  served), and the fault is named by what went wrong and the words on that line of our code, so it is the same one in the
  next version. People are counted by a keyed hash. Marked fixed, it comes back only when the live version reports it.
  Kept 90 days after the last time, at most 1,000 kinds. Read in Operator → Crashes (`GET /api/operator/crashes`,
  `POST …/:id/fixed`); Settings → When a page breaks says what is sent.
- **Faster exports** (roadmap step 21, 14 Dec 2026; no migration). An MP4 export is made in parts when that is quicker
  (`render/passes.ts`), and whole as before otherwise or when any part fails (logged `export in parts failed`).
  **Sorting** (`core/passes.ts`, pure): every frame is `video` (one clip that plays straight, at speed 1, opaque, not
  HDR or see-through, filling the canvas or placed on it; a colour grade or colour filter over it; words and pictures
  over that), `still` (no footage) or `full` (anything else: a transition, picture in picture, masks and keys, a blurred
  fill, blend modes, speed changes, reverse, freeze). Pieces are at most 10 s; runs of fewer than 4 frames join their
  neighbours. **Making** (`render/passes.ts`, `render/pieces.ts`), side by side: the timeline's sound by HyperFrames on a
  64×64 blank page at 1 fps (the same mix); each different caption, title or graphic once, transparent
  (`compilePictures`, `--format png-sequence`); the `full` stretches back to back in one browser render
  (`compileStretches`, crf 6, re-encoded as pieces); every other piece by ffmpeg: the recording read as HyperFrames reads
  it (the same JPEG step, `-q:v 2`, so the colours match), placed with `scale`/`crop` or `perspective` (a punch-in moves
  between pixels), coloured by a 65³ table (`colourCube`), pictures laid over in full-range YUV (through RGB moves
  saturated colours half a level), encoded with HyperFrames' own x264 settings for the quality. Pieces join with
  `concat` and no second encoding; every piece's frames and the whole's are counted. **The same frames**: HyperFrames
  reads a clip from its media start, and ffmpeg's frame writer can show the first frame twice (a clip that starts half a
  frame between two of its file's, in some files: found by the test's crossfade into a clip placed half a frame in), so a
  piece past a clip's first frame reads one frame early and drops it after the writer (`PassPiece.before`), and a page of
  stretches starts each clip that goes on from before a stretch a frame early too (`STRETCH_LEAD`). **Which ffmpeg**: the one
  HyperFrames runs (`engineFfmpeg`): two builds turn a JPEG into video a level apart. **The check**: before the first
  export made this way a server makes a small piece both plainly and through everything a piece can go through
  (`checkPieces`); if they differ, every export is made whole and a warning says why. `EXPORT_PASSES=0` turns it off.
  **Kept pieces** (`render/pieceCache.ts`): a piece is named by its commands with each file named by what is in it, and
  kept in `DATA_DIR/cache/export-pieces` (`EXPORT_PIECE_CACHE_GB`, default 4, 0 = off; a week since last used), so after
  a small edit only the pieces it touched are made again. **Alone**: an export running alone (no other long job on its
  worker) gets the whole machine's Chrome workers and ffmpeg slots (`renderShare`), one beside another its half.
  **Measured** on this computer (4 cores; 30 s of 1080p, standard quality, the export job end to end; whole → parts):
  one clip 205 → 75 s, a cut every 3 s 211 → 59 s, with captions 180 → 72 s, with punch-ins and a title
  166 → 90 s, a 4K recording 254 → 100 s, with a crossfade, a picture in picture and a grade on every clip 177 → 150 s
  (most of it the browser's); the captioned one again with nothing changed 20 s (all 11 pieces kept), with one caption
  word changed 29 s (9 kept). Every frame compared with the whole export: the worst frame 0.84 of 255 levels from the whole export's (encoding
  noise; the limit is 2.5), no step at any join, the sound's correlation above 0.99; in Debian 0.82. Each is in
  `src/test/parts-export.real.test.ts` (REAL_RENDER=1), also run in Debian bookworm's image with its ffmpeg 5.1 by
  `.github/workflows/exports-in-parts.yml`. WebM and GIF are made whole.
  **27 Dec 2026**: 17 exports of the week before had been made whole after their parts failed, found in Railway's log.
  Fourteen drew a picture too many ("240 pictures drawn of 239"): the page's length was rounded up at the fourth decimal
  for a third of all counts (3k + 2), and HyperFrames draws every frame a length reaches into, so it is now written a
  hundredth of a frame short (`framesLength` in `core/compile.ts`). Three were ffmpegs refused their threads: each sizes
  its pools for the 48 cores the container reports. The JPEG reader of a piece, stills, reversed clips, covers and colour
  copies now get a few (`fewThreads` in `media/proc.ts`), as the frame extractions already did (`hf-ffmpeg.mjs`).
  **An empty first picture** (27 Dec 2026): on GitHub's small Linux machine the whole export of the comparing test once had frame 0
  black, footage and caption both gone, the other 377 frames right. Chrome gave back the page with nothing on it; not made to
  happen here in about 220 renders, so it is looked for instead (`render/blank.ts`). Only the first frame of each worker's page
  can be one. A whole render's (MP4, WebM, GIF, drafts) are read after it: a flat one beside a full one is drawn by itself behind
  `STRETCH_LEAD` frames, and when that isn't flat the video is rendered again, once. One the video really holds is left alone.
  In parts, the pictures and the browser's frames are looked at the same way and drawn again. Logged `gave back an empty picture`
  and `pictures came back empty`. `src/test/blank-frames.real.test.ts` puts the fault in by hand.
- **A trial member's first ten minutes** (roadmap step 31, 19 Dec 2026; migration v41 `membership_notices`). What a
  new member from the website meets, and what they are told, in five parts:
  - *The first screen* (31a): a new space's Home asks what the person came to do, with four ways in (core
    `FIRST_CHOICES`): clean up a recording, make shorts from a long one, record yourself now, a video from an idea. Each
    opens where Producer's own choices are already made (the recording dialog, the shorts dialog, the recorder, Producer
    from an idea). "Use the sample recording" adds a one-minute public-domain interview (NASA, cut from the rehearsal's
    recording `a.mp4`; `apps/server/samples/sample.mp4`) to the Library once, through the usual processing, and opens it
    in the editor: `POST /api/workspaces/:id/onboarding/sample-recording` (editor+; the same asset while it is in the
    Library; 404 on a server with no sample, and the desktop never offers it). The checklist is now: make your first
    video (an export), get it ready to post (downloaded, a share link, published, or sent to Publisher), brand kit,
    invite. Downloads are counted: a GET of a rendered video with `download=1` adds `export.downloads` to the usage
    ledger (a range request past the start doesn't).
  - *The trial in view* (31b): `GET /api/workspaces` carries `trial: {startedAt, endsAt, usedUsd, limitUsd}` on a
    trialing space; Home and Usage show core `trialLine` ("Free trial: 9 days and $6.40 of AI left"); within 3 days of the
    end, past 80% of its AI, or ended, it says what happens next beside Settings → AI and the membership. On day 14 with
    no word from the website the space is kept and keeps working, and `serverAiHold` stops the server's AI with the
    date and Settings → AI, as for a paid member; `active` from the website ends the trial line.
  - *Notices* (31c; `services/notices.ts`, hourly with the worker, cloud with mail on): mailed to the space's owners,
    each once (claimed in `membership_notices` before it is sent, given back if no mail went out, so it is tried the next
    hour): a trial past 80% of its AI, a trial with three days left, a membership that ended (read-only, until when), 7
    days before it is listed for deletion, and when an operator deleted it (`deletedNoticeMail`, from the operator's
    delete). A membership that ended long ago is told only what is still ahead of it. In the app the same things show
    in the trial line and the read-only note. Addresses ending `.invalid` are never mailed (`mail/index.ts`).
  - *Measured* (31d): Operator → Live site → Free trials: trials begun in the four weeks, how many made a first video,
    downloaded one, shared or sent one, and the middle time from the trial's start to the first export (core
    `countTrials`).
  - *Rehearsed* (31e): the nightly rehearsal's last step, `trial` (`rehearsal/trial.ts`), signs a trial member up through
    the signed `POST /api/provision/signup` exactly as the website does (`externalId` `nightly-rehearsal-trial`, an
    `.invalid` address; the same account every night, its trial begun again), signs in with the one-time link, and checks
    the trial line (14 days, all its AI), the four ways in and the sample, the sample ready and a minute long (and the
    same one asked again), and the server's AI on; then deletes the sample through the Library and signs out. No AI is
    used. Skipped with the reason where `PROVISION_SECRET` isn't set. Left out of Live site's counts.
- **What each membership gets** (roadmap step 29, 17 Dec 2026; migration v40 `workspace_plans.trial_started_at`,
  `ended_at`). From meyousocial.com's membership page and the owner's three answers ("Own keys after trial", "$10 of
  AI", "Read-only, deletion asked"). Tiers don't change what Producer does; the status does
  (docs/integrations/meyousocial.md has the table the website builds against).
  - *The free trial* (`trialing`, new): the server's AI up to `TRIAL_AI_USD` (default $10) for the whole trial.
    `services/membership.ts` `serverAiSpend` adds up the server's keys only (`anthropic-api`, `openrouter-api` in the usage
    ledger): OpenRouter's reported cost where there is one, else tokens at core `estimateCost`'s list price; the space's
    own keys never count. Counted from `trial_started_at`, which is kept once set. `ai/resolve.ts` `gated` asks
    `serverAiHold` before each provider is handed out: past the limit the server's AI says why and points to
    Settings → AI (503). Usage shows "The free trial's server AI (estimated) $x of $10". A space that chose no provider
    and has a writing key of its own carries on with that key whenever its membership holds the server's AI back
    (`resolveProvider`'s last step), so adding a key is all a member has to do.
  - *A paid membership* (`active`): its own keys. The server's AI is off, the switch refuses with why, and a space that
    had it on before is held at the call too. An operator's yes (Usage switch, stored as `operator:<id>`) holds through the
    website's later changes. Spaces with no membership keep their old rule.
  - *An ended membership* (`cancelled`, `expired`): read-only for 30 days from `ended_at` (a second end keeps the first
    date; `active`/`trialing` clears it). `http.ts` `requireRole` refuses every change above viewer with 403 and the dates,
    except what a route lets through with `{ whenReadOnly: 'allow' }`: export, share links, deleting or leaving the space,
    removing people, ownership transfer, renewing (claim), withdrawing invites. AI app keys and app sign-ins only read.
    `GET /api/workspaces` carries `readOnly: {endedAt, until}`; the web greys every edit with the reason
    (`lib/session.ts` `canEdit`), keeps Export (`mayExport`, `editor/viewer.tsx` `useExportGate`), and the shell's note
    says until when, with "Renew its membership" for owners.
  - *Deletion, asked* (Operator → Memberships, `GET /api/operator/memberships`,
    `POST /api/operator/memberships/:id/delete {name}`): spaces past their 30 days wait for a person, who types the
    space's name. A personal space (every member from the website has one) is replaced by a new, empty one of the same
    name, so the account stays. Refused before the 30 days and for a running membership. Audit `operator.space.deleted`.
    No mail is sent: nothing is deleted on its own until there is mail to warn people first.
- **Producer on a phone** (roadmap step 28, 17 Dec 2026; no migration). Recording, uploading and the away-from-a-desk
  screens in a phone's browser. Editing on a phone and an app-store app are not part of it.
  - *Record now on a phone* (`lib/recorder.ts` `cameraConstraints`, `shell/RecordNow.tsx`): a handheld device
    (`(pointer: coarse)` and no fine pointer) asks for `facingMode` (front by default, **Back camera** to switch) and
    1080×1920 upright or 1920×1080 sideways (**Upright 9:16** / **Sideways 16:9**). The window fills the screen under
    640 px; a tap on the teleprompter holds it; the Screen Wake Lock keeps the screen on while counting down and recording
    (asked again when the tab comes back). A phone can't share its screen, so the choice of what to record is hidden.
    Home has **Record yourself**, which opens Edit my recording on the recorder.
  - *Uploads that survive a weak connection*: POST /api/uploads takes `partMb` (5–64, default 16;
    `services/uploads.ts` `partPlan(size, partMb)`); the browser sends files from 8 MB in 8 MB parts
    (`lib/multipartUpload.ts`). A part that fails with no answer waits for the `online` event when the device says it is
    offline (however long; `onWaiting` shows "Waiting for a connection" in the uploads list and in Edit my recording), and
    is tried with waits growing to 30 s for up to 10 minutes of waiting when it is online but nothing gets through; a
    storage refusal is still tried 6 times. A recording's file is dated when it was started, so a stopped upload carries
    on from its parts; Edit my recording goes back to the recorder, where the recording is offered again (**Use it**).
  - *Phone width* (checked at 375 px with long names and links): the share page's name wraps (it widened the page to
    531 px), Approve / Ask for changes are full-size; a window's buttons stay in reach (sticky, wrapping, under 640 px,
    `shell/shell.css`); Ready to post's titles get the whole row; Results rows give the words the room.
  - Not checked here: a real phone. The owner's own check (decision 4) is the one that counts.
- **Finish the edges** (roadmap step 27, 17 Dec 2026; no migration). Six loose ends from earlier steps.
  **One names list**: a desktop linked to the website uses the space's names list (`desktop/names.ts`): while online
  it reads, adds, changes and removes them in the cloud and mirrors the list into its own table (same ids), so its AI
  and the transcript panel have it offline; changes made offline are kept (`namesPending:<ws>`) and sent at the next
  sync, a change sent as a PATCH (a name gone from the cloud is added again), a removal as a DELETE. The sync cycle
  refreshes each space's list at most every 5 minutes. The device token may reach `/api/workspaces/:id/names[/:id]`.
  **Coming up in Publisher** shows on a linked desktop: `GET /api/publisher/spaces/:ws/queue` is passed to the cloud
  (`desktop/settings-proxy.ts`, `?fresh=1` kept); offline it answers `{connected:false}`.
  **The guides answer**: step 23's guides moved to `packages/core/src/guides.ts` and `guideSearch.ts` (the web app
  re-exports them) and `guidesAnswer(q, desktop)` gives the top three as `{guides}` or `{none, titles}`. The editor's
  assistant has a `find_guide` tool (the edition's guides only) and is told to answer "how do I…" from it, never to
  describe a button the guide doesn't name. Agents (MCP) get `find_guide` and `get_names` (reading) and `add_name`
  (editing; same letters merge their heard-as; `agents/knowledge.ts`, `routes/names.ts` `addName`).
  **Templates → Images** shows the quote card and carousel layouts drawn in the space's brand by the step-24 code
  (`routes/pictureTemplates.ts`, `GET /api/workspaces/:id/picture-templates?size=`, viewer): drawn once per look
  (a hash of the colours, fonts, name and logo, `LAYOUTS_VERSION`) and kept in storage, one drawing per look at a
  time; a carousel asked for wide is shown portrait. The "coming soon" and "Community gallery soon" are gone.
  **WebM and GIF** are exported end to end by `src/test/webm-gif-export.real.test.ts` (REAL_RENDER=1; a WebM is VP9 or
  VP8 with Opus sound, a GIF has no sound and plays its length by its frames, every frame decodes), and every night the
  rehearsal exports 20 seconds as a WebM and 5 as a GIF and checks that both play (a WebM is encoded whole by one
  VP9 encoder: 849 s for a 101 s video on the dev machine, against 35 s for its MP4).
  **The AI's look at pictures** (`POST /api/exports/:id/pictures/look {setId}`, editor, job `ai.export.pictures`
  action `look`): the space's script AI is shown one size of a set (portrait when drawn), each picture at most 768 px,
  with the words meant to be on each, and says only what is wrong (a word misspelt or cut off, words lost in the
  picture behind, a broken logo or picture; `PICTURE_LOOK_SYSTEM`). Kept on the set as `look` until it is drawn again.
  The window says its price first (core `pictureLookPrice`; about two cents for a carousel on Sonnet); `GET …/pictures`
  returns `ai` (the space's AI, or null when it has none or it is OpenRouter, which is text only here).
- **The nightly rehearsal** (roadmap step 26, 17 Dec 2026; migration v39 `rehearsal_nights`). Once a UTC day from
  `REHEARSAL_HOUR_UTC` (8, 3 AM ET; up to 4 hours later), only while no member's job is running or queued
  (`voice.relay` aside), the worker (`rehearsalTick`, every 5 minutes and a minute after start) runs a night in its own
  space `ws_rehearsal`, as the account `u_rehearsal` (an `.invalid` address with no password; the operators are owners
  of the space, made by `ensureRehearsalSpace`), through the website's own routes in-process (`Caller`: a session row
  and the `ps_session` cookie on `createApp()`; an S3 upload goes to the bucket as a browser's does). The steps
  (`rehearsal/night.ts`): upload three public-domain NASA recordings (`apps/server/rehearsal/`, `recordings.json` says
  where from and what is said; made by `producer-bench/rehearsal/make.ts`), transcribe, Clean up this recording on
  `c.mp4` (three retakes put in on purpose: step 20a's score once / twice / cut into), shorts picked twice from `a.mp4`
  (15–75 s, whole sentences, how alike the pickings are) and the first made into a project, graphics over `b.mp4` with
  one picture drawn and rendered, a 20-second video from an idea with a drawn scene, three exports at 720p (finished, as
  long as the project, decoded start to end by ffmpeg), the finish check (no stand-in, black, freeze, silence or missing
  glyph), the words to post (nothing unsaid) and a quote card in four sizes (passes its readability check). A step
  whose input never came is not run, with the reason. Each step records its checks, jobs and times, and its AI cost
  (the space's usage this month before and after, priced by core `usageCost`). A member's job cancels the step's job
  and the step is tried again when the server is quiet (3 more times); a night ends after 5 hours. The space's AI is on
  the server's key (`setBuiltinAi`), outside members' monthly limits (`isRehearsalSpace` in `limits.ts`) and the Live
  site counts, with its own cap `REHEARSAL_MONTHLY_USD` (20): a night that would start past it is skipped, one that
  reaches it stops, both saying when it starts again. A week of nights is kept, and what older nights made goes
  through the app's own delete routes. A release stops a running night (`stopWorker`), and a night a restart cut short
  is marked stopped at start (`recoverRehearsal`). A failed night leads the morning report (step 41). Operator
  → **Nightly rehearsal** (`GET /api/operator/rehearsal` → `RehearsalView`, `POST …/run` Run now, `POST …/stop`); a
  failed last night leads the Operator page; `/api/health` has `rehearsal: {day, result}`. `REHEARSAL=off` switches it
  off; desktop never rehearses. Core `rehearsal.ts` has the checks and the line.
  Its first night on the live site (17 Dec, 3:09 AM ET, 32 minutes, $3.52 of AI on the server's Claude) passed every
  step but graphics: the API refused Add graphics' answer schema, sixteen optional fields in one object, as "Schema is
  too complex", so every member's Add graphics had been falling back to what code finds. The answer now asks for every
  field (empty when the kind doesn't use it; `AnswerSchema` in `ai/graphics.ts`) and `tidyBeat` takes the empties out;
  `test/graphics-answer.test.ts` keeps the schema free of optional fields.
- **The rehearsal takes over the list** (roadmap step 32, migration v42 `rehearsal_nights.plan`). A night now has a
  plan (core `planNight`): the steps that need no AI run every night (`REHEARSAL_EVERY_NIGHT`: upload, transcribe,
  `captions` (a short from a.mp4 cut and captioned by code, a stretch of whole sentences found by `codeMoment`), export,
  the finish check, `sheet` and `trial`), and those that use the AI run in turns (`REHEARSAL_TURNS`): the main jobs
  (recording = cleanup + post + picture, shorts, graphics) due every 4 days, idea every 7, the drawing styles every 20 and
  the rest every 10: `neon`
  (composed music, on the beat), `papercut`, `pixelart`, `chart3d`, `mathboard` (a formula or graph used: a MathJax
  error fails the drawing, so the scene is stood in for and the check fails), `physics` (`env.physics` used),
  `studio3d` (a named shot, `orbit`, kept on every drawn scene; then one scene's finish set to `clean` and assembled
  again with `replace`: only that scene's asset changes and no AI is spent), `website` (`REHEARSAL_WEBSITE`, a
  Wikipedia page, recorded as a scene), `rules` (the rehearsal space's corrections and rules cleared, the rule "Write
  every number as digits" saved and the script checked by `spelledNumbers`; a note correction made in two scenes is
  offered as a rule and saves) and `look` (the AI's look at the short with captions, its cost against `lookPrice`).
  Graphics also keep what they put on in the library (`POST /api/workspaces/:id/graphics/keep`) and, once it holds 3,
  check that the same recording's graphics are offered from it. The most overdue turns go first (days since over
  `every`); the first runs whenever what is left of the month's AI covers it (its cost the last time it ran, else its
  estimate), more join while the night's share (`nightBudget`: what is left over the nights left) covers them, and small
  ones (`SMALL_TURN_USD`) whenever the month does, up to 3. A turn that failed having spent no more than that is tried
  again the next night. Measured 20 and 21 Dec 2026: a drawn scene costs about $1.50 and everything else next to nothing
  (graphics $0.90), so a drawing turn draws one scene (`drawOnly`; `studio3d` two) and the rest are animated text.
  Once the month's AI is spent the nights still run, without turns (`quiet(ai)` checks the cap only for AI steps).
  `sheet` tiles six frames of each export (a row each, 320×180) into one JPEG uploaded to the space; the step keeps
  `{assetId, url, rows}` and Operator → Nightly rehearsal shows it with the night's turns (`turnsLine`). Run now can
  take `{turns}` (up to 3), run whether due or not. Nights are kept five weeks (`REHEARSAL_HISTORY_DAYS`, each turn's
  last run and cost); what they made, a week.
- **A rehearsal that lasts the month** (roadmap step 36, 21 Dec 2026; no migration). Each turn's code has a fingerprint
  (`rehearsal/code.ts`: `TURN_FILES`, the files and folders its feature lives in, relative to the repository's root;
  `fingerprint` hashes their paths and bytes with CRLF made LF, tests left out; `turnCodes` once per process), and a
  night keeps it on each step of a turn (`RehearsalStep.code`). Core `turnSchedule` places every turn: one whose code is
  the same as when it last passed comes round `UNCHANGED_STRETCH` (2) times less often, at most every `STRETCH_MAX_DAYS`
  (30, inside the five weeks kept); one whose code changed is due the next night, after the turns that never ran
  (`plan.changed`, said in `turnsLine`); nights from before step 36 have no code and keep the plain `every`. A test checks
  that every path in `TURN_FILES` exists, so a renamed file can't leave a turn fingerprinting nothing. The view adds
  `turns` (`TurnSchedule[]`: last ran, cost or estimate, every, due in, changed) and `runsOut` (core `moneyRunsOut`: the
  day this month's money is spent at the average of this month's nights, null when it lasts the month); Operator →
  Nightly rehearsal shows them as "The turns" and beside the month's AI. Drawing turns had already gone down to one
  drawn scene on 21 Dec (`a3bf201`), and a night that can't afford its most overdue turn already took the next.
  The timetable shown is the next night's: once today's night has run, its turns count as run.
- **Backups you have seen work** (roadmap step 37, 21 Dec 2026; no migration; `services/backups.ts`, core `backups.ts`).
  Every night from `BACKUP_HOUR_UTC` (7) the worker's ten-minute timer (`backupTick`) copies the database and a list of
  every file in storage. The copy is one read-only, repeatable-read transaction: each public table but `sessions`, in
  primary-key order, as `row_to_json` lines in a gzip file (`#t <table>` before each table, `#end {"tables":{...}}`
  last, so a copy cut short is known); no pg_dump in the image, and the same code runs on PGlite. The list of files is
  `{k,s}` lines from `storage.list('')`. Both go to the second place, `BACKUP_S3_*` (any S3-compatible store, best with
  another provider than `S3_*`), under `producer-backups/db|files/<day>.jsonl.gz`; until it is set, to the server's own
  storage under `backups/` (outside `ws/`, so the orphan scan never sees them), and Operator says so. Copies older than
  `BACKUP_KEEP_DAYS` (30) go after each copy. One try a night by the timetable: a failed one waits for the next night or
  Back up now. Once a week (`DRILL_EVERY_DAYS`), and with Check a restore now, the newest good copy is restored into a
  throwaway PGlite made by Producer's own migrations (`session_replication_role = replica`, every table emptied, rows put
  back with `json_populate_recordset`, 500 at a time), then checked by code: every table has the rows the copy says,
  every project passes `validateProject`, every ready asset's `source_key` and every brand font's file is in the list of
  files, there are spaces and people; tables this version no longer has are noted and left out. The throwaway database
  is deleted. The last 14 copies and checks are kept in `platform_settings` (`'backups'`). `GET /api/operator/backups`
  and `POST /api/operator/backups/run` (`{kind:'backup'|'drill'}`, started in the background, audited) serve
  Operator → Storage → Backups; a failed copy, no copy for two days, a failed check, or none for two weeks leads the
  Operator page (core `backupProblem`). Cloud only; `BACKUPS=off` switches it off. Sign-ins are left out of the copy, so
  after a real restore everyone signs in again; secrets stay encrypted with `SECRETS_KEY`, which a restore needs too.
- **What happens on the live site** (roadmap step 25, 16 Dec 2026; no migration). Operator → **Live site** adds up what
  the server keeps anyway, a week at a time for four weeks (finished jobs are kept `JOB_RETENTION_DAYS`, 30): uploads
  (`assets.origin = 'upload'`, files, spaces, `meta.duration`), every job kind started / done / failed / stopped / going
  with the spaces, grouped as in core `LIVE_GROUPS` (anything else under Everything else), each kind's failures by the
  person's sentence with anything in quotes taken out (`plainReason`), AI clips (`clip.count`) and agent calls
  (`agent.calls` in usage_daily, the tool's name only, recorded by `routes/mcp.ts` from this release), how long finished
  `export.render` jobs ran against the export's length (under 1, 1–5, 5–20, 20+ minutes: middle, slowest, middle × the
  video's length), how long jobs waited to start, and of the spaces made in the four weeks how many uploaded, started a
  video, exported, and shared or sent to Publisher (share links, `exports.published`, `publisher.pictures`; downloads
  aren't recorded). `GET /api/operator/live` (operator only) → `LiveSite`; reading in `services/liveSite.ts`, the adding
  up pure in core `liveSite.ts`. It holds no names, titles, ids, input or files; spaces are counted, never listed. A
  person's page in Operator → People shows each of their spaces' last 7 days (`memberships[].week`: jobs, failed,
  exports). Settings → "What the people who run Producer see" says what is counted (website only).
- **Pictures to post** (roadmap step 24, 16 Dec 2026; migration v38 `exports.pictures`, not synced). An export's quote
  cards and carousels (`shell/PicturesToPost.tsx`, from Ready to post, the Exports row and the editor's export window).
  **Find the lines** (`ai.export.pictures` action `suggest`, `ai/postPictures.ts`): the transcript's lines, six frames
  (as for thumbnails) and the space's AI's picks — quotes that stand alone and a carousel (cover, 2–6 points, end) — as
  LINE NUMBERS, so every quote is a line exactly as said; without an AI, lines of 8–40 words and a note. The person
  picks or searches any line, may shorten it (a word the video doesn't say is flagged, `wordsNotSaid`), chooses the
  brand colour or a frame and the sizes (`core/postPictures.ts`: portrait 1080×1350, square 1080×1080, wide 1600×900,
  story 1080×1920; carousels portrait and square). **Drawing** (action `draw`, `render/postPictures.ts`) is fixed code
  in the sandboxed Chrome in the brand's colours, fonts, logo or name (`brandLook`, shared with thumbnails); each
  slide is painted twice, the picture and its words alone, and **checked at 360 px wide** (`checkPicture`): words at
  least 9 px, each line and each piece of a line 4.5:1 against what is right behind it (3:1 for lines 18 px and up),
  clear of the edges and of a story's name bar and reply box. Only the weights the sandbox loads before the first
  frame (400, 700, 900) are used: another arrives late and the two paintings differ (this made the check read 1.1:1 on
  white-on-navy text). Sets (12 at most; the oldest unsent goes) keep their words to post (the quote and up to five
  hashtags, editable), download one by one and go in the post kit. **Send to Publisher** (`publisher.pictures`, web,
  connected) sends each size's pictures as signed links (docs/integrations/publisher.md → Pictures to post); the
  networks Publisher left out are kept on the set. **Coming up in Publisher** replaced the Exports page's made-up
  scheduling calendar: what is scheduled there in the next 14 days and what waits for approval, read at most once a
  minute (`publisherQueue`, `readPublisherQueue`). Not done: picture posts aren't counted on Results; no AI picture
  behind a quote; the desktop app makes and downloads pictures but can't send them.
- **Help that answers** (roadmap step 23, 16 Dec 2026; web app only, no server change). Help (? or Help & shortcuts) and
  the editor's Help open on **Guides**: 21 short guides, one per job (`apps/web/src/help/guides.ts`), each a title, a
  line, 3–5 steps, what is good to know and, for some, a button to where the job starts. The page Help was opened on
  lists its own guides first ("For this page", by path prefix; the editor is `/edit/`); a search box finds a guide by
  the words people use (`help/guideSearch.ts`: "how do I" words dropped, the start of a word matches, the title counts
  most; every word must match, or most of them when no guide has them all), and Ctrl K offers the top three ("Help",
  opening Help on that guide through `help/helpStore.ts`). Web-only guides (Results, Agents) aren't shown in the
  desktop app. **A guide can't go quietly out of date:** every on-screen name in a guide is written `**like this**` and
  listed with the file that shows it; `help/__tests__/guide-names.test.ts` reads that file with TypeScript's parser
  (JSX text, strings, the fixed parts of templates, not comments) and fails when the name is gone; a one-word name
  must be a whole label there, not a word of a sentence. Checked by renaming 16 of the named buttons one at a time:
  the test failed for each. It can't tell that a button moved to another screen while keeping its file. There is no
  floating help button. Since step 27 the guides are in core and the space's AI and agents answer from them.
- **Names spelled right** (roadmap step 22, 16 Dec 2026; migration v37 `space_names`, not synced). A space keeps its
  names, products and words: the right spelling and what each tends to be heard as (Settings → Names,
  `shell/names/NamesSettings.tsx`; `routes/names.ts`; up to 400, 12 heard-as each; any editor changes any of them).
  **Nothing is changed by itself and the speech model is told nothing** (hints changed a real word in step 14): after
  a recording is transcribed, the transcript panel shows **Names (n)** (`editor/panels/TranscriptNames.tsx`): each find
  with the words around it, a play button, a tick and *Not this* (kept on `transcript.notNames` by time and name, so it
  isn't offered again; a recording re-timed for cutting can offer it once more). **Ticked** to begin with: only what
  can only be the name; a sound-alike or an everyday word ("cloud" listed for Claude, "railway" for Railway) waits for a
  listen. **Change** writes the ticked ones into the transcript (the media record, every project that uses it) and the
  captions made from it (one undo step; a name split over two captions goes whole into the first). Captions, shorts,
  posts and dubbing read that transcript; re-timing for cuts keeps its words. **Correct** (select up to 6 words next to
  each other, or press C) writes them as they should be and offers to add the name, heard as what was written.
  **Finding** (`core/names.ts` `findNames`, pure; spans of 1–4 words with no 0.7 s pause): *listed* (its letters are a
  heard-as), *spelling* (the name's own letters written another way: "chat GPT", "NGIN-X"), *sound* (a consonant sound
  key, `soundKey`, within 0–2 of the name's by length, spelled at least half alike, 0.7 when two sounds off, about the
  name's length) but never a single everyday word, and a run of everyday words only with the same sound key. Everyday
  words = the 24,569 whole words of Whisper's vocabulary (`core/commonWords.ts`, generated by
  `packages/core/scripts/build-common-words.mjs` from a whisper.cpp model, MIT), loaded on its own when the panel opens
  (87 KB compressed). **Measured** (16 Dec, Kokoro saying 50 names in two sentences, two voices, heard by whisper.cpp
  small.en, the editions' engine): Whisper wrote 85 of the 200 names wrong; 73 of them are found
  (38 spelled another way, 35 by sound) and 12 are not (everyday words: "coke roll" for Kokoro, "versatile" for
  Vercel, "lama"; and far ones: "Sertia" for Saoirse, "HeiJin" for HeyGen, "HueAway"). Half the sentences were kept out of the tuning: on them, 24 of 36 were
  found before two fixes they showed up (a sound said twice across a vowel, "Superbase"; small numbers as words, "11
  labs"), 32 of 36 after. Correcting a name once (listing what it was heard as) finds 48 of the 53 later mishearings.
  On 14 real recordings (5,875 words, about 45 minutes) with all 50 names listed: 2 false offers, both "describe it"
  for Descript, both unticked; the recordings' own misheard names are found unlisted ("Kirshbaum", "Minnata" for
  Minnesota). `producer-bench/names22.ts` re-runs it. **The AI that writes** (posts, titles, scripts, graphics, the finish check, the
  assistant; not cutting) is given the spellings after the space's rules (`services/spaceRules.ts` `spaceRulesBlock`,
  `core/names.ts` `namesLine`), never what they are heard as; `rulesFollowed` still counts rules only. Since step 27 a
  linked desktop uses the space's list and agents read and add names (see "Finish the edges").
- **Learn from results** (roadmap step 19, 14 Dec 2026; migration v35 `exports.facts`, `exports.results`,
  `publisher_links.results_at`/`results_error`). Publisher says how each sent video did; the website's Results page shows
  it beside the video. Rules in `core/results.ts` (pure), asking and keeping in `results.ts`, routes in
  `routes/publisher.ts`: `GET /api/publisher/spaces/:ws/results` (viewer; what was last heard, `stale` when an hour old),
  `POST …/results/refresh` (viewer; asks now, at most every 30 s), `PUT …/results/tell {tell}` (editor).
  **Asking**: exports sent in the last 200 days, 40 at a time (an address may be 2,048 characters), by the page and by
  the worker every 12 hours. A post gone from Publisher keeps its last numbers with `missing`; a refusal is kept in
  words on the link and changes no numbers.
  **Comparing**: a video's first week against the median of the OTHER videos of the same account, by the same figure
  (views, else impressions), posted in the last 180 days; nothing under 5 others. Totals are shown, never compared:
  they grow for weeks.
  **In common** (`findPatterns`): nothing under 14 compared videos with facts; 8 questions (length, opens with a
  question or a number, words on screen at the start, captions, cutaways, music, pace), each needing 5 videos a side,
  a 1.3× difference and a permutation test at 5% over all eight together. Measured on made-up channels (400 of each
  size): a channel with no pattern gets one claimed 2–5% of the time, against 76–99% for “show any 1.3× difference”; a
  real 2× effect is found 2–8% of the time at 14 videos, 12–47% at 30, 30–84% at 50. So most spaces will read “nothing
  stands out” for a long time, and that is the honest answer. `exports.facts` is read from the edit as it is exported:
  exports made before v35 are compared but take no part here.
  **The shorts picker** (`ai/shorts.ts` `pastPrompt`) is given up to 5 past videos of at most 2 minutes that had 1.5×
  the usual or more, quoted, as a hint between equally strong moments; `ShortsPlan.learned` says how many. A space can
  turn it off (`space_settings.tellResults`). **Agents**: `get_results` (reading). Website only: a desktop's videos
  don't go to Publisher.
- **AI**: provider = Anthropic API (`claude-opus-5`, adaptive thinking, `fallbacks: "default"`). Without `ANTHROPIC_API_KEY` every AI
  route returns 503 `{code:'server', error:'AI is not configured on this server'}` before starting a stream/job.
  `GET /api/system` reports `ai.available`.

### Producer in your AI chat (roadmap step 33, 21 Dec 2026)

A video by its link, finished shorts in one ask, and what the directories need. Tools `import_video` and `finish_videos`,
the job `media.import`, pictures in MCP answers, the public page `/ai-apps`, and
`/.well-known/openai-apps-challenge` (`OPENAI_APPS_CHALLENGE`, 404 while unset). How it works:
`docs/integrations/agents.md`; the listings' text and test cases: `docs/integrations/listings.md`. No migration.

### A brand kit from your website (roadmap step 34, 21 Dec 2026)

Brand kit → **Fill in from your website**: a suggestion for the kit, each value with where it was found. Nothing is saved by
it; the page fills in the kit on screen and the person presses Save changes. No migration.

- `POST /api/workspaces/:id/brand/site {url, tone?}` (editor+) → a `brand.site` job whose result is core's `SiteBrand`. The
  address is checked first (400 when it isn't public); 501 without the export's Chrome. Counted with the space's queued jobs.
- `media/brandPage.ts` opens the page with `withPublicPage` (`media/webCapture.ts`: the guard, the consent banner and the
  sign-in and human-check walls that website recordings use too) and reads it. `core/brandSite.ts` turns that into the
  suggestion, with no AI: colours ordered as `brandPalette` uses them (main, an accent at 3:1 or better on it, words at 4.5:1 or
  better; one the page lacks is made and has no `places`), `withMainColour` when the person picks another main one, the same
  font or the nearest included one (a site's font files are never copied), and the name.
- The logo is a picture of what the page draws with everything else hidden, up to 800 px, never the site's file; the site's icon
  when the header has none or draws nothing. It and a picture of the page are under `ws/<id>/brand-site/<job>/` (GET
  `.../brand/site/:jobId/{page.jpg,logo.png}`), cleared after a day when the space reads another site. The logo becomes an
  asset only when the person takes it (the web page uploads it).
- `tone`: `ai/brandTone.ts`, one small call on the space's AI, one rule of 200 characters at most, and an example kept only when
  it is on the page word for word. The page's words are treated as a sample, never instructions. Not a kit field: offered with
  "Save as a rule" (source `website`). No AI, or a failure, gives a note and the rest still stands.
- A reCAPTCHA badge in the corner of a full page no longer counts as a human check, for website recordings as well.

### Producer shows itself (roadmap step 38, 22 Dec 2026)

Operator → **Demo videos**: five videos of 30–60 s (clean up a recording, shorts, graphics over footage, a video from an
idea, a brand kit from your website), each made by Producer doing the job on its own screens. No migration: state is
`platform_settings` key `demos`; files are `demos/<id>/<at>/{video.mp4,poster.jpg,<part>.png}`.

- **What each says and shows** is `core/demos.ts` (`DEMOS`: title, screen, result and end parts, one voice line each);
  `buildDemoProject` lays it out as an ordinary project, on overlay tracks (the main track packs clips together).
- **Making one** (`demos/make.ts`): the lines are spoken by the built-in voice; `demos/walks.ts` presses the app's own buttons,
  found by the words on them, in a headless Chrome signed in as `u_demos` in `ws_demos`; the result is exported and played;
  the video is exported at 1080p and put through the finish check. The screen is kept as stills, and the pointer, zooms and
  fades are drawn afterwards (`demos/timeline.ts`), so waiting for a job is never in the video.
- **A renamed button stops a demo** with the part it was on and a picture of the screen (`demos/<id>/stopped.png`); the video made
  before stays. A demo is marked out of date when the files its screens come from change (`codeOf`).
- **Order and cost**: one at a time, the brand kit first; it waits for members' jobs and for the rehearsal, and the rehearsal
  waits for it. `DEMOS_MONTHLY_USD` (default 10) caps the server's AI for them. All five cost about $3.40, nearly all of it
  the drawn scenes of the video from an idea.
- **The recording** three of them use is uploaded on the page (1–10 minutes, wide, with sound) with a tick that the person in it
  agrees to be in an advertisement. NASA's interviews, used by the rehearsal, can't be: NASA doesn't allow the likeness of its
  astronauts or staff in advertising.
- **Who sees them**: operators, until one is ticked "Show it on Producer's first screen". Then `GET /api/demos` and
  `/api/demos/:id/{video,poster}` serve it to people signed in, and the first screen says "See it done". Nothing is public.
- `ws_demos` is a house space like the rehearsal's (`services/house.ts`): not in Live site's numbers, nor held to a member's
  limits. What the demos leave behind is deleted after a week, except each demo's own project. In lists of clips `u_demos` sees
  only uploads, so leftovers don't show on screen.
- **The demos' browser opens the server as `127.0.0.1`**, which the bucket's CORS refuses (as it should). So what `u_demos`
  uploads and plays goes through the server, not by signed links (`routes/assets.ts`). Found on the live site on 25 Dec: the
  brand kit's logo wasn't uploaded and the demo stopped at "Save changes". A stopped demo now also gives the last error
  Producer showed while it waited.
- **An export that stands still.** Five of the last 18 exports on the live site by 25 Dec stood still until the 20-minute
  stop. The percentages three of them stopped at, against what each part of an export counts for, name the part: an ffmpeg
  that lays drawn pictures together into a piece (`runPiece`, `render/pieces.ts`), with the browser's work done. A piece is
  now stopped after a minute without another frame (`PIECE_QUIET_MS`) and made again, once; then the export is made whole.
  Its readers and filters also keep to the piece's threads: they started one for every core they saw (48), as the
  extractions had before 18 Nov. That this is what stopped them is likely, not proven: it was never seen here.
- **A renderer that stands still** is started again too (`render/export.ts`, `RENDER_QUIET_MS`): three minutes without another
  frame while it draws, once. Frames count, not words: HyperFrames prints "stage still running" every two minutes even
  when it is stuck. `render-stuck.real.test.ts` makes the real renderer hang; the live site hasn't been seen to.

### A rough cut before the money is spent (roadmap step 39, 25 Dec 2026)

A video from an idea is watched before it is paid for. Review's first button is **See a rough cut**; **Assemble video** beside it
still goes straight there. Videos from recordings have no such step. No migration: it is kept as `project.ai.rough`.

- **What is real in it**: the voices, the music, the captions, the cards, and every free picture (stock, library, words, diagrams,
  illustrations, websites). Its timeline is built by the same code as the video’s (`buildProducerTimeline`), so the times are the video's.
- **What is a sketch**: scenes with an AI drawing, picture or clip that isn't made yet (`needsSketch`). The space's AI draws them all
  in one call as simple shapes (`SketchShape`; `cleanShapes` keeps to the frame, `sketchSvg` colours them in the brand's), with a
  line saying what will be made. No AI, or a sketch that fails: a plain stand-in and a note.
- **The job** is `ai.produce.rough` (`ai/roughCut.ts`): `POST /api/ai/produce/rough`, and `GET ?projectId=` builds the timeline each
  time it is asked (null once a voice or picture it plays is deleted). One at a time per project, and never while the video is
  being assembled (409, `details.reason` `rough` or `assembling`). The person's timeline isn't touched.
- **Changing it**: `POST /api/ai/produce/revise` changes one scene as a comment on a moment asks and saves nothing; the page keeps the
  script. `roughChanges` says what differs from what was watched. Updating sketches only what changed and voices only new
  words. Making the video uses the same voices and stock, and removes the rough cut.
- **Agents** have `make_rough_cut`, `get_rough_cut` and `make_video` (docs/integrations/agents.md).
- **Every night** the rehearsal makes one of three fixed scenes, no AI (step `rough`): every scene shows something with no gap
  (`roughFaults`), and the video made from it has the same times.

### Letting the first member in (roadmap step 40, 26 Dec 2026)

Migration v43 (`workspace_plans.trial_waiting_since`, table `website_calls`). The website's side, click by click, is in
docs/integrations/meyousocial.md → Setting it up.

- **Five free trials at a time** (`services/trials.ts`; `TRIAL_PLACES`, default 5, 0 = no limit). A running trial is one that is
  `trialing`, begun less than 14 days ago, in a space that exists; the rehearsal's trial member never counts or waits. Past the
  limit a sign-up still gets its space: `trial_started_at` stays null and `trial_waiting_since` is set, `serverAiHold` says why
  the AI waits, and `TrialInfo.waiting` puts it on Home, Usage and the Members page (core `TRIAL_WAITING`), on a linked
  desktop too. `fillPlaces` gives open places to whoever waited longest: after a membership is paid for or ends, before each
  new trial, and hourly with the notices. Everything that takes a place goes through one queue (`inPlaces`).
- **Told by email, each once**: the member when their trial waits and when it starts; the operators when someone waits and when the last
  place goes.
- **Operator → Memberships** (was Ended memberships; `GET /api/operator/memberships` → `MembershipsView`): the places, who has them
  and who waits, with **Start now** past the limit (`POST …/:workspaceId/start-trial`, audited); what the website has said; and
  the ended memberships as before.
- **What the website has said** (`services/website-calls.ts`): every call to `/api/provision/*` and its answer, a refused one with why
  and what to do (core `websiteCallLine`). The same call again within the hour adds to the last one's count, and a call that wasn't signed
  right leaves nothing but its reason, so junk makes one line. No addresses, links or secrets. Kept 30 days; the rehearsal's
  own sign-up isn't listed.

### The morning report (roadmap step 41, 26 Dec 2026)

One email a day to the operators (when mail is on), in place of the failed-night email. No migration. It goes to
`OPERATOR_MAIL_TO` (a shared mailbox, say; it gives no access to the Operator page), else to `OPERATOR_EMAILS`; so do the
operators' notices about trial places.

- **When** (core `morningDue`, Eastern time): from 7:00 once the night's rehearsal and backup are both over, and at 8:30 whatever
  has happened. The worker looks every five minutes (`services/morning.ts`). One a day, claimed in `membership_notices` under
  `operators` / `morning:<day>` and given back when no mail went out. A server that was down all morning sends it when it is back.
- **What it says** (core `morningReport`): the rehearsal and each failed step with its reason; its cost, the month's total and when that
  runs out; exports much slower than usual (twice the middle of the last five, and a minute more; at least three to compare
  with); the backup; who joined and the trial places; members' jobs that failed; sign-ups and changes from the website that
  were refused. It covers what happened since the one before. The subject says whether anything needs a person. Spaces' names are
  in it; addresses and anything a failure quoted are not.
- **Exports say how they were made** (`ExportResult.made`, core `ExportMade`): in parts or whole, how many pieces were reused,
  whether parts failed first and why (`partsFailure`: never a command or a file name), and how often something froze and was made again. On Operator → Jobs, the rehearsal's page and
  in the report.
- **A renderer that gives up on a frame by itself** (HyperFrames 0.8: "capture stalled: no frame progress", after a minute) is
  started again once, like one that stands still; until then that failed the export (`GAVE_UP` in `render/export.ts`).
- **Live site leaves out the rehearsal's trial member** everywhere (`leftOut` in `services/liveSite.ts`), and the house spaces' AI clips.

### A way to say "this isn't working" (roadmap step 42, 26 Dec 2026)

Help → Report a problem, and **Tell us** beside everything that failed. Migration v44, `problem_reports`. Contract: core `problem.ts`.

- **What is sent is what is shown.** The window, the email and Operator → Problems all say it with core `problemLines`: the job and the
  reason shown, the space, the page's pattern (never its address), the version, the browser. Never recordings, scripts or an
  address with an id in it.
- **Where it goes**: kept for Operator → Problems, and emailed to `OPERATOR_MAIL_TO` (else `OPERATOR_EMAILS`) with the member's address
  as its Reply-To (`Mail.replyTo`), so replying answers them. Reports still waiting come first in the morning report.
- **Ids are checked** (`services/problems.ts`): a job, space or project that isn't theirs is dropped and the words are kept.
- **"Let the Producer team open this project"** (editors and owners): an operator can then read that project's document
  (`GET /api/operator/problems/:id/project`) and the clips it uses (`sharedClip` in the media route), nothing else of the space
  and nothing to change. It ends with the answer, after 30 days, or when the project moves to another space. Sharing and
  every opening are in the space's audit log.
- **Limits**: ten an hour each, sixty an hour in all. Kept 90 days after the answer, a year at most; gone with the account or the space.
- **Desktop**: its server passes the report to the linked cloud with the device's token; unlinked, it says so and offers a copy.
- Ideas are pointed to the queue on meyousocial.com (`QUEUE_URL`), which is where that site asks for changes to be posted.

### Carrying on with your own AI key (roadmap step 43, 26 Dec 2026)

The page `/ai-key` takes a member from the free trial to a key of their own. Core `ownKey.ts` has the choice, the words and each
provider's steps; `services/ownKey.ts` the counting and the checks; `shell/pages/OwnKeyPage.tsx` the page.

- **What they used**: `use.count`, `use.input` and `use.output` in `usage_daily`, by a core `AiUse` (the four writing features, and
  pictures and songs; clips and dubbing were counted already). Kept from 26 Dec 2026. They are the same requests as the `ai.*`
  rows, so the Usage page leaves them out.
- **What it would cost** (`costWith`): the tokens at each provider's list price, drawings at the price of the model that would
  draw (`featureModel`: the strongest on the key, dearer than the rest). `NEW_KEY_MODELS` names the models for a key we haven't
  seen. An estimate: models write longer or shorter answers than each other.
- **One recommendation** (`recommendKey`): Gemini as soon as pictures, clips, dubbing or songs are wanted (one key for all);
  otherwise the provider the trial ran on.
- **The steps** (`KEY_STEPS`) were read from each provider's help on 26 Dec 2026: pages, button names, least amounts, limits.
  They change: read them again when a member says a page looks different. The pictures are drawn in HTML, not screenshots.
- **The checks** (`POST /api/ai/keys/:provider/check {use}`, owners, 60 an hour): the four writing uses are really done, tiny, on
  the member's key; pictures, clips, dubbing and songs are looked up in the key's model list and never made. Not counted as use.
- **The key takes over by itself.** The trial's AI goes first. When it is held (used up, over, or a paid membership) the space's own
  key answers, now also when the server's AI had been chosen by name, and a key that failed its test comes after one that works.
- **Offered early**: the trial's line, the two notices (with what their videos used), Usage, Settings → AI, the welcome page and Help.
- **Desktop**: for a cloud space the figures are the website's (`desktop/settings-proxy.ts`); the keys are the computer's own.
- `RATES` in core `usage.ts` had old prices for OpenAI and Gemini; corrected the same day, so those estimates on Usage rose.

### How good is the AI? (roadmap step 44, 26 Dec 2026)

Operator → AI quality. The rehearsal says whether things work; this says whether what came out is good. Core `aiScore.ts` (the
measures, pass marks and rules, set before anything ran), server `scoring/` (`run.ts` does one recording, `index.ts` keeps the
runs), web `AiQuality.tsx`. Routes `/api/operator/score` (GET, `POST /run {material}`, `POST /stop`, `PUT /:run/:item {ok, note}`,
`GET /:run/:item/picture`). State is one `platform_settings` row, `ai-score`; pictures are `scoring/<run>/<item>` in storage.

- **One limit for all of it, $25** (`SCORE_LIMIT_USD`), not a month's, in a house space of its own (`ws_scoring`), so it can't use up
  the rehearsal's money. A run whose estimate doesn't fit in what is left isn't started, and a part that doesn't fit stops it.
- **The first recording is scored alone** (`scoreBlocked`): its cost is known before the others can be started.
- **What is scored**: takes (retakes at known places: three in recording C already, put into A and B by `plantTakes` at breaths the
  speech model heard); shorts picked twice (whole sentences, and how far the two agree); graphics; words to post, from an export of
  the cleaned recording; one drawn scene, another style for each recording; and each price Producer gave against what it cost.
- **Code or a person**: every item says which. Code checks what it can count. The rest are questions with the part's rule beside what
  was said there, answered on the page. Checks of one thing (`thing`) count once: a graphic is right only when all of its are.
- **Own recordings**: added on the page. They have no planted takes, so each repeated line is a question, and no drawn scene.
- It waits for members' jobs, a rehearsal and a demo, and they wait for it. A release or a restart stops it, keeping what it had.
- **Found by the first dry run**: Whisper made up a line sixteen times in 31 silent seconds, and it would have gone into captions.
  `ai/whisper.ts` (`notInSilence`) leaves out a line wholly within two seconds or more of no sound at all (below -60 dB).
- **Also found**: of nine lines said twice at known places, four came out wrong whichever take was kept. `core/retakes.ts` now sees a
  restart of up to 30 words, and `longRepeat` finds a second go that runs straight on into something new, or a first go with a
  pause in it. By lines, those cuts took words said only once.
- **The first paid runs** (26 Dec 2026, claude-opus-5) found more in the same place, fixed in `core/retakes.ts`: a long run of
  words said again after a pause in mid-sentence is a restart; a second go given up where the first went on is the one to cut, with
  the words it gave up on; the same words stopped early, full stop and all, too; a cut up to the next go no longer takes what was
  said only once between the two (`saidOnceBetween`); and a list whose parts begin alike ("we have flooding, we have drought") is
  no false start. Also: a short doesn't end where the speaker broke off (`checkMoments`), the post words claim no more than was
  said (`POST_SYSTEM`), and a recipe's small prices, two and a half times too high, follow the recording's length (`recipeTokens`).
  A short keeps its sentence's first word where a pause stood after it, and a drawn label is told to stay clear of a thing that grows.
  `takes-other` marks a run that cuts words said nowhere near, away from the planted lines.
- **The same three scored again** (27 Dec 2026): five of six parts good enough; words to post 10 of 12. Told only to say what is
  said, the AI still wrote claims a little stronger, so `ai.export.post` now asks a second question (`POST_CHECK_SYSTEM`): the
  speaker's own words behind each claim, and any part with one nobody says written again. Code decides what goes in
  (`applyPostCheck`: no new number, the platform's limit, not another title); `post.checked.fixed` says what was put right. A
  check that fails keeps the words and says so.
- **Shorts are picked from what they will say**: `cleanLines` gives the AI the lines without the repeats and false starts
  `shortProject` cuts, a moment's 15 to 75 seconds (`momentSeconds`) and the card's words are the short's own, and the scoring and
  the rehearsal judge them so (`cleanWords`). A go given up inside a short is cut even when the line was said whole before the
  short starts (`givenUpWithin`). A recipe that keeps repeats picks from all of it (`repeats`). The agents' `get_recording_lines`
  still gives every line. Captions no longer show a word under a quarter of a second long that a cut starts at.
- **Scored a third time** (27 Dec 2026, $3.78): 82 of 83 checks passed, words to post 12 of 12. What was left: a seed whose lid hid the
  plant in it, and shorts named for more than is said in them ("The only engineer on the crew"), which no question covered.
  `ai.recording.shorts` now asks a second question too (`SHORTS_CHECK_SYSTEM`): each title and hook beside its own moment's words
  only. Code decides what goes in (`applyMomentCheck`), `plan.checked.fixed` says what was put right, and a check that fails keeps
  them and says so. The scoring asks about them (`shorts-claims-*`).
- **Scored a fourth time** (27 Dec 2026, $4.87): 91 of 93. The check of shorts put right what it should with a real AI ("started it all",
  "military pilots", "no landslides"). What was left: one post title a little too strong, and one short weaker than its title.
- **A free dry run**: `REAL_SCORE=c npx vitest run src/test/scoring.real.test.ts` in `apps/server` does all of it for real with only
  the AI stood in for (a few minutes; needs whisper, ffmpeg and Chrome). `REAL_SCORE_OUT=<path>` writes the run and its pictures.

### Safe to open (roadmap step 45, 27 Dec 2026)

The packages Producer ships had published holes in 16 of them; none is left (`npm audit --omit=dev`). What building and testing
use still has some (vitest, jsdom, electron-builder's own): nothing of theirs is on the server or in the app.

- **`hyperframes` stays at 0.8.70**, and exports at the Chrome it is made for (`CHROME_VERSION`). `overrides` in the root
  `package.json` lift two packages inside others: `sharp` in `@huggingface/transformers` (the voice), `tar` in `onnxruntime-node`.
- **Members' websites and AI drawings** (`media/lockedChrome.ts`): the browser gets only the environment it needs to start
  (`browserEnv`), never a key; in the image, where Chrome's own sandbox can't work, it runs as a user with no rights
  (`BROWSER_UID`, through `setpriv`) who can read neither the server's process nor `/data`. Websites open in a current Chrome of
  their own (`WEB_CHROME_VERSION` in the Dockerfile). Where the user can't be changed the log says so and it runs as before. On a
  desktop Chrome has its sandbox, and opens both in the exports' version.
- **Drizzle's errors** (0.44 on) hold the query and its values: `db/errors.ts` takes both out, so no address, token or key reaches
  the log or a failed job. The database's own words and code (`cause.code`) stay.
- **Zod** writes a `discriminatedUnion` as `oneOf` in JSON Schema since 4.x; `z.union` is still `anyOf`. Not every AI takes
  `oneOf`, so an AI's answer uses `z.union`.
- **The check**: `.github/workflows/packages.yml` every Monday (fails on a high or critical hole in what ships, in Electron, or a
  Chrome for websites 4 versions behind; GitHub writes to the owner), and the morning report (`services/packages.ts` asks npm about
  the lockfile's exact versions). A hole found not to reach Producer goes in `NOT_REACHED`, with why.
- A change of packages is also tried there on a real Postgres (the tests here use PGlite) and in the image's Linux. The Operator
  addresses are each tried signed out and as a member, written the odd ways (`operator-guard.test.ts`), and the server over real
  HTTP (`http-server.test.ts`).

### Hearing a recording faster (roadmap step 46, 27 Dec 2026)

- **In parts, side by side** (`ai/hearParts.ts`, `ai/whisper.ts`): speech over 150 s is cut into parts of about 100 s, only where it is
  quiet (`planParts`, from the sound's own levels), and the parts are heard at the same time, two threads each: more threads on one
  recording don't help whisper.cpp. How many at once follows the cores there are (`partsAtOnce`; on the server two thirds of them, on
  a desktop half, and never more than its free memory holds). `WHISPER_PARTS` fixes it, 1 hears everything whole.
- **The same words**: a part ends in silence, so no word is cut. On 345 s of the scored recordings, in parts matched each heard on its
  own better than whole did (834 of 841 words against 819; whole, Whisper dropped a sentence). Under 150 s nothing changed then; see “When the shared machine is busy”.
- **How long is left** is in the job's message ("Transcribing, about 6 minutes left"); the web reads it with `timeLeftIn`. The person
  can go on working: the "Transcript ready" notice was there already.
- **Slower than usual**: the morning report names a recording heard at half the usual pace or slower (core `slowHearing`).
- **Live** (27 Dec 2026): two minutes of speech took 67 s (175 to 284 s before, on 8 threads instead of 4), 10 minutes 101 s (377 s before), an hour 462 s (about 38 minutes before). The hour was the same
  345 s ten times over: 97 to 100% of the words alike from one round to the next, none cut where parts meet. Whisper skips a filler
  sentence now and then, as it did whole.

### When the shared machine is busy (28 Dec 2026)

- **What was seen**: the same 110 s recording took 46 to 211 s to hear with the same version and nothing else of ours running; the
  server used about 1.7 of the 4 cores Whisper asked for and may use 24. Most likely the machine Railway shares was busy: Whisper's
  threads wait for one another at every step, so one that isn't given a core holds up the rest.
- **One thread per part under 150 s, on a server** (`partThreads`, `SHORT_BELOW`): from a minute up a short recording is heard in parts
  of about 25 s with one thread each, which wait for nobody. On a PC with every core half taken, 58 s of speech took 23 to 25 s in two
  such parts (21 s on a quiet one); with two threads each 59 to 159 s (13 s). Whatever a server hears whole has two threads, not four.
  Longer recordings keep two threads a part (one would be about half as fast in a quiet hour, twice the parts at once twice the
  memory), so a busy machine still slows them. A desktop hears a short one whole, as before.
- **The words**: on the three rehearsal recordings 836 of 849 words as heard whole, word times as right (median 0.14 to 0.18 s from
  another model's). Now and then a word differs (“Kristina” for “Christina”); it keeps a few that whole hearing leaves out.
- **A range for the time** (core `hearing.ts`): `GET /api/ai/transcription` gives `pace`, how the last 12 recordings went against
  `hearSeconds`, and the wizard says “1 to 4 minutes”. Before three have been heard: one to four times it.
- **Was it the processor?** (`media/cpuUse.ts`): each hearing logs, and its job keeps (`result.cpu`), the cores used, how long our work
  waited for one, whether our own limit held it back and how busy the whole machine was. The morning report adds it to a slow
  recording. Linux only, and only what the system tells; the figures are the whole server's.

### Better words, fewer wrong names (roadmap step 47, 27 Dec 2026)

- **Names are checked before they go on screen or in a post** (core `askNames.ts`, web `shell/names/NamesAsk.tsx`). Whatever writes
  graphics, shorts' titles and hooks or a post also names the people, companies and products in it. Code compares them with the
  space's list: one listed as heard that way is put right, any other is asked about once, one at a time ("Is it “Christina Cook”?").
  The answer goes on the list with what it was heard as. Only somebody who may change the list is asked; a recipe says which names to
  check in its notes.
- **A short that may not give what its title promises** is marked with why (`ShortMoment.weak`), shown last and not ticked. It is one
  more answer in the second reading (`ShortsCheck`), not another question. A recipe takes it only when it needs it, and says so.
- **Scoring the words only** (`POST /api/operator/score/run {material, only: 'words'}`): none of the drawings, about $0.30 a recording;
  `only: 'drawn'` is the drawn scene alone.
  **On a model being tried** (`trial: true`, core `SCORE_TRIAL`): the server's AI in the scoring space is that model until the run
  ends. Each kind of run is kept beside the others (`sameScoring`); the totals take the newest answers and leave out a trial's
  (`currentRuns`).
- **Opus 5.6 was tried and isn't the default** (28 Dec 2026, words only): 64 of 69 at first, 46 of 48 on two recordings scored again
  after the fixes below; claude-opus-5 had 76 of 78. It costs about the same for words ($0.19 against $0.23 a recording) and drew
  one scene well for $0.86. What it does worse: it makes feelings stronger ("my love of space" for "drawn, I think, to space").
  Trying it as the default later also needs `effort: 'high'` in the agent loop (its own default is medium).
- **Fixed on the way, for every model**: a short that stopped inside a sentence goes on to its end, or back to the one before
  (`checkMoments`); a later go that is only the start of a fuller one was given up, full stop or not (`RECORDING_SYSTEM`; the AI had
  overruled what `core/retakes.ts` already knew); a graphic's heading isn't cut at "The rest of the" (`beats.ts`); and the second
  readings look for feelings stronger than what was said.
- **Scored after all of it** (28 Dec 2026, claude-opus-5, words only): 80 of 81. What was left: one post title ("From Minnesota Math
  Student", of somebody who thought she'd be one). The day's scoring cost $3.30.

### Something to show (roadmap step 48, from 28 Dec 2026)

- **What a shared link shows**: `apps/web/index.html` names a title, one sentence and `public/share.png` (1200 × 630), for Slack,
  LinkedIn, Messages and search. The picture is made by `scripts/share-picture.mjs` from a photograph of the editor with our own
  material in it; make it again when the editor looks different. There is no `og:url`, since review links (`/r/…`) are served with the
  same page: they show this preview too, never the project's name.
- **Pictures by other names** (`ai/generate/iconNames.ts`): Iconify searches picture names only, and the sets use the emoji
  standard's, so "earth", "email" or "target" found nothing and a labelled circle stood in. The list says what the sets call an
  everyday thing; a name added to it must be a picture in `fluent-emoji`, `fluent-emoji-flat` and `noto`.
- **The idea demo asks for drawn scenes** (`demos/walks.ts` unticks every other visual, found by `data-kind`), plays its result over
  two of them, and has two checks of its own (core `demoIdeaChecks`): the AI drew at least two scenes, and the assembly had nothing
  to say it did without.

## Known gaps

(Reviewed 24 Nov 2026: entries proven by production since are gone. Production runs Postgres and S3 on Railway, and
the Claude routes run there on spaces' own keys and, since 23 Nov, the server's `ANTHROPIC_API_KEY`.)

- Claude routes (`write`, `produce/script`, `assistant`) are unit-tested here against stand-in providers; this machine
  has no key of its own, so live checks happen on production.
- Browser uploads straight to S3 need the bucket's CORS to allow PUT from the app's origin (an owner setting; uploads
  through the server work without it).
- Change feed: a write whose transaction commits after a later seq was already read could be skipped (writes here are single-statement,
  so the window is tiny); a desktop client can re-read with a small lookback (`since = cursor - 100`) to be safe.
- Template thumbnails are the skill's `preview.png`; workspace templates use their first clip's thumbnail. No `previewUrl` videos yet.
- Desktop mode (`MODE=desktop`, see [desktop.md](desktop.md)): the media library comes from the linked cloud
  (`services/media-library.ts`, "the library on a desktop"); unlinked it lists nothing, and remaking an item for a
  topic stays on the web. The desktop's Claude Code CLI provider (`src/ai/cli.ts`) and sync are covered by
  `cli.test.ts`, `desktop-sync*.test.ts` and `desktop-library.test.ts`.
- `/api/health` `features.ai` still reflects only the Anthropic API credentials (use `/api/system` for the active provider).
