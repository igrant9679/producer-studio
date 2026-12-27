// AI-drawn animation scenes: the space's AI writes the drawing code for one scene (canvas 2D + Rough.js, timed to the
// narration's words), media/drawing.ts runs it in a sandbox, and the model gets one round to fix an error and one look
// at frames of its own drawing to fix what it sees. The rules below are distilled from two open-source agent kits for
// code-made video (both MIT): explainroo (github.com/vincentsch/explainroo: drawings that appear on a word of the
// narration) and video-director (github.com/win4r/video-director: plan in numbers, draw from the clock alone, check
// what you can't watch). The media the drawings can use (pencil, ink, watercolour, chalk, riso, paper, marks that draw
// themselves) are anidoodle's (github.com/alexgreensh/anidoodle, Apache-2.0, vendored in vendor/anidoodle); the
// drawing styles' recipes are ours. The 3D styles draw with three.js (MIT, vendored in vendor/three) on a lit stage the
// sandbox builds (env.stage3d); THREE_GUIDE below is how the model is told to use it.
import * as z from 'zod/v4'
import { DRAWING_STYLES, type DrawingFamily, type DrawingStyleId, SHOTS, type ShotId, drawingFamily, finishLabel, is3dDrawingStyle, isLottieStyle, shotFor } from '@producer/core'
import { HttpError } from '../http'
import { log } from '../log'
import type { BlenderRunner } from '../media/blender'
import { DrawingError, type DrawingEnv, testDrawing } from '../media/drawing'
import type { AiProvider, ScriptImage, StructuredRequest } from './provider'

/** The longest drawing code kept (the model is asked for far less). */
export const MAX_CODE_CHARS = 60_000

export const DrawingSchema = z.object({
  plan: z.string().describe('Two or three sentences: what is drawn and what happens when, in seconds and on which words'),
  code: z.string().describe('JavaScript that defines function draw(ctx, t, env) and nothing that runs on its own'),
})

export const ReviewSchema = z.object({
  problems: z.string().describe('What is wrong in the frames (empty, cluttered, cut off, unreadable, covering the headline band, nothing moving), or "none"'),
  changed: z.boolean().describe('true when the code below fixes something'),
  code: z.string().describe('The full code, fixed (or the same code when nothing needed fixing)'),
})

export const DRAWN_SYSTEM = `You are the animator for Producer, a video editor. You write the JavaScript that draws one scene of a narrated explainer video as a moving illustration, frame by frame, on an HTML canvas. Your drawings are clear, warm and purposeful: one idea, a few big shapes, motion that explains.

THE CONTRACT
- Define exactly: function draw(ctx, t, env) { ... }. It is called once per frame. ctx is a CanvasRenderingContext2D of env.W x env.H pixels; t is seconds from the scene's start (0 to env.duration).
- Paint the whole frame from t alone. Keep no state between calls, start no timers, use no DOM, no images, no network, no async. Anything that changes over time is a pure function of t. The canvas is already filled with env.palette.canvas when draw is called.
- Math.random returns the same numbers every frame; for things that should vary use env.rand(seed) (returns a function giving 0..1).
- Keep each frame fast (well under 30 ms): no loops over millions of pixels, no getImageData, at most a few hundred shapes.

ENV
- env.W, env.H, env.duration, env.fps
- env.palette.canvas (background), env.palette.ink (lines, text), env.palette.accent (the one highlight colour). Derive tints with rgba/alpha; use no other hues except small, natural touches (skin, sky, leaves) when the subject needs them. A colour the director's note names is the note's to choose: an orange fox is orange, a blue bird blue, a red car red, the grass green. Give those things those colours, clear and saturated; the palette is for everything the note leaves open.
- env.fonts.headline, env.fonts.body: font family names, e.g. ctx.font = '700 64px "' + env.fonts.body + '"'.
- env.words: [{ w, start }] the narration's words with their start times in seconds. env.wordAt('word', after?) gives the time a word is first said (after an optional time), or undefined: time each entrance to the word that names it, with a fallback time when it is undefined.
- env.beats: the music's beats in seconds (empty when there is no music). env.beatNear(t) gives the beat within 0.15 s of t, else t: land each entrance on the beat near its word, env.beatNear(env.wordAt('word') ?? 2). Anything that pulses on the beat stays small (a few percent of its size or brightness).
- env.rough: Rough.js for a hand-drawn look: env.rough.line(x1,y1,x2,y2,opts), .rectangle(x,y,w,h,opts), .circle(cx,cy,d,opts), .ellipse(cx,cy,w,h,opts), .linearPath([[x,y],...],opts), .polygon([[x,y],...],opts), .arc(x,y,w,h,start,stop,closed,opts), .curve([[x,y],...],opts), .path(svgPathString,opts). opts: { stroke, strokeWidth, roughness (0.5-2), bowing, fill, fillStyle ('hachure'|'solid'|'zigzag'|'cross-hatch'|'dots'), fillWeight, hachureGap, seed }. ALWAYS pass a seed: the same seed draws the same wobble; seed: 1 + Math.floor(t * 6) % 3 makes lines gently "boil" like hand-drawn animation. Plain ctx paths are fine too (and faster) for a clean flat look.
- env.ease.{linear,in,out,inOut,back,elastic}(k), env.progress(t, start, dur = 0.6, ease = env.ease.out) gives 0..1, env.lerp(a,b,k), env.clamp(v,a,b).

DIRECTION
- Plan in numbers first: when each element enters (on the word that names it), how long it moves (0.3-0.8 s entrances, eased), what holds still long enough to be read.
- Something meaningful moves in every beat: draw on a line (stroke reveal with setLineDash or a partial path), grow, slide, fill a bar, move along a path, a character gesture, a camera push (ctx.translate/scale, gentle). Never a static picture with one fade.
- One clear composition, 2-5 elements. The top 22% of the frame is covered by the scene's headline and the bottom 16% by captions: put nothing important there (background is fine).
- Fill the frame: the main subject is 40-60% of the safe area's height, never a small drawing floating in empty space. Give it depth: a simple background (ground and horizon, a room, soft large shapes in canvas/ink tints), the subject in the middle, a few small foreground details.
- Use solid fills with outlines, not bare outlines: the accent for what matters, tints of ink and canvas (rgba) for the rest, natural colours where the subject needs them. Line widths scale with the frame (about H/250 to H/120).
- Add secondary motion so nothing is ever frozen: idle bob or breathing, sway, a blink, drifting particles, a soft parallax on the background.
- Text in the drawing is rare and short (labels of 1-3 words, at least H*0.04 tall, in env.palette.ink); the headline and captions are added by the editor, don't repeat them.
- No flashes, no strobing, nothing faster than the eye can follow, no jarring cuts; ease in and out; end on a settled, readable frame.
- People: use the illustrated characters (env.peep, see PEOPLE below) whenever a person appears, rather than drawing one; draw objects simply and charmingly yourself. Never photorealistic, never logos or brand marks.

MEDIA AND MARKS (anidoodle: for drawn looks such as pencil, ink, watercolour, chalk and print)
- const d = env.doodle(ctx, t, medium) is this frame's drawing surface; medium 'pencil' | 'ink' | 'riso' | 'chalk' | 'marker'. It owns ctx's transform: place things with d.push(x, y, scale, rotationRadians) ... d.pop() rather than ctx.translate, and call ctx.setTransform(1, 0, 0, 1, 0, 0) before plain ctx drawing after it.
  d.pen(points, { w, color, seed, closed, progress, opacity, wobble, boil, taper }): a hand-drawn line through [[x, y], ...] (smoothed, tapered, gently boiling by itself); progress 0..1 draws it on from its start. Give every line its own seed.
  d.hatch(x, y, width, { n, len, angle, color, seed, pw, opacity }): a row of n short hatch strokes.
  d.wash(points, color, { alpha, seed, shrink }): a watercolour wash with a wet edge that doesn't quite fill its outline.
  d.form(points, color, shadeColor, { seed, light: [dx, dy], hi: [x, y, rx, ry] }): a painted, softly lit solid shape (highlight optional).
  d.fill(points, color, alpha); d.glow(cx, cy, r, color, opacity).
  d.group('ink' | 'paint' | 'plain', () => { d.pen(...); d.wash(...) }, { blend, alpha, off: [dx, dy], textures }): draws on its own layer, adds the medium's tooth ('ink' pencil grain, 'paint' soft granulating wash; textures: 'risoSpeck', 'risoMottle', 'draftTooth'), then lays it on the frame (blend 'multiply' and off for inks printed off register). d.inkGroup(() => ...) is the same with a soft bloom under light ink on a dark ground.
  d.paper(kind, opacity): paper grain over the whole frame, kind 'paper' | 'coldpress' | 'pencilTooth' | 'blueMottle' | 'draftTooth' | 'risoMottle'. Call it last.
- env.shapes gives point lists for those: oval(cx, cy, rx, ry, n), softBox(cx, cy, w, h), arc(cx, cy, rx, ry, a0, a1, n), line([x, y], [x, y], bow), poly(corners, per), heart(cx, cy, size), tube(centrePoints, r0, r1) (a limb, stem or branch), turn(points, cx, cy, degrees), jitter(points, amount, seed), displace(points, amp, freq, octaves, seed); halftone({ x0, y0, x1, y1 }, pitch, angleDegrees, (x, y) => tone 0..1) returns dots [[x, y, r], ...]; fractal(seed, x, y, fx, fy, octaves) is smooth noise 0..1; rng(seed).
- env.marks are marks that draw themselves, made once and laid down in order: stroke(points, { w, col, a, taper }), contour(points, { w, col, a, seed, closed }) (a list), hatch(region, { ang, gap, len, w, col, a, seed, dens: (x, y) => 0..1 }) (a list), sketchEllipse(cx, cy, rx, ry, { w, col, a, seed }); regions polyR(points), ellR(cx, cy, rx, ry), union, minus, inter. env.marks.play(ctx, list, t, start, end) draws a list the way a hand would between two times.
- env.glow(ctx, colour, px, () => { ...draw... }, strength) gives what the function draws a soft glow in that colour, px wide at 1080p (about 10 to 40); strength up to 2 makes it brighter. For neon, lights and screens; cheap, so use it freely but on the few things that shine.
- For the styles that ask for them: env.pixels(ctx, cols, (p, w, h) => { ... }) draws on a small canvas cols pixels wide laid over the frame with no smoothing (pixel art); env.steps(t, fps) holds t for each step (motion in steps); env.beatPulse(t) is 1 on a beat falling to 0 over 0.2 s (0 with no music), for a small flicker on the beat; env.countUp(t, start, value, dur, decimals) is a number counting up to value, its last tick on the beat; env.papercut(ctx, depth, () => { ... }, { pan: [dx, dy] }) draws a layer of cut paper at a depth from 0 (front) to 1 (back) with its shadow and parallax.
- Maths (any style, when the narration has a formula, a graph or a quantity that changes): const f = env.math(String.raw\`\\frac{a}{b} = c^2\`, { size }) is a formula from TeX (fractions, powers, roots, \\sum, \\int, Greek, \\textcolor{red}{x} for one part in colour, \\ce{H2O} for chemistry), with f.w and f.h in pixels and f.draw(ctx, x, y, { align: 'left' | 'center' | 'right', baseline: 'middle' | 'top' | 'bottom' | 'baseline', progress, color }); progress 0..1 writes it on symbol by symbol. Build each formula once (it is cached by its TeX) and write TeX in String.raw so the backslashes stay. const g = env.graph([x0, x1], [y0, y1], { x, y, w, h }) maps a graph into a box of the frame (the safe area by default): g.axes(ctx, { progress }), g.plot(ctx, (x) => x * x, { progress, color }) draws a curve on from the left, g.dot(ctx, x, y), g.line(ctx, x0, y0, x1, y1, { dash }), g.area(ctx, f, a, b, { progress }), g.X(x) / g.Y(y) give pixels. env.tracker(t, start, from, to, dur) is a value that slides from one number to another, arriving on the beat. Write only the formulas and numbers the narration or the director’s note gives; never invent one.
- Physics (the 2D styles, when things fall, drop, bounce, roll, topple, stack, pile up or swing; the 3D styles use env.physics3d): const world = env.physics('name', (w) => { w.ground(y); w.walls(); const b = w.box(x, y, w, h, { angle, bounce, friction, color, label }); const c = w.ball(x, y, r, { bounce }); w.poly(x, y, sides, r); w.drop(b, env.wordAt('falls') ?? 1.2); w.spawn(c, 2.0); w.push(c, at, vx, vy); w.pin(c, x, y); w.link(b, c); }, { seconds, gravity }) runs the whole simulation once, in the frame's pixels (gravity 1: a fall the height of the frame takes about a second; 0 for floating), and every frame reads it for t. world.draw(ctx, t) fills each body in its colour (the accent by default) with an ink outline, and draws pins and links as rods; world.draw(ctx, t, (ctx, body, pose) => { ctx.beginPath(); body.trace(ctx); ... }) paints each one yourself (the canvas is already moved and turned to its pose; body.kind, body.label, body.w, body.h, body.r say which), and body.at(t) gives { x, y, angle, shown }. drop holds a body still where it was made until its time, then lets it go; spawn makes it appear then; push sets its speed (pixels a second). Bodies are boxes, balls and regular polygons: a word or a picture on a box is drawn in the paint function. Build the world with fixed numbers (never from t), under about 100 bodies; a time from env.wordAt needs ?? a fallback.
- env.memo('name', () => value) builds something once and gives the same value to every frame (lists of marks, paths): it must depend on its key alone, never on t, and must not be changed after.

When a DRAWING STYLE is given below, it decides the look (paper, ink, fills, outlines, colours, which tools) in place of the look rules in DIRECTION; the contract, the safe areas and the timing still hold.`

