// Shorts from one recording (roadmap step 7, part 7a; plans/next-roadmap.md on the reports branch). The space's AI
// reads a long recording's transcript, line by numbered line, and proposes its strongest moments; code checks each one
// (whole lines, 15–75 seconds, no overlap) and the person ticks, nudges and renames them. Each ticked moment becomes its
// own 9:16 project: that part of the recording filling the frame, the cut plan of Edit my recording applied (pauses,
// fillers, every repeated line's last take), captions above the platforms' buttons, and the hook as a title for the
// first seconds. Source seconds throughout are seconds into the recording's file.
import { generateCaptions } from './captions'
import { createProject, createTextItem, createVideoItem } from './factory'
import { addAsset, addItem } from './ops'
import { CAPTION_PRESETS } from './presets'
import { applyCutPlan, buildCutPlan } from './retakes'
import { verticalSafeRect } from './safeZones'
import { type PersonSample, applyFollow, headHeight } from './follow'
import { FACE_Y, type PunchStyle, applyPunchIns } from './punchIn'
import type { Asset, CaptionStyle, Project, Transcript } from './types'

/** A line of what was said (source seconds), as the moments are counted in. */
export interface ShortLine {
  start: number
  end: number
  text: string
}

/** A moment proposed for a short: whole lines `fromLine`..`toLine` (0-based, inclusive). */
export interface ShortMoment {
  id: string
  fromLine: number
  toLine: number
  /** Source seconds: the first line's start to the last line's end. */
  start: number
  end: number
  /** A few words naming it (the project's name). */
  title: string
  /** The line on screen for the first seconds, to stop the scroll. */
  hook: string
  /** Why it was picked, in a few words a person can check. */
  why: string
}

export interface ShortsPlan {
  assetId: string
  lines: ShortLine[]
  moments: ShortMoment[]
  /** 'ai': the space's AI proposed them; 'none': no AI could (the note says why). */
  decidedBy: 'ai' | 'none'
  note?: string
  /** How many of the space's rules the AI was given. */
  rules?: number
}

/** How long a short may be (seconds): what the AI is asked for, and what code lets through. */
export const SHORT_SECONDS = { ideal: [20, 60] as const, min: 15, max: 75 }
/** A nudged moment may be a little outside that, by the person's choice. */
export const NUDGE_SECONDS = { min: 5, max: 120 }
export const MAX_SHORTS = 10
/** The short's canvas. */
export const SHORT_SIZE = { width: 1080, height: 1920 }

const r3 = (v: number) => Math.round(v * 1000) / 1000

/** The recording's lines (split at pauses and sentence ends, as Edit my recording splits them). */
export function shortLines(transcript: Transcript): ShortLine[] {
  const words = transcript.segments.flatMap((s) => s.words).filter((w) => w.w.trim())
  if (!words.length) return []
  return buildCutPlan(transcript, { itemId: '', assetId: '', range: { start: 0, end: words[words.length - 1].end + 1 } }).lines
}

const span = (lines: ShortLine[], a: number, b: number) => lines[b].end - lines[a].start

/** A moment for lines a..b with the AI's words. */
function moment(lines: ShortLine[], a: number, b: number, words: { title: string; hook: string; why: string }): ShortMoment {
  return { id: `m${a}-${b}`, fromLine: a, toLine: b, start: r3(lines[a].start), end: r3(lines[b].end), title: words.title, hook: words.hook, why: words.why }
}

/**
 * The AI's proposals made safe: line numbers inside the transcript and in order (one wholly outside it is dropped), lengthened to at least
 * SHORT_SECONDS.min with the lines after (or before) and shortened to at most SHORT_SECONDS.max from the end, none
 * overlapping one kept before it (the AI lists its best first), at most `max`.
 */
export function checkMoments(lines: ShortLine[], raw: Array<{ fromLine: number; toLine: number; title?: string; hook?: string; why?: string }>, max = MAX_SHORTS): ShortMoment[] {
  const out: ShortMoment[] = []
  const n = lines.length
  if (!n) return out
  for (const r of raw) {
    if (out.length >= max) break
    if (!Number.isFinite(r.fromLine) || !Number.isFinite(r.toLine)) continue
    // a moment wholly outside the lines isn't one the AI could have meant (only an end past the last line is pulled in)
    if (Math.min(r.fromLine, r.toLine) > n - 1 || Math.max(r.fromLine, r.toLine) < 0) continue
    let a = Math.max(0, Math.min(n - 1, Math.round(Math.min(r.fromLine, r.toLine))))
    let b = Math.max(0, Math.min(n - 1, Math.round(Math.max(r.fromLine, r.toLine))))
    while (span(lines, a, b) < SHORT_SECONDS.min && b < n - 1 && span(lines, a, b + 1) <= SHORT_SECONDS.max) b++
    while (span(lines, a, b) < SHORT_SECONDS.min && a > 0 && span(lines, a - 1, b) <= SHORT_SECONDS.max) a--
    while (span(lines, a, b) > SHORT_SECONDS.max && b > a) b--
    const len = span(lines, a, b)
    if (len < SHORT_SECONDS.min || len > SHORT_SECONDS.max) continue
    if (out.some((m) => a <= m.toLine && b >= m.fromLine)) continue
    const clean = (s: string | undefined, cap: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, cap)
    const title = clean(r.title, 80) || clean(lines[a].text, 60)
    out.push(moment(lines, a, b, { title, hook: clean(r.hook, 90) || title, why: clean(r.why, 160) }))
  }
  return out
}

