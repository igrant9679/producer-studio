# Producer Studio — orientation for a fresh session

**Read `README.md` first.** It is short (~680 tokens) and current: what the product is, the
repository layout (`packages/core`, `apps/web`, `apps/server`, `apps/desktop`), the dev commands,
and how Railway deploys it. This file carries only what the README does not.

## ⚠ Context budget — read docs by section, never whole

`docs/` holds four large references. Reading one whole costs more than the work usually needs.
Open the heading you want:

| Doc | Size | Sections |
|---|---|---|
| `docs/architecture.md` | ~10.7K tok | Rendering (one evaluator, two renderers) · Data · Media pipeline (R4-B, migration v17) · Library (v13) · Saving, versions, live updates · Jobs · Usage and limits · Speed · AI (Claude API) · Auth & tenancy · Collaboration (v11) · Accessibility · Brand kits, voice, onboarding (v14) · Two products, one codebase |
| `docs/desktop.md` | ~6.8K tok | Run it · Process model · Settings → This computer · Bundled tools and CI · Code signing · Updates · Security · VoiceStudio · Sync behaviour · Known gaps |
| `docs/server-status.md` | ~3.8K tok | Running now (dev) · Endpoints · Behaviour notes for clients · Known gaps |
| `docs/voicestudio.md` | ~2.6K tok | Architecture · Voices · Cloud ↔ desktop · Feature map · Dictation · Licences · Gaps |

`docs/capcut-analysis.md` (~3.2K) is competitor research, not a spec — read it only if asked.

**Keep this file small.** It exists so a session can start without reading ~24K tokens of docs.
If it grows past ~2K tokens, move the detail into `docs/` and leave a pointer, the way
MeYouSocial's `CLAUDE.md` had to be split on 2026-10-30.

## ⚠ Current work (verified 2026-11-01)