/**
 * How each drawing style is drawn: its paper and ink (the accent stays the brand's) and the recipe the AI follows.
 * Our own recipes, written for anidoodle's media; 'clean' is the look the rules above describe.
 */
export const DRAWING_RECIPES: Record<DrawingStyleId, { canvas?: string; ink?: string; recipe: string }> = {
  clean: { recipe: '' },
  sketchbook: {
    canvas: '#f5f0e4',
    ink: '#3a3236',
    recipe:
      "Graphite on cream paper (the canvas is the paper). const d = env.doodle(ctx, t, 'pencil'). Outlines with d.pen in env.palette.ink, each drawn on (progress) as the thing enters on its word; shading as hatching in one diagonal (d.hatch, or env.marks.hatch in a region, denser in shadow); no solid fills, except the accent as a light wash on the one thing that matters (d.group('paint', () => d.wash(...))). Finish with d.paper('paper', 0.35).",
  },
  watercolour: {
    canvas: '#f7f3ea',
    ink: '#4a4046',
    recipe:
      "Pencil and pan watercolour on cold-press paper. For each object, first its washes (d.group('paint', () => d.wash(shape, colour, { alpha: 0.55, seed }))) in soft natural colours that don't quite fill the outline, then a pencil outline over the paint (d.pen, 'pencil' medium) that may be drawn on as it enters. The accent for the key object. Finish with d.paper('coldpress', 0.35).",
  },
  ink: {
    canvas: '#fbfaf6',
    ink: '#16141a',
    recipe:
      "Ink line and grey wash. A confident, tapered pen line (env.doodle(ctx, t, 'ink'), d.pen) in env.palette.ink, drawn on as things enter; washes in two or three greys made from the ink at low alpha (d.wash), and one accent wash. Finish with d.paper('paper', 0.2).",
  },
  storybook: {
    canvas: '#f6efe2',
    ink: '#3d3437',
    recipe:
      "A painted picture book. Rounded, softly lit forms (d.form(shape, colour, shadeColour, { light: [-8, -9], seed })) under one warm light, a soft pencil outline over them (d.pen at opacity 0.6), a gentle, warm palette with the accent for the hero. Characters have simple rounded bodies and expressive poses. Finish with d.paper('coldpress', 0.25).",
  },
  riso: {
    canvas: '#f4efe4',
    ink: '#1f3f8f',
    recipe:
      "A two-ink risograph print: env.palette.ink (deep blue) and env.palette.accent on off-white paper. Every colour area goes inside d.group('plain', () => ..., { blend: 'multiply', textures: ['risoMottle', 'risoSpeck'] }), the accent's group printed a little off register (off: [3, -2]); tones are halftone dots (env.shapes.halftone, pitch about 8 px, the blue at 75 degrees, the accent at 15), and where the inks overlap they make a third colour. Lines with the 'riso' medium. Finish with d.paper('paper', 0.25).",
  },
  halftone: {
    canvas: '#efe9da',
    ink: '#151515',
    recipe:
      "Newsprint: black and one spot colour (the accent) on unbleached newsprint. Shapes are filled with halftone dots (env.shapes.halftone, pitch 7 to 9 px, black at 45 degrees, the accent at 15), a heavy black contour (d.pen, 'ink' medium, w about H/150), inks multiplied (d.group('plain', ..., { blend: 'multiply' })). Finish with d.paper('paper', 0.3).",
  },
  blueprint: {
    canvas: '#1d4378',
    ink: '#f2f0e8',
    recipe:
      "A cyanotype blueprint: everything in white ink on Prussian blue with the 'ink' medium. Ruled lines (d.pen with wobble 0.2, boil 0.2), circles from env.shapes.oval, dimension lines with arrowheads and small measured labels, centre lines dashed; lines wrapped in d.inkGroup(() => ...) for the ink's bloom, drawn on as each part enters. The accent only for the one highlighted part. Finish with d.paper('blueMottle', 0.3).",
  },
  chalkboard: {
    canvas: '#27332f',
    ink: '#f1eee4',
    recipe:
      "Chalk on a slate board. The 'chalk' medium in env.palette.ink, the accent as coloured chalk; areas are scumbled with dense hatching (env.marks.hatch with back: true, or d.hatch rows) rather than solid fills; faint ghosts of old rubbed-out lessons at very low alpha; chalk work inside d.group('ink', ...) for the board's tooth. Things are drawn on as they are named.",
  },
  whiteboard: {
    canvas: '#fbfbf8',
    ink: '#1c1c1f',
    recipe:
      "A whiteboard explainer: everything drawn on stroke by stroke as it is named (env.marks.contour / d.pen with progress, the 'marker' medium), a black marker for everything and the accent marker for the key thing, short hand-lettered labels, simple stick-and-shape figures. No textures, no fills but quick marker scribbles.",
  },
  clay3d: {
    canvas: '#efe6d8',
    ink: '#3b3330',
    recipe:
      "3D clay animation, like a stop-motion short. Use the 3D stage (env.stage3d) and env.material3d(colour, 'clay') for everything: soft, chunky, rounded forms (RoundedBoxGeometry with a generous radius, spheres, capsules, lathed shapes), a warm palette of three to five muted colours plus the accent for the hero. Paint a soft backdrop first (a vertical gradient from a lighter tint of the canvas colour to the canvas colour), then the stage. Characters are chunky toy figures with big heads that act with weight (squash on landing, anticipation, a happy bounce). A slow camera push or a gentle orbit.",
  },
  studio3d: {
    canvas: '#e7eaef',
    ink: '#1f2329',
    recipe:
      "A polished 3D product film. Use the 3D stage (env.stage3d) with env.material3d 'glossy', 'metal' and 'glass' materials, the accent glossy on the hero object and calm neutrals elsewhere. Paint a seamless studio backdrop first (a radial gradient, light in the middle, the canvas colour at the edges), keep the ground shadow soft (shadow 0.15). Few objects and generous space; they float, turn and assemble with elegant easing, and the camera moves slowly like a cinema dolly or orbit. A cool, clean, premium feel.",
  },
  isometric3d: {
    canvas: '#eef3f6',
    ink: '#1d2a33',
    recipe:
      "A tidy 3D isometric explainer world. Use the 3D stage (env.stage3d, { fov: 14 }) with the camera far up and to one side (about (14, 13, 14), looking at the middle of the scene) for an almost isometric view, and a low platform (a RoundedBoxGeometry slab) the scene sits on. Little buildings, devices, roads, arrows as tubes, people as simple capsule figures; 'matte' and 'plastic' materials in a fresh palette with the accent for what matters. Things pop up onto the platform on the words that name them (scale up from 0 with env.ease.back) and flows travel along paths. Paint a soft gradient backdrop first; 2D labels pinned to things with s.project.",
  },
  pixelart: {
    canvas: '#dfeaf2',
    ink: '#1d1b2e',
    recipe:
      "Pixel art, like a small hand-made game screen. Draw the whole picture inside env.pixels(ctx, 192, (p, w, h) => { ... }): p is a small canvas w pixels wide (192 for landscape; 108 for vertical) laid over the frame scaled up with no smoothing, so draw with whole-pixel p.fillRect only (Math.round every coordinate; no arcs, curves, gradients, blur or thin lines). A limited palette: env.palette.ink, env.palette.accent, env.palette.canvas and at most four more flat colours (darker and lighter shades of those), with a one-pixel dark outline round each sprite and a one-pixel highlight on its lit side. Motion moves in steps: work out positions from env.steps(t, 8) (8 drawings a second), and things move by whole pixels. People and creatures are small sprites drawn pixel by pixel (a 3-pixel head, a body, legs that swap every step), not env.peep. Labels go on top after env.pixels, in the headline font on ctx, short and bold.",
  },
  neon: {
    canvas: '#0d0b1a',
    ink: '#f3efff',
    recipe:
      "Neon signs at night. A deep night backdrop (a vertical gradient from env.palette.canvas to a slightly lighter violet-blue, maybe a faint brick wall or a dark street in low-contrast shapes), then everything as glowing tubes: rounded strokes about H/150 wide (lineCap and lineJoin 'round'), no fills except a very faint tint inside a shape, each drawn inside env.glow(ctx, colour, 24, () => ...) in env.palette.accent and one or two other neon colours (cyan #3ff0ff, pink #ff4fd8, lime #b8ff4f), with a thin white-hot core line (env.palette.ink at 0.8) drawn over each tube. Tubes switch on along their path on their words (a partial path, with one or two quick 0.05 s flickers as they catch, never more). The light breathes with the music: multiply each sign's glow strength and alpha by 0.88 + 0.12 * env.beatPulse(t), a soft flicker on the beat, never a flash. People are neon outline figures (env.peep with ink set to a neon colour and paper '#0d0b1a', drawn inside env.glow). Words are neon lettering in the headline font, stroked, not filled.",
  },
  mathboard: {
    canvas: '#1f2b28',
    ink: '#f2efe6',
    recipe:
      "A maths lesson on a dark green-black board. Formulas are written properly with env.math (TeX: fractions, powers, roots, Greek letters), in chalk white (env.palette.ink), written on symbol by symbol as the narration reaches them (draw(ctx, x, y, { progress })), big enough to read from the back of a room (size about H/11 for the main formula, H/16 for working). Graphs with env.graph: axes drawn on first, then the curve traced on its word, a dot riding along it with env.tracker, its value counting up beside it. The accent (env.palette.accent) only for what changes or matters: the term being explained, the moving dot, the answer. Lay the working out like a teacher: the main formula high on the board, each step beneath it, an arrow or underline in chalk (d.pen, 'chalk' medium) to point at the part being spoken about. A faint ghost of rubbed-out chalk in the background at very low alpha; the board's tooth over everything at the end (env.doodle(ctx, t, 'chalk').paper('draftTooth', 0.2)). No characters: the maths is the subject.",
  },
  papercut: {
    canvas: '#efe6d6',
    ink: '#2f2a27',
    recipe:
      "Cut paper, layer on layer, like a paper diorama. Build the picture from four to six flat layers, back to front, each drawn inside env.papercut(ctx, depth, () => { ... }, { pan }) with depth from 1 (the back) to 0 (the front): it casts a soft shadow on the layers behind and the back layers are a little soft. Shapes are solid flat paper with slightly irregular cut edges (env.shapes.jitter or displace on the outline, small amount), no outlines, no gradients inside a shape; a warm paper palette of four or five flat colours plus env.palette.accent on the one thing that matters, the back layers paler. The camera drifts slowly by passing the same pan to every layer, e.g. pan: [-40 * env.ease.inOut(env.clamp(t / env.duration)), 0], so near layers move more than far ones. Things slide or pop up onto their layer on their words (from below, with env.ease.back), like a paper piece pushed into the scene. People are env.peep figures with paper '#ffffff' on the front layer. Finish with a faint paper grain: env.doodle(ctx, t, 'pencil').paper('paper', 0.18).",
  },
  chart3d: {
    canvas: '#eef1f5',
    ink: '#1b2230',
    recipe:
      "A 3D data chart, for the numbers the narration says (only those: never invent a figure). Use the 3D stage (env.stage3d) with 'glossy' and 'plastic' materials: bars as RoundedBoxGeometry columns on a low platform, a line as a TubeGeometry along the points with small spheres at each point, a pie or donut as ExtrudeGeometry slices (or a CylinderGeometry with thetaStart and thetaLength per slice) that lift apart. The accent is the figure that matters; the others are two calm tints. Paint a soft gradient backdrop first. Scale the bars so the tallest is about 3 units high, with room above it for its label inside the safe frame. Each bar or slice grows from zero to its value on the word that says it, together with its label: const n = env.countUp(t, start, value, 1.2, decimals) is the number (its last tick lands on the music's beat), the bar's scale.y is n / value of its full height (never exactly 0: use Math.max(0.001, ...)), and n is drawn as 2D text pinned over the bar with s.project, big enough to read, with its unit. Few bars (up to six), a gentle camera move round the chart, and the key figure ends largest and clearest.",
  },
  // Blender scenes follow BLENDER_SYSTEM, not a canvas recipe; this sets their backdrop and ink
  blender: { canvas: '#e8e3da', ink: '#26252c', recipe: 'A cinematic 3D scene built, lit and animated in Blender.' },
  lottie: {
    canvas: '#ffffff',
    ink: '#141414',
    recipe:
      "Clean, modern flat motion graphics, built as a real Lottie animation with env.motionGraphics (see the MOTION GRAPHICS guide). Bold geometric shapes, icons drawn from paths, and short text that slide in, pop on and draw on; a limited modern palette (two or three colours plus the accent), generous space, smooth eased design-led motion, no photographic textures and no 3D. Paint the background with ctx first (a flat fill or a soft gradient), then m.render(ctx, t).",
  },
}

