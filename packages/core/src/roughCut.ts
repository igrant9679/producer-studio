// A rough cut before the money is spent (roadmap step 39). After the script and before anything dear is drawn, the video is
// put together with its real voice, music and captions, the free pictures it would use (stock, library, illustrations,
// your own), and a sketch wherever a picture, a clip or a drawing would have to be paid for, with one line saying what it
// will be. Pure: what needs a sketch, the sketch itself (a few simple shapes the AI names, drawn by this file), and what has
// changed since. The server makes it (ai/roughCut.ts), the wizard shows it (shell/producer/RoughStep.tsx).
import { drawingStyleOf, is3dDrawingStyle, isBlenderStyle, isLottieStyle } from './drawingStyles'
import type { Id, ProducerMeta, SceneVisual, ScriptScene } from './types'

type Brief = NonNullable<ProducerMeta['brief']>

export const SKETCH_SHAPES = ['box', 'oval', 'line', 'curve', 'area'] as const
export const SKETCH_TONES = ['ink', 'accent', 'mid', 'light'] as const

/**
 * One shape of a sketch, in the frame's own units (sketchFrame: the short side is 90).
 * box: [x, y, width, height] from its top left; oval: [centre x, centre y, half width, half height];
 * line, curve and area: x, y of each point in turn (area is closed).
 */
export interface SketchShape {
  shape: (typeof SKETCH_SHAPES)[number]
  tone: (typeof SKETCH_TONES)[number]
  filled: boolean
  points: number[]
}

export interface RoughSketch {
  /** What was sketched (sketchKey): the same key needs no new sketch. */
  key: string
  /** The line on the picture: what will be made. */
  note: string
  /** The shapes; absent for a plain sketch (no AI). */
  shapes?: SketchShape[]
}

/** What the rough cut was made of, kept with the project (ai.rough). Its timeline is built from this when it is watched. */
export interface RoughCut {
  at: number
  brief: Brief
  /** The scenes as shown, with the media found for them (a drawing's code is left out). */
  scenes: ScriptScene[]
  sketches: Record<string, RoughSketch>
  music?: Id
  notes?: string[]
}

/** A sketch's frame: the short side is 90 units, so a unit is as wide as it is tall. */
export function sketchFrame(aspect: Brief['aspect']): { width: number; height: number } {
  return aspect === '9:16' ? { width: 90, height: 160 } : aspect === '1:1' ? { width: 90, height: 90 } : { width: 160, height: 90 }
}

type Paid = Extract<SceneVisual, { kind: 'image' | 'aiVideo' | 'drawn' }>
const isPaid = (v: SceneVisual | undefined): v is Paid => v?.kind === 'image' || v?.kind === 'aiVideo' || v?.kind === 'drawn'

/** The scene's picture has to be paid for and isn't made yet: the rough cut sketches it. */
export function needsSketch(scene: Pick<ScriptScene, 'visual'>, brief: Pick<Brief, 'drawingStyle'>): boolean {
  const v = scene.visual
  if (!isPaid(v)) return false
  if (!v.assetId) return true
  // a drawing made in another style is drawn again
  return v.kind === 'drawn' && drawingStyleOf(v.style) !== drawingStyleOf(brief.drawingStyle)
}

/** What a sketch depends on: change any of it and the scene is sketched again. */
export function sketchKey(scene: Pick<ScriptScene, 'visual'>, brief: Pick<Brief, 'drawingStyle' | 'aspect'>): string {
  const v = scene.visual
  if (!isPaid(v)) return ''
  return JSON.stringify([v.kind, v.prompt.trim(), brief.aspect, ...(v.kind === 'drawn' ? [v.shot ?? '', drawingStyleOf(brief.drawingStyle)] : [])])
}

