# Plan: "Motion-graphics breadth"

*Step 5 of the video-editing roadmap (8 December 2026). Status: approved by the owner on 8 December with all five recommendations. Part 5a (named shots) is built and live (`c97bd02`, 8 December); part 5b (glow and depth of field) is live (`badb609`, 8 December, measured below); part 5c (on the beat) is live (`df502b1`, 8 December); part 5d (new styles) is live (`369b553`, 8 December). The step is complete.*

## What it is

Producer's drawn scenes and graphics get four things that make them look made by a motion designer rather than
generated:

1. **Named shot recipes.** A short list of shots with names, such as "Push in", "Orbit", "Build up", "Count up",
   "Side by side", "Follow the path", "Pull back" and "Hero". The script writer picks one for each drawn scene, and the
   person can change it. Each recipe tells the drawing AI what happens in the shot and gives it a ready-made camera
   move, so the camera is smooth and the same every time instead of being made up again for each scene.
2. **Glow and depth of field for 3D.** Bright accents glow softly, and a product shot keeps its subject sharp against a
   softly blurred background. This works in the three 3D styles and in Blender scenes.
3. **Reveals timed to the music's beat.** When a video has music, the things that appear on a word (a diagram's parts,
   a list's items, a graphic over the footage, a drawing's entrances) land on the nearest beat, as long as that beat is
   only a fraction of a second away. The words still lead; the beat tightens the timing.
4. **A few new styles.** Pixel art, neon, papercut and a 3D chart style join the fifteen styles there are today.

## Why it is new

- **Each drawing makes up its own camera and timing.** The drawing AI writes the camera moves by hand every time.
  Some come out smooth and some come out jerky, and a person cannot ask for "an orbit around the product" except in
  free notes the AI may ignore. There are no named shots anywhere in Producer.
- **No glow or depth of field anywhere.** The 3D styles are lit well but look flat, like computer graphics: everything
  is equally sharp and nothing glows. In the research, the polished examples used both all the time. The vendored
  three.js has no post-processing passes, and the Blender harness doesn't switch on its own.
