// Ready to post, part 8b: the three thumbnail designs, drawn by fixed code (not an AI) in the export's sandboxed
// browser (media/drawing.ts, which loads the brand's fonts), as the branded cover is (render/cover.ts).
//
// One drawing paints all three designs, each four times (core/thumbnails.ts THUMB_LAYERS): the thumbnail, then its words
// alone, the person alone and everything laid over the picture, white on black. Frame i is design ⌊i/4⌋, layer i mod 4.
// The layers are shrunk to the width a thumbnail has in a list and checked there (checkThumbnail).
import {
  type ThumbCheck,
  type ThumbDesign,
  type ThumbShape,
  THUMB_LAYERS,
  THUMB_LIST_WIDTH,
  THUMB_MAX_BYTES,
  THUMB_SIZES,
  checkThumbnail,
  inkOn,
} from '@producer/core'
import type { DrawingEnv } from '../media/drawing'

/** Where the person is in the cut-out picture (fractions of it), and their head. */
export interface PersonBox {
  x: number
  y: number
  w: number
  h: number
  head: { x: number; y: number } | null
}

export interface ThumbCodeOptions {
  designs: ThumbDesign[]
  words: string
  /** The brand's main colour (the cut-out's background) and its accent (the headline's). */
  base: string
  accent: string
  person: PersonBox | null
  /** The brand's name, stamped while it has no logo ('' for neither). */
  name: string
}

