// Shorts from one recording (roadmap step 7, part 7a; plans/next-roadmap.md on the reports branch). The space's AI
// reads a long recording's transcript, line by numbered line, and proposes its strongest moments; code checks each one
// (whole lines, 15–75 seconds, no overlap) and the person ticks, nudges and renames them. Each ticked moment becomes its
// own 9:16 project: that part of the recording filling the frame, the cut plan of Edit my recording applied (pauses,
// fillers, every repeated line's last take), captions above the platforms' buttons, and the hook as a title for the
// first seconds. Source seconds throughout are seconds into the recording's file. Step 9c: made from an edited
// recording, a short keeps the cutaways that fall inside its moment (`cutawaysOver`), at the words they were over.
import { generateCaptions } from './captions'
import { createImageItem, createProject, createTextItem, createTrack, createVideoItem } from './factory'
import { addAsset, addItem, projectDuration } from './ops'
import { type PostCheckAnswer, numbersNotSaid, saidNumbers } from './postWords'
import { clipSourceAt } from './speed'
import { timelineAtSource } from './replace'
import { CUTAWAY_PUSH } from './overlays'
import { CAPTION_PRESETS } from './presets'
import { type CutCandidate, type CutKind, applyCutPlan, buildCutPlan, planRanges } from './retakes'
import { verticalSafeRect } from './safeZones'
import { type Conversation, canFrame, frameConversation } from './conversation'
import { type PersonSample, applyFollow, headHeight } from './follow'
import { FACE_Y, type PunchStyle, applyPunchIns } from './punchIn'
import type { Asset, AudioItem, CaptionStyle, Item, Project, Transcript, TranscriptWord, VideoItem } from './types'

/** A line of what was said (source seconds), as the moments are counted in. */
export interface ShortLine {
  start: number
  end: number
  text: string
  /** Where it is once the takes that go are cut (`cleanLines`): what a moment's length is measured by. */
  clean?: { start: number; end: number }
}

/** A moment proposed for a short: whole lines `fromLine`..`toLine` (0-based, inclusive). */
export interface ShortMoment {
  id: string
  fromLine: number
  toLine: number
  /** Source seconds: the first line's start to the last line's end. */
  start: number
  end: number
  /** Seconds of it once the repeated lines inside are cut, when that is less than its part of the recording. */
  seconds?: number
  /** A few words naming it (the project's name). */
  title: string
  /** The line on screen for the first seconds, to stop the scroll. */
  hook: string
  /** Why it was picked, in a few words a person can check. */
  why: string
  /** The AI's second reading: it doesn't give what its title or hook promises, and why. Shown last, for the person to decide. */
  weak?: string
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
  /** How many earlier videos that did well it was told about (step 19, results.ts). */
  learned?: number
  /** The AI read each title and hook again beside what is said in its moment: what it put right, and what was wrong with it. */
  checked?: { fixed: Array<{ id: string; part: 'title' | 'hook'; wrong: string }> }
  /** Names in them that aren't on the space's list, to ask the person about (askNames.ts). */
  names?: string[]
}

/** How long a short may be (seconds): what the AI is asked for, and what code lets through. */
export const SHORT_SECONDS = { ideal: [20, 60] as const, min: 15, max: 75 }
/** A nudged moment may be a little outside that, by the person's choice. */
export const NUDGE_SECONDS = { min: 5, max: 120 }
export const MAX_SHORTS = 10
/** Characters a short's title and hook may have. */
export const SHORT_WORDS = { title: 80, hook: 90 } as const
/** The short's canvas. */
export const SHORT_SIZE = { width: 1080, height: 1920 }