/** The visual as it was asked for, without what was found or made for it. */
function asked(v: SceneVisual | undefined): unknown {
  if (!v) return null
  switch (v.kind) {
    case 'image':
    case 'aiVideo':
      return [v.kind, v.prompt.trim()]
    case 'drawn':
      return [v.kind, v.prompt.trim(), v.shot ?? '']
    case 'stock':
    case 'photo':
      return [v.kind, v.query.trim()]
    case 'library':
      return [v.kind, v.id]
    case 'website':
      return [v.kind, v.url.trim(), v.confirmed]
    case 'animation':
      return [v.kind, v.style, v.objects.map((o) => [o.name, o.label ?? ''])]
    case 'motion':
      return [v.kind, (v.points ?? []).filter(Boolean)]
    case 'media':
      return [v.kind, v.assetId, v.start ?? 0, v.end ?? null]
    default:
      return v
  }
}

/** The same picture was asked for (whatever was found or made for it since). */
export const sameVisual = (a: SceneVisual | undefined, b: SceneVisual | undefined): boolean => canon(asked(a)) === canon(asked(b))

/** Sorted keys: a scene read back from the database (which reorders them) is the scene that was saved. */
function canon(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).filter((k) => o[k] !== undefined).sort().map((k) => `${k}:${canon(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v) ?? 'null'
}

/** What a scene shows and says in a rough cut: a scene with the same key looks and sounds the same in it. */
export function roughSceneKey(s: Pick<ScriptScene, 'title' | 'headline' | 'narration' | 'narrator' | 'visual' | 'footage'>): string {
  return canon([s.title.trim(), s.headline.trim(), s.narration.trim(), s.narrator?.voice ?? '', s.narrator?.speed ?? 1, asked(s.visual), s.visual && s.visual.kind !== 'footage' ? [] : s.footage])
}

/** The brief's choices a rough cut shows (sound effects and the look of AI pictures aren't in it). */
const SHOWN: Array<{ key: keyof Brief; label: string }> = [
  { key: 'title', label: 'title' },
  { key: 'template', label: 'look' },
  { key: 'brandKitId', label: 'brand kit' },
  { key: 'voice', label: 'voice' },
  { key: 'aspect', label: 'shape' },
  { key: 'music', label: 'music' },
  { key: 'drawingStyle', label: 'drawing style' },
  { key: 'logoStamp', label: 'logo' },
  { key: 'narration', label: 'narration' },
  { key: 'captions', label: 'captions' },
  { key: 'onScreenText', label: 'words on screen' },
  { key: 'cards', label: 'title and close cards' },
  { key: 'captionPreset', label: 'caption look' },
  { key: 'captionFont', label: 'caption font' },
  { key: 'captionSize', label: 'caption size' },
  { key: 'captionPosition', label: 'caption place' },
]
/** Parts that are on unless switched off, and choices whose absence means something: the same as saying it. */
const UNSAID: Partial<Record<keyof Brief, unknown>> = { narration: true, captions: true, onScreenText: true, cards: true, logoStamp: false, music: 'off', drawingStyle: 'clean' }

export interface RoughChanges {
  /** Ids of scenes that changed or are new, in the script's order. */
  scenes: string[]
  /** How many of the rough cut's scenes are gone. */
  dropped: number
  /** The scenes that stayed are in another order. */
  moved: boolean
  /** What changed in the brief, in words. */
  brief: string[]
}

/** What is different from the rough cut that was watched. */
export function roughChanges(rough: Pick<RoughCut, 'brief' | 'scenes'>, brief: Brief, scenes: ScriptScene[]): RoughChanges {
  const was = new Map(rough.scenes.map((s) => [s.id, roughSceneKey(s)]))
  const now = new Set(scenes.map((s) => s.id))
  const stayed = rough.scenes.map((s) => s.id).filter((id) => now.has(id))
  const order = scenes.map((s) => s.id).filter((id) => was.has(id))
  const said = (b: Brief, k: keyof Brief) => canon(b[k] ?? UNSAID[k] ?? '')
  return {
    scenes: scenes.filter((s) => was.get(s.id) !== roughSceneKey(s)).map((s) => s.id),
    dropped: rough.scenes.length - stayed.length,
    moved: stayed.join() !== order.join(),
    brief: SHOWN.filter((f) => said(rough.brief, f.key) !== said(brief, f.key)).map((f) => f.label),
  }
}

export const roughIsCurrent = (c: RoughChanges): boolean => !c.scenes.length && !c.dropped && !c.moved && !c.brief.length

/** "2 scenes changed and 1 dropped since this rough cut." ('' when nothing has.) */
export function roughChangesLine(c: RoughChanges): string {
  const parts = [
    ...(c.scenes.length ? [`${c.scenes.length} ${c.scenes.length === 1 ? 'scene' : 'scenes'} changed`] : []),
    ...(c.dropped ? [c.scenes.length ? `${c.dropped} dropped` : `${c.dropped} ${c.dropped === 1 ? 'scene' : 'scenes'} dropped`] : []),
    ...(c.moved ? ['the order changed'] : []),
    ...(c.brief.length ? [`the brief’s ${c.brief.join(', ')} changed`] : []),
  ]
  if (!parts.length) return ''
  const all = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(', ')} and ${parts[parts.length - 1]}`
  return `${all.charAt(0).toUpperCase()}${all.slice(1)} since this rough cut.`
}

