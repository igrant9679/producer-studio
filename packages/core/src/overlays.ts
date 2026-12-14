// Graphics over footage (roadmap step 2, part 2a): a beat's graphic drawn beside the person talking, from the editor's
// own shapes and text (so it is editable afterwards and the preview and the export draw it the same), in the brand's
// fonts and colours, each part appearing as its words are said. A panel in the free side of the frame, or a band
// across the lower part. A panel is laid out as rows for its box (not the full-screen diagrams shrunk: those came out
// at 12 px on a 720p canvas), its text sized to the canvas so a phone can read it, one text item per row so a graphic
// adds few tracks.
import type { Beat, BeatGraphic, GraphicLayout, GraphicSide } from './beats'
import { CUTAWAY_SECONDS, defaultLayout, footageFor, websiteLabel } from './beats'
import { createAudioItem, createImageItem, createShapeItem, createTextItem, createTrack, createVideoItem } from './factory'
import { clone, itemEnd, projectDuration } from './ops'
import { musicBeats, revealsOnBeat } from './onBeat'
import { type Placed, type SceneFrame, markReveals, revealTimes, slotIndex } from './sceneLayout'
import { type Palette, headlineStyle, labelStyle, onColor } from './sceneStyle'
import type { Asset, Item, ItemAnimations, Project, TextItem, TextSpan, TextStyle, Track, TranscriptWord } from './types'
import { round } from './util'

/** A box on the canvas: its centre (from the canvas centre, as items are placed) and its size, in canvas pixels. */
export interface GraphicBox {
  x: number
  y: number
  w: number
  h: number
}

/** Where a graphic of this layout sits on a canvas of this size (the side only moves a landscape panel or band). */
export function graphicBox(canvas: { width: number; height: number }, layout: GraphicLayout, side: GraphicSide = 'right'): GraphicBox {
  const W = canvas.width
  const H = canvas.height
  const m = Math.min(W, H) * 0.05
  const dir = side === 'left' ? -1 : 1
  const vertical = H > W
  if (layout === 'screen') return { x: 0, y: 0, w: W, h: H }
  if (layout === 'band') {
    const w = vertical ? W * 0.9 : W * 0.56
    const h = vertical ? H * 0.1 : H * 0.16
    // above where captions usually sit
    return { x: vertical ? 0 : dir * (W / 2 - w / 2 - m), y: H / 2 - h / 2 - H * (vertical ? 0.24 : 0.2), w, h }
  }
  if (vertical) {
    const w = W * 0.86
    const h = H * 0.36
    return { x: 0, y: -H / 2 + h / 2 + H * 0.1, w, h }
  }
  const w = W * 0.36
  const h = H * 0.78
  return { x: dir * (W / 2 - w / 2 - m), y: -H * 0.02, w, h }
}

/**
 * Where a picture's drawing goes (part 2c): inside its side panel's box with a small margin, or a centred area of the
 * whole screen. The drawing is fitted inside, keeping its shape.
 */
export function pictureBox(canvas: { width: number; height: number }, layout: GraphicLayout, side: GraphicSide = 'right'): GraphicBox {
  const screen = layout === 'screen'
  const box = graphicBox(canvas, screen ? 'screen' : 'panel', side)
  const pad = screen ? Math.min(canvas.width, canvas.height) * 0.08 : Math.max(16, Math.min(box.w, box.h) * 0.04)
  return { x: box.x, y: box.y, w: box.w - pad * 2, h: box.h - pad * 2 }
}

/** The size a picture is drawn at: its box's shape, at most 1080 on the longer side, in whole even pixels (for the video). */
export function pictureSize(canvas: { width: number; height: number }, layout: GraphicLayout): { width: number; height: number } {
  const b = pictureBox(canvas, layout)
  const k = Math.min(1, 1080 / Math.max(b.w, b.h))
  const even = (v: number) => Math.max(2, 2 * Math.round((v * k) / 2))
  return { width: even(b.w), height: even(b.h) }
}