**Every phase of the evaluation plan is live**, phase 5's four releases included (R4 since 31 Oct,
`27a8802`, migrations v16–v18). After it: desktop first-start fixes (`c98fd7d`), plain reasons for
jobs that failed before R4 (`2297569`), and videos from an idea with the person's own clips and
images (`e185e6d`, a `media` scene visual), then free stock photos and clips with no key (Wikimedia Commons,
Openverse; Pixabay with a free key) and `animation` scenes of open-source illustrations (Iconify), and `drawn` scenes the space's AI draws in code, run in a
sandboxed headless Chrome (`ai/drawn.ts`, `media/drawing.ts`), and free music composed on the cuts
(`scripts/music`, from huashu-motion) with sound effects from earshot's kits (`sfx/`, `ai/soundtrack.ts`) — see
`docs/server-status.md` → "Free stock, photos and animations", "AI-drawn animation" and "Music and sound effects". On 9 Nov:
anidoodle's drawing media in the sandbox (Apache-2.0, `vendor/anidoodle`, rebuild with `scripts/build-anidoodle.mjs`),
drawing styles for drawn scenes, and Sketch it in for pictures (`media/sketch.ts`) — "Drawing media and styles" and
"Sketch it in" there. On 10 Nov: AI clips with Wan through a space's own fal.ai key (`ai/generate/fal.ts`) — "AI clips
with Wan on fal.ai" there. On 11 Nov: an animation model setting, more review rounds, 3D drawing styles (three.js,
`vendor/three`), a look for AI pictures and clips, picture-first Wan clips and full motion — "Professional animation" there. On 12 Nov: Blender scenes (`blender` drawing style; `blender/`, `media/blender.ts`, `media/runpod.ts`) — "Blender scenes" there. On 13 Nov: Lottie motion graphics (`lottie` style, `vendor/lottie`), Open Peeps 2D people and 3D rigged characters (`sandbox/`, `vendor/peeps`) — "Lottie motion graphics and rigged characters" there; also AI keys shared between spaces an owner owns (`ai/shares.ts`, migration v19) — "Shared AI keys" there. On 14 Nov: structured AI answers streamed with room (drawn scenes were all cut off at 16k on a real key), a failed clip is drawn instead of left a text card, the script writer knows the drawing style — "Animated videos that actually get made" there. On 15 Nov: every step of a drawing reports by the clock and has its own time limit, a scene that hangs is stood in for instead of stopping the job, and a stopped run keeps its finished drawings — "A drawing that goes quiet no longer costs the video" there. Also on 15 Nov: a film's characters stay the same from clip to clip (the script's cast, said in every prompt and sent as reference pictures with each Gemini clip, with their heights and a side-by-side size picture so they stay the right size next to each other; `ai/cast.ts`, `media/size-chart.ts`) — "The same characters in every clip" there. On 16 Nov: five fixes from live-site testing ("Just the animation" keeps ticked AI clips, one status line for several drawings, a measured 3D estimate, AI clip seconds on Usage) — "Found on the live site on 15 Nov 2026" there. On 19 Nov: two bugs reported from the live site (the "Remove…" menu for clips not on the timeline opened off the page; exports of many AI clips stopped at 18%) — "Reported from the live site on 19 Nov 2026" there. Also on 19 Nov: a 20-track music library (composed by the server, heard before it is added; `routes/music.ts`), listen buttons for the brief's music and sound effects, and caption look/font/size/place in the brief — "Asked for on 19 Nov 2026" there; desktop 0.7.0 released by `.github/workflows/desktop-release.yml` (docs/desktop.md → Updates). On 21 Nov: the media library (20 AI songs from Lyria, 10 AI-drawn animations, 10 Gemini full-motion clips), made once by an operator with a space's keys (Operator → Media library) and shared by every space — "Asked for on 21 Nov 2026" there; on 23 Nov Producer started using it on its own (library songs for the brief's tone, library clips in scenes, the brand's logo stamp) — "Producer uses the library" there. On 24 Nov: Flow-style clips (flowing scenes start on the clip before's last frame; long shots extend a Gemini clip up to 30 s) — "Flow-style clips" there. On 25 Nov: VoiceStudio 0.5.8 in Voice Studio (model licence acceptance, sound effects from a description, also from the website through a linked desktop with migration v20, a voice changer that keeps the delivery, and how a line is said) — docs/voicestudio.md. On 26 Nov: sign-up from meyousocial.com (signed /api/provision calls make a space and account, keep the membership's plan, status and seats, and hand out one-time sign-in links; a space made in the app gets a membership through its owner's claim; migration v21) — docs/integrations/meyousocial.md is the contract the website builds against. On 27 Nov: OpenRouter as an AI provider (a space’s own key, else the server’s shared OPENROUTER_API_KEY as the server’s AI, members only; text only; the server’s AI for spaces that chose none is Operator → AI, migration v22) — “OpenRouter” in docs/server-status.md. On 28 Nov: sign-up only through the website (APP_SIGNUP, default ‘website’ in production: /signup sends people to MEMBERSHIP_URL, only invited addresses sign up in the app) — same doc, flow 2. On 6 Dec: "Clean up this recording" from a clip's
right-click menu (repeated lines, false starts, pauses, fillers; the space's AI picks the take; `core/retakes.ts`,
`ai/recording.ts`, `editor/RecordingCleanup.tsx`), part 1a of "Edit my recording" — "Clean up this recording" in
docs/server-status.md; its step 2, Polish the voice (`media/voice.ts`, part 1b) — "Polish the voice" there; steps 3 and 4, the look and captions,
and New video → Edit my recording (`core/recordingLook.ts`, `shell/EditRecording.tsx`, part 1c) — "The look and captions" there; then graphics over footage, roadmap step 2 part 2a (`core/beats.ts`, `core/overlays.ts`, `ai/graphics.ts`, `editor/GraphicsOverFootage.tsx`; the scene layout now lives in `core/sceneLayout.ts`) — "Graphics over footage" there; part 2b, where the person is and the whole-screen layout (`core/framing.ts`) — "Part 2b" there; part 2c, pictures the AI draws over the footage (`ai/graphicPicture.ts`, transparent drawings in `media/drawing.ts`) — "Part 2c" there. On 7 Dec: a finish check, roadmap step 3 part 3a (`core/finishCheck.ts`, `render/finishCheck.ts` job `export.check`, `editor/FinishCheck.tsx`) — "A finish check" there; part 3b, the AI's look at the export's frames, priced (`render/finishLook.ts` job `export.look`) — "Part 3b" there; then rules for the space, roadmap step 4 part 4a (migration v23 `space_rules`, `core/spaceRules.ts`, `routes/rules.ts`; every AI gets its area's rules at the one door, `requireProvider(scope, feature, { rules })`) — "Rules for the space" there. Then the graphics library, part 4b (migration v24 `space_graphics`, `core/spaceGraphics.ts`, `routes/spaceGraphics.ts`; every graphic put on is kept and offered first) — "The graphics library" there. Then rules suggested from corrections, part 4c (migration v25 `space_corrections`, `core/spaceCorrections.ts`, `shell/rules/SuggestRule.tsx`; a correction made again is offered as a rule, found by code) — "Rules suggested from corrections" there. On 8 Dec: named shots for drawn scenes, roadmap step 5 part 5a (`core/shots.ts`, `media/shotCamera.ts`, `env.shot` in `blender/harness.py`; the writer picks one per drawn scene, the Shot choice changes it) — "Named shots" there; then glow and depth of field for 3D scenes, part 5b (`core/finish.ts`, the finish passes in `media/drawing.ts`, `apply_finish` in `blender/harness.py`; a Finish choice per 3D scene re-renders with no AI) — "Finish" there; then reveals on the music's beat, part 5c (`core/onBeat.ts`, the composer's beat kept on the music asset, music made before the drawings, `env.beats`/`env.beatNear`, `editor/beatActions.ts`) — "On the beat" there. Then four new drawing styles, part 5d (Pixel art, Neon, Papercut, 3D chart; sandbox helpers `env.pixels`, `env.steps`, `env.beatPulse`, `env.countUp`, `env.papercut`) — "New drawing styles" there. On 9 Dec: maths in drawings, roadmap step 6 part 6a (MathJax in the sandbox, `vendor/mathjax`, rebuild with `scripts/build-mathjax.mjs`; `env.math`, `env.graph`, `env.tracker`; the Blackboard maths style) — "Maths in drawings" there; then physics in
drawings, part 6b (matter.js and cannon-es, `vendor/physics`, rebuild with `scripts/build-physics.mjs`; `env.physics`,
`env.physics3d`, recorded once and read for any t) — "Physics in drawings" there. Then a website as B-roll, part 6c (a public page
recorded as a scroll in its own Chrome, every request through the address guard `media/webGuard.ts`; `media/webCapture.ts`,
the `website` scene visual and graphic) — "A website as B-roll" there. Then What's new (a banner of the changes since the person last closed it, and this week's; the list is `core/whatsNew.ts`, add an entry with every release people would notice; migration v26) — "What's new" there. Then the speaker cut out, part 6d (Remove background with no setup: MODNet on the CPU, `media/matting.ts`, `vendor/modnet`; New background and Put the person in front lay the cut-out over the recording, `core/cutOut.ts`, `editor/cutOutActions.ts`) — "The speaker cut out" there. Roadmap steps 7–47 (9–27 Dec; step 23's guides are `packages/core/src/guides.ts`, step 24's pictures `core/postPictures.ts`, step 25's Operator → Live site `core/liveSite.ts`, step 26's nightly rehearsal `apps/server/src/rehearsal/`, step 29's memberships `services/membership.ts`; the plans are in the private repo `igrant9679/producer-studio-reports`, `plans/`; step 30 is desktop 0.10.0, step 35 0.11.0, step 43 0.12.0 and step 45 0.12.1, docs/desktop.md; step 32's nightly turns are core `planNight` in `rehearsal.ts`; step 33 is `agents/chat.ts`, `media/linkImport.ts` and the public page `/ai-apps`, listings in docs/integrations/listings.md; step 34 is `core/brandSite.ts`, `media/brandPage.ts`; step 36's turns that follow the code are `rehearsal/code.ts` and core `turnSchedule`; step 37's backups and weekly restore check are `services/backups.ts`, core `backups.ts`; step 39's rough cut is `ai/roughCut.ts`, core `roughCut.ts`; step 40's five trials at a time and the website's calls are `services/trials.ts` and `services/website-calls.ts`; step 41's morning report is `services/morning.ts`, core `morning.ts`; step 42's problem reports are `services/problems.ts`, core `problem.ts`; step 43's move to an own AI key is `services/ownKey.ts`, core `ownKey.ts`; step 45's locked-down browser is `media/lockedChrome.ts` and its package check `services/packages.ts` and `.github/workflows/packages.yml`; step 44's scoring of the AI is `scoring/`, core `aiScore.ts`; step 46's hearing in parts is `ai/hearParts.ts`; step 47's names asked about are core `askNames.ts`; step 38's demo videos are `demos/`, core `demos.ts`: rename a button they press and `demos/walks.ts` changes too) are each in docs/server-status.md under their part; agents (MCP, `/api/mcp`, step 13) are in docs/integrations/agents.md. Work on branches or worktrees off `main`; the
`p5-*` and older feature branches are history, all merged.

The phase 5 planning docs are in **`docs/phase5/`** (recovered on 2026-10-30 from an old session
scratchpad). Almost all of the carry-over section at the end of `docs/phase5/phase5-plan.md` has
shipped; check `git log --grep` before redoing an item. Still open there: the grading gaps listed
under "Not graded yet", some real-browser checks, and the owner's decisions and accounts
(production AI key, code signing, mail, S3 CORS).

Production has had a **server AI key** since 23 Nov 2026 (the owner set `ANTHROPIC_API_KEY` on Railway;
`/api/health` shows `ai:true`); a space can still add its own in Settings → AI. Windows Smart App Control on this machine blocks newly built unsigned desktop exes,
so check desktop changes in dev mode.

## ⚠ House rules

- **Two editions, one codebase.** A change in `packages/core` or `apps/server` reaches both web
  and desktop. Check `docs/architecture.md` → "Two products, one codebase" before assuming a
  change is web-only.
- **Deploy** is `git push origin main` → Railway builds the `Dockerfile`. A Railway build has
  failed spuriously here before; an empty commit retried it successfully. Postgres, S3 and
  `SECRETS_KEY` are required — every variable is in `.env.example`.
- **Never commit secrets.** AI keys are encrypted at rest with `SECRETS_KEY`; the repo is the
  owner's and should stay free of real keys.
- **Windows machine.** Node is at `C:\Program Files\nodejs` and may not be on PATH in PowerShell;
  prefix `$env:Path = "C:\Program Files\nodejs;" + $env:Path` or call binaries directly. Node 22+
  and ffmpeg are required.
- **Before pushing:** `npm run typecheck` and `npm test --workspaces --if-present`.
- Commit and push only when asked.