/** Seconds of a sentence's start a moment is lengthened by. */
const LEAD_IN = 5
const BROKEN = /(-|–|—|…|\.\.\.)\s*$/
const FINISHED = /(?<!\.\.)[.?!]["”’)]*\s*$/
const r3 = (v: number) => Math.round(v * 1000) / 1000

/** The recording's lines (split at pauses and sentence ends, as Edit my recording splits them). */
export function shortLines(transcript: Transcript): ShortLine[] {
  const words = transcript.segments.flatMap((s) => s.words).filter((w) => w.w.trim())
  if (!words.length) return []
  return buildCutPlan(transcript, { itemId: '', assetId: '', range: { start: 0, end: words[words.length - 1].end + 1 } }).lines
}

/** Repeated lines and false starts that go when the recording is cut by code (every repeated line keeps its last finished take), as merged source ranges. */
function repeatsOf(transcript: Transcript): { lines: ShortLine[]; gone: Array<{ start: number; end: number }> } {
  const words = transcript.segments.flatMap((s) => s.words).filter((w) => w.w.trim())
  if (!words.length) return { lines: [], gone: [] }
  const plan = buildCutPlan(transcript, { itemId: '', assetId: '', range: { start: 0, end: words[words.length - 1].end + 1 } })
  return { lines: plan.lines, gone: planRanges(plan, new Set(plan.cuts.filter((c) => c.on && (c.kind === 'retake' || c.kind === 'restart')).map((c) => c.id))) }
}

const inside = (w: { start: number; end: number }, gone: Array<{ start: number; end: number }>) => gone.some((g) => (w.start + w.end) / 2 >= g.start && (w.start + w.end) / 2 < g.end)

/** The words a short made of the recording has: without the repeated lines and false starts `shortProject` cuts. */
export function cleanWords<T extends TranscriptWord>(words: readonly T[]): T[] {
  if (!words.length) return []
  const { gone } = repeatsOf({ language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words: [...words] }] })
  return words.filter((w) => !inside(w, gone))
}

/**
 * The recording's lines as a short made of them says them: a repeated line once, a false start gone. Moments are picked
 * from these, so what the AI reads, a short's length and its words on the card are the ones it ends up with (picked from
 * all that was said, a short's 15 seconds could be 9 once its repeats were cut). `clean` is each line's time without them.
 */
export function cleanLines(transcript: Transcript): ShortLine[] {
  const { lines, gone } = repeatsOf(transcript)
  if (!gone.length) return lines
  const words = transcript.segments.flatMap((s) => s.words).filter((w) => w.w.trim())
  const before = (t: number) => gone.reduce((n, g) => n + Math.max(0, Math.min(t, g.end) - g.start), 0)
  const out: ShortLine[] = []
  let i = 0
  for (const l of lines) {
    while (i < words.length && words[i].start < l.start - 0.005) i++
    const all: TranscriptWord[] = []
    for (; i < words.length && words[i].end <= l.end + 0.005; i++) all.push(words[i])
    const kept = all.filter((w) => !inside(w, gone))
    if (!kept.some((w) => /[\p{L}\p{N}]/u.test(w.w))) continue
    const [start, end] = [r3(kept[0].start), r3(kept[kept.length - 1].end)]
    out.push({ start, end, text: kept.length === all.length ? l.text : kept.map((w) => w.w.trim()).join(' '), clean: { start: r3(start - before(start)), end: r3(end - before(end)) } })
  }
  return out
}

/** Seconds of lines a..b, without what is cut from between them. */
const span = (lines: ShortLine[], a: number, b: number) => (lines[b].clean ?? lines[b]).end - (lines[a].clean ?? lines[a]).start

/** How long a moment is as a short, before its pauses are cut. */
export const momentSeconds = (m: Pick<ShortMoment, 'start' | 'end' | 'seconds'>): number => m.seconds ?? m.end - m.start

