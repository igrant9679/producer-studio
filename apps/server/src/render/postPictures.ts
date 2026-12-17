// Pictures to post (roadmap step 24): quote cards and carousel slides, drawn by fixed code (not an AI) in the export's
// sandboxed browser (media/drawing.ts, which loads the brand's fonts), as the thumbnails are (render/thumbnail.ts).
//
// One drawing per size paints every slide twice: the picture, then its words alone, white on black. Frame i is slide
// ⌊i/2⌋, layer i mod 2. Both are shrunk to the width a post has in a phone's feed and checked there (checkPicture).
import { FEED_WIDTH, PICTURE_SIZES, type PictureCheck, type PictureSize, type PictureSpec, checkPicture, cleanHeading, cleanQuote, hexRgb, inkOn, lumContrast, luminance } from '@producer/core'
import type { DrawingEnv } from '../media/drawing'

/** One picture: a quote card, or a carousel's cover, point or end. */
export type Slide =
  | { kind: 'quote'; text: string; by: string }
  | { kind: 'cover'; text: string; of: number }
  | { kind: 'point'; n: number; of: number; heading: string; quote: string }
  | { kind: 'end'; text: string; of: number }

/** The slides of a set, in order. */
export function slidesOf(spec: PictureSpec): Slide[] {
  if (spec.kind === 'quote') return [{ kind: 'quote', text: cleanQuote(spec.quote), by: spec.by }]
  const p = spec.plan
  const of = p.points.length + 2
  return [
    { kind: 'cover', text: cleanHeading(p.cover), of },
    ...p.points.map((pt, i) => ({ kind: 'point' as const, n: i + 1, of, heading: cleanHeading(pt.heading), quote: cleanQuote(pt.quote) })),
    { kind: 'end', text: cleanHeading(p.end) || 'Watch the whole video', of },
  ]
}

export interface PictureCodeOptions {
  slides: Slide[]
  /** The brand's main colour (the slides' background) and its accent. */
  base: string
  accent: string
  /** The brand's name, written where there is no logo ('' for neither). */
  name: string
}

/** The accent where it stands out on the base (3:1, as large text needs), else the base's ink. */
export function accentOn(base: string, accent: string): string {
  return lumContrast(luminance(...hexRgb(accent)), luminance(...hexRgb(base))) >= 3 ? accent : inkOn(base)
}