/** How to draw in 3D: given with the 3D styles' recipes only (the stage and three.js load for code that uses them). */
export const THREE_GUIDE = `3D (THREE.JS ON A LIT STAGE)
- const s = env.stage3d('main', (THREE, st) => { /* build once: meshes, groups */ return { /* the parts you pose */ } }, { fov, background, ground, shadow, groundY, environment, key, fill, rim, shadows }). It is built once (like env.memo) with a studio light: a soft key light with shadows, a fill, a rim light and soft reflections, a perspective camera at (0, 2.2, 9) looking at (0, 0.8, 0) (fov 35), and a ground at y = 0 that shows only shadows. Options are optional.
- The 2D canvas is behind the 3D picture (its background is transparent): paint the background with ctx first (a gradient, a backdrop, the paper), then pose and s.render(ctx), then any 2D labels or marks on top.
- Every frame, pose everything from t: positions, rotations, scales, the camera (s.camera.position.set(...); s.camera.lookAt(...)), any colour you change. Set each changing property every frame and never accumulate (no += from frame to frame): frames are drawn out of order.
- st.add(obj, ...) adds things that cast and catch shadows; s.parts is what the build returned; s.project(objectOrPoint) gives { x, y } in frame pixels, for 2D labels pinned to 3D things (project a point on the thing's own edge at every t and set the label a clear gap beyond it: when the camera moves in, the thing grows, and a label a fixed distance from its middle ends up covered); s.camera, s.scene, s.lights.{key, fill, rim} and s.ground are there too.
- env.material3d(colour, kind) gives shared, good-looking materials: 'clay', 'plastic', 'glossy', 'metal', 'glass', 'matte', 'glow'. Use few colours. A colour the note names for a thing is that thing's colour (an orange fox is orange, never the accent); where it names none, the accent for the hero, tints and calm natural colours for the rest. A place the note names (a forest, a meadow, a street, a room, a night sky) is built and painted in its own colours, rich enough to read as that place: deep green leaves and grass, brown trunks, a blue or stormy or sunset sky painted behind. The pale studio backdrop is for objects shown on their own.
- Shapes (env.THREE = THREE): RoundedBoxGeometry(w, h, d, 4, radius), SphereGeometry(r, 32, 24), CapsuleGeometry(r, length, 8, 16), CylinderGeometry, ConeGeometry, TorusGeometry, LatheGeometry (a profile spun round: bottles, vases, bodies, trees), ExtrudeGeometry of a THREE.Shape with a bevel (icons, arrows, signs, a map's regions), TubeGeometry along a CatmullRomCurve3 (cables, paths, flows). Build objects and characters from THREE.Group, with each moving part on its own group whose origin is the pivot.
- Characters: prefer the rigged character (see RIGGED CHARACTERS below) over building a figure by hand; build your own only for a creature the rig can't be.
- Space: units are metres; at the default camera the frame is about 10 wide. Keep the subject within x -4..4 and y 0..4.5 (landscape; narrower for vertical) and out of the top 22% and bottom 16% of the frame.
- Keep the characters big: the camera stays close enough that the main character is at least a quarter of the frame's height (a third when it is alone). A wide shot that establishes the place lasts two seconds at most before the camera moves in.
- Motion: ease everything (env.progress, env.ease.out / back / inOut); things enter on their words (scale up from 0 with env.ease.back, drop in and squash, slide in); the camera moves slowly and smoothly (a dolly in, a gentle orbit), never jerks.
- Physics (things that fall, bounce, roll, topple or stack): const world = env.physics3d('name', (w) => { w.ground(); const b = w.box([w, h, d], [x, y, z], { rotation: [rx, ry, rz], bounce, friction, mass }); const c = w.ball(r, [x, y, z]); w.cylinder(r, height, [x, y, z]); w.drop(b, at); w.spawn(c, at); w.push(c, at, [vx, vy, vz]); }, { seconds, gravity }) runs the whole simulation once, in metres on the stage (y up, the ground at 0; gravity 1 is the Earth's); drop holds a body still until its time, spawn makes it appear then, push sets its speed. In the stage build make a mesh of the same size for each body (a box: RoundedBoxGeometry(w, h, d, 4, small radius); a ball: SphereGeometry(r, 32, 24); a cylinder: CylinderGeometry(r, r, height, 24)), centred on its origin, and every frame world.bodies[i].apply(mesh, t) sets its position, turn and whether it is shown. Build the world with fixed numbers (never from t).
- Keep it light: under about 60 meshes and modest segments; no textures, images, loaders or 3D text (text is 2D, on top).`

