# Plan: "Cut-outs, websites, physics and maths"

*Step 6 of the video-editing roadmap (8 December 2026). Status: approved by the owner on 9 December with all five
recommendations (order 6a, 6b, 6c, 6d; a cut-out model shipped with Producer; website sections by code; a Blackboard
maths style; physics in 2D and 3D). 6a live (7cabbe5, 9 December); 6b live (6f337d5, 9 December); 6c live (4a8d556, 9 December); 6d live (5033b2d, 9 December). Step 6 is complete.*

## What it is

The four things the roadmap left for last, each a part that ships on its own:

1. **Maths that animates.** Drawn scenes can show a formula written out properly, a graph that draws itself, a value
   that slides along an axis, a shape that is measured as it is explained, the way a maths teacher's animation does.
2. **Real physics.** Things in a drawn scene can fall, bounce, roll, stack, topple and swing like real objects, because
   a physics engine works out their motion instead of the drawing AI guessing it.
3. **A website as B-roll.** Give Producer the address of a page (your product, your shop, an article) and it records a
   smooth scroll through it, pausing on the parts the narration mentions, as a clip for a scene or over your footage.
4. **The speaker cut out.** In a recording of someone talking, Producer separates the person from their background, so
   a graphic can pass behind them, a headline can sit behind their head, or the background can be swapped for a brand
   colour or a blurred version of itself.

## Why it is new

- **Maths and physics are guessed today.** The drawing AI writes every motion by hand. A ball that bounces has the
  timing the AI made up, and a formula is plain text in the headline font, so fractions, powers and roots look wrong.
  The research's motion-graphics showcases (6 Dec) used a physics engine and a maths renderer for exactly these.
- **Producer cannot show a website.** It can show pictures, clips, stock and drawings, but not a live page. A person
  explaining their product has to record their screen themselves.
- **The cut-out has been waiting since November.** Background removal (E-21) is wired end to end: a job, a VP9 WebM
  with transparency, the editor playing it, the export reading it. But Producer ships no model, so it only works if the
  owner installs a removal tool on the server and points `BG_REMOVAL_CMD` at it. Production has none, so the menu item
  says "not set up". Part 2 of the roadmap (graphics over footage) already finds where the person is in the frame, but
  graphics can only go beside them, never behind.

## What Producer already has (and this step reuses)

| Part | Where it lives today |
|---|---|
| The drawing sandbox: headless Chrome, no network, frames drawn from `t` in any order | `media/drawing.ts` |
| Bundled drawing libraries, each rebuilt from its package with its licence and provenance | `vendor/three`, `vendor/anidoodle`, `vendor/lottie`, `vendor/peeps` |
| Helpers the drawings are told about (camera, glow, beats, count-up, pixels, paper layers) | `ENV_HELPERS` in `media/drawing.ts`, `DRAWN_SYSTEM` in `ai/drawn.ts` |
| Background removal as a job, its WebM with alpha, playback and export | `media/bgremove.ts`, `media/smartTools.ts`, E-21 |
| Where the person is in a recording (a box), kept with the recording | `core/framing.ts` (part 2b) |
| Graphics laid over footage beside the person, or over the whole screen | `core/overlays.ts`, `editor/GraphicsOverFootage.tsx` (parts 2a–2c) |
| A clip's word timings, and the beat | the transcript, `core/onBeat.ts` (part 5c) |

## How each part works

**Maths (6a).** MathJax (Apache-2.0) is added to the sandbox like three.js: bundled from its package, loaded only for
drawings that use it. It turns TeX into SVG paths, so no font files are needed. New helpers:
`env.math('\\frac{a}{b}', { size, color })` gives a formula as a picture that can be drawn, faded on part by part, or
moved; `env.graph({ x: [-3, 3], y: [-1, 9] }, area)` gives axes with ticks and a `plot(f, progress)` that draws a curve
on; `env.tracker(t, start, from, to, dur)` is a value that slides (with `countUp` from 5d for its label). A new
drawing style, **Blackboard maths** (dark board, chalk-white formulas, the accent for what changes), is optional (one
of your decisions). The writer is told a drawn scene can show a formula when the narration says one.