/** The moment with one edge moved by a line (`dir` -1: earlier, 1: later), or null when that would break it. */
export function nudgeMoment(lines: ShortLine[], m: ShortMoment, edge: 'start' | 'end', dir: -1 | 1): ShortMoment | null {
  const a = edge === 'start' ? m.fromLine + dir : m.fromLine
  const b = edge === 'end' ? m.toLine + dir : m.toLine
  if (a < 0 || b >= lines.length || a > b) return null
  const len = span(lines, a, b)
  if (len < NUDGE_SECONDS.min || len > NUDGE_SECONDS.max) return null
  return moment(lines, a, b, m)
}

/** What is said in a moment. */
export function momentText(lines: ShortLine[], m: Pick<ShortMoment, 'fromLine' | 'toLine'>): string {
  return lines
    .slice(m.fromLine, m.toLine + 1)
    .map((l) => l.text)
    .join(' ')
}

/** Moments that overlap another (after nudging): the later one of each pair, by id. */
export function overlapping(moments: ShortMoment[]): Set<string> {
  const out = new Set<string>()
  const sorted = [...moments].sort((x, y) => x.fromLine - y.fromLine)
  for (let i = 1; i < sorted.length; i++) if (sorted[i].fromLine <= sorted[i - 1].toLine) out.add(sorted[i].id)
  return out
}

/** Captions for a short: big words one line at a time, the one being said lit, above the platforms' buttons and
 * clear of the button column on the right (captions are drawn centred, so the box is as wide as the nearer side
 * allows on both). */
export function shortCaptionStyle(): CaptionStyle {
  const k = CAPTION_PRESETS.find((c) => c.id === 'karaoke')!
  const W = SHORT_SIZE.width
  const safe = verticalSafeRect(W, SHORT_SIZE.height)
  const boxWidth = Math.floor(2 * Math.min(W / 2 - safe.left, safe.right - W / 2))
  return { preset: 'karaoke', ...structuredClone(k.caption), style: { ...structuredClone(k.caption.style), boxWidth }, position: 0.66 }
}

export interface ShortOptions {
  /** The recording, with its transcript (for the cut plan and captions). */
  asset: Asset
  moment: ShortMoment
  name?: string
  /** Cut pauses, fillers and repeated lines (Edit my recording's plan, every repeated line keeping its last take). */
  cut?: boolean
  captions?: boolean
  /** The hook as a title for the first seconds. */
  hook?: boolean
  /** Where the person's head is over the moment (the 'media.track' job): the frame follows them. */
  samples?: PersonSample[]
  /** Punch-in zooms at the jump cuts and key moments (part 7c); smooth unless said. */
  punch?: PunchStyle
}

/** Seconds the hook stays on screen. */
export const HOOK_SECONDS = 2.5

/** The project for one short: 9:16, the moment filling the frame (following the person, given samples), cut, captioned, with its hook. */
export function shortProject(o: ShortOptions): Project {
  const { asset, moment: m } = o
  const { width: W, height: H } = SHORT_SIZE
  let p = createProject({ name: o.name ?? m.title, width: W, height: H })
  p = addAsset(p, asset)
  const clip = createVideoItem(p.assets[asset.id], 0, { in: m.start, duration: r3(m.end - m.start), fit: 'cover', name: asset.name })
  p = addItem(p, clip)
  if (o.cut !== false && asset.transcript) p = applyCutPlan(p, buildCutPlan(asset.transcript, { itemId: clip.id, assetId: asset.id, range: { start: m.start, end: m.end } }))
  const samples = o.samples?.filter((s) => s.t >= m.start - 1 && s.t <= m.end + 1) ?? []
  // zooms first: following reads the zoom to keep the person in the middle and the frame filled
  const punch = o.punch ?? 'smooth'
  if (punch !== 'none') p = applyPunchIns(p, asset.id, { style: punch, faceY: samples.some((s) => s.head) ? headHeight(samples) : FACE_Y })
  if (samples.length) p = applyFollow(p, asset.id, samples)
  if (o.captions !== false && asset.transcript) p = generateCaptions(p, { style: shortCaptionStyle() })
  if (o.hook !== false && m.hook.trim()) {
    const safe = verticalSafeRect(W, H)
    const t = createTextItem(0, 'heading', { name: 'Hook', text: m.hook.trim(), duration: HOOK_SECONDS }, { width: W, height: H })
    // the background's padding is drawn outside the box: the box is narrower by it, so a long hook stays clear too
    // (an even width, so the box doesn't end half a pixel past the clear part once its centre is rounded)
    const pad = 22
    t.style = { ...t.style, fontSize: 68, fontWeight: 800, boxWidth: 2 * Math.floor((safe.right - safe.left - 2 * pad) / 2), background: { color: '#000000', radius: 18, padding: pad, opacity: 0.78 } }
    // in the top quarter, inside the part every platform leaves clear
    t.transform = { ...t.transform, x: Math.round((safe.left + safe.right) / 2 - W / 2), y: Math.round(safe.top + H * 0.1 - H / 2) }
    p = addItem(p, t)
  }
  return p
}