/** The code that paints the designs. Images: 'frame', 'cutout' (with a person), 'logo' and 'bg' (an AI picture), when there. */
export function thumbCode(o: ThumbCodeOptions): string {
  const O = { ...o, baseInk: inkOn(o.base), accentInk: inkOn(o.accent) }
  return `const O = ${JSON.stringify(O)};
const LAYERS = ${JSON.stringify(THUMB_LAYERS)};
function cover(img, W, H) {
  const k = Math.max(W / img.width, H / img.height);
  return { k, x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, w: img.width * k, h: img.height * k };
}
// white where the picture is opaque: a silhouette, for the person layer and the outline
function silhouette(env, img, x, y, w, h, colour) {
  const s = env.surface(env.W, env.H);
  s.ctx.drawImage(img, x, y, w, h);
  s.ctx.globalCompositeOperation = 'source-in';
  s.ctx.fillStyle = colour;
  s.ctx.fillRect(0, 0, env.W, env.H);
  return s.canvas;
}
// the words, as big as fit in the box in at most three lines
function fit(ctx, env, text, box, upper) {
  const words = (upper ? text.toUpperCase() : text).split(' ').filter(Boolean);
  const S = Math.min(env.W, env.H);
  let size = Math.round(Math.min(box.h, S * 0.34)), lines = [];
  for (; size > S * 0.035; size = Math.round(size * 0.93)) {
    ctx.font = '900 ' + size + 'px "' + env.fonts.headline + '", sans-serif';
    lines = [];
    let line = '';
    for (const w of words) {
      const next = line ? line + ' ' + w : w;
      if (ctx.measureText(next).width > box.w && line) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    if (lines.length <= 3 && lines.every((l) => ctx.measureText(l).width <= box.w) && lines.length * size * 1.06 <= box.h) break;
  }
  return { size, lines };
}
function words(ctx, env, box, o) {
  const f = fit(ctx, env, O.words, box, o.upper);
  ctx.font = '900 ' + f.size + 'px "' + env.fonts.headline + '", sans-serif';
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = o.centre ? 'center' : 'left';
  const lh = f.size * 1.06, block = f.lines.length * lh;
  const top = box.y + (o.valign === 'bottom' ? box.h - block : o.valign === 'top' ? 0 : (box.h - block) / 2);
  const x = o.centre ? box.x + box.w / 2 : box.x;
  f.lines.forEach((l, i) => {
    const y = top + (i + 0.82) * lh;
    if (o.layer === 'full' && o.stroke) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,0.9)';
      ctx.lineWidth = f.size * 0.14;
      ctx.strokeText(l, x, y);
    }
    if (o.layer === 'marks' && o.stroke) {
      ctx.lineJoin = 'round';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = f.size * 0.14;
      ctx.strokeText(l, x, y);
    }
    ctx.fillStyle = o.layer === 'full' ? o.ink : '#ffffff';
    ctx.fillText(l, x, y);
  });
  return { top, bottom: top + block, size: f.size };
}
function logo(ctx, env, at, layer) {
  const S = Math.min(env.W, env.H), m = S * 0.05;
  const img = env.image('logo');
  if (img) {
    const k = Math.min((S * 0.13) / img.height, (env.W * 0.2) / img.width);
    const w = img.width * k, h = img.height * k;
    const x = at.right ? env.W - m - w : m, y = at.bottom ? env.H - m - h : at.y != null ? at.y : m;
    if (layer === 'marks') { ctx.fillStyle = '#ffffff'; ctx.fillRect(x, y, w, h); } else if (layer === 'full') ctx.drawImage(img, x, y, w, h);
    return h;
  }
  if (!O.name) return 0;
  const fs = Math.round(S * 0.042);
  ctx.font = '700 ' + fs + 'px "' + env.fonts.headline + '", sans-serif';
  const w = ctx.measureText(O.name).width + fs * 1.2, h = fs * 1.7;
  const x = at.right ? env.W - m - w : m, y = at.bottom ? env.H - m - h : at.y != null ? at.y : m;
  if (layer !== 'full' && layer !== 'marks') return h;
  ctx.fillStyle = layer === 'marks' ? '#ffffff' : 'rgba(0,0,0,0.5)';
  ctx.fillRect(x, y, w, h);
  if (layer === 'full') {
    ctx.fillStyle = '#ffffff';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillText(O.name, x + fs * 0.6, y + h / 2);
  }
  return h;
}
// the cut-out person, scaled so they are 'tall' high, their middle at cx (moved right, up to 'most', until they start
// at 'clear', the words' right edge), standing on the bottom edge
function person(ctx, env, tall, cx, layer, outline, clear, most) {
  const img = env.image('cutout');
  if (!img || !O.person) return null;
  const P = O.person;
  const k = tall / (P.h * img.height);
  const w = img.width * k, h = img.height * k;
  if (clear != null) cx = Math.min(Math.max(cx, clear + (P.w * w) / 2), most);
  const x = cx - (P.x + P.w / 2) * w;
  const y = env.H - (P.y + P.h) * h + (P.y + P.h < 0.97 ? -env.H * 0.02 : 0);
  if (layer === 'person') ctx.drawImage(silhouette(env, img, x, y, w, h, '#ffffff'), 0, 0);
  else if (layer === 'full') {
    if (outline) {
      const r = Math.min(env.W, env.H) * 0.012;
      const s = silhouette(env, img, x, y, w, h, '#ffffff');
      for (let a = 0; a < 16; a++) ctx.drawImage(s, Math.cos((a / 16) * Math.PI * 2) * r, Math.sin((a / 16) * Math.PI * 2) * r);
    }
    ctx.drawImage(img, x, y, w, h);
  }
  return { x, y, w, h, headX: P.head ? x + P.head.x * w : cx };
}
function background(ctx, env, colour, layer) {
  const W = env.W, H = env.H;
  if (layer !== 'full') return;
  const bg = env.image('bg');
  if (bg) {
    const c = cover(bg, W, H);
    ctx.drawImage(bg, c.x, c.y, c.w, c.h);
    ctx.fillStyle = 'rgba(0,0,0,0.35)';
    ctx.fillRect(0, 0, W, H);
    return;
  }
  ctx.fillStyle = colour;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.5, H * 0.45, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.75);
  g.addColorStop(0, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
}
const DRAW = {
  cutout(ctx, env, layer) {
    const W = env.W, H = env.H, P = H > W, m = Math.min(W, H) * 0.06;
    background(ctx, env, O.base, layer);
    const ink = env.image('bg') ? '#ffffff' : O.baseInk, stroke = !!env.image('bg');
    if (P) {
      person(ctx, env, H * 0.55, W * 0.5, layer, true);
      const lh = logo(ctx, env, { y: H * 0.135 }, layer);
      if (layer !== 'person') words(ctx, env, { x: m, y: H * 0.14 + lh + m * 0.3, w: W - 2 * m, h: H * 0.42 - (H * 0.14 + lh + m * 0.3) }, { layer, ink, stroke, centre: true, upper: true });
    } else {
      person(ctx, env, H * 0.98, W * 0.72, layer, true, m + W * 0.52, W * 0.82);
      logo(ctx, env, { bottom: true }, layer);
      if (layer !== 'person') words(ctx, env, { x: m, y: m, w: W * 0.5, h: H * 0.74 }, { layer, ink, stroke, upper: true });
    }
  },
  brand(ctx, env, layer) {
    const W = env.W, H = env.H, P = H > W, m = Math.min(W, H) * 0.06;
    const frame = env.image('frame'), cut = env.image('cutout');
    const c = frame ? cover(frame, W, H) : null;
    if (layer === 'full' && frame) ctx.drawImage(frame, c.x, c.y, c.w, c.h);
    if (layer === 'person' && cut && O.person) ctx.drawImage(silhouette(env, cut, c.x, c.y, c.w, c.h, '#ffffff'), 0, 0);
    const headX = c && O.person && O.person.head ? (c.x + O.person.head.x * c.w) / W : 0.5;
    if (P) {
      if (layer === 'full') {
        const g = ctx.createLinearGradient(0, H * 0.4, 0, H);
        g.addColorStop(0, 'rgba(0,0,0,0)');
        g.addColorStop(1, 'rgba(0,0,0,0.85)');
        ctx.fillStyle = g;
        ctx.fillRect(0, H * 0.4, W, H * 0.6);
      }
      logo(ctx, env, { y: H * 0.135 }, layer);
      if (layer !== 'person') words(ctx, env, { x: m, y: H * 0.56, w: W - 2 * m, h: H * 0.26 }, { layer, ink: '#ffffff', stroke: true, upper: false });
      return;
    }
    const left = headX >= 0.5;
    if (layer === 'full') {
      const g = left ? ctx.createLinearGradient(0, 0, W * 0.7, 0) : ctx.createLinearGradient(W, 0, W * 0.3, 0);
      g.addColorStop(0, 'rgba(0,0,0,0.82)');
      g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, H);
    }
    const box = left ? { x: m, y: H * 0.46, w: W * 0.52, h: H * 0.48 } : { x: W * 0.44, y: m, w: W * 0.5, h: H * 0.5 };
    if (left) logo(ctx, env, {}, layer); else logo(ctx, env, { bottom: true }, layer);
    if (layer === 'person') return;
    const r = words(ctx, env, box, { layer, ink: '#ffffff', stroke: true, upper: false, valign: left ? 'bottom' : 'top' });
    // the accent bar over the words
    if (layer !== 'words') {
      ctx.fillStyle = layer === 'full' ? O.accent : '#ffffff';
      ctx.fillRect(box.x, r.top - r.size * 0.32, Math.min(W, H) * 0.14, Math.min(W, H) * 0.018);
    }
  },
  headline(ctx, env, layer) {
    const W = env.W, H = env.H, P = H > W, m = Math.min(W, H) * 0.06;
    background(ctx, env, O.accent, layer);
    const ink = env.image('bg') ? '#ffffff' : O.accentInk, stroke = !!env.image('bg');
    const someone = !!(env.image('cutout') && O.person);
    if (P) {
      if (someone) person(ctx, env, H * 0.36, W * 0.5, layer, true);
      const lh = logo(ctx, env, { y: H * 0.135 }, layer);
      if (layer !== 'person') words(ctx, env, { x: m, y: H * 0.14 + lh + m * 0.4, w: W - 2 * m, h: H * 0.6 - (H * 0.14 + lh + m * 0.4) }, { layer, ink, stroke, centre: true, upper: true });
    } else {
      if (someone) person(ctx, env, H * 0.6, W * 0.87, layer, true, m + W * 0.64, W * 0.97);
      const lh = logo(ctx, env, {}, layer);
      if (layer !== 'person') words(ctx, env, { x: m, y: m + lh + m * 0.4, w: someone ? W * 0.62 : W - 2 * m, h: H - 2 * m - lh - m * 0.4 }, { layer, ink, stroke, upper: true });
    }
  },
};
function draw(ctx, t, env) {
  const i = Math.round(t * 10);
  const design = O.designs[Math.floor(i / LAYERS.length)] || O.designs[0];
  const layer = LAYERS[i % LAYERS.length];
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, env.W, env.H);
  DRAW[design](ctx, env, layer);
  ctx.restore();
}`
}