/** A moment for lines a..b with the AI's words. */
function moment(lines: ShortLine[], a: number, b: number, words: { title: string; hook: string; why: string }): ShortMoment {
  const seconds = r3(span(lines, a, b))
  return { id: `m${a}-${b}`, fromLine: a, toLine: b, start: r3(lines[a].start), end: r3(lines[b].end), ...(seconds < r3(lines[b].end - lines[a].start) - 0.05 ? { seconds } : {}), title: words.title, hook: words.hook, why: words.why }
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
    // a pause inside its first sentence made that two lines ("My … name is Dalia"), and the AI took the second: the words
    // before it come along, when they are few
    if (a > 0 && /^["“‘(]*\p{Ll}/u.test(lines[a].text) && !FINISHED.test(lines[a - 1].text)) {
      let s = a - 1
      while (s > 0 && !FINISHED.test(lines[s - 1].text) && lines[a].start - lines[s - 1].start <= LEAD_IN) s--
      const first = s === 0 || FINISHED.test(lines[s - 1].text)
      if (first && lines[a].start - lines[s].start <= LEAD_IN && span(lines, s, b) <= SHORT_SECONDS.max && !out.some((m) => s <= m.toLine && b >= m.fromLine)) a = s
    }
    // a moment that stops inside a sentence goes on to its end, when that is near
    if (!FINISHED.test(lines[b].text) && !BROKEN.test(lines[b].text)) {
      let e = b
      while (e < n - 1 && !FINISHED.test(lines[e].text) && !BROKEN.test(lines[e].text) && lines[e + 1].end - lines[b].end <= LEAD_IN) e++
      if (e > b && FINISHED.test(lines[e].text) && span(lines, a, e) <= SHORT_SECONDS.max && !out.some((m) => a <= m.toLine && e >= m.fromLine)) b = e
    }
    // a last sentence the speaker broke off ("… made sense for me in terms of --"), or whose end doesn't fit, is left out,
    // back to a finished one (a transcript with no full stops has none, and stays as it is)
    if (!FINISHED.test(lines[b].text)) {
      let e = b - 1
      while (e > a && !FINISHED.test(lines[e].text)) e--
      if (e >= a && FINISHED.test(lines[e].text) && span(lines, a, e) >= SHORT_SECONDS.min) b = e
    }
    const len = span(lines, a, b)
    if (len < SHORT_SECONDS.min || len > SHORT_SECONDS.max) continue
    if (out.some((m) => a <= m.toLine && b >= m.fromLine)) continue
    const clean = (s: string | undefined, cap: number) => (s ?? '').replace(/\s+/g, ' ').trim().slice(0, cap)
    const title = clean(r.title, SHORT_WORDS.title) || clean(lines[a].text, 60)
    out.push(moment(lines, a, b, { title, hook: clean(r.hook, SHORT_WORDS.hook) || title, why: clean(r.why, 160) }))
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

/** The titles and hooks a second reading goes through ('title0', 'hook0', …), each beside what is said in its moment. */
export function momentCheckParts(lines: ShortLine[], moments: ShortMoment[]): Array<{ said: string; parts: Array<{ part: string; text: string }> }> {
  return moments.map((m, i) => ({ said: momentText(lines, m), parts: [{ part: `title${i}`, text: m.title }, { part: `hook${i}`, text: m.hook }].filter((p) => p.text.trim()) }))
}

/** The second reading of the shorts: the parts', and of each short (by its number, from 1) whether it gives what it promises. */
export interface MomentCheckAnswer extends PostCheckAnswer {
  shorts?: Array<{ short?: number; delivers?: boolean; why?: string }>
}

/**
 * The second reading's corrections, put in where they may be: only a title or hook it found something unsaid in, and
 * only when what it wrote instead is different, fits, has no number that isn't said in the moment, and (a title) isn't
 * another short's. One it couldn't put right stays as it was, for the person to see. A short that doesn't give what it
 * promises is marked with why, and comes after the others (step 47c).
 */
export function applyMomentCheck(lines: ShortLine[], moments: ShortMoment[], raw: MomentCheckAnswer): { moments: ShortMoment[]; fixed: NonNullable<ShortsPlan['checked']>['fixed'] } {
  const out = moments.map((m) => ({ ...m }))
  const fixed: NonNullable<ShortsPlan['checked']>['fixed'] = []
  const tidy = (s: string | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
  for (const r of raw.parts ?? []) {
    const at = /^(title|hook)(\d+)$/.exec(r.part ?? '')
    const m = at ? out[Number(at[2])] : undefined
    if (!at || !m) continue
    const part = at[1] as 'title' | 'hook'
    const wrong = (r.claims ?? []).filter((c) => c.supported === false).map((c) => tidy(c.words)).filter(Boolean)
    if (!wrong.length || fixed.some((f) => f.id === m.id && f.part === part)) continue
    const text = tidy(r.text).replace(/^["“'‘]+|["”'’]+$/g, '')
    if (!text || text === m[part] || text.length > SHORT_WORDS[part]) continue
    const known = saidNumbers(momentText(lines, m))
    const before = numbersNotSaid(m[part], known)
    if (numbersNotSaid(text, known).some((n) => !before.includes(n))) continue
    if (part === 'title' && out.some((x) => x !== m && x.title.toLowerCase() === text.toLowerCase())) continue
    m[part] = text
    fixed.push({ id: m.id, part, wrong: wrong.join('; ').slice(0, 300) })
  }
  for (const s of raw.shorts ?? []) {
    const m = out[(s.short ?? 0) - 1]
    if (m && s.delivers === false) m.weak = tidy(s.why).slice(0, 200) || 'It may not give what its title promises.'
  }
  return { moments: [...out.filter((m) => !m.weak), ...out.filter((m) => m.weak)], fixed }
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
  /** Cut pauses, fillers and repeated lines (Edit my recording's plan, every repeated line keeping its last take); a list: only those kinds. */
  cut?: boolean | readonly CutKind[]
  captions?: boolean
  /** The hook as a title for the first seconds. */
  hook?: boolean
  /** Where the person's head is over the moment (the 'media.track' job): the frame follows them. */
  samples?: PersonSample[]
  /** Who speaks when in it, when that has been worked out: each short shows whoever is talking (and `samples` isn't needed). */
  conversation?: Conversation | null
  /** Punch-in zooms at the jump cuts and key moments (part 7c); smooth unless said. */
  punch?: PunchStyle
  /** Cutaways from the edited recording (step 9c, `cutawaysOver`): the ones inside the moment go on, over the same words. */
  cutaways?: CarriedCutaway[]
}

/** A cutaway on an edited recording, by where it is in the recording's file (step 9c), to carry into a short. */
export interface CarriedCutaway {
  asset: Asset
  /** Source seconds of the recording it starts over. */
  at: number
  duration: number
  /** Seconds into its own clip it starts (a stock clip skips its first frames). */
  in: number
  name: string
}

/** Items Graphics over footage put on as cutaways (step 9): found by the name it gives them. */
export const isCutawayItem = (it: Item) => (it.type === 'video' || it.type === 'image') && (it.name ?? '').startsWith('Cutaway · ')

/** The cutaways over a recording in this project, each placed by the recording's source time it starts over. */
export function cutawaysOver(p: Project, assetId: string): CarriedCutaway[] {
  const items = p.tracks.flatMap((t) => t.items)
  const recs = items.filter((it): it is VideoItem | AudioItem => (it.type === 'video' || it.type === 'audio') && it.assetId === assetId && !(it.type === 'video' && it.freezeAt !== undefined))
  const out: CarriedCutaway[] = []
  for (const c of items) {
    if (!isCutawayItem(c) || !('assetId' in c)) continue
    const asset = p.assets[c.assetId]
    const rec = recs.find((r) => c.start >= r.start - 0.001 && c.start < r.start + r.duration)
    if (!asset || !rec) continue
    out.push({ asset, at: Math.round(clipSourceAt(rec, c.start - rec.start) * 1000) / 1000, duration: c.duration, in: c.type === 'video' ? c.in : 0, name: c.name ?? 'Cutaway' })
  }
  return out.sort((a, b) => a.at - b.at)
}

/** The shortest a carried cutaway can be once a short's end cuts it (shorter is a flash, so it is left out). */
const CARRIED_MIN = 1.5

/** Lays carried cutaways over a short (silent, filling the 9:16 frame, fading), on their own track above the recording. */
function addCutaways(p0: Project, assetId: string, cuts: CarriedCutaway[]): Project {
  let p = p0
  const recs = p.tracks.flatMap((t) => t.items).filter((it) => it.type === 'video' && it.assetId === assetId)
  const end = projectDuration(p)
  const track = createTrack('overlay', { name: 'Cutaways' })
  for (const c of cuts) {
    const t = recs.map((r) => timelineAtSource(r, c.at)).find((x) => x !== undefined)
    if (t === undefined) continue
    const duration = Math.round(Math.min(c.duration, end - t) * 1000) / 1000
    if (duration < CARRIED_MIN) continue
    // a clip ends where it ended; it doesn't run on past the short's end
    if (track.items.some((x) => t < x.start + x.duration && x.start < t + duration)) continue
    p = addAsset(p, c.asset)
    const anim = { in: { preset: 'fade' as const, duration: 0.25 }, out: { preset: 'fade' as const, duration: 0.25 } }
    const base = { name: c.name, duration, fit: 'cover' as const, transform: { x: 0, y: 0, scale: 1, rotation: 0 }, animations: anim }
    track.items.push(
      c.asset.kind === 'image'
        ? createImageItem(p.assets[c.asset.id], t, { ...base, keyframes: { scale: [{ t: 0, value: 1 }, { t: duration, value: CUTAWAY_PUSH }] } })
        : createVideoItem(p.assets[c.asset.id], t, { ...base, in: c.in, volume: 0 }),
    )
  }
  if (!track.items.length) return p
  track.items.sort((a, b) => a.start - b.start)
  return { ...p, tracks: [...p.tracks, track], updatedAt: Date.now() }
}

/** Seconds before a moment its given-up goes' good ones are looked for. */
const GIVEN_UP_BACK = 120

/**
 * Goes at a line given up inside a moment, where the line was said whole before the moment starts: the moment alone
 * doesn't show it is a repeat. (An early go whose good one comes after the moment's end stays: here it is said once.)
 */
function givenUpWithin(transcript: Transcript, m: { start: number; end: number }): CutCandidate[] {
  // a repeat is only looked for a little way ahead (retakes.ts), so a little way back is enough
  const plan = buildCutPlan(transcript, { itemId: '', assetId: '', range: { start: Math.max(0, m.start - GIVEN_UP_BACK), end: m.end } })
  return plan.cuts.filter((c) => {
    if (!c.on || c.kind !== 'retake' || c.start < m.start - 0.005 || c.end > m.end + 0.005) return false
    const g = plan.groups.find((x) => x.id === c.group)
    const kept = g && g.keep >= 0 ? g.takes[Math.min(g.takes.length - 1, g.keep)] : undefined
    return !!kept && kept.start < m.start - 0.005 && kept.start < c.start
  })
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
  if (o.cut !== false && asset.transcript) {
    const plan = buildCutPlan(asset.transcript, { itemId: clip.id, assetId: asset.id, range: { start: m.start, end: m.end } })
    plan.cuts.push(...givenUpWithin(asset.transcript, m))
    const kinds = typeof o.cut === 'object' ? o.cut : undefined
    p = applyCutPlan(p, plan, kinds && new Set(plan.cuts.filter((c) => c.on && kinds.includes(c.kind)).map((c) => c.id)))
  }
  if (canFrame(o.conversation)) p = frameConversation(p, asset.id, o.conversation).project
  const samples = o.samples?.filter((s) => s.t >= m.start - 1 && s.t <= m.end + 1) ?? []
  // zooms first: following reads the zoom to keep the person in the middle and the frame filled
  const punch = o.punch ?? 'smooth'
  if (punch !== 'none') p = applyPunchIns(p, asset.id, { style: punch, faceY: samples.some((s) => s.head) ? headHeight(samples) : FACE_Y })
  if (samples.length) p = applyFollow(p, asset.id, samples)
  // cutaways over the cut and framed recording, under the captions and the hook
  if (o.cutaways?.length) p = addCutaways(p, asset.id, o.cutaways)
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