/** What a rough cut found (stock, a library clip, illustrations, a voice) put on the script's scenes that still ask for it. */
export function withFound(scenes: ScriptScene[], found: ScriptScene[]): ScriptScene[] {
  const by = new Map(found.map((s) => [s.id, s]))
  return scenes.map((s) => {
    const f = by.get(s.id)
    if (!f) return s
    const visual = f.visual && s.visual && !isPaid(s.visual) && sameVisual(f.visual, s.visual) ? f.visual : s.visual
    const voice = f.voice && f.narration === s.narration ? f.voice : s.voice
    return visual === s.visual && voice === s.voice ? s : { ...s, ...(visual ? { visual } : {}), ...(voice ? { voice } : {}) }
  })
}

const WILL_BE: Record<Paid['kind'], string> = { image: 'an AI picture', aiVideo: 'an AI clip', drawn: 'an AI drawing' }

/** The line on a sketched scene: what will be made there. */
export function sketchNote(v: SceneVisual | undefined, max = 130): string {
  if (!isPaid(v)) return ''
  const what = v.prompt.replace(/\s+/g, ' ').trim()
  const cut = what.length <= max ? what : `${what.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:.\s]+$/, '')}…`
  return `Sketch. Will be ${WILL_BE[v.kind]}${cut ? `: ${cut}` : ''}`
}

const MAX_SHAPES = 28
const MAX_POINTS = 24

/** Shapes as an AI or an app sent them, made safe to draw: known kinds, enough numbers, inside (or just over) the frame. */
export function cleanShapes(raw: unknown, aspect: Brief['aspect']): SketchShape[] {
  if (!Array.isArray(raw)) return []
  const f = sketchFrame(aspect)
  const out: SketchShape[] = []
  for (const r of raw as Array<Partial<SketchShape> | null>) {
    if (out.length >= MAX_SHAPES) break
    if (!r || !SKETCH_SHAPES.includes(r.shape as never) || !Array.isArray(r.points)) continue
    const round = r.shape === 'box' || r.shape === 'oval'
    const nums = r.points.slice(0, round ? 4 : MAX_POINTS * 2).map(Number)
    if (nums.some((n) => !Number.isFinite(n))) continue
    if (round) {
      if (nums.length < 4 || nums[2] <= 0 || nums[3] <= 0) continue
    } else {
      if (nums.length % 2) nums.pop()
      if (nums.length < (r.shape === 'area' ? 6 : 4)) continue
    }
    // a shape may run off the edge (a horizon, a hill), never far
    const points = nums.map((n, i) => {
      const side = i % 2 ? f.height : f.width
      return Math.round(Math.max(-side * 0.25, Math.min(side * 1.25, n)) * 10) / 10
    })
    out.push({ shape: r.shape as SketchShape['shape'], tone: SKETCH_TONES.includes(r.tone as never) ? (r.tone as SketchShape['tone']) : 'ink', filled: r.filled === true, points })
  }
  return out
}