/** A graphic as it will play: on screen from `start` for `duration`, its parts revealed on `words`. */
export interface PlacedBeat {
  beat: Beat
  start: number
  duration: number
  words: TranscriptWord[]
  layout: GraphicLayout
  side: GraphicSide
}

const MIN_ON = 4
const MAX_ON = 12
const AFTER = 1.5

/**
 * When each graphic shows: from just before its first word, until a moment after its last (at least 4 s, at most 12 s
 * or the time its words take), never into the next graphic and never past the recording.
 */
export function placeBeats(beats: Beat[], words: TranscriptWord[], until: number): PlacedBeat[] {
  const on = beats.filter((b) => b.on).sort((a, b) => a.start - b.start)
  return on.flatMap((b, i) => {
    const ws = words.filter((w) => w.start >= b.start - 0.05 && w.start <= b.end + 0.05)
    const start = round(Math.max(0, b.start - 0.2), 3)
    const lastWord = ws.length ? Math.max(...ws.map((w) => w.end)) : b.end
    // step 9: a cutaway is a few seconds of footage, not as long as its words
    const cut = b.graphic.kind === 'cutaway'
    const cap = cut ? CUTAWAY_SECONDS.max : Math.max(MAX_ON, b.end - b.start + 2)
    let end = Math.min(Math.max(lastWord + (cut ? 0.3 : AFTER), start + (cut ? CUTAWAY_SECONDS.min : MIN_ON)), start + cap)
    const next = on[i + 1]
    if (next) end = Math.min(end, next.start - 0.4)
    end = Math.min(end, until)
    if (end - start < 1.5) return []
    const layout = b.layout ?? defaultLayout(b.graphic)
    // a picture or a website is never a band (too low and narrow to draw in): a side panel instead
    return [{ beat: b, start, duration: round(end - start, 3), words: ws, layout: cut ? 'screen' : (b.graphic.kind === 'picture' || b.graphic.kind === 'website') && layout === 'band' ? 'panel' : layout, side: b.side ?? 'right' }]
  })
}

const fadeOut = { preset: 'fade' as const, duration: 0.3 }

function shift(parts: Placed[], dx: number, dy: number): Placed[] {
  for (const p of parts) {
    const t = (p.item as Item & { transform: { x: number; y: number } }).transform
    t.x = round(t.x + dx, 1)
    t.y = round(t.y + dy, 1)
  }
  return parts
}

function card(name: string, start: number, duration: number, box: GraphicBox, pal: Palette, radius: number, anim: ItemAnimations, opacity = 0.92): Placed {
  return {
    layer: 'shape',
    item: createShapeItem(0, {
      start,
      duration,
      name,
      shape: 'rect',
      width: Math.round(box.w),
      height: Math.round(box.h),
      fill: pal.canvas,
      radius: Math.round(radius),
      opacity,
      transform: { x: round(box.x, 1), y: round(box.y, 1), scale: 1, rotation: 0 },
      animations: anim,
    }),
  }
}

function text(name: string, start: number, duration: number, value: string, x: number, y: number, style: ReturnType<typeof headlineStyle>, anim: ItemAnimations): Placed {
  return {
    layer: 'text',
    item: createTextItem(0, 'heading', { start, duration, name, text: value, style, transform: { x: round(x, 1), y: round(y, 1), scale: 1, rotation: 0 }, animations: anim }),
  }
}

