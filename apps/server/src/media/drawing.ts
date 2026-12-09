// AI-drawn animation scenes: drawing code the space's AI wrote (ai/drawn.ts) run frame by frame in a headless Chrome
// sandbox and encoded to an mp4, which the timeline then uses like any clip (so the preview and the export match).
//
// The contract the code follows: it defines `function draw(ctx, t, env)`, which paints the WHOLE frame on a canvas
// 2D context for time `t` (seconds from the scene's start), from `t` alone: no state kept between calls, no timers, no
// DOM, no network. `env` (below, `ENV_HELPERS`) holds the size, the brand palette and fonts, the narration's word
// timings, Rough.js (hand-drawn shapes, MIT, roughjs.com), easing helpers, and anidoodle's art core (Apache-2.0,
// vendor/anidoodle: pencil, ink, riso and chalk media, watercolour washes, shaded forms, paper textures, strokes that
// draw themselves, hatching), with `env.memo` to build marks once per page. Drawings that use 3D (`env.stage3d`, the 3D
// drawing styles) also get three.js (MIT, vendor/three) and a lit studio stage; their page renders WebGL on Chrome's
// software renderer (SwiftShader), so no GPU is needed and every machine draws the same frames.
//
// The code is the model's, and the model read text a person typed, so it is treated as hostile:
//   - the page has a CSP that allows inline script and nothing else (no fetch, no images or fonts from anywhere
//     but data: URLs, no WebSocket), and the network APIs are removed before the code runs;
//   - Chrome is started with a proxy that goes nowhere (every request fails, loopback included) and WebRTC kept off
//     UDP; every request the page makes is aborted as well;
//   - Math.random is seeded and the clocks read the frame's time, so frames are the same every render;
//   - a frame that takes longer than FRAME_TIMEOUT_MS (an endless loop) ends the run, and the browser is killed;
//   - WebGL (SwiftShader) is switched on only for a drawing whose code uses 3D: a smaller surface for all the rest.
import { spawn } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { HttpError } from '../http'
import { CancelledError } from '../jobs/worker'
import { log } from '../log'
import { buildFontFaces } from '../render/fonts'
import { tmpDir } from '../services/assets'
import { SHOT_JS } from './shotCamera'

const require = createRequire(import.meta.url)

/** A frame that takes longer than this (an endless loop, a huge fill) stops the drawing. */
const FRAME_TIMEOUT_MS = 8_000
/** A 3D drawing's frames: the first compiles its shaders and lights on the software renderer, which takes a while. */
const FRAME_TIMEOUT_3D_MS = 90_000
/** A simulating drawing's first frame runs the whole simulation (part 6b): seconds, not milliseconds, on a busy server. */
const FRAME_TIMEOUT_PHYSICS_MS = 30_000
const frameTimeout = (code: string) => (uses3d(code) ? FRAME_TIMEOUT_3D_MS : usesPhysics(code) ? FRAME_TIMEOUT_PHYSICS_MS : FRAME_TIMEOUT_MS)
/** The whole render of one scene (a 3D one draws about four frames a second at 1080p in software, after ~25 s to start). */
const RENDER_TIMEOUT_MS = 6 * 60_000
const RENDER_TIMEOUT_3D_MS = 15 * 60_000
const renderTimeout = (code: string) => (uses3d(code) ? RENDER_TIMEOUT_3D_MS : RENDER_TIMEOUT_MS)
/**
 * The whole try-out of one scene (every frame at the test rate; a 3D one takes well under a minute). Each frame has
 * its own limit, but a hundred frames each just inside it would be hours of saying nothing: a drawing that slow is
 * told so (it could never be rendered at the full rate either) and goes back to be made lighter.
 */
const TEST_TIMEOUT_MS = 90_000
const TEST_TIMEOUT_3D_MS = 4 * 60_000
/** What a drawing too slow to try out or render is told, so its next version is lighter. */
const LIGHTER = 'Build everything once (env.memo, the build function of env.stage3d) and only move things in draw(); use fewer objects, particles, lights and shadows.'

export interface DrawingEnv {
  width: number
  height: number
  /** Scene length in seconds. */
  duration: number
  fps: number
  /** The narration's words, seconds from the scene's start. */
  words: Array<{ w: string; start: number; end?: number }>
  palette: { canvas: string; accent: string; ink: string }
  fonts: { headline: string; body: string }
  /** Pictures the code may read with env.image(name): data: URLs (PNG or JPEG), decoded before the first frame. */
  images?: Record<string, string>
  /**
   * A drawing laid over footage (graphics over footage, part 2c): the canvas starts clear, not filled, and the render is
   * a transparent video. The frames the model looks at are shown on grey, standing in for the video behind it.
   */
  transparent?: boolean
  /**
   * A 3D scene's finish (core/finish.ts; part 5b), decided by Producer, not the code: how strongly bright parts glow
   * and how soft things away from the subject get, each 0..1. Absent (or both 0): the picture exactly as drawn.
   */
  finish?: { name: string; glow: number; focus: number }
  /** The music's beats, seconds from the scene's start (part 5c): entrances land on the one near their word. */
  beats?: number[]
}

/** What a frame is made into: nothing (only run), a JPEG to look at, a PNG with its transparency, or a small still. */
type FrameOut = false | 'jpeg' | 'png' | 'still'

/** The grey a transparent drawing's frames are looked at on (a mid-tone, like most footage). */
const BEHIND = '#7c7f86'

/** The widest a still is (the stills screen shows it a few hundred pixels wide). */
const STILL_MAX_W = 520

/** The drawing code failed: a compile error, an error thrown at `t`, or a frame that never finished. */
export class DrawingError extends Error {
  constructor(
    message: string,
    readonly at?: number,
  ) {
    super(message)
  }
}

let roughSource: string | undefined
function rough(): string {
  roughSource ??= fs.readFileSync(path.join(path.dirname(require.resolve('roughjs/package.json')), 'bundled', 'rough.js'), 'utf8')
  return roughSource
}

/** anidoodle's art core, bundled (vendor/anidoodle/anidoodle.js, built by scripts/build-anidoodle.mjs). */
export const ANIDOODLE_JS = () => path.join(SERVER_ROOT, 'vendor', 'anidoodle', 'anidoodle.js')
let doodleSource: string | undefined
function anidoodle(): string {
  // a closing tag inside the bundle's strings would end the script early
  doodleSource ??= fs.readFileSync(ANIDOODLE_JS(), 'utf8').replace(/<\/script/gi, '<\\/script')
  return doodleSource
}

/** three.js r186 with RoomEnvironment and RoundedBoxGeometry, bundled (vendor/three/three.js, scripts/build-three.mjs). */
export const THREE_JS = () => path.join(SERVER_ROOT, 'vendor', 'three', 'three.js')
let threeSource: string | undefined
function three(): string {
  threeSource ??= fs.readFileSync(THREE_JS(), 'utf8').replace(/<\/script/gi, '<\\/script')
  return threeSource
}

/** Our sandbox add-ons (apps/server/sandbox, shipped like the vendored bundles): the 3D rigged character (three.js),
 * the Lottie motion-graphics builder (with lottie-web, vendor/lottie) and the Open Peeps 2D characters (vendor/peeps).
 * Each loads only on pages whose code uses it. */