- **The beat is known but nothing uses it.** The composer already picks the tempo so its beat grid meets the scene cuts.
  It works out the tempo and the sections, then `composeMusicFile` throws them away. The editor can find the beats in
  any music clip ("Detect beats", from 6 Nov's E-6). But every reveal follows only the narration's words.
- **The research named all four.** The two motion-graphics showcases (6 Dec) had libraries of named shots and styles,
  glow and depth-of-field passes, changes timed to the beat, pixel art and 3D charts. They are showcases, so expect
  their best moments were picked out; the plan takes the ideas, not their claims.

## What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| Fifteen drawing styles, each with its own prompt recipe | `DRAWING_STYLES` (`core/drawingStyles.ts`), `DRAWING_RECIPES` (`ai/drawn.ts`) |
| Drawn scenes timed to the narration's words, frames the same every time | `env.words`, `env.wordAt` (`ai/drawn.ts`); seeded randomness and a clock that reads the frame time (`media/drawing.ts`) |
| A 3D stage with lights, shadows, a ground and 2D labels pinned to 3D things | `env.stage3d` (`media/drawing.ts`), three.js r186 vendored (`vendor/three`: the core, RoomEnvironment, RoundedBoxGeometry) |
| 3D drawn on the server's processor (no graphics card) | software WebGL, about 4 frames a second at 1080p; previews step at most 4 frames a second |
| Blender scenes on a rented graphics card | `media/blender.ts`, `media/runpod.ts`, `blender/harness.py` (Blender 5.2, Eevee or Cycles) |
| Lottie motion graphics | the `lottie` style, `vendor/lottie` |
| Diagram and motion scenes, and graphics over footage, revealed on their words | `revealTimes` (`core/sceneLayout.ts`), `graphicItems` / `applyGraphics` (`core/overlays.ts`) |
| Composed music whose tempo meets the cuts | `pickBpm` (`scripts/music/score.js`); `composeMusic` returns `bpm` and `sections`, dropped by `composeMusicFile` (`ai/soundtrack.ts`) |
| Beats found in any music clip, edits snapping to them | `detectBeats`, `addBeatMarkers` (`core/markers.ts`), "Detect beats" in the timeline's menu |
| The script writer knows the drawing style | since 14 Nov |
| The space's rules reach the drawings; graphics kept in the library | step 4 (4a, 4b) |

## What the person sees

### Shots

**In a drawn scene's panel**, a "Shot" choice sits beside the style: "Let Producer choose" (the default) or one of the
named shots, each with one line saying what it does ("Orbit: the camera circles the object to show it from every
side"). Changing it and pressing Redraw draws the scene again with that shot. The scene list shows each scene's shot
in small type, so a person can see the variety at a glance.

**The shots** (eight to start; each works in the 2D styles, the 3D styles and Blender unless said):

| Shot | What happens |
|---|---|
| Push in | the camera closes slowly on the subject as it is named; the detail that matters appears |
| Pull back | starts close on a detail, then pulls back to show the whole |
| Orbit | the camera circles an object or product (3D and Blender; in 2D, a gentle turntable) |
| Build up | parts arrive one by one on their words and assemble into the whole |
| Count up | a number or bars grow to their value; the key figure lands big |
| Side by side | two things compared on a split frame; the one that wins is lit up |
| Follow the path | a line draws along a route or process and the camera travels with it |
| Hero | the subject lands in the middle with a sweep of light: for a product or a title moment |

The script writer picks a shot for each drawn scene to fit what the narration says, and doesn't use the same shot
twice in a row. A rule from step 4 ("no orbits", "always end on a Hero shot") is followed like any other.

### Glow and depth of field

Nothing to set by default: each 3D style has its finish. "3D studio" glows its accents softly and focuses its product
shots; "3D clay" has a gentle glow and no blur; "3D isometric" stays sharp all over (it is a diagram). A recipe can ask
for more: Hero adds a glow sweep, Push in pulls the focus onto the subject. A 3D scene's panel has a "Finish" choice
(Clean, Soft glow, Cinematic: glow and depth), and the time estimate already shown for 3D includes it.

### On the beat

When a video has music, reveals land on the beat. A switch, "Time reveals to the music", sits with the music in the
brief and in the music clip's panel. It is on by default whenever there is music. When the music is changed or moved,
the music clip's menu offers "Retime to the music". That moves only the reveals Producer placed, never ones the person
dragged by hand. A drawn scene keeps the timing it was drawn with until it is redrawn, and the scene says so.

### New styles

Four new cards in the style picker, each with a sample and a line like the others:

| Style | What it looks like |
|---|---|
| Pixel art | chunky pixels on a small grid, a limited palette from the brand, stepped motion |
| Neon | glowing lines and signs on a dark backdrop, a soft flicker on the beat |
| Papercut | layers of cut paper with soft shadows between them, moving at different depths |
| 3D chart | bars, lines and pies as glossy 3D objects that grow to their values, for numbers that matter |

## How each part works

**Shot recipes.** A recipe is data in core: its name, its line, the families it supports (2D, 3D stage, Blender,
Lottie), a short instruction for the drawing prompt in each family, and its default finish. The sandbox gets camera
helpers so the AI calls a move instead of writing the maths: `s.shot('orbit', { target, from, to })` on the 3D stage,
`env.camera2d.push(from, to, amount)` for 2D, and the same names in the Blender harness, which sets the camera's
keyframes. Each move is eased and lands on the scene's frames, the same every time. The script writer's scene answer
gets an optional `shot` field (one of the names). A shot that doesn't suit the style (Orbit in Lottie) falls back to
"Let Producer choose".

**Glow and depth of field.**

- **3D stage:** add three.js's own post-processing (EffectComposer, RenderPass, UnrealBloomPass, BokehPass,
  OutputPass) to the vendored bundle. These come from three.js's examples folder under the same MIT licence: edit
  `vendor/three/entry.js`, rebuild with `scripts/build-three.mjs` and note it in `PROVENANCE.md`. `stage3d` takes
  `glow` (0 to 1) and `focus` (an object and how strong), and with neither it renders exactly as today.
- **The cost is measured first.** Software WebGL has no graphics card, and these passes add work to every frame. Before
  anything else, a 1080p 3D scene is timed with and without each pass. The target is no more than half as long again.
  If a pass costs more, it runs at half resolution (glow usually looks the same that way), or is used only where the
  finish asks for it.
- **As built (5b, 8 December):** the measurement ruled the composer out: its base pass alone doubled a 1080p frame
  (396 ms plain, 781 with the composer, bloom 1255, bokeh 1910). Instead the frame is drawn as before and copied, the
  scene is drawn once more at a quarter for both effects, and a few quarter-size passes and one full-size pass finish
  it. Each small pass costs about the same whatever it draws, so the cost came down by having fewer, not by lowering
  resolutions: a first version measured Cinematic at 1.9x; as shipped, on a small studio scene, Clean 422 ms a frame,
  Cinematic 620 (1.47x), Soft glow 1.17x. The 2D glow is `env.glow`; Papercut's layered depth comes with Papercut in 5d.
- **2D:** a cheap glow helper on the canvas (`env.glow`, a blurred shadow in a colour), which Neon is built on, and
  layered depth for Papercut (back layers slightly blurred and moving slower).
- **Blender:** its compositor's Glare node for glow (Blender 4.2 and later dropped Eevee's old bloom switch), and the
  camera's own depth of field with a focus object. Both work in Eevee and Cycles, cost little on the graphics card,
  and are added to the harness with the same `glow` and `focus` names.