/** A sketch with no AI: a stand-in subject on a horizon, different enough by kind to tell a clip from a drawing. */
export function plainShapes(v: SceneVisual | undefined, aspect: Brief['aspect']): SketchShape[] {
  const { width: w, height: h } = sketchFrame(aspect)
  const cx = w / 2
  const cy = h * 0.52
  const horizon: SketchShape = { shape: 'line', tone: 'mid', filled: false, points: [w * 0.08, h * 0.74, w * 0.92, h * 0.74] }
  if (v?.kind === 'drawn')
    // a figure with an arm out, and what it points at
    return [
      horizon,
      { shape: 'oval', tone: 'ink', filled: false, points: [cx - 18, cy - 12, 6, 6] },
      { shape: 'line', tone: 'ink', filled: false, points: [cx - 18, cy - 6, cx - 18, cy + 9] },
      { shape: 'line', tone: 'ink', filled: false, points: [cx - 25, cy + 20, cx - 18, cy + 9, cx - 11, cy + 20] },
      { shape: 'line', tone: 'ink', filled: false, points: [cx - 26, cy + 5, cx - 18, cy - 1, cx - 7, cy - 6] },
      { shape: 'box', tone: 'accent', filled: true, points: [cx + 5, cy - 12, 24, 18] },
    ]
  const scenery: SketchShape[] = [
    { shape: 'area', tone: 'light', filled: true, points: [w * 0.08, h * 0.74, w * 0.32, h * 0.44, w * 0.5, h * 0.62, w * 0.68, h * 0.38, w * 0.92, h * 0.74] },
    { shape: 'oval', tone: 'accent', filled: true, points: [w * 0.76, h * 0.3, 7, 7] },
    horizon,
  ]
  // a clip moves: an arrow says so
  return v?.kind === 'aiVideo' ? [...scenery, { shape: 'line', tone: 'ink', filled: false, points: [cx - 16, h * 0.84, cx + 16, h * 0.84, cx + 11, h * 0.81, cx + 16, h * 0.84, cx + 11, h * 0.87] }] : scenery
}

const hex = (c: string): [number, number, number] | undefined => {
  const m = /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(c.trim())
  if (!m) return undefined
  const s = m[1].length === 3 ? [...m[1]].map((x) => x + x).join('') : m[1]
  return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16)) as [number, number, number]
}
/** `a` mixed into `b` (0: all b). */
function mix(a: string, b: string, k: number): string {
  const x = hex(a)
  const y = hex(b)
  if (!x || !y) return k >= 0.5 ? a : b
  return `#${x.map((v, i) => Math.round(v * k + y[i] * (1 - k)).toString(16).padStart(2, '0')).join('')}`
}

/** A smooth line through its points. */
function smooth(p: Array<[number, number]>): string {
  let d = `M${p[0][0]} ${p[0][1]}`
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)]
    const b = p[i]
    const c = p[i + 1]
    const e = p[Math.min(p.length - 1, i + 2)]
    const n = (v: number) => Math.round(v * 100) / 100
    d += `C${n(b[0] + (c[0] - a[0]) / 6)} ${n(b[1] + (c[1] - a[1]) / 6)} ${n(c[0] - (e[0] - b[0]) / 6)} ${n(c[1] - (e[1] - b[1]) / 6)} ${c[0]} ${c[1]}`
  }
  return d
}