export const SANDBOX_DIR = () => path.join(SERVER_ROOT, 'sandbox')
let rigSource: string | undefined
function rigJs(): string {
  rigSource ??= fs.readFileSync(path.join(SANDBOX_DIR(), 'rig.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
  return rigSource
}
let lottieSource: string | undefined
function lottieJs(): string {
  lottieSource ??= [path.join(SERVER_ROOT, 'vendor', 'lottie', 'lottie.js'), path.join(SANDBOX_DIR(), 'lottie-mg.js')]
    .map((f) => `<script>${fs.readFileSync(f, 'utf8').replace(/<\/script/gi, '<\\/script')}</script>`)
    .join('\n')
  return lottieSource
}
let peepsSource: string | undefined
function peepsJs(): string {
  if (peepsSource === undefined) {
    // the art is JSON: "<" can't occur in it, but escape it anyway so nothing in it can close the tag
    const data = fs.readFileSync(path.join(SERVER_ROOT, 'vendor', 'peeps', 'peeps.json'), 'utf8').replace(/</g, '\\u003c')
    const rig = fs.readFileSync(path.join(SANDBOX_DIR(), 'peeps.js'), 'utf8').replace(/<\/script/gi, '<\\/script')
    peepsSource = `<script>window.__peepsData = ${data};</script>\n<script>${rig}</script>`
  }
  return peepsSource
}

/** MathJax with our TeX-to-shapes entry, bundled (vendor/mathjax/mathjax.js, scripts/build-mathjax.mjs; part 6a). */
export const MATHJAX_JS = () => path.join(SERVER_ROOT, 'vendor', 'mathjax', 'mathjax.js')
let mathSource: string | undefined
function mathJs(): string {
  mathSource ??= fs.readFileSync(MATHJAX_JS(), 'utf8').replace(/<\/script/gi, '<\\/script')
  return mathSource
}
/** The drawing writes formulas (env.math): its page loads MathJax. */
export const usesMath = (code: string) => /\benv\s*\.\s*math\b/.test(code)

/** matter.js and cannon-es with our recorder, bundled (vendor/physics/physics.js, scripts/build-physics.mjs; part 6b). */
export const PHYSICS_JS = () => path.join(SERVER_ROOT, 'vendor', 'physics', 'physics.js')
let physicsSource: string | undefined
function physicsJs(): string {
  physicsSource ??= fs.readFileSync(PHYSICS_JS(), 'utf8').replace(/<\/script/gi, '<\\/script')
  return physicsSource
}
/** The drawing simulates (env.physics, env.physics3d): its page loads the physics bundle. */
export const usesPhysics = (code: string) => /\benv\s*\.\s*physics(3d)?\b/.test(code)

/** The drawing uses 3D: its page loads three.js and its browser gets WebGL (env.character needs the 3D stage too). */
export const uses3d = (code: string) => /\benv\s*\.\s*(stage3d|THREE|material3d|character)\b/.test(code)
/** The drawing uses the Lottie motion-graphics engine: its page loads that bundle. */
export const usesLottie = (code: string) => /\benv\s*\.\s*(motionGraphics|lottie)\b/.test(code)
/** The drawing uses Open Peeps characters: its page loads their art and the 2D rig. */
export const usesPeeps = (code: string) => /\benv\s*\.\s*(peep|peeps)\b/.test(code)

/** @font-face rules for the look's fonts (Latin faces, inlined as data: URLs: the page loads nothing). */
function fontCss(env: DrawingEnv, work: string): string {
  const uses = [...new Set([env.fonts.headline, env.fonts.body, 'Inter'])].flatMap((family) => [400, 700, 900].map((weight) => ({ family, weight, italic: false })))
  const { css } = buildFontFaces(uses, work, 'fonts')
  return css
    .split('\n')
    .filter((rule) => /-latin-\d/.test(rule))
    .map((rule) =>
      rule.replace(/url\('fonts\/([^']+)'\)/, (_m, file: string) => {
        const data = fs.readFileSync(path.join(work, 'fonts', file)).toString('base64')
        return `url(data:font/woff2;base64,${data})`
      }),
    )
    .join('\n')
}