/** The shapes and text of one graphic, on the canvas, timed to its words (and to the music's `beats`, when given). */
export function graphicItems(pb: PlacedBeat, canvas: { width: number; height: number }, pal: Palette, beats?: readonly number[]): Placed[] {
  const box = graphicBox(canvas, pb.layout, pb.side)
  const { start, duration } = pb
  const g = pb.beat.graphic
  const label = (g.kind === 'term' ? g.text : g.kind === 'stat' ? g.value : g.kind === 'picture' ? g.description : g.kind === 'website' ? websiteLabel(g.url) : g.kind === 'cutaway' ? g.search : ('title' in g && g.title) || pb.beat.why).slice(0, 30)
  if (g.kind === 'cutaway') return cutawayItems(pb, canvas, pal, label)
  if (g.kind === 'picture') return pictureItems(pb, canvas, pal, label)
  if (g.kind === 'website') return websiteItems(pb, canvas, pal, label)
  if (pb.layout === 'band' || (g.kind === 'term' && pb.layout !== 'screen')) {
    // a band: a card with an accent bar, the main words large and a second line under them
    const S = Math.min(canvas.width, canvas.height) / 1080
    const main = g.kind === 'term' ? g.text : g.kind === 'stat' ? `${g.value} ${g.label}`.trim() : ('title' in g && g.title) || ('items' in g ? g.items.map((i) => (typeof i === 'string' ? i : i.label)).join(' · ') : `${g.left.title} vs ${g.right.title}`)
    const sub = g.kind === 'term' ? g.sub : undefined
    const pad = 28 * S
    const bar = 10 * S
    const textW = box.w - pad * 2 - bar - 18 * S
    const tx = box.x - box.w / 2 + pad + bar + 18 * S + textW / 2
    const mainSize = Math.round(Math.min(box.h * (sub ? 0.34 : 0.42), 64 * S))
    const out: Placed[] = [
      card(`Graphic · ${label}`, start, duration, box, pal, 18 * S, { in: { preset: 'slideRight', duration: 0.45 }, out: fadeOut }),
      {
        layer: 'shape',
        item: createShapeItem(0, {
          start: round(start + 0.15, 3),
          duration: round(duration - 0.15, 3),
          name: 'Accent bar',
          shape: 'rect',
          width: Math.round(bar),
          height: Math.round(box.h * 0.62),
          fill: pal.accent,
          radius: Math.round(bar / 2),
          transform: { x: round(box.x - box.w / 2 + pad + bar / 2, 1), y: round(box.y, 1), scale: 1, rotation: 0 },
          animations: { in: { preset: 'zoomIn', duration: 0.35 }, out: fadeOut },
        }),
      },
      text(main.slice(0, 40), round(start + 0.25, 3), round(duration - 0.25, 3), main, tx, box.y - (sub ? box.h * 0.13 : 0), headlineStyle(pal, textW / 0.8, mainSize, { align: 'left', boxWidth: Math.round(textW), lineHeight: 1.05, letterSpacing: 0 }), { in: { preset: 'wipeRight', duration: 0.5 }, out: fadeOut }),
    ]
    if (sub) out.push(text(sub.slice(0, 40), round(start + 0.5, 3), round(duration - 0.5, 3), sub, tx, box.y + box.h * 0.2, labelStyle(pal, textW / 0.8, Math.round(Math.min(box.h * 0.17, 30 * S)), { align: 'left', boxWidth: Math.round(textW) }), { in: { preset: 'fade', duration: 0.4 }, out: fadeOut }))
    return out
  }
  // a panel: a card and, inside it, the graphic as rows stacked from the top, each appearing as its words are said
  // on the whole screen: an opaque card over the footage (the voice goes on), the rows larger in a centred column
  const screen = pb.layout === 'screen'
  const out: Placed[] = [
    screen
      ? card(`Graphic · ${label}`, start, duration, box, pal, 0, { in: { preset: 'fade', duration: 0.4 }, out: { preset: 'fade', duration: 0.4 } }, 1)
      : card(`Graphic · ${label}`, start, duration, box, pal, (28 * Math.min(box.w, box.h)) / 1080, { in: { preset: 'fade', duration: 0.35 }, out: fadeOut }),
  ]
  const pad = Math.max(24, Math.min(box.w, box.h) * 0.07)
  const portrait = canvas.height > canvas.width
  const inner: GraphicBox = screen ? { x: 0, y: 0, w: canvas.width * (portrait ? 0.84 : 0.62), h: canvas.height * (portrait ? 0.62 : 0.78) } : { x: box.x, y: box.y, w: box.w - pad * 2, h: box.h - pad * 2 }
  const frame: SceneFrame = { start, duration, voiceStart: start, voiceDuration: duration, words: pb.words.map((w) => ({ w: w.w, start: round(w.start - start, 3) })), width: Math.round(inner.w), height: Math.round(inner.h), pal, ...(beats?.length ? { beats } : {}) }
  const u = (Math.min(canvas.width, canvas.height) / 1080) * (screen ? SCREEN_SCALE : 1)
  // laid out at full size, then smaller only as far as it must be to fit the box (never below three quarters)
  let rows = panelRows(g, inner, pal, u, frame)
  const need = rows.height
  if (need > inner.h) rows = panelRows(g, inner, pal, u * Math.max(0.75, inner.h / need), frame)
  const top = inner.y - Math.min(rows.height, inner.h) / 2
  for (const r of rows.parts) {
    const end = start + duration
    r.item.start = round(r.item.start, 3)
    r.item.duration = round(Math.max(0.4, end - r.item.start), 3)
    const t = (r.item as Item & { transform: { x: number; y: number } }).transform
    t.x = round(inner.x + t.x, 1)
    t.y = round(top + t.y, 1)
  }
  out.push(...markReveals(rows.parts, frame))
  return out
}