- **As built (6a, 9 December):** MathJax 3 (`mathjax-full` 3.2.2) with ten TeX packages (chemistry's `\ce{}`
  included), bundled to `vendor/mathjax` (1.7 MB, loaded only when the code says `env.math`). Our entry walks MathJax's
  SVG into paths and rectangles with their transforms, so the page draws a formula on its 2D canvas in any frame order.
  Three changes from the plan: the symbols are sorted left to right (MathJax draws a root's contents before its sign,
  so the formula was being written out of order); a TeX mistake stops the drawing with MathJax's reason instead of
  showing red text, so the AI's fix loop corrects it; and `env.graph(xRange, yRange, box)` takes its ranges as arrays,
  with `axes`, `plot`, `dot`, `line` and `area` (the pen lifts where a curve is not finite, so 1/x has no line down its
  middle). `env.tracker` lands on the beat like `countUp`. In TeX `\color{red}` colours everything after it, so the AI
  is told `\textcolor{red}{x}` for one part. Tests: 6 new, five with exact pixels checked in the page (including a 1em
  square that must be exactly `size` pixels); 34 mutants, all caught (four only after a test was added or its filter
  fixed).

**Physics (6b).** matter.js (MIT) for 2D, and cannon-es (MIT) for 3D, bundled the same way. A drawing's frames are
drawn out of order, so the physics cannot run frame by frame: `env.physics('name', build, { seconds })` runs the whole
simulation once, at a fixed step, when the page loads, records every body's position and angle, and then gives each
frame the recorded state for its time (`world.at(t)`). The same scene gives the same motion every time. Things can be
dropped in on their word (`world.drop(body, atSeconds)`), so physics still follows the narration. It works in the 2D
styles and on the 3D stage.

- **As built (6b, 9 December):** matter.js and cannon-es 0.20.0 with our recorder, bundled to `vendor/physics` (212 KB,
  loaded only when the code says `env.physics` or `env.physics3d`). `env.physics(name, build, { seconds, gravity })` is
  2D in the frame's pixels (boxes, balls, regular polygons, a ground, walls, pins and links); `env.physics3d` is in
  metres on the stage (boxes, balls, cylinders, a ground), with `body.apply(mesh, t)` posing a three.js mesh. Changes
  from the plan: the two are separate helpers rather than one with an option; besides `drop` (held still, then let go)
  there is `spawn` (not there until its time) and `push` (a speed at a time); a time that is not a number (a word
  `env.wordAt` did not find) stops the drawing with the reason, so the fix loop gives it a fallback instead of
  everything falling at 0; the 2D world is always 1080 units high inside, so the motion is the same at any frame size;
  the step is 60 a second (120 doubled the time for nothing visible), and a simulating drawing's first frame may take
  30 s instead of 8 (a 150-box 3D scene took about 3 s here). Up to 300 bodies and 60 s. Tests: 7 new, positions checked
  to the pixel and pictures checked in the page; 37 mutants, all caught (one only after a test was added).
**A website as B-roll (6c).** A new job opens the page in its own headless Chrome (not the drawing sandbox, which has no
network), at the video's size, accepts no cookies beyond what the page needs to show (a consent banner is declined, or
hidden when there is no decline), and records a scroll through it: frames captured at the video's frame rate as the page
scrolls smoothly, holding on sections, then encoded with ffmpeg. Which sections it holds on: the headings and pictures
whose words match what the narration says at that moment (free, by code), or, if you choose, the space's AI picks them
from the page's text (cents). The clip goes into a scene, or over the footage as B-roll. Safety: only `http` and `https`
addresses the person types; the address is resolved first and refused if it points at the server itself, a private
network or a cloud metadata address, and every request the page makes is checked the same way; no downloads, no pop-ups,
a time limit and a size limit. Pages behind a sign-in are not supported. The person confirms the page is theirs or one
they have the right to show.