/** Helpers every drawing gets as `env` (documented for the model in ai/drawn.ts). Runs in the page. */
const ENV_HELPERS = `
const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const lerp = (a, b, k) => a + (b - a) * k;
const ease = {
  linear: (k) => k,
  in: (k) => k * k * k,
  out: (k) => 1 - Math.pow(1 - k, 3),
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  back: (k) => { const c = 1.70158; return 1 + (c + 1) * Math.pow(k - 1, 3) + c * Math.pow(k - 1, 2); },
  elastic: (k) => (k === 0 || k === 1 ? k : Math.pow(2, -10 * k) * Math.sin((k * 10 - 0.75) * (2 * Math.PI) / 3) + 1),
};
const progress = (t, start, dur = 0.6, e = ease.out) => e(clamp((t - start) / Math.max(1e-6, dur)));
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9%$]+/g, '');
const wordAt = (text, after = 0) => {
  const want = norm(text);
  for (const w of ENV.words) if (w.start >= after - 1e-6 && norm(w.w) === want) return w.start;
  for (const w of ENV.words) if (w.start >= after - 1e-6 && want.length > 3 && norm(w.w).startsWith(want.slice(0, 4))) return w.start;
  return undefined;
};
// the music's beat near a time (part 5c): the beat within 'within' seconds of t, else t itself (no music: t)
const beatNear = (t, within = 0.15) => {
  if (typeof t !== 'number') return t;
  let best = t, d = within + 1e-6;
  for (const b of ENV.beats || []) { const x = Math.abs(b - t); if (x < d) { d = x; best = b; } }
  return best;
};
const rand = (seed) => { let s = (seed >>> 0) || 1; return () => { s = (s + 0x6d2b79f5) >>> 0; let x = s; x = Math.imul(x ^ (x >>> 15), x | 1); x ^= x + Math.imul(x ^ (x >>> 7), x | 61); return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
// a value built once per page and reused by every frame: it must depend on its key alone (never on t)
const MEMO = new Map();
const memo = (key, build) => { const k = String(key); if (!MEMO.has(k)) MEMO.set(k, build()); return MEMO.get(k); };
// the named shots' 2D camera (media/shotCamera.ts): env.camera2d(t, 'push-in', { start, end, focus, path, amount })
const camera2d = makeCamera2d(ENV.width, ENV.height, ENV.duration);
// a 2D glow (part 5b; Neon is built on it): what paint() draws gets a soft halo in a colour, px wide at 1080p, the
// canvas's own blurred shadow (cheap: no extra canvas). strength above 1 draws it twice, the halo brighter.
const glow2d = (ctx, color, px, paint, strength = 1) => {
  ctx.save();
  ctx.shadowColor = color;
  ctx.shadowBlur = Math.max(0, px) * (ENV.height / 1080);
  ctx.shadowOffsetX = ctx.shadowOffsetY = 0;
  paint();
  if (strength > 1) { ctx.globalAlpha *= Math.min(1, strength - 1); paint(); }
  ctx.restore();
};
// anidoodle (window.anidoodle, Apache-2.0): its surfaces and caches come from the host, as its contract asks
const AD = window.anidoodle;
const IMAGES = {};
const surface = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return { canvas: c, ctx: c.getContext('2d', { willReadFrequently: true }) }; };
const DENV = { W: ENV.width, H: ENV.height, scale: 1, canvas: surface, cache: new Map(), image: (name) => IMAGES[name] };
const MEDIA = {
  pencil: AD.core.PENCIL,
  riso: AD.core.RISOLINE,
  ink: { nib: 1.15, taper: 0.85, pressure: 0.6, retrace: false, wobble: 0.5, rough: 0.35 },
  chalk: { nib: 2.2, taper: 0.35, pressure: 0.8, retrace: true, wobble: 1.4, rough: 2.4 },
  marker: { nib: 2.4, taper: 0.12, pressure: 0.25, retrace: false, wobble: 0.6, rough: 0.3 },
};
const doodle = (ctx, t, medium = 'pencil') => new AD.core.Gfx(ctx, DENV, Math.round(t * ENV.fps), typeof medium === 'string' ? (MEDIA[medium] || MEDIA.pencil) : { ...MEDIA.pencil, ...medium });
const C = AD.core, M = AD.marks;
const shapes = Object.freeze({ rng: C.rng, fractal: C.fractal, jitter: C.jitter, sample: C.sample, oval: C.oval, softBox: C.softBox, arc: C.arc, line: C.line, turn: C.turn, poly: C.poly, heart: C.heart, tube: C.tube, displace: C.displace, halftone: C.halftone, GRAPHITE: C.GRAPHITE, TINT: C.TINT });
// lay a list of marks down one after another between two times, each taking time by its length (its cost)
const play = (ctx, inks, t, start, end) => {
  let total = 0;
  for (const m of inks) total += m.cost;
  let left = clamp((t - start) / Math.max(1e-6, end - start)) * (total || 1);
  for (const m of inks) {
    if (left <= 0) break;
    m.draw(ctx, Math.min(1, left / m.cost));
    left -= m.cost;
  }
};
// 3D (window.THREE, three.js, only on pages of drawings that use it): one WebGL renderer for the page, stages built
// once (env.memo) and posed from t every frame, rendered with a transparent background over the 2D frame
const T3 = window.THREE;
let R3;
const renderer3d = () => {
  if (R3) return R3;
  if (!T3) throw new Error('3D is not loaded on this page: use env.stage3d in the code so the page loads it');
  const c = document.createElement('canvas');
  c.width = ENV.width; c.height = ENV.height;
  let r;
  try {
    r = new T3.WebGLRenderer({ canvas: c, antialias: true, alpha: true, preserveDrawingBuffer: true });
  } catch (e) {
    throw new Error('3D (WebGL) is not available in this browser');
  }
  r.setPixelRatio(1);
  r.setSize(ENV.width, ENV.height, false);
  r.setClearColor(0x000000, 0);
  r.outputColorSpace = T3.SRGBColorSpace;
  r.toneMapping = T3.ACESFilmicToneMapping;
  r.toneMappingExposure = 1;
  r.shadowMap.enabled = true;
  r.shadowMap.type = T3.PCFSoftShadowMap;
  R3 = r;
  return r;
};
// A 3D scene's finish (core/finish.ts, part 5b): Producer's, not the code's. Without glow or focus the stage renders
// exactly as before, straight to the canvas. With them, the picture is still rendered that way and then finished in a
// few small passes, because the software renderer has no graphics card: rendering into a float target (three.js's
// own post-processing) alone doubled a 1080p frame's time, and each small pass costs about the same whatever it draws
// (measured 8 Dec 2026). So, in as few passes as possible: the frame is copied; what glows is drawn at a quarter and
// blurred once; the depth of field is worked out at a quarter from a quarter-size depth picture (no shadows), one pass
// writing the soft colour, its weight and how soft each spot is side by side, one blur round softening the first two
// together; and one full-size pass puts them together.
const FIN = ENV.finish && (ENV.finish.glow > 0 || ENV.finish.focus > 0) ? ENV.finish : null;
// how strongly it glows at finish.glow 1, and how far the depth of field's blur reaches at
// finish.focus 1 (pixels at 1080p); a 3D stage with no depth (empty, behind the 3D) counts as this far out of focus
const GLOW_AT_1 = 0.8, FOCUS_PX_AT_1 = 16, FOCUS_RANGE = 0.8, BACKDROP_PX_AT_1 = 5;
const QUAD_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
const COC_GLSL = [
  '#include <packing>',
  'uniform sampler2D tDepth; uniform float focusZ, near, far, range;',
  // 0 in focus .. 1 as soft as it gets; nothing there (no depth): fully soft
  'float cocAt(vec2 uv) { float d = texture2D(tDepth, uv).x; if (d >= 0.99999) return 1.0; float z = -perspectiveDepthToViewZ(d, near, far); return clamp(abs(z - focusZ) / (focusZ * range), 0.0, 1.0); }',
].join('\\n');
// outs: how many pictures the pass writes at once (two or three: the GLSL3 outputs o0, o1, o2)
const finishShader = (fragment, uniforms, defines, outs) => new T3.ShaderMaterial({
  uniforms, defines: defines || {}, vertexShader: QUAD_VS, depthTest: false, depthWrite: false, blending: T3.NoBlending, toneMapped: false,
  fragmentShader: outs ? [...Array.from({ length: outs }, (_, i) => 'layout(location = ' + i + ') out highp vec4 o' + i + ';'), fragment].join('\\n') : fragment,
  ...(outs ? { glslVersion: T3.GLSL3 } : {}),
});
// a separable blur: 9 taps, spread texels apart, of one picture or of two side by side
const BLUR_TAPS = [[0, 0.2270], [1, 0.1945], [2, 0.1216], [3, 0.0541], [4, 0.0162]];
const blurGlsl = (two) => [
  'uniform sampler2D tA, tB; uniform vec2 step; varying vec2 vUv;',
  'void main() { vec4 a = vec4(0.0), b = vec4(0.0); vec2 o;',
  ...BLUR_TAPS.map(([i, w]) => (i === 0 ? '  o = vec2(0.0);' : '  o = step * ' + i.toFixed(1) + ';') + ' a += ' + (i === 0 ? 'texture2D(tA, vUv)' : '(texture2D(tA, vUv + o) + texture2D(tA, vUv - o))') + ' * ' + w.toFixed(4) + ';' + (two ? ' b += ' + (i === 0 ? 'texture2D(tB, vUv)' : '(texture2D(tB, vUv + o) + texture2D(tB, vUv - o))') + ' * ' + w.toFixed(4) + ';' : '')),
  two ? '  o0 = a; o1 = b; }' : '  gl_FragColor = a; }',
].join('\\n');
const finishPasses = (renderer) => {
  const W = ENV.width, H = ENV.height, k = H / 1080, qw = Math.max(1, Math.round(W / 4)), qh = Math.max(1, Math.round(H / 4));
  const target = (count) => new T3.WebGLRenderTarget(qw, qh, { type: T3.HalfFloatType, ...(count ? { count } : {}) });
  const p = { quad: new T3.FullScreenQuad(), frame: new T3.FramebufferTexture(W, H), glow: null, focus: null, light: new Map(), quiet: new Map() };
  const blurs = { 1: finishShader(blurGlsl(false), { tA: { value: null }, tB: { value: null }, step: { value: new T3.Vector2() } }), 2: finishShader(blurGlsl(true), { tA: { value: null }, tB: { value: null }, step: { value: new T3.Vector2() } }, null, 2) };
  // one blur round, across then down: from the one or two pictures given, through mid, into to
  p.blur = (from, mid, to, spread) => {
    const two = from.length === 2, m = blurs[two ? 2 : 1];
    for (const [src, dst, x, y] of [[from, mid, spread / qw, 0], [two ? mid.textures : [mid.texture], to, 0, spread / qh]]) {
      m.uniforms.tA.value = src[0]; m.uniforms.tB.value = two ? src[1] : null; m.uniforms.step.value.set(x, y);
      p.quad.material = m; renderer.setRenderTarget(dst); p.quad.render(renderer);
    }
  };
  if (FIN.glow > 0) {
    // what glows: the scene again at a quarter, each material drawn as the light it gives off (its emissive colour
    // times its intensity; black for the rest, which also hides glowing things behind it), then blurred
    p.glow = { a: target(), b: target() };
  }
  if (FIN.focus > 0) {
    // the depth at a quarter (three's depth material: rigged characters bend in it too). From it, in one pass: the
    // soft copy, which leaves out what is in focus (so a sharp subject never smears onto the soft background); its
    // weights, to share the colour out right; and the least blur round each spot (so a sharp edge stays sharp rather
    // than half soft). The first two are blurred, the third is kept as it is.
    const depth = new T3.WebGLRenderTarget(qw, qh, { type: T3.HalfFloatType, depthTexture: new T3.DepthTexture(qw, qh) });
    const down = finishShader([
      COC_GLSL,
      'uniform sampler2D tFrame; uniform vec2 texel, qtexel; varying vec2 vUv;',
      'void main() { float w = smoothstep(0.1, 0.45, cocAt(vUv));',
      '  vec4 c = (texture2D(tFrame, vUv + texel * vec2(-1.0, -1.0)) + texture2D(tFrame, vUv + texel * vec2(1.0, -1.0)) + texture2D(tFrame, vUv + texel * vec2(-1.0, 1.0)) + texture2D(tFrame, vUv + texel * vec2(1.0, 1.0))) * 0.25;',
      '  float least = min(min(cocAt(vUv + qtexel * vec2(-0.5, -0.5)), cocAt(vUv + qtexel * vec2(0.5, -0.5))), min(cocAt(vUv + qtexel * vec2(-0.5, 0.5)), cocAt(vUv + qtexel * vec2(0.5, 0.5))));',
      '  o0 = c * w; o1 = vec4(w); o2 = vec4(least); }',
    ].join('\\n'), { tFrame: { value: p.frame }, tDepth: { value: depth.depthTexture }, texel: { value: new T3.Vector2(1 / W, 1 / H) }, qtexel: { value: new T3.Vector2(1 / qw, 1 / qh) }, focusZ: { value: 9 }, near: { value: 0.1 }, far: { value: 300 }, range: { value: FOCUS_RANGE } }, null, 3);
    // one blur round at sqrt(2) the spread reaches as far as two at the spread
    p.focus = { depth, down, a: target(3), b: target(2), c: target(2), material: new T3.MeshDepthMaterial(), spread: Math.max(0.5, (Math.SQRT2 * FOCUS_PX_AT_1 * k * Math.min(1, FIN.focus)) / 4 / 4), backdropPx: BACKDROP_PX_AT_1 * k * Math.min(1, FIN.focus) };
  }
  const glowDefine = FIN.glow > 0 ? { GLOW: 1 } : {};
  if (p.focus) {
    // the full-size pass costs by what it reads, so with depth of field the quarter-size results are put together
    // first, in two plain 8-bit pictures: the soft colour, and the glow with how far to go to the soft colour
    p.focus.r = new T3.WebGLRenderTarget(qw, qh, { count: 2 });
    p.focus.resolve = finishShader([
      'uniform sampler2D tColour, tWeight, tLeast, tGlow; uniform float glow; uniform vec2 qtexel; varying vec2 vUv;',
      // the least blur in the 3x3 round each spot: the full-size pass reads it smoothed between quarter pixels, so the
      // in-focus area is grown by one first and the smoothing falls outside the subject (a sharp edge stays sharp)
      'float least() { float k = 1.0; for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) k = min(k, texture2D(tLeast, vUv + qtexel * vec2(float(x), float(y))).r); return k; }',
      'void main() { float wsum = texture2D(tWeight, vUv).r; bool has = wsum > 0.002;',
      '  o0 = has ? clamp(texture2D(tColour, vUv) / wsum, 0.0, 1.0) : vec4(0.0);',
      '  vec3 g = vec3(0.0);',
      '#ifdef GLOW',
      '  g = clamp(texture2D(tGlow, vUv).rgb * glow, 0.0, 1.0);',
      '#endif',
      '  o1 = vec4(g, has ? least() : 0.0); }',
    ].join('\\n'), {
      tColour: { value: p.focus.c.textures[0] }, tWeight: { value: p.focus.c.textures[1] }, tLeast: { value: p.focus.a.textures[2] },
      tGlow: { value: p.glow ? p.glow.a.texture : null }, glow: { value: 0 }, qtexel: { value: new T3.Vector2(1 / qw, 1 / qh) },
    }, glowDefine, 2);
    // the least blur is read where it was worked out, not smeared between quarter pixels
    p.focus.a.textures[2].minFilter = p.focus.a.textures[2].magFilter = T3.NearestFilter;
  }
  p.final = finishShader([
    'uniform sampler2D tFrame, tSoft, tMix, tGlow; uniform float glow; varying vec2 vUv;',
    'void main() { vec4 c = texture2D(tFrame, vUv);',
    '#ifdef FOCUS',
    '  vec4 m = texture2D(tMix, vUv);',
    '  c = mix(c, texture2D(tSoft, vUv), m.a); c.rgb += m.rgb;',
    '#elif defined(GLOW)',
    '  c.rgb += texture2D(tGlow, vUv).rgb * glow;',
    '#endif',
    // premultiplied colour: where light spreads over nothing, it covers what is behind as much as it shines
    '  c = clamp(c, 0.0, 1.0); c.a = max(c.a, max(c.r, max(c.g, c.b)));',
    '  gl_FragColor = c; }',
  ].join('\\n'), {
    tFrame: { value: p.frame }, tSoft: { value: p.focus ? p.focus.r.textures[0] : null }, tMix: { value: p.focus ? p.focus.r.textures[1] : null },
    tGlow: { value: p.glow ? p.glow.a.texture : null }, glow: { value: 0 },
  }, Object.assign({}, FIN.focus > 0 ? { FOCUS: 1 } : {}, glowDefine));
  return p;
};
// the scene drawn again without its shadows being redrawn or its background, then everything put back
const renderAside = (renderer, scene, camera, into) => {
  const shadows = renderer.shadowMap.autoUpdate, background = scene.background;
  renderer.shadowMap.autoUpdate = false;
  scene.background = null;
  renderer.setRenderTarget(into);
  renderer.render(scene, camera);
  scene.background = background;
  renderer.shadowMap.autoUpdate = shadows;
};
// the finished picture, onto the WebGL canvas: the frame as rendered, then the passes (focusZ: how far ahead the
// subject is; glowK: s.glow's value this frame)
const finishFrame = (p, renderer, scene, camera, focusZ, glowK) => {
  renderer.setRenderTarget(null);
  renderer.render(scene, camera);
  renderer.copyFramebufferToTexture(p.frame);
  const clear = renderer.getClearColor(new T3.Color()), clearA = renderer.getClearAlpha(), autoClear = renderer.autoClear;
  renderer.autoClear = true;
  renderer.setClearColor(0x000000, 0);
  // the scene once more at a quarter, for both passes at once: with glow, each material drawn as the light it gives
  // off (its emissive colour times its intensity; black for the rest, which also hides glowing things behind it);
  // without, three's depth material. Lines, points and sprites only hold the depth there, never glow.
  const into = p.focus ? p.focus.depth : p.glow.a;
  if (p.glow) {
    const swapped = [];
    const asLight = (m) => {
      let b = p.light.get(m);
      if (!b) { b = new T3.MeshBasicMaterial({ color: 0x000000, side: m.side }); p.light.set(m, b); }
      b.color.setRGB(0, 0, 0);
      if (m.emissive && m.emissiveIntensity > 0) b.color.copy(m.emissive).multiplyScalar(m.emissiveIntensity);
      return b;
    };
    const quiet = (m) => {
      let q = p.quiet.get(m);
      if (!q) { q = m.clone(); q.colorWrite = false; p.quiet.set(m, q); }
      return q;
    };
    scene.traverseVisible((o) => {
      const as = o.isMesh ? asLight : o.isLine || o.isPoints || o.isSprite ? quiet : null;
      if (as) { swapped.push([o, o.material]); o.material = Array.isArray(o.material) ? o.material.map(as) : as(o.material); }
    });
    renderAside(renderer, scene, camera, into);
    for (const [o, m] of swapped) o.material = m;
  } else {
    scene.overrideMaterial = p.focus.material;
    renderAside(renderer, scene, camera, into);
    scene.overrideMaterial = null;
  }
  if (p.focus) {
    const f = p.focus, u = f.down.uniforms;
    u.focusZ.value = focusZ; u.near.value = camera.near; u.far.value = camera.far;
    p.quad.material = f.down; renderer.setRenderTarget(f.a); p.quad.render(renderer);
    p.blur([f.a.textures[0], f.a.textures[1]], f.b, f.c, f.spread);
  }
  if (p.glow) {
    // one round at sqrt(2) the spread: as far as two at 2
    p.blur([into.texture], p.glow.b, p.glow.a, 2 * Math.SQRT2);
    p.final.uniforms.glow.value = GLOW_AT_1 * Math.min(1, FIN.glow) * glowK;
  }
  if (p.focus) {
    p.focus.resolve.uniforms.glow.value = p.final.uniforms.glow.value;
    p.quad.material = p.focus.resolve; renderer.setRenderTarget(p.focus.r); p.quad.render(renderer);
  }
  renderer.setRenderTarget(null);
  p.quad.material = p.final;
  p.quad.render(renderer);
  renderer.setClearColor(clear, clearA);
  renderer.autoClear = autoClear;
};
// the painted background softens with the depth of field: a quarter-size copy blurred and laid back over it (laid
// over, so the frame's edge keeps its own colour), before the 3D is drawn on top
let SOFT;
const softenBackdrop = (ctx, px) => {
  const w = Math.max(1, Math.round(ENV.width / 4)), h = Math.max(1, Math.round(ENV.height / 4));
  if (!SOFT) { const a = document.createElement('canvas'), b = document.createElement('canvas'); a.width = b.width = w; a.height = b.height = h; SOFT = { a, b, ga: a.getContext('2d'), gb: b.getContext('2d') }; }
  SOFT.ga.clearRect(0, 0, w, h);
  SOFT.ga.drawImage(ctx.canvas, 0, 0, w, h);
  SOFT.gb.clearRect(0, 0, w, h);
  SOFT.gb.filter = 'blur(' + (px / 4).toFixed(2) + 'px)';
  SOFT.gb.drawImage(SOFT.a, 0, 0);
  SOFT.gb.filter = 'none';
  ctx.drawImage(SOFT.b, 0, 0, ENV.width, ENV.height);
};
const MATS = new Map();
// a few good materials, shared: clay, plastic, glossy, metal, glass, matte, glow
const material3d = (color, kind = 'plastic', extra = {}) => {
  const k = String(color) + '|' + kind + '|' + JSON.stringify(extra);
  if (MATS.has(k)) return MATS.get(k);
  const c = new T3.Color(color);
  const base = { color: c, ...extra };
  const m =
    kind === 'clay' ? new T3.MeshStandardMaterial({ roughness: 0.92, metalness: 0, ...base })
    : kind === 'matte' ? new T3.MeshStandardMaterial({ roughness: 0.7, metalness: 0, ...base })
    : kind === 'glossy' ? new T3.MeshPhysicalMaterial({ roughness: 0.18, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, ...base })
    : kind === 'metal' ? new T3.MeshStandardMaterial({ roughness: 0.28, metalness: 1, ...base })
    : kind === 'glass' ? new T3.MeshPhysicalMaterial({ roughness: 0.04, metalness: 0, transmission: 1, thickness: 0.6, ior: 1.45, transparent: true, ...base })
    : kind === 'glow' ? new T3.MeshStandardMaterial({ roughness: 0.4, emissive: c, emissiveIntensity: 1.6, ...base })
    : new T3.MeshPhysicalMaterial({ roughness: 0.38, metalness: 0, clearcoat: 0.5, clearcoatRoughness: 0.3, ...base });
  MATS.set(k, m);
  return m;
};
const stage3d = (name, build, opts = {}) => memo('stage3d:' + name, () => {
  const renderer = renderer3d();
  const scene = new T3.Scene();
  const pmrem = new T3.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new T3.RoomEnvironment(), 0.04).texture;
  scene.environmentIntensity = opts.environment ?? 0.85;
  if (opts.background) scene.background = new T3.Color(opts.background);
  const camera = new T3.PerspectiveCamera(opts.fov ?? 35, ENV.width / ENV.height, 0.1, 300);
  camera.position.set(0, 2.2, 9);
  camera.lookAt(0, 0.8, 0);
  const key = new T3.DirectionalLight(0xffffff, opts.key ?? 2.4);
  key.position.set(4, 7, 5);
  key.castShadow = opts.shadows !== false;
  key.shadow.mapSize.set(1024, 1024);
  key.shadow.radius = 5;
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.02;
  Object.assign(key.shadow.camera, { left: -9, right: 9, top: 9, bottom: -9, near: 0.5, far: 40 });
  const fill = new T3.HemisphereLight(0xffffff, 0x8a8a8a, opts.fill ?? 0.55);
  const rim = new T3.DirectionalLight(0xffffff, opts.rim ?? 1.3);
  rim.position.set(-5, 4, -6);
  scene.add(key, key.target, fill, rim);
  let ground = null;
  if (opts.ground !== false) {
    ground = new T3.Mesh(new T3.PlaneGeometry(80, 80), new T3.ShadowMaterial({ opacity: opts.shadow ?? 0.2 }));
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = opts.groundY ?? 0;
    ground.receiveShadow = true;
    scene.add(ground);
  }
  const v = new T3.Vector3();
  // the usual camera, where a named shot starts from (s.shot, media/shotCamera.ts)
  const HOME_C = new T3.Vector3(0, 2.2, 9), HOME_T = new T3.Vector3(0, 0.8, 0), UP = new T3.Vector3(0, 1, 0);
  const vec = (p, d) => !p ? d.clone() : p.isObject3D ? p.getWorldPosition(new T3.Vector3()) : Array.isArray(p) ? new T3.Vector3(+p[0] || 0, +p[1] || 0, +p[2] || 0) : new T3.Vector3(+p.x || 0, +p.y || 0, +p.z || 0);
  // the finish: what stays sharp (s.focus, else the shot's target, else the middle of what is on the stage) and how
  // strongly it glows this frame (s.glow)
  const held = [];
  let focusOn = null, shotTarget = null, glowK = 1, post = null;
  const box = new T3.Box3(), part = new T3.Box3(), dir = new T3.Vector3();
  const focusPoint = () => {
    if (focusOn) return vec(focusOn, HOME_T);
    if (shotTarget) return shotTarget.clone();
    box.makeEmpty();
    for (const o of held) { part.setFromObject(o); if (!part.isEmpty()) box.union(part); }
    return box.isEmpty() ? HOME_T.clone() : box.getCenter(new T3.Vector3());
  };
  const stage = {
    THREE: T3, scene, camera, renderer, lights: { key, fill, rim }, ground,
    // add things that cast and catch shadows
    add: (...objs) => { for (const o of objs) { o.traverse((n) => { if (n.isMesh) { n.castShadow = true; n.receiveShadow = true; } }); scene.add(o); held.push(o); } return objs[0]; },
    // the finish's depth of field keeps this sharp (an object or a point); with no depth of field it does nothing
    focus: (p) => { focusOn = p || null; return stage; },
    // the finish's glow this frame, 0 (none) to 2 (twice as strong); with no glow it does nothing
    glow: (k) => { glowK = Math.max(0, Math.min(2, Number.isFinite(+k) ? +k : 1)); return stage; },
    // where a 3D point (or object) is on the frame, in pixels: for 2D labels and marks over the 3D picture
    project: (p) => { if (p.isObject3D) p.getWorldPosition(v); else v.set(p.x, p.y, p.z); v.project(camera); return { x: (v.x + 1) / 2 * ENV.width, y: (1 - v.y) / 2 * ENV.height, behind: v.z > 1 }; },
    // a named shot: poses the camera for time t, from its usual place (or o.camera) round o.target (a point or an
    // object), or along o.path for 'follow-path', between o.start and o.end seconds
    shot: (name, t, o = {}) => {
      const start = Number.isFinite(o.start) ? o.start : 0;
      const end = Number.isFinite(o.end) ? o.end : ENV.duration;
      const k = shotK(t, start, end);
      const pose = shotPose(name, k, o.amount);
      const path = Array.isArray(o.path) && o.path.length ? o.path.map((p) => { const q = vec(p, HOME_T); return [q.x, q.y, q.z]; }) : null;
      const baseT = path ? new T3.Vector3(...path[0]) : vec(o.target, HOME_T);
      const target = path ? new T3.Vector3(...alongPath(path, shotEase(name, k))) : baseT.clone();
      const off = vec(o.camera, HOME_C).sub(baseT).applyAxisAngle(UP, pose.yaw).multiplyScalar(pose.dist);
      const right = new T3.Vector3(off.z, 0, -off.x);
      if (right.lengthSq() < 1e-9) right.set(1, 0, 0); else right.normalize();
      camera.position.copy(target).add(off).addScaledVector(right, pose.side);
      camera.position.y = Math.max((opts.groundY ?? 0) + 0.15, camera.position.y + pose.lift);
      camera.lookAt(target);
      shotTarget = target.clone();
      return { position: camera.position.clone(), target };
    },
    render: (ctx) => {
      camera.aspect = ENV.width / ENV.height;
      camera.updateProjectionMatrix();
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = 1;
      ctx.globalCompositeOperation = 'source-over';
      if (!FIN) renderer.render(scene, camera);
      else {
        post = post || finishPasses(renderer);
        let focusZ = 9;
        if (post.focus) {
          // how far ahead the subject is, along the camera's view
          camera.updateMatrixWorld();
          camera.getWorldDirection(dir);
          focusZ = Math.max(0.5, focusPoint().sub(camera.position).dot(dir));
          if (post.focus.backdropPx > 0.5) softenBackdrop(ctx, post.focus.backdropPx);
        }
        finishFrame(post, renderer, scene, camera, focusZ, glowK);
      }
      ctx.drawImage(renderer.domElement, 0, 0, ENV.width, ENV.height);
      ctx.restore();
    },
  };
  stage.parts = (build && build(T3, stage)) || {};
  return stage;
});
const marks = Object.freeze({ stroke: M.stroke, hatch: M.hatch, contour: M.contour, sketchEllipse: M.sketchEllipse, guideLine: M.guideLine, scribbleDot: M.scribbleDot, polyR: M.polyR, ellR: M.ellR, union: M.union, minus: M.minus, inter: M.inter, edgeDist: M.edgeDist, ellipsePts: M.ellipsePts, lengthOf: M.lengthOf, play });
// rigged characters (window.__psRig, rig.js, only on 3D pages that use env.character): built once, posed from t
const character = (name, opts) => memo('character:' + name, () => {
  if (!T3) throw new Error('characters need a 3D stage: call env.stage3d first, then env.character inside its build');
  if (!window.__psRig) throw new Error('the character system is not loaded on this page');
  window.__rigMat = material3d;
  return window.__psRig.build(T3, opts || {});
});
// the new styles' helpers (part 5d)
// Pixel art: paint(p, w, h) draws on a small canvas cols pixels wide (its height in proportion), cleared each frame,
// which is laid over the whole frame scaled up with no smoothing, so every pixel is a crisp square block.
const PIXELS = new Map();
const pixels = (ctx, cols, paint) => {
  const w = Math.max(16, Math.min(640, Math.round(+cols || 160)));
  const h = Math.max(9, Math.round(w * ENV.height / ENV.width));
  let c = PIXELS.get(w);
  if (!c) { c = document.createElement('canvas'); c.width = w; c.height = h; PIXELS.set(w, c); }
  const p = c.getContext('2d');
  p.setTransform(1, 0, 0, 1, 0, 0); p.clearRect(0, 0, w, h); p.imageSmoothingEnabled = false;
  paint(p, w, h);
  ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.imageSmoothingEnabled = false;
  ctx.drawImage(c, 0, 0, w, h, 0, 0, ENV.width, ENV.height);
  ctx.restore();
};
// stepped motion: t held for each step, fps steps a second (pixel art and stop motion move in a few drawings a second)
const steps = (t, fps = 8) => Math.floor(t * Math.max(1, fps) + 1e-6) / Math.max(1, fps);
// a soft pulse on the music's beat (Neon's flicker): 1 on a beat, falling to 0 over len seconds; 0 between beats and
// with no music. Keep what it moves small: a brightness of 0.85 + 0.15 * pulse, never a flash.
const beatPulse = (t, len = 0.2) => {
  let best = 0;
  for (const b of ENV.beats || []) { const d = t - b; if (d >= 0 && d < len) best = Math.max(best, 1 - d / len); }
  return best;
};
// a number counting up to its value (3D chart, the Count up shot): 0 at start, easing out, its last tick on the beat
// near start + dur when there is music; exactly the value after it
const countUp = (t, start, value, dur = 1.2, decimals = 0) => {
  const end = Math.max(start + 0.05, beatNear(start + dur));
  const k = ease.out(clamp((t - start) / (end - start)));
  const f = Math.pow(10, Math.max(0, Math.min(6, decimals | 0)));
  return k >= 1 ? value : Math.round(value * k * f) / f;
};
// Papercut: paint() draws one layer of cut paper at a depth from 0 (front) to 1 (back). It casts a soft shadow on what
// is behind it (longer the nearer it is), moves with pan * (1 - depth) (so back layers move less: parallax), and the
// back layers are a little soft.
const papercut = (ctx, depth, paint, opts) => {
  const o = opts || {}, k = ENV.height / 1080, z = clamp(+depth || 0), near = 1 - z;
  const pan = Array.isArray(o.pan) ? o.pan : [0, 0];
  ctx.save();
  ctx.translate((+pan[0] || 0) * near, (+pan[1] || 0) * near);
  ctx.shadowColor = 'rgba(20, 14, 8, ' + (0.32 * clamp(o.shadow == null ? 1 : +o.shadow, 0, 2)).toFixed(3) + ')';
  ctx.shadowBlur = (6 + 16 * near) * k;
  ctx.shadowOffsetX = (1 + 3 * near) * k;
  ctx.shadowOffsetY = (3 + 9 * near) * k;
  if (z > 0.3) ctx.filter = 'blur(' + ((z - 0.3) * 3 * k).toFixed(2) + 'px)';
  paint();
  ctx.restore();
};
// maths (part 6a). A formula from TeX (MathJax, window.__psMath, loaded for code that uses env.math): drawn on the
// canvas from its glyph outlines, so it is the same in every frame and can be written on symbol by symbol.
const MATH = new Map();
const math = (tex, opts) => {
  if (!window.__psMath) throw new Error('maths is not loaded on this page: use env.math in the code');
  const o = opts || {};
  const display = o.inline ? false : true;
  const key = (display ? 'D' : 'I') + String(tex);
  let s = MATH.get(key);
  if (!s) {
    s = window.__psMath.shapes(String(tex), display);
    if (s.error) throw new Error(s.error);
    MATH.set(key, s);
  }
  const size = Math.max(4, +o.size || Math.round(ENV.height * 0.07));
  const k = size / 1000, [bx, by, bw, bh] = s.box;
  const n = s.items.length;
  return {
    w: bw * k, h: bh * k, ascent: -by * k, descent: (bh + by) * k, parts: n,
    // x, y: where it goes; align 'left' | 'center' | 'right' (x), baseline 'middle' | 'top' | 'bottom' | 'baseline' (y);
    // progress 0..1 writes it on symbol by symbol, each one fading in; color for what TeX doesn't colour itself
    draw(ctx, x, y, d) {
      const q = d || {};
      const p = q.progress == null ? 1 : clamp(+q.progress);
      if (p <= 0) return;
      const align = q.align || 'left', base = q.baseline || 'middle';
      const x0 = x - (align === 'center' ? bw / 2 : align === 'right' ? bw : 0) * k - bx * k;
      const y0 = base === 'baseline' ? y : base === 'top' ? y - by * k : base === 'bottom' ? y - (by + bh) * k : y - (by + bh / 2) * k;
      const color = q.color || ENV.palette.ink;
      ctx.save();
      ctx.translate(x0, y0); ctx.scale(k, k);
      const a0 = ctx.globalAlpha;
      for (let i = 0; i < n; i++) {
        const a = clamp(p * n - i);
        if (a <= 0) break;
        const it = s.items[i];
        ctx.save();
        ctx.globalAlpha = a0 * a;
        ctx.transform(it.m[0], it.m[1], it.m[2], it.m[3], it.m[4], it.m[5]);
        ctx.fillStyle = ctx.strokeStyle = it.fill || color;
        if (it.path) { it.p2 = it.p2 || new Path2D(it.path); ctx.fill(it.p2); }
        else if (it.rect) ctx.fillRect(it.rect[0], it.rect[1], it.rect[2], it.rect[3]);
        else if (it.line) { ctx.lineWidth = it.line[4]; ctx.beginPath(); ctx.moveTo(it.line[0], it.line[1]); ctx.lineTo(it.line[2], it.line[3]); ctx.stroke(); }
        else if (it.text) { ctx.font = (it.style || '') + ' ' + (it.weight || '') + ' ' + it.size + 'px ' + it.font; ctx.fillText(it.text, 0, 0); }
        ctx.restore();
      }
      ctx.restore();
    },
  };
};
// a value that slides from one number to another (eased in and out), arriving on the beat near start + dur
const tracker = (t, start, from, to, dur = 1) => {
  const end = Math.max(start + 0.05, beatNear(start + dur));
  return from + (to - from) * ease.inOut(clamp((t - start) / (end - start)));
};
// a graph: x and y ranges mapped into a box of the frame ({ x, y, w, h } in pixels; the safe area by default), with axes,
// curves that draw themselves on, dots, lines and areas, all in the graph's own units
const niceStep = (span) => { const r = span / 6, p = Math.pow(10, Math.floor(Math.log10(r))), f = r / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p; };
const graph = (xr, yr, box, opts) => {
  const b = box || { x: ENV.width * 0.12, y: ENV.height * 0.26, w: ENV.width * 0.76, h: ENV.height * 0.54 };
  const o = opts || {}, u = ENV.height / 1080;
  const [x0, x1] = xr || [-5, 5], [y0, y1] = yr || [-5, 5];
  const X = (v) => b.x + ((v - x0) / (x1 - x0)) * b.w;
  const Y = (v) => b.y + b.h - ((v - y0) / (y1 - y0)) * b.h;
  const col = (c) => c || o.color || ENV.palette.ink;
  const g = {
    box: b, X, Y,
    axes(ctx, d) {
      const q = d || {}, p = q.progress == null ? 1 : clamp(+q.progress);
      if (p <= 0) return;
      const ax = y0 <= 0 && y1 >= 0 ? Y(0) : b.y + b.h, ay = x0 <= 0 && x1 >= 0 ? X(0) : b.x;
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = col(q.color); ctx.lineWidth = (q.width || 3) * u; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(b.x, ax); ctx.lineTo(b.x + b.w * p, ax); ctx.moveTo(ay, b.y + b.h); ctx.lineTo(ay, b.y + b.h - b.h * p); ctx.stroke();
      if (q.ticks !== false && p >= 1) {
        const sx = q.stepX || niceStep(x1 - x0), sy = q.stepY || niceStep(y1 - y0), tk = 8 * u;
        ctx.font = Math.round((q.fontSize || 26) * u) + 'px "' + ENV.fonts.body + '"';
        ctx.lineWidth = 2 * u;
        ctx.textAlign = 'center'; ctx.textBaseline = 'top';
        for (let v = Math.ceil(x0 / sx) * sx; v <= x1 + 1e-9; v += sx) {
          if (Math.abs(v) < 1e-9 && ay === X(0)) continue;
          ctx.beginPath(); ctx.moveTo(X(v), ax - tk); ctx.lineTo(X(v), ax + tk); ctx.stroke();
          if (q.labels !== false) ctx.fillText(String(+v.toFixed(6)), X(v), ax + tk * 1.5);
        }
        ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
        for (let v = Math.ceil(y0 / sy) * sy; v <= y1 + 1e-9; v += sy) {
          if (Math.abs(v) < 1e-9 && ax === Y(0)) continue;
          ctx.beginPath(); ctx.moveTo(ay - tk, Y(v)); ctx.lineTo(ay + tk, Y(v)); ctx.stroke();
          if (q.labels !== false) ctx.fillText(String(+v.toFixed(6)), ay - tk * 1.5, Y(v));
        }
      }
      ctx.restore();
    },
    // f(x) drawn from 'from' to 'to' (the x range by default); progress 0..1 draws it on from the left
    plot(ctx, f, d) {
      const q = d || {}, p = q.progress == null ? 1 : clamp(+q.progress);
      if (p <= 0) return;
      const a = q.from ?? x0, z = a + ((q.to ?? x1) - a) * p, n = Math.max(8, q.samples || 240);
      ctx.save();
      ctx.beginPath(); ctx.rect(b.x - 2, b.y - 2, b.w + 4, b.h + 4); ctx.clip();
      ctx.strokeStyle = col(q.color); ctx.lineWidth = (q.width || 5) * u; ctx.lineJoin = ctx.lineCap = 'round';
      ctx.beginPath();
      let pen = false;
      for (let i = 0; i <= n; i++) {
        const xv = a + ((z - a) * i) / n, yv = f(xv);
        if (!Number.isFinite(yv)) { pen = false; continue; }
        if (pen) ctx.lineTo(X(xv), Y(yv)); else { ctx.moveTo(X(xv), Y(yv)); pen = true; }
      }
      ctx.stroke();
      ctx.restore();
    },
    dot(ctx, xv, yv, d) { const q = d || {}; ctx.save(); ctx.fillStyle = col(q.color); ctx.beginPath(); ctx.arc(X(xv), Y(yv), (q.r || 10) * u, 0, Math.PI * 2); ctx.fill(); ctx.restore(); },
    line(ctx, ax, ay, bx, by, d) {
      const q = d || {}; ctx.save(); ctx.strokeStyle = col(q.color); ctx.lineWidth = (q.width || 3) * u; ctx.lineCap = 'round';
      if (q.dash) ctx.setLineDash([12 * u, 10 * u]);
      ctx.beginPath(); ctx.moveTo(X(ax), Y(ay)); ctx.lineTo(X(bx), Y(by)); ctx.stroke(); ctx.restore();
    },
    // the area between f and the x axis from a to b; progress fills it from a
    area(ctx, f, a, z, d) {
      const q = d || {}, p = q.progress == null ? 1 : clamp(+q.progress);
      if (p <= 0) return;
      const e = a + (z - a) * p, n = 160, base = Y(Math.min(Math.max(0, y0), y1));
      ctx.save(); ctx.fillStyle = col(q.color); ctx.globalAlpha *= q.alpha == null ? 0.3 : q.alpha;
      ctx.beginPath(); ctx.moveTo(X(a), base);
      for (let i = 0; i <= n; i++) { const xv = a + ((e - a) * i) / n, yv = f(xv); ctx.lineTo(X(xv), Y(Number.isFinite(yv) ? yv : 0)); }
      ctx.lineTo(X(e), base); ctx.closePath(); ctx.fill(); ctx.restore();
    },
  };
  return g;
};
// physics (part 6b; window.__psPhysics, matter.js and cannon-es, loaded for code that uses env.physics or env.physics3d).
// The whole simulation runs once, when a frame first asks for it (named, like memo), at a fixed step from 0 to seconds,
// and every frame reads the recorded poses for its t: the motion is the same in any frame order. 2D is in the frame's
// pixels (y down), 3D in metres on the stage (y up, the ground at 0).
const physicsWorld = (kind, name, build, opts) => memo('physics' + kind + ':' + name, () => {
  if (!window.__psPhysics) throw new Error('physics is not loaded on this page: use env.physics or env.physics3d in the code');
  const o = opts || {};
  const seconds = Number.isFinite(+o.seconds) && o.seconds !== null ? +o.seconds : ENV.duration;
  return kind === '3d'
    ? window.__psPhysics.world3d(build, { seconds, gravity: o.gravity })
    : window.__psPhysics.world2d(build, { W: ENV.width, H: ENV.height, seconds, gravity: o.gravity, palette: ENV.palette });
});
const physics = (name, build, opts) => physicsWorld('2d', name, build, opts);
const physics3d = (name, build, opts) => physicsWorld('3d', name, build, opts);
// Lottie motion graphics (window.__psLottie, lottie-mg.js): a scene built once, rendered onto the 2D canvas from t
const motionGraphics = (name, build) => memo('mg:' + name, () => {
  if (!window.__psLottie) throw new Error('motion graphics are not loaded on this page: use env.motionGraphics in the code');
  const scene = new window.__psLottie.Scene({ width: ENV.width, height: ENV.height, fps: ENV.fps, duration: ENV.duration, fonts: ENV.fonts });
  if (build) build(scene);
  const json = scene.toLottie();
  const p = window.__psLottie.player(json);
  return { lottie: json, scene, anim: p.anim, render: (ctx, t) => p.render(ctx, Math.max(0, t)) };
});
// Open Peeps characters (window.__psPeeps, peeps.js): a rigged 2D person built once (named), drawn from t
const peep = (name, opts) => memo('peep:' + name, () => {
  if (!window.__psPeeps) throw new Error('characters are not loaded on this page: use env.peep in the code');
  return window.__psPeeps.Peep({ W: ENV.width, H: ENV.height, duration: ENV.duration, words: ENV.words, palette: ENV.palette }, opts || {});
});
const peeps = Object.freeze({
  get faces() { return window.__psPeeps ? window.__psPeeps.names('face') : []; },
  get hair() { return window.__psPeeps ? window.__psPeeps.names('hair') : []; },
  get standing() { return window.__psPeeps ? window.__psPeeps.names('standing') : []; },
  get sitting() { return window.__psPeeps ? window.__psPeeps.names('sitting') : []; },
  get bust() { return window.__psPeeps ? window.__psPeeps.names('bust') : []; },
});
`