/** Test hook: what paints the frames (the real one is the sandboxed browser). */
export const THUMBS = {
  async paint(code: string, env: DrawingEnv, times: number[], signal?: AbortSignal): Promise<Buffer[]> {
    const { testDrawing } = await import('../media/drawing')
    return testDrawing(code, env, times, signal)
  },
}

export interface DrawnThumb {
  design: ThumbDesign
  /** The thumbnail as a JPG, under YouTube's 2 MB. */
  jpg: Buffer
  check: ThumbCheck
}

const dataUrl = (buf: Buffer, mime: string) => `data:${mime};base64,${buf.toString('base64')}`

/**
 * Draw the designs and check each at list size. `images` are files' bytes: frame (JPEG), cutout (PNG with
 * transparency), logo and bg (any picture sharp reads), each optional but the frame.
 */
export async function drawThumbnails(o: {
  shape: ThumbShape
  code: ThumbCodeOptions
  images: { frame: Buffer; cutout?: Buffer; logo?: Buffer; bg?: Buffer }
  fonts: { headline: string; body: string }
  signal?: AbortSignal
}): Promise<DrawnThumb[]> {
  const sharp = (await import('sharp')).default
  const { width, height } = THUMB_SIZES[o.shape]
  const images: Record<string, string> = {
    frame: dataUrl(await sharp(o.images.frame).resize(width, height, { fit: 'cover' }).jpeg({ quality: 92 }).toBuffer(), 'image/jpeg'),
  }
  if (o.images.cutout) images.cutout = dataUrl(o.images.cutout, 'image/png')
  for (const k of ['logo', 'bg'] as const) {
    const b = o.images[k]
    if (!b) continue
    try {
      images[k] = dataUrl(await sharp(b).resize({ width: k === 'bg' ? width : 600, height: k === 'bg' ? height : 600, fit: k === 'bg' ? 'cover' : 'inside', withoutEnlargement: k === 'logo' }).png().toBuffer(), 'image/png')
    } catch {
      // a picture sharp can't read is left out (the logo: the name is stamped instead, if there is one)
    }
  }
  const designs = o.code.designs
  const n = designs.length * THUMB_LAYERS.length
  const env: DrawingEnv = {
    width,
    height,
    duration: n / 10,
    fps: 10,
    words: [],
    palette: { canvas: '#000000', accent: o.code.accent, ink: '#ffffff' },
    fonts: o.fonts,
    images,
  }
  const shots = await THUMBS.paint(thumbCode({ ...o.code, name: images.logo ? '' : o.code.name }), env, Array.from({ length: n }, (_, i) => i / 10), o.signal)
  const lw = THUMB_LIST_WIDTH[o.shape]
  const lh = Math.round((lw * height) / width)
  const small = async (png: Buffer, grey: boolean) => {
    const s = sharp(png).resize(lw, lh, { fit: 'fill' }).removeAlpha()
    return new Uint8Array(grey ? await s.greyscale().raw().toBuffer() : await s.raw().toBuffer())
  }
  const out: DrawnThumb[] = []
  for (const [d, design] of designs.entries()) {
    const [full, words, person, marks] = shots.slice(d * THUMB_LAYERS.length, (d + 1) * THUMB_LAYERS.length)
    const check = checkThumbnail({ w: lw, h: lh, full: await small(full, false), words: await small(words, true), person: await small(person, true), marks: await small(marks, true) }, o.shape)
    let jpg = Buffer.alloc(0)
    for (const q of [90, 82, 72, 60]) {
      jpg = await sharp(full).jpeg({ quality: q, mozjpeg: true }).toBuffer()
      if (jpg.length < THUMB_MAX_BYTES) break
    }
    out.push({ design, jpg, check })
  }
  return out
}