/**
 * A picture (part 2c): its drawing, a transparent video, fitted inside its box. In a side panel it sits straight over
 * the footage (drawn like a sticker, so it reads over any picture); on the whole screen on an opaque card, the footage
 * stepping aside. Before the animation is rendered there is no video yet: only the whole screen's card (the stills
 * show the drawing's still over it).
 */
function pictureItems(pb: PlacedBeat, canvas: { width: number; height: number }, pal: Palette, label: string): Placed[] {
  const { start, duration } = pb
  const screen = pb.layout === 'screen'
  const out: Placed[] = screen ? [card(`Graphic · ${label}`, start, duration, graphicBox(canvas, 'screen'), pal, 0, { in: { preset: 'fade', duration: 0.4 }, out: { preset: 'fade', duration: 0.4 } }, 1)] : []
  const asset = pb.beat.drawing?.asset
  if (!asset?.width || !asset.height) return out
  const box = pictureBox(canvas, pb.layout, pb.side)
  // a video is fitted inside the canvas first (contain), then scaled: here, into the box
  const fit = Math.min(canvas.width / asset.width, canvas.height / asset.height)
  const scale = Math.min(box.w / (asset.width * fit), box.h / (asset.height * fit))
  out.push({
    layer: 'shape',
    item: createVideoItem(asset, start, {
      name: `Picture · ${label}`,
      duration: round(Math.min(duration, asset.duration ?? duration), 3),
      volume: 0,
      transform: { x: round(box.x, 1), y: round(box.y, 1), scale: round(scale, 4), rotation: 0 },
      animations: { in: { preset: 'fade', duration: 0.3 }, out: fadeOut },
    }),
  })
  return out
}

/**
 * The size a website is recorded at (part 6c): on the whole screen, the frame's own (at most 1920 on the longer side);
 * in a side panel, the panel's picture box (a narrow page, as on a tablet). Whole even pixels, for the video.
 */
export function websiteSize(canvas: { width: number; height: number }, layout: GraphicLayout): { width: number; height: number } {
  if (layout !== 'screen') return pictureSize(canvas, 'panel')
  const k = Math.min(1, 1920 / Math.max(canvas.width, canvas.height))
  const even = (v: number) => Math.max(2, 2 * Math.round((v * k) / 2))
  return { width: even(canvas.width), height: even(canvas.height) }
}

/**
 * A website (part 6c): its recorded scroll. On the whole screen it covers the footage (B-roll, the voice going on); in
 * a side panel it sits in the panel's box on a card, like a browser window beside the person. Before it is recorded,
 * the card alone with the address on it (the stills show where it goes).
 */