- **As built (6c, 9 December):** the address guard first (`media/webGuard.ts`): the address is checked before Chrome
  starts, and Chrome sends every request, its own loopback included, through a small proxy on the server that resolves
  the name itself, refuses the server, private networks, link-local and cloud metadata, shared and special ranges (an
  IPv4 address hidden inside an IPv6 one included), ports other than 80, 443, 8080 and 8443, addresses with a user name
  in them and plain WebSockets, and connects only to the address it checked (so a name cannot be switched to a private
  address between the check and the connection). The capture (`media/webCapture.ts`) denies downloads, closes pop-ups
  and dialogs, clicks a banner's Reject all / Only necessary (in frames too) or hides it, refuses a page with a sign-in
  form or a human check in one plain sentence, goes at most 15 screens down, and stops after 8 minutes or 150 MB. Code
  chooses the stops by default (free): a word of the narration that shares a stem with a heading or a picture's caption
  scrolls there as it is said, only ever down and at most every 1.2 s; with no match it reads down the page holding on
  headings. Ticking "Let your AI choose where it stops" has the space's AI read the page's parts and the timed words and
  name pairs (a part, a word); code turns them into the scroll with the same rules, and chooses itself (saying why) when
  the AI is not there or fails (`ai/webSections.ts`). In a video from an idea it is the
  scene's **Show a website** choice (recorded while the video is put together, at the video's size for the scene's
  length, kept while the address and narration stay the same; the script writer never picks it); over footage it is a
  graphic, **A website**, in a side panel or the whole screen, recorded when the graphics are put on (never kept in the
  graphics library). Without the person's tick nothing is recorded. Tested: a real page served here and recorded in
  Chrome (the banner declined, a tracker on the metadata address and a call to a private network refused, no pop-up,
  the right size and length), a sign-in page, a human check and an error page refused, and two real public pages
  recorded through the real guard over HTTPS (an 8-second scroll took 30 to 45 seconds to record). 55 mutants, all
  caught; five first survived and got tests, and one of those (a recording stopped partway) found a real bug: on
  Windows the half-written video was left behind, because it was deleted before ffmpeg let go of it.
**The speaker cut out (6d).** Producer ships a small portrait-matting model and runs it on the server's processor, so
background removal works without the owner installing anything: `onnxruntime-node` (MIT) with a model made for people
(MODNet, or MediaPipe's selfie segmenter; both are published under Apache-2.0, and the weights' own terms are checked
before anything is bundled). It plugs into the existing E-21 job, so the editor's "Remove background" starts working
everywhere, and `BG_REMOVAL_CMD` still wins when the owner sets it. On top of it, graphics over footage gain a
**Behind the person** placement: the footage, then the graphic, then the cut-out person on top, so a headline or a chart
can sit behind them; and a recording's background can be replaced with the brand colour, a blur of itself, or a
picture. The time it takes is measured before it ships (target: a minute of 1080p footage in no more than five minutes
on the server's processor); the mask is worked out at a smaller size and smoothed from frame to frame so the edge does
not shimmer. Hair and fast hands will be the weak spots, and the plan says so in the app.

- **As built (6d, 9 December):** MODNet (portrait matting, Apache-2.0; the ONNX export from Hugging Face, Xenova/modnet,
  its licence from the MODNet project) is kept in the repository at `apps/server/vendor/modnet` (25.9 MB, its checksum
  tested) rather than fetched by the Dockerfile, so the server image and the Windows app get the same file with no
  network step. It runs through `onnxruntime-node` (already installed for the Kokoro voice) whenever `BG_REMOVAL_CMD` is
  unset. The full-precision model is shipped: the smaller 8-bit one measured slower on the processor. One pass, nothing
  on disk per frame: ffmpeg decodes the part at a small size (short side 384, or 256 when the first masks show a slow
  machine), the model works out a mask every few frames (timed on the first frame, at most 8 frames apart), the masks
  between are blended, each new mask keeps a quarter of the one before so the edge does not shimmer, and a second ffmpeg
  scales the masks up and encodes a VP9 video with transparency. **Measured:** 10 s of 1080p in 33 s on a busy 4-core
  laptop, so a minute in about 3.3 minutes (target 5). On a real interview clip (NASA, public domain, now a test file)
  the speaker came out cleanly; a second person walking in was only partly kept, so the app says it works best with one
  person filling the picture, and that hair and fast hands can come out soft (in the toast after each cut-out and a new
  Help tab, "Cutting out the person"). **In the editor:** Remove background works with nothing installed; **New
  background** on a video clip's Smart tab puts the cut-out person over the brand colour, the recording blurred, or a
  project picture; **Put the person in front** (right-click a graphic, title or picture over a recording, or a tick for
  whole-screen graphics in Add graphics) puts the person's cut-out for those seconds on a track above the graphics. Both
  keep the recording underneath with its sound and are one Undo. Refused, with the reason, on reversed, frozen or
  speed-ramped clips. **Built after (10 December, c1a22fc):** the still preview before a whole clip is processed (New
  background → Preview on a still: one frame cut out by the same model in a second or two, over the chosen background).
  **Not built:** a person in front of a side-panel graphic (only whole-screen ones are offered, since a side
  panel already sits away from the speaker). Tested: the real model on the real clip (alpha on the face and shirt,
  none on the wall and the sign), a stand-in model for the pacing, blending, sound, cancelling and a failed encoder, the
  layering rules in core, and the three editor routes. 58 mutants, all caught; seven first survived and got tests, and
  writing them found a real bug: a cancelled cut-out could wait forever for an encoder that had already stopped.

## What gets built

- **Core:** the Behind the person placement in the overlay layout; the website clip's options; the new style (if
  chosen).