function page(code: string, env: DrawingEnv, fonts: string): string {
  const with3d = uses3d(code)
  const withLottie = usesLottie(code)
  const withPeeps = usesPeeps(code)
  const withMath = usesMath(code)
  const withPhysics = usesPhysics(code)
  // JSON in a script: "<" escaped so nothing in it can close the tag
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029')
  return `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; connect-src 'none'; media-src 'none'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'">
<style>${fonts}
html,body{margin:0;padding:0;overflow:hidden;background:${env.transparent ? 'transparent' : /^#[0-9a-f]{3,8}$/i.test(env.palette.canvas) ? env.palette.canvas : '#000'}}canvas{display:block}</style></head>
<body><canvas id="c" width="${env.width}" height="${env.height}"></canvas>
<script>${rough()}</script>
<script>${anidoodle()}</script>
${with3d ? `<script>${three()}</script><script>${rigJs()}</script>` : ''}
${withLottie ? lottieJs() : ''}
${withPeeps ? peepsJs() : ''}
${withMath ? `<script>${mathJs()}</script><script>window.__psMath = __psMath;</script>` : ''}
${withPhysics ? `<script>${physicsJs()}</script><script>window.__psPhysics = __psPhysics;</script>` : ''}
<script>
(() => {
  const ENV = ${json(env)};
  ${SHOT_JS}
  ${ENV_HELPERS}
  // no WebGL for a drawing that doesn't use 3D (the browser flag alone doesn't hold in every Chrome build)
  if (!window.THREE) {
    for (const C of [window.HTMLCanvasElement, window.OffscreenCanvas]) {
      if (!C) continue;
      const get = C.prototype.getContext;
      Object.defineProperty(C.prototype, 'getContext', { configurable: false, writable: false, value: function (kind, ...rest) { return /webgl|webgpu|bitmaprenderer/i.test(String(kind)) ? null : get.call(this, kind, ...rest); } });
    }
    try { Object.defineProperty(navigator, 'gpu', { value: undefined }); } catch (e) {}
  }
  for (const k of ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'RTCPeerConnection', 'webkitRTCPeerConnection', 'Worker', 'SharedWorker', 'open', 'importScripts']) {
    try { Object.defineProperty(window, k, { value: undefined, configurable: false, writable: false }); } catch (e) {}
  }
  try { Object.defineProperty(navigator, 'sendBeacon', { value: undefined }); } catch (e) {}
  let now = 0;
  Date.now = () => now * 1000;
  performance.now = () => now * 1000;
  window.requestAnimationFrame = () => 0;
  window.setTimeout = window.setInterval = () => 0;
  const canvas = document.getElementById('c');
  const g = canvas.getContext('2d');
  const { images: _images, ...plain } = ENV;
  const env = Object.freeze({
    ...plain, beats: ENV.beats || [], W: ENV.width, H: ENV.height, rough: rough.canvas(canvas), clamp, lerp, ease, progress, wordAt, beatNear, rand, memo, doodle, shapes, marks, camera2d, glow: glow2d,
    pixels, steps, beatPulse, countUp, papercut, math, graph, tracker, physics, physics3d,
    image: (name) => IMAGES[name], surface, lib: AD, doodleEnv: DENV,
    THREE: T3, stage3d, material3d, character, motionGraphics, peep, peeps,
  });
  let draw;
  try {
    draw = new Function('env', ${json(code)} + '\\n;return typeof draw === "function" ? draw : undefined;')(env);
    if (!draw) window.__compileError = 'The code does not define function draw(ctx, t, env).';
  } catch (e) {
    window.__compileError = String((e && e.message) || e);
  }
  // the pictures are decoded before the first frame (data: URLs only: the page loads nothing else)
  const pictures = Object.entries(ENV.images || {}).map(([name, src]) => new Promise((resolve) => {
    const img = new Image();
    img.onload = () => { IMAGES[name] = img; resolve(true); };
    img.onerror = () => resolve(false);
    img.src = String(src).startsWith('data:image/') ? src : '';
  }));
  window.__ready = Promise.all([...pictures, ...[ENV.fonts.headline, ENV.fonts.body].map((f) => Promise.all([400, 700, 900].map((w) => document.fonts.load(w + ' 40px "' + f + '"').catch(() => null))))]).then(() => true);
  // a transparent drawing's frames are looked at on grey (the video behind it), and its still is a small copy
  const look = ENV.transparent ? document.createElement('canvas') : null;
  if (look) { look.width = ENV.width; look.height = ENV.height; }
  const small = document.createElement('canvas');
  const shrink = Math.min(1, ${STILL_MAX_W} / ENV.width);
  small.width = Math.max(2, Math.round(ENV.width * shrink)); small.height = Math.max(2, Math.round(ENV.height * shrink));
  window.__frame = (t, out) => {
    if (window.__compileError) return 'error:' + window.__compileError;
    now = t;
    // the same random numbers every frame (the code asks env.rand for anything that should change)
    const r = rand(20261102);
    Math.random = r;
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.globalAlpha = 1;
    g.globalCompositeOperation = 'source-over';
    g.filter = 'none';
    if (ENV.transparent) g.clearRect(0, 0, ENV.width, ENV.height);
    else { g.fillStyle = ENV.palette.canvas; g.fillRect(0, 0, ENV.width, ENV.height); }
    g.save();
    try {
      draw(g, t, env);
    } catch (e) {
      g.restore();
      return 'error:' + String((e && e.message) || e);
    }
    g.restore();
    if (out === 'png') return canvas.toDataURL('image/png');
    if (out === 'still') {
      const s = small.getContext('2d');
      s.clearRect(0, 0, small.width, small.height);
      s.drawImage(canvas, 0, 0, small.width, small.height);
      return small.toDataURL('image/webp', 0.9);
    }
    if (out === 'jpeg' && look) {
      const l = look.getContext('2d');
      l.fillStyle = '${BEHIND}';
      l.fillRect(0, 0, look.width, look.height);
      l.drawImage(canvas, 0, 0);
      return look.toDataURL('image/jpeg', 0.92);
    }
    return out === 'jpeg' ? canvas.toDataURL('image/jpeg', 0.92) : 'ok';
  };
})();
</script></body></html>`
}