function websiteItems(pb: PlacedBeat, canvas: { width: number; height: number }, pal: Palette, label: string): Placed[] {
  const { start, duration } = pb
  const screen = pb.layout === 'screen'
  const frame = graphicBox(canvas, screen ? 'screen' : 'panel', pb.side)
  const box: GraphicBox = screen ? { x: 0, y: 0, w: canvas.width, h: canvas.height } : pictureBox(canvas, 'panel', pb.side)
  const S = Math.min(canvas.width, canvas.height) / 1080
  const out: Placed[] = [card(`Website · ${label}`, start, duration, screen ? box : frame, pal, screen ? 0 : 18 * S, { in: { preset: 'fade', duration: 0.35 }, out: fadeOut }, screen ? 1 : undefined)]
  // a recording of another address (the person changed it since) is not shown
  const g = pb.beat.graphic
  const asset = g.kind === 'website' && pb.beat.capture?.url === g.url ? pb.beat.capture.asset : undefined
  if (!asset?.width || !asset.height) {
    out.push(text(label, round(start + 0.1, 3), round(duration - 0.1, 3), label, box.x, box.y, labelStyle(pal, box.w * 0.9, Math.round(Math.min(box.h * 0.06, 36 * S)), { align: 'center', boxWidth: Math.round(box.w * 0.9) }), { in: { preset: 'fade', duration: 0.3 }, out: fadeOut }))
    return out
  }
  // a video is fitted inside the canvas first (contain), then scaled: here, into the box
  const fit = Math.min(canvas.width / asset.width, canvas.height / asset.height)
  const scale = Math.min(box.w / (asset.width * fit), box.h / (asset.height * fit))
  out.push({
    layer: 'shape',
    item: createVideoItem(asset, start, {
      name: `Website · ${label}`,
      duration: round(Math.min(duration, asset.duration ?? duration), 3),
      volume: 0,
      transform: { x: round(box.x, 1), y: round(box.y, 1), scale: round(scale, 4), rotation: 0 },
      animations: { in: { preset: 'fade', duration: 0.3 }, out: fadeOut },
    }),
  })
  return out
}

/**
 * A cutaway (step 9): its footage over the whole screen, filling it (cut to the frame's shape), silent, the voice going
 * on underneath, fading in and out. It starts a moment into the clip (a stock clip's first frames are often a fade or a
 * shake). Before its footage is found, a card with what it will show (the stills show where it goes).
 */
function cutawayItems(pb: PlacedBeat, canvas: { width: number; height: number }, pal: Palette, label: string): Placed[] {
  const { start, duration } = pb
  const box: GraphicBox = { x: 0, y: 0, w: canvas.width, h: canvas.height }
  const found = footageFor(pb.beat)
  const asset = found?.asset
  const anim: ItemAnimations = { in: { preset: 'fade', duration: 0.25 }, out: { preset: 'fade', duration: 0.25 } }
  if (!asset?.width || !asset.height) {
    const S = Math.min(canvas.width, canvas.height) / 1080
    return [
      card(`Cutaway · ${label}`, start, duration, box, pal, 0, anim, 1),
      text(label, round(start + 0.1, 3), round(duration - 0.1, 3), `Footage of: ${label}`, 0, 0, labelStyle(pal, box.w * 0.8, Math.round(Math.min(box.h * 0.06, 40 * S)), { align: 'center', boxWidth: Math.round(box.w * 0.8) }), anim),
    ]
  }
  // a photo (when no clip showed it): a slow push in, so it doesn't sit still over a moving recording
  if (asset.kind === 'image')
    return [
      {
        layer: 'shape',
        item: createImageItem(asset, start, {
          name: `Cutaway · ${label}`,
          duration: round(duration, 3),
          fit: 'cover',
          transform: { x: 0, y: 0, scale: 1, rotation: 0 },
          keyframes: { scale: [{ t: 0, value: 1 }, { t: round(duration, 3), value: CUTAWAY_PUSH }] },
          animations: anim,
        }),
      },
    ]
  const long = asset.duration ?? duration
  // the person's own footage starts at the moment that shows it
  const skip = found?.at !== undefined ? Math.max(0, Math.min(found.at, long - Math.min(duration, long))) : long > duration + 1 ? Math.min(0.5, long - duration) : 0
  return [
    {
      layer: 'shape',
      item: createVideoItem(asset, start, {
        name: `Cutaway · ${label}`,
        in: round(skip, 3),
        duration: round(Math.min(duration, long - skip), 3),
        volume: 0,
        fit: 'cover',
        transform: { x: 0, y: 0, scale: 1, rotation: 0 },
        animations: anim,
      }),
    },
  ]
}