/** The sketch as an SVG picture in the video's own colours (numbers and hex colours only: nothing in it is anyone's text). */
export function sketchSvg(shapes: SketchShape[], aspect: Brief['aspect'], pal: { canvas: string; ink: string; accent: string }): string {
  const { width: w, height: h } = sketchFrame(aspect)
  const paper = hex(pal.canvas) ? pal.canvas : '#111111'
  const ink = hex(pal.ink) ? pal.ink : '#ffffff'
  const accent = hex(pal.accent) ? pal.accent : ink
  const tone = { ink: mix(ink, paper, 0.92), accent, mid: mix(ink, paper, 0.5), light: mix(ink, paper, 0.18) }
  const body = shapes
    .map((s) => {
      const c = tone[s.tone]
      const look = s.filled ? `fill="${c}" stroke="${c}"` : `fill="none" stroke="${c}"`
      const p = s.points
      if (s.shape === 'box') return `<rect x="${p[0]}" y="${p[1]}" width="${p[2]}" height="${p[3]}" rx="1.2" ${look}/>`
      if (s.shape === 'oval') return `<ellipse cx="${p[0]}" cy="${p[1]}" rx="${p[2]}" ry="${p[3]}" ${look}/>`
      const at: Array<[number, number]> = []
      for (let i = 0; i + 1 < p.length; i += 2) at.push([p[i], p[i + 1]])
      if (s.shape === 'curve') return `<path d="${smooth(at)}" ${look}/>`
      return `<path d="M${at.map((a) => a.join(' ')).join('L')}${s.shape === 'area' ? 'Z' : ''}" ${look}/>`
    })
    .join('')
  // the dashed edge says "not the picture yet"
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w * 8}" height="${h * 8}" viewBox="0 0 ${w} ${h}"><rect width="${w}" height="${h}" fill="${paper}"/><g stroke-width="0.9" stroke-linecap="round" stroke-linejoin="round">${body}</g><rect x="2.5" y="2.5" width="${w - 5}" height="${h - 5}" rx="2" fill="none" stroke="${tone.mid}" stroke-width="0.4" stroke-dasharray="2.4 1.8"/></svg>`
}

/** The SVG as an address an <img> can show (no file, nothing in the library). */
export const svgUrl = (svg: string): string => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`

/** GET /api/ai/produce/rough: the rough cut to watch, or null when there is none (or its media are gone). */
export interface RoughCutView {
  rough: RoughCut
  /** Its timeline, built now from the media it used. */
  project: import('./types').Project
  /** Each scene's place in it, seconds, and a small picture where it has one (none: words, a diagram or an animation). */
  scenes: Array<{ id: Id; start: number; end: number; picture?: string; sketch?: boolean }>
}

/** Each scene of a rough cut, and why it isn't right to watch ([]: every scene shows something, in order, with no gap). */
export function roughFaults(v: RoughCutView): string[] {
  const out: string[] = []
  const items = v.project.tracks.filter((t) => t.kind !== 'audio').flatMap((t) => t.items)
  let last = v.scenes[0]?.start ?? 0
  for (const s of v.scenes) {
    if (Math.abs(s.start - last) > 0.05) out.push(`${s.id} starts at ${s.start.toFixed(2)} s, not ${last.toFixed(2)} s`)
    last = s.end
    const on = items.filter((i) => i.type !== 'caption' && i.start < s.end - 0.1 && i.start + i.duration > s.start + 0.1)
    // a picture, or words and shapes over the scene's card
    const shows = on.some((i) => i.type === 'video' || i.type === 'image') || on.some((i) => i.type === 'text') || on.filter((i) => i.type === 'shape').length > 1
    if (!shows) out.push(`${s.id} shows nothing`)
  }
  return out
}

/** A 3D scene's tokens while the model thought at its own default (before 14 Nov 2026): what the other styles are scaled from. */
const DEFAULT_EFFORT_3D = { input: 80_000, output: 90_000 }

/**
 * Tokens one drawing takes (writing the code, then up to three looks at its own frames, each answer with the model's
 * thinking).
 *
 * 3D (three.js): 80,000 in and 55,000 out. Measured at medium effort on the live site on 15 Nov 2026: three studio3d
 * scenes on claude-fable-5-2 took 10 requests, 221,054 tokens in and 123,016 out ($6.69 at list price), so about
 * 74,000 in and 41,000 out a scene. That is one run, and a scene that needs a fix or a third look takes more: the
 * output stays about a third above the measurement (three such scenes then read as roughly $8.50, not the $13 the
 * default-effort figures gave).
 *
 * 2D and motion-graphics code is shorter; neither they nor Blender have a measurement at medium effort, so they keep
 * the figures scaled from the default-effort 3D scene.
 */
export function drawnTokens(style: string | undefined): { input: number; output: number } {
  if (is3dDrawingStyle(style)) return { input: 80_000, output: 55_000 }
  const k = isBlenderStyle(style) ? 1 : isLottieStyle(style) ? 0.35 : 0.55
  return { input: Math.round(DEFAULT_EFFORT_3D.input * k), output: Math.round(DEFAULT_EFFORT_3D.output * k) }
}