type Browser = import('puppeteer-core').Browser
type Page = import('puppeteer-core').Page

async function open(code: string, env: DrawingEnv, work: string): Promise<{ browser: Browser; page: Page }> {
  const executablePath = ctx().config.chromePath
  if (!executablePath || !fs.existsSync(executablePath)) throw new HttpError(503, 'server', 'AI-drawn animation needs the export’s browser, which isn’t on this server yet.')
  const puppeteer = (await import('puppeteer-core')).default
  const browser = await puppeteer.launch({
    executablePath,
    headless: true,
    protocolTimeout: frameTimeout(code) + 4_000,
    args: [
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      '--disable-dev-shm-usage',
      // every request goes to a proxy that isn't there: nothing leaves the machine, loopback included
      '--proxy-server=http://127.0.0.1:9',
      '--proxy-bypass-list=<-loopback>',
      '--force-webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--webrtc-ip-handling-policy=disable_non_proxied_udp',
      '--disable-background-networking',
      '--disable-extensions',
      '--disable-sync',
      '--no-first-run',
      '--mute-audio',
      '--hide-scrollbars',
      '--font-render-hinting=none',
      `--window-size=${env.width},${env.height}`,
      // 3D drawings: WebGL on the software renderer (no GPU needed, the same frames on every machine); none for the rest
      ...(uses3d(code) ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--disable-3d-apis', '--disable-webgl', '--disable-webgl2']),
    ],
  })
  try {
    const p = await browser.newPage()
    await p.setRequestInterception(true)
    p.on('request', (r) => {
      if (r.url().startsWith('data:') || r.url() === 'about:blank') void r.continue()
      else void r.abort('blockedbyclient')
    })
    await p.setViewport({ width: env.width, height: env.height, deviceScaleFactor: 1 })
    await p.setContent(page(code, env, fontCss(env, work)), { waitUntil: 'load', timeout: 30_000 })
    await p.evaluate('window.__ready')
    return { browser, page: p }
  } catch (err) {
    await close(browser)
    throw err
  }
}

async function close(browser: Browser) {
  const proc = browser.process()
  await Promise.race([browser.close().catch(() => undefined), new Promise((r) => setTimeout(r, 3_000))])
  if (proc && proc.exitCode === null) proc.kill('SIGKILL')
}

async function frame(p: Page, t: number, as: FrameOut, limitMs = FRAME_TIMEOUT_MS): Promise<Buffer | null> {
  let out: string
  try {
    out = (await p.evaluate((tt: number, j: FrameOut) => (window as unknown as { __frame: (t: number, j: FrameOut) => string }).__frame(tt, j), t, as)) as string
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err)
    throw new DrawingError(/timed out/i.test(msg) ? `A frame took longer than ${limitMs / 1000} s to draw (an endless loop?)` : msg.slice(0, 300), t)
  }
  if (out.startsWith('error:')) throw new DrawingError(out.slice(6).slice(0, 400), t)
  return as ? Buffer.from(out.slice(out.indexOf(',') + 1), 'base64') : null
}