/** Where the person is in a cut-out (its transparency), as fractions, with their head; null with too little person. */
/**
 * The cut-out with only the person's own parts kept: the model leaves the odd speck of "person" in the background, which
 * the white outline would turn into a bubble beside them. Parts under a tenth of the largest, and the near-clear haze
 * around them, are made see-through.
 */
export async function cleanCutout(cutout: Buffer): Promise<Buffer> {
  const sharp = (await import('sharp')).default
  const { data, info } = await sharp(cutout).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  const label = new Int32Array(w * h)
  const sizes: number[] = [0]
  const stack = new Int32Array(w * h)
  for (let i = 0; i < w * h; i++) {
    if (label[i] || data[i * 4 + 3] < 32) continue
    const id = sizes.length
    let top = 0
    let size = 0
    stack[top++] = i
    label[i] = id
    while (top) {
      const p = stack[--top]
      size++
      const x = p % w
      const near = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, p - w, p + w]
      for (const q of near)
        if (q >= 0 && q < w * h && !label[q] && data[q * 4 + 3] >= 32) {
          label[q] = id
          stack[top++] = q
        }
    }
    sizes.push(size)
  }
  const largest = sizes.reduce((m, v) => Math.max(m, v), 0)
  if (!largest) return cutout
  // the specks, and every near-clear pixel (the outline, drawn sixteen times over, would add those up into a ring)
  let changed = false
  for (let i = 0; i < w * h; i++)
    if (data[i * 4 + 3] && (!label[i] || sizes[label[i]] < largest / 10)) {
      data[i * 4 + 3] = 0
      changed = true
    }
  if (!changed) return cutout
  return sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().toBuffer()
}

export async function personBox(cutout: Buffer): Promise<PersonBox | null> {
  const sharp = (await import('sharp')).default
  const { headFromMask } = await import('@producer/core')
  const { data, info } = await sharp(cutout).extractChannel(3).raw().toBuffer({ resolveWithObject: true })
  const w = info.width
  const h = info.height
  let x0 = w
  let y0 = h
  let x1 = -1
  let y1 = -1
  let total = 0
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++)
      if (data[y * w + x] >= 128) {
        total++
        if (x < x0) x0 = x
        if (x > x1) x1 = x
        if (y < y0) y0 = y
        if (y > y1) y1 = y
      }
  if (total < w * h * 0.02) return null
  const r = (v: number) => Math.round(v * 10000) / 10000
  return { x: r(x0 / w), y: r(y0 / h), w: r((x1 - x0 + 1) / w), h: r((y1 - y0 + 1) / h), head: headFromMask(data, w, h, 255) }
}