/** How to use the Open Peeps characters, given with the 2D styles' recipes (their art loads for pages that use it). */
export const PEEPS_GUIDE = `PEOPLE (env.peep: illustrated, rigged characters)
- Real illustrator-drawn people (Open Peeps): ink line art with flat fills, in many outfits and poses, rigged as cut-out puppets. Use them for every person: they look far better than anything drawn from shapes.
- const sam = env.peep('sam', { pose: 'standing', body: 'Resting', face: 'Smile', hair: 'ShortVolumed', x, y, height, ink: env.palette.ink, paper: '#ffffff' }); then every frame sam.draw(ctx, t). x, y are where the feet are (pixels; for a bust, the bottom of the chest); height is the whole figure in pixels (about 0.6 to 0.8 of env.H for one hero, smaller for a group). Named: built once, the same every frame. Schedule its actions once, right after creating it, behind a flag: if (!sam.o.ready) { sam.o.ready = true; sam.enter(0.2, 'pop').talk(0.5, 4) }.
- pose: 'standing' (bodies: Resting, Easing, CrossedArms, PointingFinger, RoboDance, Shirt, ShirtPants, Blazer, BlazerPants, Walking, PolkaDots, Doc, DocStethoscope, DocProtectiveClothe), 'sitting' (ClosedLeg, CrossedLegs, HandsBack, Medium, OneLegUp, Wheelchair) or 'bust' (head and shoulders: Explaining, PointingUp, ArmsCrossed, Coffee, Device, Paper, Gaming, Hoodie, Shirt, Sweater, Turtleneck, Dress ...). Most outfits come in BW (dark top, light trousers) and WB (the other way round): 'RestingBW', or plain 'Resting'.
- faces: Smile, Calm, SmileBig, SmileTeeth, SmileLol, Explaining, Awe, Cheeky, Cute, Driven, Serious, Solemn, Concerned, ConcernedFear, Fear, Suspicious, Tired, Angry, Rage, VeryAngry, Contempt, EyesClosed, LoveGrin, OldAged. hair: ShortVolumed, ShortWavy, Afro, LongAfro, BantuKnots, CornRows, Twists, Bun, BunCurly, Long, LongCurly, LongBangs, Medium, MediumBangs, MediumStraight, Pomp, FlatTop, Mohawk, GrayShort, GrayBun, Hijab, Turban, Beanie, Bald and more (env.peeps.hair lists them); facialHair (Full, FullMedium, Goatee, Chin, MoustacheThin, Handlebars ...) and accessory (GlassRound, GlassAviator, GlassClubmaster, SunglassWayfarer ...) are optional. env.peeps.faces / .standing / .sitting / .bust list every name. Vary hair, outfit and colourway so several people look different.
- Actions, chained, times in seconds: .enter(t, 'pop' | 'fade' | 'left' | 'right' | 'bottom') · .exit(t, 'fade' | 'pop' | 'left' | 'right' | 'bottom') · .walk(t0, t1, x) (walks there in the walking pose, facing that way) · .moveTo(t0, t1, x, y) · .body(t, 'PointingFinger') (changes pose with a little squash) · .face(t, 'SmileBig') (expression) · .talk(t0, t1) (the mouth moves on the narration's words: use it while the voice speaks for this person) · .nod(t) · .shake(t) · .tilt(t, degrees). It breathes and moves its head a little by itself.
- Ink and paper set the line and fill colours (env.palette.ink and white suit most styles; a chalkboard wants white ink on the slate's colour). Put people on the ground line, give them room, and let one person act at a time while the others react (a nod, a face change).`