/**
 * Draw a few frames to see that the code runs and what it shows: JPEGs at `times` (seconds). Throws DrawingError
 * with what went wrong.
 */
export async function testDrawing(
  code: string,
  env: DrawingEnv,
  times: number[],
  signal?: AbortSignal,
  /** `limitMs` / `renderLimitMs`: the try-out's and the render's time limits, when not the usual ones (tests). */
  opts: { onProgress?: (f: number) => void; limitMs?: number; renderLimitMs?: number } = {},
): Promise<Buffer[]> {
  const work = tmpDir('drawing')
  const { browser, page: p } = await open(code, env, work)
  const onAbort = () => void close(browser)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    // every frame runs (an error anywhere shows up), and the asked-for ones are kept
    // (a 3D drawing at a lower rate: each of its frames costs a quarter of a second in software)
    const step = 1 / Math.min(env.fps, uses3d(code) ? 4 : 10)
    const last = Math.max(0, Math.ceil(env.duration / step) - 1)
    const at = (t: number) => Math.min(last, Math.max(0, Math.round(t / step)))
    const want = new Set(times.map(at))
    const shots = new Map<number, Buffer>()
    const limit = opts.limitMs ?? (uses3d(code) ? TEST_TIMEOUT_3D_MS : TEST_TIMEOUT_MS)
    const began = Date.now()
    // the first frame builds the scene (and compiles a 3D one's shaders): the frames after it show the pace
    let first = 0
    for (let i = 0; i <= last; i++) {
      if (signal?.aborted) throw new CancelledError()
      const shot = await frame(p, i * step, want.has(i) && 'jpeg', frameTimeout(code))
      if (shot) shots.set(i, shot)
      const spent = Date.now() - began
      if (i === 0) first = spent
      opts.onProgress?.((i + 1) / (last + 1))
      if (spent > limit && i < last) throw new DrawingError(`Too slow to draw: ${i + 1} of its ${last + 1} test frames took ${Math.round(spent / 1000)} s. ${LIGHTER}`, i * step)
    }
    // a drawing whose full render (every frame at env.fps) could not finish in time is told now, while it can still
    // be made lighter, not after its looks, when the render gives up
    if (last > 0) {
      const per = (Date.now() - began - first) / last
      const frames = Math.max(1, Math.ceil(env.duration * env.fps))
      const whole = first + per * frames
      const renderLimit = opts.renderLimitMs ?? renderTimeout(code)
      if (whole > renderLimit * 0.8) {
        throw new DrawingError(
          `Too slow to render: a frame takes about ${(per / 1000).toFixed(1)} s to draw, so this scene's ${frames} frames would take about ${Math.max(1, Math.round(whole / 60_000))} minutes (the limit is ${Math.round(renderLimit / 60_000)}). ${LIGHTER}`,
        )
      }
    }
    // one per time asked for, in that order
    return times.map((t) => shots.get(at(t))!)
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await close(browser)
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/**
 * One frame of a transparent drawing as a small WebP that keeps its transparency (the still of a picture over footage,
 * part 2c), at `t` seconds. Throws DrawingError when the frame fails.
 */
export async function stillOfDrawing(code: string, env: DrawingEnv, t: number, signal?: AbortSignal): Promise<Buffer> {
  const work = tmpDir('drawing')
  const { browser, page: p } = await open(code, env, work)
  const onAbort = () => void close(browser)
  signal?.addEventListener('abort', onAbort, { once: true })
  try {
    if (signal?.aborted) throw new CancelledError()
    return (await frame(p, Math.max(0, Math.min(t, env.duration)), 'still', frameTimeout(code)))!
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await close(browser)
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** VP9 with alpha in WebM: what a transparent drawing is rendered to (the editor plays it, the export reads its alpha). */
const ALPHA_VIDEO = ['-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p', '-b:v', '0', '-crf', '28', '-deadline', 'good', '-cpu-used', '4', '-row-mt', '1', '-auto-alt-ref', '0']

/**
 * Render the whole drawing at env.fps: an H.264 mp4 (opaque, the canvas colour behind it), or for a transparent
 * drawing (env.transparent) a VP9 WebM with alpha (`outFile` should end in .webm).
 */
export async function renderDrawing(code: string, env: DrawingEnv, outFile: string, opts: { signal?: AbortSignal; onProgress?: (f: number) => void } = {}): Promise<void> {
  const work = tmpDir('drawing')
  const { browser, page: p } = await open(code, env, work)
  const limit = renderTimeout(code)
  let tooLong = false
  const timer = setTimeout(() => {
    tooLong = true
    void close(browser)
  }, limit)
  const onAbort = () => void close(browser)
  opts.signal?.addEventListener('abort', onAbort, { once: true })
  // how far it is, said every 15 frames and at least every few seconds (slow frames are not a stalled job)
  let said = 0
  const frames = Math.max(1, Math.ceil(env.duration * env.fps))
  // frames go straight to ffmpeg as a stream of JPEGs (PNGs, keeping their transparency, for a transparent drawing)
  const clear = !!env.transparent
  const enc = spawn(
    ctx().config.ffmpegPath,
    ['-hide_banner', '-nostdin', '-y', '-f', 'image2pipe', '-framerate', String(env.fps), '-c:v', clear ? 'png' : 'mjpeg', '-i', '-', ...(clear ? ALPHA_VIDEO : ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-movflags', '+faststart']), '-an', outFile],
    { stdio: ['pipe', 'ignore', 'pipe'] },
  )
  let stderr = ''
  enc.stderr.on('data', (d: Buffer) => (stderr = (stderr + d.toString()).slice(-2000)))
  const done = new Promise<number>((resolve) => enc.on('close', (c) => resolve(c ?? 1)))
  try {
    for (let i = 0; i < frames; i++) {
      if (opts.signal?.aborted) throw new CancelledError()
      const jpg = (await frame(p, i / env.fps, clear ? 'png' : 'jpeg', frameTimeout(code)))!
      if (!enc.stdin.write(jpg)) await new Promise((r) => enc.stdin.once('drain', r))
      if (i % 15 === 0 || Date.now() - said > 5_000) {
        said = Date.now()
        opts.onProgress?.(i / frames)
      }
    }
    enc.stdin.end()
    const code_ = await done
    if (code_ !== 0) {
      log.warn('drawing encode failed', { stderr })
      throw new HttpError(502, 'server', 'The drawing could not be made into a video.')
    }
  } catch (err) {
    enc.kill('SIGKILL')
    // the half-written file goes, if it can: on Windows the encoder may still hold it for a moment, and failing to
    // delete it must not replace the reason the render failed
    try {
      fs.rmSync(outFile, { force: true })
    } catch {
      fs.rm(outFile, { force: true, maxRetries: 5, retryDelay: 200 }, () => undefined)
    }
    if (opts.signal?.aborted) throw new CancelledError()
    // the browser was closed under it: say that, not the protocol error the closing caused
    if (tooLong) throw new HttpError(504, 'server', `the animation took longer than ${Math.round(limit / 60_000)} minutes to render`)
    throw err
  } finally {
    clearTimeout(timer)
    opts.signal?.removeEventListener('abort', onAbort)
    await close(browser)
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}