/** The code that paints the slides. Images: 'frame' (the video behind the quote or the cover) and 'logo', when there. */
export function pictureCode(o: PictureCodeOptions): string {
  const O = { ...o, ink: inkOn(o.base), mark: accentOn(o.base, o.accent), accentInk: inkOn(o.accent) }
  return `const O = ${JSON.stringify(O)};
function cover(img, W, H) {
  const k = Math.max(W / img.width, H / img.height);
  return { x: (W - img.width * k) / 2, y: (H - img.height * k) / 2, w: img.width * k, h: img.height * k };
}
// the words, as big as fit in the box (from 'most' down to 'least' pixels), wrapped
function fit(ctx, text, font, box, most, least, lh) {
  const words = text.split(' ').filter(Boolean);
  let size = Math.round(most), lines = [];
  for (; ; size = Math.round(size * 0.94)) {
    ctx.font = font(size);
    lines = [];
    let line = '';
    for (const w of words) {
      const next = line ? line + ' ' + w : w;
      if (ctx.measureText(next).width > box.w && line) { lines.push(line); line = w; } else line = next;
    }
    if (line) lines.push(line);
    if (size <= least) break;
    if (lines.every((l) => ctx.measureText(l).width <= box.w) && lines.length * size * lh <= box.h) break;
  }
  return { size, lines, height: lines.length * size * lh };
}
// write fitted lines from 'top'; the words layer gets them white
function write(ctx, f, font, x, top, lh, colour, layer, align) {
  ctx.font = font(f.size);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = align || 'left';
  ctx.fillStyle = layer === 'words' ? '#ffffff' : colour;
  f.lines.forEach((l, i) => ctx.fillText(l, x, top + (i + 0.8) * f.size * lh));
  return top + f.lines.length * f.size * lh;
}
function small(env) { return Math.round(env.W * 0.042); }
// only the weights the sandbox loads before the first frame (400, 700, 900): another would arrive late, and the
// picture and its words layer would be drawn in different fonts
const H_FONT = (env, weight) => (s) => weight + ' ' + s + 'px "' + env.fonts.headline + '", sans-serif';
const B_FONT = (env, weight) => (s) => weight + ' ' + s + 'px "' + env.fonts.body + '", sans-serif';
// the background: the frame darkened (white words), else the brand colour with a soft light
function ground(ctx, env, layer, useFrame) {
  const W = env.W, H = env.H;
  if (layer !== 'full') return '#ffffff';
  const frame = useFrame ? env.image('frame') : null;
  if (frame) {
    const c = cover(frame, W, H);
    ctx.drawImage(frame, c.x, c.y, c.w, c.h);
    const g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0, 'rgba(0,0,0,0.55)');
    g.addColorStop(0.5, 'rgba(0,0,0,0.72)');
    g.addColorStop(1, 'rgba(0,0,0,0.82)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    return '#ffffff';
  }
  ctx.fillStyle = O.base;
  ctx.fillRect(0, 0, W, H);
  const g = ctx.createRadialGradient(W * 0.3, H * 0.25, 0, W * 0.5, H * 0.5, Math.max(W, H) * 0.8);
  g.addColorStop(0, 'rgba(255,255,255,0.08)');
  g.addColorStop(1, 'rgba(0,0,0,0.12)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);
  return O.ink;
}
// the logo (or the name) at the bottom; returns its height. Its words are words; a logo is a picture.
function brand(ctx, env, layer, ink, m, align) {
  const W = env.W, H = env.H;
  // the foot of the safe area: on a story, above its reply box
  const foot = area(env).bottom;
  const img = env.image('logo');
  if (img) {
    const k = Math.min((H * 0.07) / img.height, (W * 0.28) / img.width);
    const w = img.width * k, h = img.height * k;
    const x = align === 'center' ? (W - w) / 2 : align === 'right' ? W - m - w : m;
    if (layer === 'full') ctx.drawImage(img, x, foot - h, w, h);
    return h;
  }
  if (!O.name) return 0;
  const s = small(env);
  ctx.font = B_FONT(env, 700)(s);
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = align || 'left';
  ctx.fillStyle = layer === 'words' ? '#ffffff' : ink;
  ctx.fillText(O.name, align === 'center' ? W / 2 : align === 'right' ? W - m : m, foot - s * 0.25);
  return s;
}
// a story keeps clear of its name bar and reply box
function area(env) {
  const W = env.W, H = env.H, m = Math.round(Math.min(W, H) * 0.08);
  if (H / W > 1.6) return { m, top: H * 0.17, bottom: H * 0.79 };
  return { m, top: m, bottom: H - m };
}
const DRAW = {
  quote(ctx, env, layer, s) {
    const W = env.W, H = env.H, a = area(env), m = a.m;
    const ink = ground(ctx, env, layer, true);
    const mark = env.image('frame') ? O.accent : O.mark;
    const wide = W > H;
    // the opening mark, decoration only (not words)
    const q = Math.round(Math.min(W, H) * (wide ? 0.2 : 0.18));
    if (layer === 'full') {
      ctx.font = H_FONT(env, 900)(q);
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillStyle = mark;
      ctx.fillText('“', m - q * 0.05, a.top - q * 0.12);
    }
    const by = s.by ? '— ' + s.by : '';
    const bySize = small(env);
    const logoH = env.image('logo') ? H * 0.07 + m * 0.5 : O.name ? bySize * 2 : 0;
    const top = a.top + q * 0.62;
    const bottom = a.bottom - logoH - (by ? bySize * 2.2 : 0);
    const font = H_FONT(env, 700);
    const f = fit(ctx, s.text, font, { w: W - 2 * m, h: bottom - top }, Math.min(W, H) * (wide ? 0.11 : 0.095), W * 0.042, 1.22);
    const block = f.height;
    const y0 = top + Math.max(0, (bottom - top - block) * 0.4);
    const end = write(ctx, f, font, m, y0, 1.22, ink, layer);
    if (by) {
      ctx.font = B_FONT(env, 700)(bySize);
      ctx.textAlign = 'left';
      ctx.fillStyle = layer === 'words' ? '#ffffff' : ink;
      ctx.fillText(by, m, end + bySize * 1.6);
    }
    if (layer === 'full') {
      ctx.fillStyle = mark;
      ctx.fillRect(m, y0 - Math.min(W, H) * 0.035, Math.min(W, H) * 0.12, Math.min(W, H) * 0.012);
    }
    brand(ctx, env, layer, ink, m, 'left');
  },
  cover(ctx, env, layer, s) {
    const W = env.W, H = env.H, a = area(env), m = a.m;
    const ink = ground(ctx, env, layer, true);
    const font = H_FONT(env, 900);
    const sm = small(env);
    const bh = brand(ctx, env, layer, ink, m, 'left');
    const f = fit(ctx, s.text, font, { w: W - 2 * m, h: (a.bottom - a.top) * 0.62 }, W * 0.13, W * 0.06, 1.08);
    const y0 = a.top + (a.bottom - a.top) * 0.18;
    write(ctx, f, font, m, y0, 1.08, ink, layer);
    // "Swipe" in the accent's pill, bottom right
    ctx.font = B_FONT(env, 700)(sm);
    const label = 'Swipe  →';
    const w = ctx.measureText(label).width + sm * 1.4, h = sm * 1.9;
    const x = W - m - w, y = a.bottom - h;
    if (layer === 'full') {
      ctx.fillStyle = O.accent;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, h / 2);
      ctx.fill();
    }
    ctx.fillStyle = layer === 'words' ? '#ffffff' : O.accentInk;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'center';
    ctx.fillText(label, x + w / 2, y + h / 2 + sm * 0.04);
    return bh;
  },
  point(ctx, env, layer, s) {
    const W = env.W, H = env.H, a = area(env), m = a.m;
    const ink = ground(ctx, env, layer, false);
    const sm = small(env);
    // the number, big, in the accent (a heading's worth of words)
    const nSize = Math.round(W * 0.16);
    ctx.font = H_FONT(env, 900)(nSize);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';
    ctx.fillStyle = layer === 'words' ? '#ffffff' : O.mark;
    ctx.fillText(String(s.n), m, a.top + nSize * 0.82);
    const hFont = H_FONT(env, 900);
    const top = a.top + nSize * 1.05;
    const fh = fit(ctx, s.heading, hFont, { w: W - 2 * m, h: (a.bottom - top) * 0.36 }, W * 0.085, W * 0.05, 1.12);
    let y = write(ctx, fh, hFont, m, top, 1.12, ink, layer);
    y += W * 0.035;
    const qFont = B_FONT(env, 400);
    const room = a.bottom - sm * 2 - y;
    const fq = fit(ctx, '“' + s.quote + '”', qFont, { w: W - 2 * m - W * 0.04, h: room }, W * 0.05, W * 0.042, 1.36);
    const end = write(ctx, fq, qFont, m + W * 0.04, y, 1.36, ink, layer);
    if (layer === 'full') {
      ctx.fillStyle = O.mark;
      ctx.fillRect(m, y + W * 0.01, W * 0.008, Math.max(0, end - y - W * 0.02));
    }
    // where we are, bottom right; the logo or name, bottom left
    ctx.font = B_FONT(env, 700)(sm);
    ctx.textAlign = 'right';
    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = layer === 'words' ? '#ffffff' : ink;
    ctx.fillText((s.n + 1) + ' / ' + s.of, W - m, H - m - sm * 0.25);
    brand(ctx, env, layer, ink, m, 'left');
  },
  end(ctx, env, layer, s) {
    const W = env.W, H = env.H, a = area(env), m = a.m;
    const ink = ground(ctx, env, layer, false);
    const font = H_FONT(env, 900);
    const f = fit(ctx, s.text, font, { w: W - 2 * m, h: (a.bottom - a.top) * 0.4 }, W * 0.1, W * 0.055, 1.1);
    const y0 = a.top + (a.bottom - a.top - f.height) * 0.42;
    write(ctx, f, font, W / 2, y0, 1.1, ink, layer, 'center');
    if (layer === 'full') {
      ctx.fillStyle = O.mark;
      ctx.fillRect(W / 2 - W * 0.06, y0 - W * 0.05, W * 0.12, W * 0.012);
    }
    brand(ctx, env, layer, ink, m, 'center');
  },
};
function draw(ctx, t, env) {
  const i = Math.round(t * 10);
  const s = O.slides[Math.floor(i / 2)] || O.slides[0];
  const layer = i % 2 ? 'words' : 'full';
  ctx.save();
  ctx.fillStyle = '#000000';
  ctx.fillRect(0, 0, env.W, env.H);
  DRAW[s.kind](ctx, env, layer, s);
  ctx.restore();
}`
}