- **Server:**
  - MathJax, matter.js and cannon-es bundled into `vendor/` with licences and provenance, loaded only when used;
  - `env.math`, `env.graph`, `env.tracker`, `env.physics` in the sandbox, told to the drawing AI;
  - the website capture job (`media/webCapture.ts`) with its address checks;
  - the matting model and runner behind the E-21 job (`media/matting.ts`), with the Dockerfile fetching the model by a
    pinned checksum;
  - the cut-out layered in the graphics-over-footage render.
- **Web and desktop:** "Show a website" in a scene's visual choices and in Add graphics; "Behind the person" in a
  graphic's placement; "Replace the background" on a recording; Help for each.
- **Docs and Help** in the same change, part by part.

## Parts and size

| Part | Size | What you get |
|---|---|---|
| 6a. Maths: formulas, graphs, values that slide (live 9 Dec) | small to medium | proper formulas and plots in drawn scenes |
| 6b. Physics: things that fall, bounce, stack (live 9 Dec) | medium | real motion in 2D and 3D drawings |
| 6c. A website as B-roll (live 9 Dec) | medium to large | a scroll through any public page, as a clip |
| 6d. The speaker cut out (live 9 Dec) | large | Remove background working everywhere; graphics behind the person; new backgrounds |

## Cost

- **Maths and physics:** no new cost. They are part of a drawing the space's AI already writes.
- **Website capture:** free with code choosing the sections; a few cents if the space's AI chooses them.
- **Cut-out:** no AI and no fees; it costs the server's processor time (measured, above), and the Docker image grows by
  the model (tens of megabytes).

## Risks

- **The cut-out's quality.** A small model on a processor is not a studio's tool. Plain backgrounds will look good; busy
  ones, hair and hands less so. It is shown on a still first so the person can judge before a whole clip is processed.
- **The cut-out's time.** If it misses the target, it ships for short clips first (under two minutes) and says how long
  a longer one will take.
- **Website capture is the server fetching a page from the internet.** That is the main security risk in this step:
  the address checks above are written and tested first, before anything else in 6c.
- **Websites change and block robots.** Some pages will refuse, show a captcha or a sign-in wall. Producer says so
  plainly and never tries to get past one.
- **Licences.** Every library and model is checked before it is bundled; nothing under the GPL, nothing whose weights
  forbid commercial use.

## Your decisions

1. **Order:** 6a maths, 6b physics, 6c website, 6d cut-out (recommended: the two small sandbox parts first, the two
   bigger ones after); or the cut-out first, since it unlocks graphics behind the person.
2. **The cut-out's model:** ship one with Producer so it works everywhere (recommended); or keep it to a tool the owner
   installs (`BG_REMOVAL_CMD`, as today).
3. **Website sections:** chosen by code from the narration (recommended, free), with the AI as an option; or always the
   AI.
4. **A Blackboard maths style:** add it (recommended: maths reads best on a board), or only the helpers, in the styles
   there are.
5. **Physics in 3D too:** both 2D and 3D (recommended), or 2D only to start.

## Not in this step

- Pages behind a sign-in, and recording the person's own screen (the desktop app's screen recorder is separate).
- Cutting out anything but people (products, pets): a different model.
- A full maths-animation language like the ones teachers use (scenes of equations morphing symbol by symbol): the
  helpers here cover formulas, graphs and values; morphing can come later if asked.
- Physics the person edits by hand (dragging bodies): it is set by the drawing and the narration.
- 3D product models made from a photo (needs an image-to-3D service), still out, as in step 5.