- Lottie stays as it is: it is flat vector art, and glow on it would be slow for little gain.

**On the beat.**

- **Where the beats come from.** For composed music, `composeMusicFile` keeps the tempo and first beat it already works
  out, and they are saved on the music clip: an exact grid, free. For any other music (the library's songs, an upload),
  the beats come from the clip's waveform with the existing `detectBeats`. When those beats are steady enough, a tempo
  is fitted to them to give an even grid; otherwise the raw beats are used. All of this is code, with no AI and no
  cost.
- **How a reveal moves.** One pure function, `onTheBeat(times, beats, window)`, moves each reveal time to the nearest
  beat if it is within 0.15 s, and otherwise leaves it alone. It keeps the reveals in order and keeps the gap between
  them that `revealTimes` keeps now. It never moves a reveal before the scene settles or past its end. Diagram and
  motion scenes and graphics over footage go through it when they are placed.
- **Drawings** get the beats in their scene (`env.beats`, `env.beatNear(t)`), and the prompt tells the AI to land
  entrances on the beat near the word and to keep any pulse small. Neon's flicker and Count up's last tick use them.
- Beats are read from the music alone, never from the voice.
- **As built (5c, 8 December):** the composer starts its grid again on each scene cut it writes, so what is kept is
  its beat times (quarter notes at its tempo, section by section), not one tempo and first beat. Music composed before
  5c, library songs and uploads have their beat read from the waveform; a tempo is fitted when at least 70% of the gaps
  between onsets are whole beats. To give drawings the beat, assembly now makes the music before the visuals (the cuts
  depend only on the voices). Each part Producer places remembers its time on the words, so the music clip's switch
  and "Retime to the music" can move it again without touching parts moved by hand. Neon's flicker and Count up's last
  tick come with those styles in 5d.

**New styles.** Each is a new entry in `DRAWING_STYLES` with its recipe in `DRAWING_RECIPES`, using the sandbox as it is
plus the helpers above. Pixel art draws to a small buffer and scales it up without smoothing. 3D chart is a 3D-stage
style with count-up helpers. No fonts, images or other assets are bundled, so there are no new licences. Each style is a
general look, not a copy of anyone's video or of a named artist.
- **As built (5d, 8 December):** five helpers in the sandbox, told to every drawing: `env.pixels` (the small buffer),
  `env.steps` (motion in steps), `env.beatPulse` (Neon's flicker: its light times 0.88 + 0.12 x the pulse),
  `env.countUp` (eases out to the value, its last tick on the beat; the Count up shot names it too) and
  `env.papercut` (a paper layer's shadow, softness and parallax by its depth). 3D chart's own finish is Soft glow. The
  style picker is a list with a line for each style, like the others; there are no sample pictures for any style.
  Each style was drawn by hand (no AI on this computer) through its helpers and looked at frame by frame.

## What gets built

- **Core:** the shot recipes (data, with tests that every recipe covers the families it claims); `onTheBeat` and the
  tempo fit from beats (pure, with tests); the beat grid's type on a music clip; the four styles in `DRAWING_STYLES`.
- **Server:**
  - the camera helpers on the 3D stage, in 2D and in the Blender harness;
  - `glow` and `focus` on `stage3d`, and three.js's post-processing added to the vendored bundle (rebuilt, provenance
    noted);
  - Glare and depth of field in the Blender harness;
  - the recipe text added to the drawing prompts, and the `shot` field for the script writer;
  - the composer's tempo kept on the clip;
  - `env.beats` for drawings;
  - `onTheBeat` applied where reveals are placed;
  - the new styles' recipes.
- **Web and desktop:**
  - "Shot" and "Finish" in a drawn scene's panel, and the shot shown in the scene list;
  - "Time reveals to the music" in the brief and the music clip's panel, and "Retime to the music" in its menu;
  - the four style cards.
- **Docs and Help** in the same change: a Help section, "Shots, finish and the beat".

## Order and size

Each part can ship on its own.

| Part | Size | What it adds |
|---|---|---|
| 5a. Shot recipes: the eight shots, camera helpers, the writer picking, "Shot" in the panel | medium | smoother, varied, nameable camera work |
| 5b. Glow and depth of field: measured first, then the 3D stage and Blender, "Finish" in the panel | medium | the polished 3D look |
| 5c. On the beat: the composer's grid kept, beats for any music, reveals and drawings landing on them | medium | timing that feels cut to the music, for free |
| 5d. New styles: pixel art, neon, papercut, 3D chart | small to medium | more looks (Neon uses 5b's 2D glow) |

## Cost

- **Shots:** about 150 more words in each drawing prompt, a small fraction of a cent.
- **Glow and depth:** no AI cost. Render time on the server goes up, by at most half again for a 3D scene if the
  measurement allows, and less in Blender.
- **On the beat:** free. It is code on numbers the editor already has.
- **New styles:** the same as any drawing.

## How it gets checked

- Tests that each recipe's instruction reaches the drawing prompt for its family, that the writer's `shot` is kept,
  that an unsupported shot falls back, and that the camera helpers give the same camera on the same frame every time.
- Tests that `stage3d` with no `glow` and no `focus` renders the same pixels as today, and that a frame with glow is the
  same from one render to the next.
- **Render time measured** for a real 1080p 3D scene, with and without each pass. The numbers go in this plan and in the
  docs before 5b ships.
- Tests of `onTheBeat`:
  - a reveal 0.1 s from a beat moves onto it, and one 0.3 s away doesn't move;
  - order and gaps are kept, and nothing moves before the scene settles;
  - turning the switch off changes nothing;
  - a hand-moved reveal is left alone by "Retime";
  - the composer's tempo comes through `composeMusicFile`;
  - a steady beat gives a grid and an unsteady one gives the raw beats.
- Each rule broken on purpose (a mutation pass, like 4c's) to confirm a test catches it.
- **On the live site**, with the owner's yes, one video with music that uses a recipe in each family, a 3D scene with
  each finish, and each new style, watched through.

## Decisions for the owner

1. **Who picks the shot:** the script writer picks and the person can change it (recommended), or the person always
   picks.
2. **How much slower 3D may get for glow and depth:** up to half as long again, with each style's finish on by default
   (recommended); or passes only when the person chooses "Cinematic"; or Blender only, leaving the in-browser 3D as it
   is.
3. **On the beat:** on whenever there is music, moving a reveal at most 0.15 s so the words lead (recommended); or off
   until switched on; or a wider 0.3 s for a punchier feel.
4. **Which new styles:** pixel art, neon, papercut and 3D chart (recommended), or others you name.
5. **Order:** 5a, 5b, 5c, 5d (recommended; 5c could go first, since it is free and touches every video with music).

## Not in this step

- The roadmap's step 6: cutting out the speaker, capturing a website as B-roll, physics, and maths animation.
- 3D product models made from a photo: that needs an image-to-3D service, with its own cost and licence questions.
- Moving the scene cuts themselves to the beat: it would change the narration's timing. Composed music already meets
  the cuts.
- Glow on Lottie motion graphics.
- Kinetic type, where whole words fly on screen: the editor already adds the headline and captions. It can come later
  if asked.
- "Copy this video's style": the research flagged the copyright risk.