/** How to use the rigged character, given with the 3D styles' recipes (loads with three.js on pages that use it). */
export const CHARACTER_GUIDE = `RIGGED CHARACTERS (env.character)
- An appealing, posable human figure with a real skeleton and a library of natural motions, so you never hand-key joints. Build it once inside the stage build, add it, and schedule motions; then pose it from t every frame.
- const s = env.stage3d('main', (THREE, st) => { const hero = env.character('hero', { height: 1.7, color: '#4a90d9', skin: '#e8b88f' }); st.add(hero.group); hero.group.position.x = -1.2; hero.group.rotation.y = 0.3; hero.walk(0).wave(2.0, { dur: 1.5 }); return { hero }; }); ... then each frame: s.parts.hero.update(t); s.render(ctx);
- Options: height (metres, ~1.7), color (body), skin, shoe. The figure stands with its feet at the group's origin; move/rotate hero.group to place and face it. env.character('name', opts) is built once (named), so call it in the stage build.
- Schedule motions by name and time (seconds): base motions set the figure's ongoing action until the next one — stand, idle (default), walk, run, talk, dance, sit; gestures play once over { dur } on top — wave, nod, shake, point ({ arm: 'A'|'B', dir }), jump ({ height }), cheer, clap, shrug, turn ({ to: radians, dur }). hero.walk(0), hero.wave(2, { dur: 1.5 }), hero.play('nod', 3), hero.face(angle). Chain them. The motions have weight (anticipation, overshoot, a breathing idle) built in.
- Scale a character to the scene with hero.group.scale.setScalar(k); several characters each need their own name. Keep them within the safe frame like any 3D subject.`

/** How to build Lottie motion graphics, given with the 'lottie' style's recipe (that bundle loads for pages that use it). */
export const LOTTIE_GUIDE = `MOTION GRAPHICS (env.motionGraphics — real Lottie)
- Build one motion-graphics scene once and render it from t every frame. const m = env.motionGraphics('main', (s) => { /* add layers, animate them */ }); then in draw: paint the background with ctx, then m.render(ctx, t).
- The frame is env.W x env.H; positions are in pixels from the top-left; times are in seconds. Colours are '#rrggbb'. The build callback gets the scene s:
  - s.background('#fff') — optional flat background layer.
  - s.text('Headline', { x, y, size, color, font: env.fonts.headline, weight: 700, align: 'center' })
  - s.rect({ x, y, w, h, radius, fill, stroke, strokeWidth }) · s.ellipse({ x, y, w, h, ... }) · s.circle({ x, y, r, ... })
  - s.path([[x,y],[x,y],...], { fill, stroke, strokeWidth, closed }) — icons and shapes from points.
  - Layers added first sit behind later ones. Set fill or stroke (or both); omit fill for an outline.
- Animate each layer by chaining (times in seconds): .fadeIn(start, dur) · .fadeOut(start, dur) · .move(t0, [x,y], t1, [x,y], ease) · .slideIn(start, dur, dx, dy) · .pop(atWord, { from: 0, dur, ease: 'back' }) (scale on) · .scaleTo(t0, s0, t1, s1) · .spin(t0, t1, degrees) · .drawOn(t0, t1) (a stroked shape or path draws itself on, like a pen) · .at(t, { x, y, scale, rotation, opacity }, ease). Eases: 'out' (default), 'in', 'inOut', 'back', 'linear'.
- Make things enter on their words (env.wordAt('word')): text slides or fades in, shapes pop with 'back', lines and icons draw on; move smoothly, hold, and keep it clean and uncluttered. No photos, no 3D.`

/**
 * What happens in each named shot (core/shots.ts), whatever draws it. The camera moves themselves are ready-made
 * (media/shotCamera.ts, blender/harness.py): the model calls one (SHOT_HELPERS) instead of writing the camera by hand.
 */
export const SHOT_DIRECTIONS: Record<ShotId, string> = {
  'push-in': 'The camera starts wide enough to show the setting and closes in slowly on the subject, arriving as the narration names it; the detail that matters appears or lights up as it arrives, then holds.',
  'pull-back': 'It opens close on one telling detail, then pulls back to reveal the whole it belongs to, landing wide as the narration makes the point: the reveal is the payoff.',
  orbit: 'The camera circles the subject slowly, so it is seen from around: one object or product in the middle, its features appearing on their words. In 2D, also turn the subject itself a little as the camera drifts (draw it from a changing angle), so it reads as going round it.',
  'build-up': 'Parts arrive one at a time, each on the word that names it, and fit together into the whole, which holds complete at the end; the camera drifts in slowly so the growing whole stays in frame.',
  'count-up': 'A number counts up (or bars grow) to its value on the word that says it (env.countUp(t, start, value) gives the number, its last tick on the beat), and the key figure ends big and clear; the camera barely moves so it can be read. Use only figures the narration says.',
  'side-by-side': 'Two things on a split frame, the first on the left and the second on the right, each entering on its words; then the one that wins is lit up (the accent, a glow, a lift) while the other dims. The camera stays wide and drifts gently across.',
  'follow-path': 'A line draws itself along a route or through the steps of a process and the camera travels with its tip, so each stop comes into view on its word; it ends with the path complete or arrived at its goal.',
  hero: 'The subject lands in the middle of the frame (rises, drops in or turns to face us) with a sweep of light across it, seen from low and rising to face it: for a product, a result or a big moment. Everything else stays quiet and out of its way.',
}

/** How a drawing of each family calls a shot's camera move. */
export function shotHelper(family: DrawingFamily, id: ShotId): string {
  const path = id === 'follow-path'
  if (family === '2d')
    return `Camera: const cam = env.camera2d(t, '${id}', { start, end, focus: [x, y]${path ? ', path: [[x, y], ...]' : ''} }); then cam.apply(ctx) at the start of draw, before painting anything, so the whole picture moves together (the frame's edge never shows). start and end are seconds (default: the whole scene); focus is the pixel the camera keeps in view (the subject)${path ? '; path is the route in pixels, the same points the line is drawn through, and the camera follows along it' : ''}. With env.doodle, which owns ctx's transform, wrap the drawing in d.push(cam.x, cam.y, cam.scale, 0) ... d.pop() instead of cam.apply. cam.point([x, y]) gives where a point lands on the screen.`
  if (family === '3d')
    return `Camera: every frame, before s.render(ctx), call s.shot('${id}', t, { start, end, target${path ? ', path: [[x, y, z], ...]' : ''} }) instead of setting s.camera yourself. It moves the camera from its usual place round the target (a point [x, y, z] or an object; default (0, 0.8, 0))${path ? ', along path (the route, the same points as the line)' : ''}; start and end are seconds (default: the whole scene). A stage with its own usual camera (a far, high isometric view) passes camera: [x, y, z], that place.`
  if (family === 'blender')
    return `Camera: after env.stage(), call env.shot(st.camera, '${id}', start=..., end=..., target=(x, y, z)${path ? ', path=[(x, y, z), ...]' : ''}) once: it keys the camera's whole move from where it is, so don't key or move the camera yourself. target is a point or an object; start and end are seconds (default: the whole scene).`
  return 'Motion graphics have no camera: tell the shot with the layers themselves (pop, slideIn, drawOn, scaleTo, move).'
}

/** The SHOT block of a drawing's prompt: the shot's direction and how to call its camera, or '' for none. */
export function shotBlock(shot: ShotId | undefined, style: DrawingStyleId | undefined): string {
  const id = shotFor(shot, style ?? 'clean')
  if (!id) return ''
  const label = SHOTS.find((s) => s.id === id)!.label
  return `
SHOT: ${label}. ${SHOT_DIRECTIONS[id]}
${shotHelper(drawingFamily(style ?? 'clean'), id)}
The note says what is seen; the shot says how the camera tells it. If one of this space's rules says otherwise, the rule wins.
`
}