/** A photo cutaway grows this much over its time on screen. */
export const CUTAWAY_PUSH = 1.08

/** Text on the whole screen is this much larger than in a side panel. */
const SCREEN_SCALE = 1.45

/** About how tall a text block is: its lines (from the characters that fit the box) times the line height. */
function textHeight(value: string, style: TextStyle): number {
  const perChar = style.fontSize * (style.uppercase ? 0.72 : 0.56) + (style.letterSpacing > 0 ? style.letterSpacing : 0)
  const fit = Math.max(1, Math.floor((style.boxWidth ?? 400) / perChar))
  let lines = 0
  for (const para of value.split('\n')) {
    lines++
    let run = 0
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const n = w.length + (run ? 1 : 0)
      if (run + n > fit && run) {
        lines++
        run = w.length
      } else run += n
    }
  }
  return lines * style.fontSize * style.lineHeight
}

/**
 * A panel graphic's parts, as rows down the box: `x` from the box centre, `y` from the top of the content, items
 * timed from when each part is said. Sizes are in canvas units (1 = a 1080-high frame), so text stays readable on a
 * small canvas: the smallest is 30 at 1080p, the size a phone can still read.
 */
function panelRows(g: BeatGraphic, inner: GraphicBox, pal: Palette, u: number, frame: SceneFrame): { parts: Placed[]; height: number } {
  const W = inner.w
  const parts: Placed[] = []
  let y = 0
  const left = -W / 2
  const ink = (size: number, bw: number, over: Partial<TextStyle> = {}) => headlineStyle(pal, bw / 0.8, Math.round(size * u), { fontFamily: pal.bodyFont, fontWeight: 600, letterSpacing: 0, lineHeight: 1.2, align: 'left', boxWidth: Math.round(bw), ...over })
  const head = (size: number, bw: number, over: Partial<TextStyle> = {}) => headlineStyle(pal, bw / 0.8, Math.round(size * u), { lineHeight: 1.08, letterSpacing: 0, align: 'left', boxWidth: Math.round(bw), ...over })
  const acc = (size: number, bw: number, over: Partial<TextStyle> = {}) => labelStyle(pal, bw / 0.8, Math.round(size * u), { align: 'left', boxWidth: Math.round(bw), ...over })
  const put = (at: number, value: string, x: number, style: TextStyle, anim: ItemAnimations = { in: { preset: 'rise', duration: 0.45 }, out: fadeOut }, spans?: TextSpan[]) => {
    const h = textHeight(value, style)
    const part = text(value.split('\n')[0].slice(0, 40), at, 1, value, x + (style.boxWidth ?? W) / 2, y + h / 2, style, anim)
    if (spans?.length) (part.item as TextItem).spans = spans
    parts.push(part)
    return h
  }
  // one text for a row (its marker in the accent colour), so a graphic adds few tracks
  const strong = (end: number): TextSpan[] => [{ start: 0, end, color: pal.accent, fontWeight: 800 }]
  const shape = (at: number, name: string, o: { x: number; y: number; w: number; h: number; fill: string; radius?: number; shape?: 'rect' | 'ellipse' }, anim: ItemAnimations = { in: { preset: 'pop', duration: 0.4 }, out: fadeOut }) =>
    parts.push({ layer: 'shape', item: createShapeItem(0, { start: at, duration: 1, name, shape: o.shape ?? 'rect', width: Math.max(2, Math.round(o.w)), height: Math.max(2, Math.round(o.h)), fill: o.fill, radius: Math.round(o.radius ?? 0), transform: { x: round(o.x, 1), y: round(o.y, 1), scale: 1, rotation: 0 }, animations: anim }) })
  const settle = frame.start + 0.25
  const title = 'title' in g ? g.title : undefined
  if (title) {
    y += put(settle, title, left, head(48, W)) + 26 * u
  }
  switch (g.kind) {
    case 'stat': {
      const [at] = revealTimes([g.value], frame)
      const size = Math.min(190, W / u / (0.66 * Math.max(2, g.value.length)))
      y += put(at, g.value, left, head(size, W, { color: pal.accent, align: 'center', lineHeight: 1 }), { in: { preset: 'zoomIn', duration: 0.55 }, out: fadeOut })
      if (g.label) {
        y += 18 * u
        y += put(at + 0.35, g.label, left, ink(42, W, { align: 'center' }), { in: { preset: 'fade', duration: 0.45 }, out: fadeOut })
      }
      break
    }
    case 'list': {
      const times = revealTimes(g.items, frame)
      g.items.forEach((item, i) => {
        if (i) y += 22 * u
        const mark = `${i + 1}  `
        y += put(times[i], mark + item, left, ink(38, W), { in: { preset: 'wipeRight', duration: 0.45 }, out: fadeOut }, strong(mark.length - 2))
      })
      break
    }
    case 'timeline': {
      const times = revealTimes(g.items.map((t) => t.label), frame)
      g.items.forEach((it, i) => {
        if (i) y += 26 * u
        const head = `●  ${it.label}`
        y += put(times[i], it.detail ? `${head}\n${it.detail}` : head, left, ink(36, W, { fontWeight: 500 }), { in: { preset: 'rise', duration: 0.45 }, out: fadeOut }, strong(head.length))
      })
      break
    }
    case 'bars': {
      const times = revealTimes(g.items.map((b) => b.label), frame)
      const max = Math.max(...g.items.map((b) => b.value), 1e-9)
      const unit = g.unit ?? ''
      const fmt = (v: number) => `${unit === '$' ? '$' : ''}${Number.isInteger(v) ? v : round(v, 1)}${unit && unit !== '$' ? (unit.length > 2 ? ` ${unit}` : unit) : ''}`
      const barH = 26 * u
      g.items.forEach((b, i) => {
        if (i) y += 24 * u
        const value = fmt(b.value)
        y += put(times[i], `${value}  ${b.label}`, left, ink(32, W, { fontWeight: 500 }), { in: { preset: 'fade', duration: 0.35 }, out: fadeOut }, strong(value.length))
        y += 8 * u
        const bw = Math.max(8 * u, (W * b.value) / max)
        shape(times[i], `Bar ${b.label}`, { x: left + bw / 2, y: y + barH / 2, w: bw, h: barH, fill: pal.accent, radius: barH / 2 }, { in: { preset: 'wipeRight', duration: 0.6 }, out: fadeOut })
        y += barH
      })
      break
    }
    case 'compare': {
      const times = revealTimes([g.left.title, g.right.title], frame)
      const side = inner.w > inner.h * 1.1
      const gap = 48 * u
      const colW = side ? (W - gap) / 2 : W
      const top = y
      let bottom = y
      ;[g.left, g.right].forEach((c, ci) => {
        const x = side ? left + ci * (colW + gap) : left
        if (side) y = top
        else if (ci) {
          y += 28 * u
          shape(times[1] - 0.1, 'Divider', { x: 0, y, w: W, h: 3 * u, fill: pal.accent }, { in: { preset: 'wipeRight', duration: 0.5 }, out: fadeOut })
          y += 28 * u
        }
        const body = [c.title, ...c.points].join('\n')
        y += put(times[ci], body, x, ink(36, colW, { lineHeight: 1.3 }), { in: { preset: 'rise', duration: 0.45 }, out: fadeOut }, strong(c.title.length))
        bottom = Math.max(bottom, y)
      })
      if (side) shape(times[0] - 0.1, 'Divider', { x: left + colW + gap / 2, y: (top + bottom) / 2, w: 3 * u, h: bottom - top, fill: pal.accent }, { in: { preset: 'fade', duration: 0.5 }, out: fadeOut })
      y = bottom
      break
    }
    case 'term':
      y += put(settle, g.text, left, head(56, W, { align: 'center' }))
      if (g.sub) y += 16 * u + put(settle + 0.3, g.sub, left, ink(36, W, { align: 'center' }), { in: { preset: 'fade', duration: 0.45 }, out: fadeOut })
      break
    case 'picture':
      // drawn, not laid out in rows (pictureItems)
      break
  }
  return { parts, height: y }
}