/** Test hook: what paints the frames (the real one is the sandboxed browser). */
export const PICTURES = {
  async paint(code: string, env: DrawingEnv, times: number[], signal?: AbortSignal): Promise<Buffer[]> {
    const { testDrawing } = await import('../media/drawing')
    return testDrawing(code, env, times, signal)
  },
}

/** Social networks take a picture of up to 8 MB (Instagram, LinkedIn); kept well under. */
export const PICTURE_MAX_BYTES = 4 * 1024 * 1024

const dataUrl = (buf: Buffer, mime: string) => `data:${mime};base64,${buf.toString('base64')}`

export interface DrawnSlide {
  jpg: Buffer
  check: PictureCheck
}

/** Draw one size of a set: each slide as a JPG, checked at feed width. `frame` and `logo` are files' bytes. */
export async function drawPictures(o: {
  size: PictureSize
  code: PictureCodeOptions
  images: { frame?: Buffer; logo?: Buffer }
  fonts: { headline: string; body: string }
  signal?: AbortSignal
}): Promise<DrawnSlide[]> {
  const sharp = (await import('sharp')).default
  const { width, height } = PICTURE_SIZES[o.size]
  const images: Record<string, string> = {}
  if (o.images.frame) images.frame = dataUrl(await sharp(o.images.frame).resize(width, height, { fit: 'cover' }).jpeg({ quality: 90 }).toBuffer(), 'image/jpeg')
  if (o.images.logo) {
    try {
      images.logo = dataUrl(await sharp(o.images.logo).resize({ width: 600, height: 600, fit: 'inside', withoutEnlargement: true }).png().toBuffer(), 'image/png')
    } catch {
      // a logo sharp can't read is left out: the name is written instead
    }
  }
  const n = o.code.slides.length * 2
  const env: DrawingEnv = {
    width,
    height,
    duration: n / 10,
    fps: 10,
    words: [],
    palette: { canvas: o.code.base, accent: o.code.accent, ink: inkOn(o.code.base) },
    fonts: o.fonts,
    images,
  }
  const shots = await PICTURES.paint(pictureCode({ ...o.code, name: images.logo ? '' : o.code.name }), env, Array.from({ length: n }, (_, i) => i / 10), o.signal)
  const fw = FEED_WIDTH
  const fh = Math.round((fw * height) / width)
  const out: DrawnSlide[] = []
  for (let s = 0; s < o.code.slides.length; s++) {
    const full = shots[s * 2]
    const words = shots[s * 2 + 1]
    const check = checkPicture(
      {
        w: fw,
        h: fh,
        full: new Uint8Array(await sharp(full).resize(fw, fh, { fit: 'fill' }).removeAlpha().raw().toBuffer()),
        words: new Uint8Array(await sharp(words).resize(fw, fh, { fit: 'fill' }).removeAlpha().greyscale().raw().toBuffer()),
      },
      o.size,
    )
    let jpg = Buffer.alloc(0)
    for (const q of [90, 82, 72]) {
      jpg = await sharp(full).jpeg({ quality: q, mozjpeg: true }).toBuffer()
      if (jpg.length < PICTURE_MAX_BYTES) break
    }
    out.push({ jpg, check })
  }
  return out
}