/**
 * The FINISH block of a 3D or Blender drawing's prompt (part 5b): Producer glows and focuses the picture after it is
 * drawn, so the model is told what that does and how to work with it, and not to build the effect itself. '' when the
 * finish does nothing (Clean) or the drawing is flat (2D, motion graphics).
 */
export function finishBlock(finish: DrawingEnv['finish'], family: DrawingFamily, shot?: ShotId): string {
  if (!finish || !(finish.glow > 0 || finish.focus > 0) || (family !== '3d' && family !== 'blender')) return ''
  const three = family === '3d'
  const lines = [`FINISH: ${finishLabel(finish.name) ?? finish.name}. Producer finishes the picture after it is drawn, so don't build these effects yourself.`]
  if (finish.glow > 0)
    lines.push(
      three
        ? "Glow: 'glow' materials (anything emissive) glow softly, light spilling round them; nothing else does. Give the one or two things that should shine (a light, a screen, an indicator, a ring, the hero's accent) a 'glow' material. s.glow(k) brightens (up to 2) or dims (down to 0) the glow for this frame, 1 being as it is."
        : "Glow: emissive ('glow') materials and the brightest highlights glow softly (the harness adds it after your build). Give the one or two things that should shine a 'glow' material, and don't set up the compositor yourself.",
    )
  if (finish.focus > 0)
    lines.push(
      three
        ? "Depth of field: the subject stays sharp and what is far in front of or behind it goes soft, and the painted background softens a little. s.focus(objectOrPoint) says what stays sharp (by default the shot's target, else the middle of everything on the stage). Keep the subject and what the narration names at about the same distance from the camera, so they are sharp together."
        : "Depth of field: the camera focuses on the subject: env.focus(obj) says which object (by default the shot's target, else the stage's). Don't set the camera's depth of field yourself.",
    )
  if (three && shot === 'hero' && finish.glow > 0) lines.push('For the sweep of light, raise s.glow to about 1.8 for a moment as the subject lands, then ease it back to 1.')
  return `\n${lines.join('\n')}\n`
}

/** The 'blender' drawing style: the model writes a Blender script instead of canvas code (media/blender.ts runs it). */
export const BlenderSchema = z.object({
  plan: z.string().describe('Two or three sentences: what is built and what happens when, in seconds and on which words'),
  code: z.string().describe('Python that defines def build(scene, env) for Blender 5.2, and nothing that runs on its own'),
})

export const BLENDER_SYSTEM = `You are the 3D animator for Producer, a video editor. You write the Python script that builds one scene of a narrated video in Blender 5.2: you model it, light it and animate it with keyframes. Your scenes look like a polished animated film: appealing shapes, soft light, depth, and deliberate motion that explains.

THE CONTRACT
- Define exactly: def build(scene, env): ... It runs once in an empty Blender scene (background mode, no window) and builds everything: objects, materials, lights, camera, and keyframes on frames 1 to env.frames. It doesn't render or save anything: that happens afterwards.
- Imports: only bpy, bmesh, mathutils, math, random, colorsys. Prefer bpy.data and bmesh; bpy.ops only for modelling (bpy.ops.mesh.primitive_*_add, bpy.ops.object.*, bpy.ops.curve.*, bpy.ops.transform.*). No files, paths, images or textures from disk, add-ons, drivers' expressions, handlers or timers. getattr, setattr, exec, eval, open, str.format, names starting with _ and strings containing __ are refused before the code runs (use f-strings).
- Units are metres and Z is up. The camera from env.stage() sits at (0, -9, 2.4) looking at (0, 0, 1); the frame is about 8 m wide there (landscape; narrower when env.vertical). Keep the subject within x -3.5..3.5 and z 0..4.5, in front of y = 4 (the backdrop curves up behind it), and out of the top 22% and bottom 16% of the frame (the headline and captions go there).
- Time: frame = env.frame(seconds); things happen on the narration's words: env.frame(env.word_at('word', default_seconds)).
- Deterministic: call random.seed(1) before any random.

ENV
- env.W, env.H, env.fps, env.frames, env.duration, env.vertical; env.palette (canvas, ink, accent as linear RGBA), env.hex (the same as '#rrggbb').
- env.stage(backdrop=True, camera=(0, -9, 2.4), target=(0, 0, 1), lens=50) returns st with st.camera, st.key, st.fill, st.rim, st.floor: a seamless backdrop in the canvas colour, a soft key light, fill and rim, and the camera. Call it first, then add your things; move or animate st.camera for camera moves (env.look_at(st.camera, point)).
- env.material(color, kind) returns a Principled material. color: '#rrggbb', 'accent', 'ink', 'canvas' or (r, g, b); kind: clay, plastic, glossy, metal, glass, matte, glow (emits light), toon. Assign it with obj.data.materials.append(m).
- env.key(obj, 'location', frame, (x, y, z)) sets a property and keyframes it ('rotation_euler', 'scale', 'data.energy' and so on). Keys are Bezier, so they ease in and out. env.interpolate(obj, 'BACK', 'EASE_OUT') gives all of obj's keys an overshoot (or 'ELASTIC', 'BOUNCE', 'SINE', 'LINEAR', 'CONSTANT').
- env.look_at(obj, target) points a camera, light or object at a point or an object.

MAKE IT LOOK PROFESSIONAL
- Shapes: primitives refined with modifiers: a Bevel modifier (width 0.03 to 0.08, 3 segments) on hard objects; a Subdivision Surface modifier (levels 2) and smooth shading on soft ones. Curves with bevel_depth for pipes, paths and cables. 3D text (bpy.data.curves.new(name, 'FONT'), Blender's own font, with extrude and bevel) only when a word is the point and words are allowed.
- Characters: appealing, toy-like figures: a rounded body, a big head, simple eyes (dark spheres with a small white highlight), arms and legs as rounded cylinders parented to empties at the shoulders and hips (rotate the empties to walk, wave, point). Keep proportions consistent. Animate with weight: anticipation before a move, overshoot and settle after, a gentle bob or breath while idle, secondary motion that lags behind.
- Colour: the canvas colour for the world, ink for dark details, accent for the hero; two to four colours in all.
- Camera: one slow, purposeful move (a dolly in, a gentle orbit around an empty, a rise), eased, never jerky; a 35 to 85 mm lens.
- Light work: under about 80 objects, subdivision levels 2 at most, no particles, simulations or volumetrics.`

export function buildBlenderPrompt(o: { description: string; narration: string; headline: string; env: DrawingEnv; silent?: boolean; noWords?: boolean; shot?: ShotId }): string {
  const words = o.env.words.map((w) => `${w.w}@${w.start.toFixed(2)}`).join(' ')
  const frames = Math.max(1, Math.round(o.env.duration * o.env.fps))
  return `Build this scene in Blender.

WHAT TO SHOW (the director's note)
${o.description.trim()}
${shotBlock(o.shot, 'blender')}${finishBlock(o.env.finish, 'blender', o.shot)}
${o.silent ? `WHAT HAPPENS IN THIS SCENE (nobody speaks: the scene has to tell it alone)` : `THE NARRATION OF THIS SCENE (what the voice says while it plays)`}
${o.narration.trim()}

${o.noWords ? 'NO WORDS: this video shows no text at all, so build no text, labels or numbers. The whole frame is yours.' : `HEADLINE SHOWN ABOVE IT: ${o.headline || '(none)'}`}

FRAME: ${o.env.width} x ${o.env.height} px (${o.env.height > o.env.width ? 'vertical' : 'landscape'}), ${o.env.duration.toFixed(1)} s = frames 1 to ${frames} at ${o.env.fps} fps
PALETTE: canvas ${o.env.palette.canvas}, ink ${o.env.palette.ink}, accent ${o.env.palette.accent}
WORD TIMES (word@seconds from the scene's start): ${words || '(no timings: spread the beats over the scene)'}

Return the plan and the code.`
}

/** The palette a style is drawn in: its own paper and ink, the brand's accent ('clean' keeps the brand's). */
export function drawingPalette(style: DrawingStyleId, brand: DrawingEnv['palette']): DrawingEnv['palette'] {
  const r = DRAWING_RECIPES[style]
  return { canvas: r.canvas ?? brand.canvas, ink: r.ink ?? brand.ink, accent: brand.accent }
}