/** The space's sound for a graphic appearing (one of a few takes, played in turn), from the server. */
export interface GraphicSound {
  asset: Asset
  /** Seconds into the sound of the moment that should land on the graphic. */
  sync: number
  volume: number
}

/**
 * The project with the graphics on their own tracks above the footage (shapes below text, below any captions), each
 * with a sound as it appears when `sounds` are given. One change, so one undo takes it all off.
 */
export function applyGraphics(p0: Project, placed: PlacedBeat[], pal: Palette, sounds: GraphicSound[] = []): { project: Project; count: number; itemsByBeat: Record<string, string[]> } {
  if (!placed.length) return { project: p0, count: 0, itemsByBeat: {} }
  const p = clone(p0)
  // the pictures' drawings are media of the project
  for (const pb of placed) if (pb.beat.drawing?.asset) p.assets[pb.beat.drawing.asset.id] = pb.beat.drawing.asset
  for (const pb of placed) if (pb.beat.capture?.asset) p.assets[pb.beat.capture.asset.id] = pb.beat.capture.asset
  for (const pb of placed) if (pb.beat.footage?.asset) p.assets[pb.beat.footage.asset.id] = pb.beat.footage.asset
  // on the music's beat when the project has music (and its switch is on)
  const beats = revealsOnBeat(p) ? musicBeats(p) : []
  const itemsByBeat: Record<string, string[]> = {}
  const all = placed.flatMap((pb) => {
    const items = graphicItems(pb, p, pal, beats)
    itemsByBeat[pb.beat.id] = items.map((pl) => pl.item.id)
    return items
  })
  const slots = slotIndex(all)
  const shapes: Track[] = []
  const texts: Track[] = []
  const taken = new Set(p.tracks.map((t) => t.name))
  const nameFor = (base: string) => {
    let n = 1
    while (taken.has(`${base} ${n}`)) n++
    taken.add(`${base} ${n}`)
    return `${base} ${n}`
  }
  for (const pl of all) {
    const k = slots.get(pl) ?? 0
    const stack = pl.layer === 'shape' ? shapes : texts
    while (stack.length <= k) stack.push(createTrack(pl.layer === 'shape' ? 'overlay' : 'text', { name: nameFor(pl.layer === 'shape' ? 'Graphics' : 'Graphic text') }))
    stack[k].items.push(pl.item)
  }
  for (const t of [...shapes, ...texts]) t.items.sort((a, b) => a.start - b.start)
  // above everything but the captions
  let at = p.tracks.length
  while (at > 0 && p.tracks[at - 1].kind === 'caption') at--
  p.tracks.splice(at, 0, ...shapes, ...texts)
  if (sounds.length) {
    const fx = createTrack('audio', { name: nameFor('Graphic sounds') })
    placed.forEach((pb, i) => {
      const s = sounds[i % sounds.length]
      const start = round(pb.start + 0.05 - s.sync, 3)
      if (start < 0) return
      fx.items.push(createAudioItem(s.asset, start, { name: `Sound · ${pb.beat.graphic.kind}`, duration: Math.min(s.asset.duration ?? 0.5, 1.5), volume: s.volume }))
      p.assets[s.asset.id] = s.asset
    })
    if (fx.items.length) {
      const firstVisual = p.tracks.findIndex((t) => t.kind !== 'audio')
      p.tracks.splice(firstVisual < 0 ? p.tracks.length : firstVisual, 0, fx)
    }
  }
  p.updatedAt = Date.now()
  return { project: p, count: placed.length, itemsByBeat }
}

/** The end of the recording on the timeline (graphics never run past it), or the project's end. */
export function recordingEnd(p: Project, itemIds: string[]): number {
  const items = p.tracks.flatMap((t) => t.items).filter((i) => itemIds.includes(i.id))
  return items.length ? Math.max(...items.map(itemEnd)) : projectDuration(p)
}