/** The guides a style's prompt carries: 3D (and its rigged character), Lottie motion graphics, or the 2D people. */
export function guidesFor(style: DrawingStyleId | undefined): string {
  const id = style ?? 'clean'
  if (is3dDrawingStyle(id)) return `\n${THREE_GUIDE}\n\n${CHARACTER_GUIDE}\n`
  if (isLottieStyle(id)) return `\n${LOTTIE_GUIDE}\n`
  if (id === 'blender') return ''
  return `\n${PEEPS_GUIDE}\n`
}

/** The most of an earlier scene's code a later scene is shown (its builders come first; a scene's code is rarely longer). */
export const MAX_REFERENCE_CHARS = 16_000

/**
 * What a drawing laid over footage is told (graphics over footage, part 2c), in place of the headline line: the canvas
 * is clear, the video shows through, nothing covers it, and it has to read over any picture.
 */
export const OVERLAY_GUIDE = `OVER FOOTAGE: this drawing is not a scene of its own. It is laid over a video of a person talking to camera, beside them (or over the whole screen while the video steps aside), while they say the words below; it shows what they are describing.
- The canvas is CLEAR (transparent) when draw is called, not filled with env.palette.canvas. Paint no background: no ground, no sky, no room, no frame, no backdrop shapes. Draw only the subject; everything you leave transparent shows the video.
- It has to read over any footage, light or dark: solid fills, a bold outline in env.palette.ink, and a halo of env.palette.canvas a few pixels wide around the main shapes (like a sticker's edge). No thin lines alone, no pale shapes alone.
- Nothing covers it: no headline band and no captions, so the whole canvas is yours. Keep a small margin, and fill most of it: the subject is the drawing.
- Text is rare: at most a label of one to three words when it is essential; the person is already saying it.
- Short and calm: it enters on the word that names it, moves meaningfully while it is spoken, and settles; no flashes. It ends on a settled frame (the graphic fades out over the video).`

export function buildDrawingPrompt(o: { description: string; narration: string; headline: string; env: DrawingEnv; silent?: boolean; noWords?: boolean; style?: DrawingStyleId; shot?: ShotId; reference?: string; overlay?: boolean }): string {
  const words = o.env.words.map((w) => `${w.w}@${w.start.toFixed(2)}`).join(' ')
  const style = o.style && o.style !== 'clean' ? DRAWING_STYLES.find((s) => s.id === o.style) : undefined
  return `Draw this scene.

WHAT TO DRAW (the director's note)
${o.description.trim()}
${style ? `\nDRAWING STYLE: ${style.label}. ${DRAWING_RECIPES[style.id].recipe}\n` : ''}${o.overlay ? '' : shotBlock(o.shot, o.style) + finishBlock(o.env.finish, drawingFamily(o.style ?? 'clean'), shotFor(o.shot, o.style ?? 'clean'))}${guidesFor(o.style)}
${o.silent ? `WHAT HAPPENS IN THIS SCENE (nobody speaks: the drawing has to tell it alone, so leave nothing to a voice)` : `THE NARRATION OF THIS SCENE (what the voice says while it plays)`}
${o.narration.trim()}

${o.overlay ? OVERLAY_GUIDE : o.noWords ? 'NO WORDS: this video shows no text at all, so draw no text, labels or numbers. The whole frame is yours, and nothing is added over it.' : `HEADLINE SHOWN ABOVE IT: ${o.headline || '(none)'}`}

FRAME: ${o.env.width} x ${o.env.height} px (${o.env.height > o.env.width ? 'vertical' : 'landscape'}), ${o.env.duration.toFixed(1)} s, ${o.env.fps} fps${o.overlay ? ', clear (transparent)' : ''}
PALETTE: canvas ${o.env.palette.canvas}${o.overlay ? ' (only for the halo: the canvas itself is clear)' : ''}, ink ${o.env.palette.ink}, accent ${o.env.palette.accent}
FONTS: headline "${o.env.fonts.headline}", body "${o.env.fonts.body}"
WORD TIMES (word@seconds from the scene's start): ${words || '(no timings: spread the beats over the scene)'}
${
  o.reference?.trim()
    ? `
THE SAME FILM, AN EARLIER SCENE (its code, for continuity)
${o.reference.trim().slice(0, MAX_REFERENCE_CHARS)}

This scene belongs to the same film. Whoever and whatever appears again must look the same: build them the same way as above (the same shapes, proportions, materials and colours: copy those builders, then pose them for this scene), and keep the same treatment of light and background unless this scene's note moves to another place or time. Everything else is this scene's own; never copy its action or its camera.
`
    : ''
}
Return the plan and the code.`
}

const fence = (code: string) =>
  code
    .trim()
    .replace(/^```(?:javascript|js|python|py)?\s*\n/i, '')
    .replace(/\n```\s*$/, '')
    .trim()

/** Where frames are looked at: early, the middle, late, and the settled end. */
export const LOOK_AT = [0.18, 0.45, 0.72, 0.97]

/** Fixes asked for when the code fails to run, and looks at its frames (each look may fix what it sees). */
/**
 * How hard the model thinks about a drawing (where the provider takes the setting). At the strongest models' own
 * default one scene's code took 15 to 25 minutes, cost several dollars and sometimes spent the whole answer on thinking.
 */
export const DRAWING_EFFORT = 'medium' as const

/** While a step is under way, how often it is reported again (the job watchdog stops a job silent for 20 min). */
const ALIVE_EVERY_MS = 20_000

/**
 * How long each step of one drawing may take. A job that reports nothing for 20 minutes is stopped whole, and the
 * model can think for longer than that without sending a word (its thinking isn't streamed, and the SDK drops the
 * server's pings): so a step under way is said again by the clock, and what keeps a drawing from running on for ever
 * is these limits instead. An answer that takes too long is given up, not the scene: the code is asked for once more
 * with less thinking, a look that takes too long is skipped (the code already runs), and no new look starts late.
 */
export const DRAWING_LIMITS = {
  /** The model writing the code (several minutes at most when it goes well). */
  writeMs: 12 * 60_000,
  /** Writing it again with less thinking, and a fix of code that failed. */
  againMs: 8 * 60_000,
  /** One look at its frames. */
  lookMs: 6 * 60_000,
  /** No new look starts once this much has gone into the scene: what runs is rendered. */
  looksUntilMs: 15 * 60_000,
}

/** The model took longer over one answer than a drawing allows: that answer is given up (the job goes on). */
export class TooSlowError extends HttpError {
  constructor(limitMs: number) {
    super(504, 'server', `the AI took longer than ${Math.round(limitMs / 60_000)} minutes to answer`)
  }
}

/**
 * Reports a job's steps (`say`). A step that takes a while is said again, with the minutes it has taken: when told the
 * work is alive (`alive`, at most every `everyMs`), and by the clock for as long as a piece of work is under way
 * (`during`), so a step that sends nothing while it works (the model thinking, frames being tried) still reports.
 */
export function stepReporter(report: ((f: number, msg: string) => void) | undefined, everyMs = ALIVE_EVERY_MS, now: () => number = Date.now) {
  let at: [number, string] = [0, '']
  let said = 0
  let since = 0
  const tell = () => {
    said = now()
    const min = Math.floor((now() - since) / 60_000)
    report?.(at[0], min >= 1 ? `${at[1]} (${min} min)` : at[1])
  }
  const say = (f: number, msg: string) => {
    at = [f, msg]
    since = now()
    tell()
  }
  const alive = () => {
    if (now() - said >= everyMs) tell()
  }
  const during = async <T>(work: Promise<T>): Promise<T> => {
    const t = setInterval(alive, Math.max(250, Math.min(everyMs, 5_000)))
    t.unref?.()
    try {
      return await work
    } finally {
      clearInterval(t)
    }
  }
  return { say, alive, during }
}

/** A step as it reads inside a line naming several scenes: "Checking the animation again (3 min)" → "checking again, 3 min". */
function shortStep(step: string): string {
  const m = /^(.*?)(?: \((\d+) min\))?$/.exec(step.trim())
  const text = m?.[1] ?? step
  const word = text.split(/\s+/)[0] ?? ''
  const short = `${word.charAt(0).toLowerCase()}${word.slice(1)}${/\bagain\b/.test(text) ? ' again' : ''}`
  return m?.[2] ? `${short}, ${m[2]} min` : short
}

/**
 * The one status line of the scenes in work now. A job has one line, and two drawings each saying their own step
 * every 20 seconds made it flip between them; so with several under way the line names them all, and changes only when
 * a step or a minute does: "Drawing s01 (checking, 3 min) and s02 (writing, 1 min)". One scene alone reads as it always
 * did ("Drawing s01: Checking the animation (3 min)"). Undefined when nothing is in work.
 */
export function inWorkLine(work: Array<{ label: string; step?: string }>): string | undefined {
  if (!work.length) return undefined
  if (work.length === 1) return work[0].step ? `${work[0].label}: ${work[0].step}` : work[0].label
  // "Drawing s01 … and s02 …": the verb once, when it is the same for all of them
  const verb = (l: string) => l.split(' ')[0]
  const same = work.every((w) => verb(w.label) === verb(work[0].label))
  const names = work.map((w, i) => `${same && i ? w.label.slice(verb(w.label).length).trim() : w.label}${w.step ? ` (${shortStep(w.step)})` : ''}`)
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`
}

export const MAX_FIXES = 2
export const MAX_LOOKS = 3

/**
 * The drawing code for one scene: written, run in the sandbox (up to MAX_FIXES fixes when it fails), then looked at
 * up to MAX_LOOKS times, each look fixing what it sees until the model finds nothing to change. Throws HttpError when
 * no working code came back.
 */
export async function writeDrawing(
  provider: AiProvider,
  o: {
    description: string
    narration: string
    headline: string
    env: DrawingEnv
    silent?: boolean
    noWords?: boolean
    style?: DrawingStyleId
    /** The named shot it is drawn with (core/shots.ts; absent, or one the style can't use: the model chooses). */
    shot?: ShotId
    signal?: AbortSignal
    progress?: (f: number, msg: string) => void
    blender?: BlenderRunner
    /** An earlier scene's code of the same video: this scene keeps its characters and things looking the same. */
    reference?: string
    /** Called once, with the first code that runs (before the looks polish it): the video's later scenes can start from it. */
    onWorking?: (code: string) => void
    /** Other time limits than DRAWING_LIMITS (tests). */
    limits?: Partial<typeof DRAWING_LIMITS>
    /** Laid over footage on a clear canvas (graphics over footage, part 2c): env.transparent should be set too. */
    overlay?: boolean
  },
): Promise<{ code: string; plan: string; frames: Buffer[] }> {
  const times = LOOK_AT.map((k) => k * o.env.duration)
  // canvas code tried in the drawing sandbox, or (the 'blender' style) a Blender script tried in Blender
  const blender = o.blender
  const system = blender ? BLENDER_SYSTEM : DRAWN_SYSTEM
  const schema = blender ? BlenderSchema : DrawingSchema
  const brief = () => (blender ? buildBlenderPrompt(o) : buildDrawingPrompt(o))
  const limits = { ...DRAWING_LIMITS, ...o.limits }
  const began = Date.now()
  // each step says where it is, and says so again by the clock for as long as it is under way: the model thinking for
  // minutes, or frames being tried, send nothing, and a job that reports nothing is taken for one that has stopped
  const { say, alive: onActivity, during } = stepReporter(o.progress)
  const tryIt = (c: string) => during(blender ? blender.test(c, o.env, times, o.signal) : testDrawing(c, o.env, times, o.signal))
  /** One answer of the model, heard out for at most `limitMs` (TooSlowError after that; the job's own stop still stops it). */
  const ask = async <T>(req: Omit<StructuredRequest<T>, 'signal' | 'onActivity'>, limitMs: number): Promise<T> => {
    const ac = new AbortController()
    const onStop = () => ac.abort(o.signal?.reason)
    if (o.signal?.aborted) onStop()
    else o.signal?.addEventListener('abort', onStop, { once: true })
    let slow = false
    let timer: NodeJS.Timeout | undefined
    const tooSlow = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        slow = true
        ac.abort()
        reject(new TooSlowError(limitMs))
      }, limitMs)
      timer.unref?.()
    })
    const call = provider.structured({ ...req, signal: ac.signal, onActivity })
    // given up when too slow: whatever it does afterwards is nobody's to handle
    call.catch(() => undefined)
    try {
      return await during(Promise.race([call, tooSlow]))
    } catch (err) {
      if (slow && !o.signal?.aborted) throw new TooSlowError(limitMs)
      throw err
    } finally {
      clearTimeout(timer)
      o.signal?.removeEventListener('abort', onStop)
    }
  }
  const writing = blender ? 'Writing the Blender scene' : 'Writing the animation'
  say(0.05, writing)
  let first: { plan: string; code: string }
  try {
    first = await ask({ system, prompt: brief(), images: [], schema, effort: DRAWING_EFFORT }, limits.writeMs)
  } catch (err) {
    if (!(err instanceof TooSlowError)) throw err
    // minutes of thinking and no code yet: asked once more, thinking less (what a cut-off answer gets too)
    log.info('the drawing took too long to write; asking again with less thinking', { limitMs: limits.writeMs })
    say(0.15, `${writing} again, more simply`)
    first = await ask({ system, prompt: brief(), images: [], schema, effort: 'low' }, limits.againMs)
  }
  let code = fence(first.code).slice(0, MAX_CODE_CHARS)
  const plan = first.plan
  let frames: Buffer[]
  say(0.3, 'Trying the animation')
  for (let fix = 0; ; fix++) {
    try {
      frames = await tryIt(code)
      o.onWorking?.(code)
      break
    } catch (err) {
      if (!(err instanceof DrawingError)) throw err
      if (fix >= MAX_FIXES) throw new HttpError(502, 'server', `the AI’s animation didn’t run (${err.message.slice(0, 120)})`)
      log.info('drawing failed; asking for a fix', { error: err.message, at: err.at, fix: fix + 1 })
      say(0.35 + fix * 0.08, 'Fixing the animation')
      const fixed: { plan: string; code: string } = await ask(
        {
          system,
          prompt: `${brief()}

YOUR CODE FAILED${err.at !== undefined ? ` at t = ${err.at.toFixed(2)} s` : ''}: ${err.message}

THE CODE
${code}

Fix it and return the plan and the full code.`,
          images: [],
          schema,
          effort: DRAWING_EFFORT,
        },
        limits.againMs,
      )
      code = fence(fixed.code).slice(0, MAX_CODE_CHARS)
      say(0.38 + fix * 0.08, 'Trying the animation')
    }
  }
  // looks at its own frames, as a viewer would see them; each fix that runs is kept, and the next look sees it
  for (let look = 0; look < MAX_LOOKS; look++) {
    // a scene that has already taken this long is rendered as it is: it runs, and another look is minutes more
    if (look && Date.now() - began > limits.looksUntilMs) {
      log.info('no more looks at this drawing: it has taken long enough', { looks: look, ms: Date.now() - began })
      break
    }
    say(0.55 + look * 0.13, look ? 'Checking the animation again' : 'Checking the animation')
    const images: ScriptImage[] = frames.map((data, i) => ({ label: `Frame at ${times[i].toFixed(1)} s:`, mediaType: 'image/jpeg', data: data.toString('base64') }))
    try {
      const review = await ask(
        {
          system,
          prompt: `${brief()}

THE CODE YOU WROTE${look ? ` (after ${look} round${look > 1 ? 's' : ''} of your own fixes)` : ''}
${code}

The images that follow are frames of it at ${times.map((t) => `${t.toFixed(1)} s`).join(', ')}.${o.overlay ? ' They are shown on plain grey, standing in for the video the clear drawing is laid over.' : ''} Look at them as a viewer and as a demanding art director: is the scene clear, does it show the director's note, does something meaningful move between them, does it look finished and polished (composition, depth, colour, line and shape quality, nothing crude or placeholder-like), is anything cut off, cluttered, unreadable${o.overlay ? ', is there any background painted (there must be none), would it read over a light picture and a dark one' : ' or inside the top 22% headline band or the bottom 16% caption band'}? If anything can be clearly better, fix it in the code; otherwise return the code unchanged with changed = false.`,
          images,
          schema: ReviewSchema,
          effort: DRAWING_EFFORT,
        },
        limits.lookMs,
      )
      const next = fence(review.code).slice(0, MAX_CODE_CHARS)
      if (!review.changed || !next || next === code) break
      try {
        say(0.6 + look * 0.13, 'Trying the improved animation')
        frames = await tryIt(next)
        code = next
      } catch (err) {
        // the fix broke it: the working version stays
        if (!(err instanceof DrawingError)) throw err
        log.info('the reviewed drawing failed; keeping the last working one', { error: err.message, look: look + 1 })
        break
      }
    } catch (err) {
      if (o.signal?.aborted) throw err
      // a review that fails costs nothing: the code already runs
      log.warn('drawing review failed', { error: err instanceof Error ? err.message : String(err) })
      break
    }
  }
  return { code, plan, frames }
}
