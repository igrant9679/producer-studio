// Graphics over footage, the beat map (roadmap step 2, part 2a; plans/graphics-over-footage.md on the reports branch).
// An 'ai.recording.graphics' job: the editor sends the recording's lines as they now play on the timeline (cuts made);
// code finds the candidate moments (packages/core/src/beats.ts: numbers, spoken lists, comparisons); one question to
// the space's AI, from text only, picks which moments get a graphic and writes its few words; code keeps them spaced.
// Without a usable AI the numbers and spoken lists code found are offered as they are, and the plan says so. The job
// also hands back the space's copies of the sound a graphic makes as it appears. Nothing here changes the project:
// the editor shows the beat map and the stills, and puts the graphics on on a yes.
import fs from 'node:fs'
import path from 'node:path'
import { type Beat, type BeatLine, type BeatPlan, type Framing, type GraphicSound, type SavedGraphic, AI_BEAT_KINDS, BEAT_KIND_NAMES, NAMES_ASKED_FOR, SAVED_OFFERED, askNames, beatCandidates, beatsForFraming, beatsFromCandidates, cleanPersonBox, framingFromFrames, freeSideOf, fromSaved, graphicSummary, graphicTexts, normalizeGraphic, offerSaved, rankSaved, respellBeats, savedFits, savedUsable, sfxKitFor, spaceBeats } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { CancelledError, type JobContext } from '../jobs/worker'
import { log } from '../log'
import { ffmpeg } from '../media/proc'
import { localSource, mergeAssetMeta, tmpDir } from '../services/assets'
import { listGraphics } from '../services/spaceGraphics'
import { listNames } from '../services/spaceNames'
import { getProvider } from './provider'
import { sfxAsset, sfxManifest } from './soundtrack'

export interface RecordingGraphicsInput {
  workspaceId: string
  projectId: string
  /** The recording's lines on the timeline (timeline seconds). */
  lines: BeatLine[]
  /** Where the recording starts on the timeline (no graphic in its first seconds). */
  from: number
  /** Ask for the graphics' sound too. */
  sound?: boolean
  /** The recording's file, for where the person is in the frame (part 2b); absent: graphics go on the right. */
  look?: { assetId: string }
}

const Side = z.object({ title: z.string().max(60), points: z.array(z.string().max(80)).max(3) })

/**
 * The AI's answer: every field asked for, empty when the kind doesn't use it ("" or [] or a side with no title). With
 * sixteen optional fields the API refused the schema as too complex to compile (found by the nightly rehearsal's first
 * night on 17 Dec 2026, "Schema is too complex", so every Add graphics had fallen back to what code finds); a schema
 * whose fields are all required is the simplest it compiles. tidyBeat takes the empties out again.
 */
export const AnswerSchema = z.object({
  beats: z
    .array(
      z.object({
        from: z.number().int().min(1).describe('The first line the graphic belongs to (its L number)'),
        to: z.number().int().min(1).describe('The last line it belongs to (the same as from for one line)'),
        kind: z.enum(AI_BEAT_KINDS as [string, ...string[]]),
        why: z.string().max(120).describe('A few words a person can check, starting with the kind: "a number: 3× faster"'),
        value: z.string().max(20).describe('stat: the figure as shown ("40%", "3×", "$1,200"); "" for other kinds'),
        label: z.string().max(80).describe('stat: a few words saying what the figure is; "" for other kinds'),
        title: z.string().max(60).describe('list, bars, timeline: a short heading, or ""'),
        items: z.array(z.string().max(60)).max(5).describe('list: 2 to 5 items of a few words each, in the order said; [] for other kinds'),
        left: Side.describe('compare: the first side; title "" and no points for other kinds'),
        right: Side.describe('compare: the second side; title "" and no points for other kinds'),
        bars: z
          .array(z.object({ label: z.string().max(30), value: z.number() }))
          .max(6)
          .describe('bars: 2 to 6 values that were said; [] for other kinds'),
        unit: z.string().max(10).describe('bars: the unit ("%", "$", "hours"); "" for other kinds'),
        events: z
          .array(z.object({ label: z.string().max(30), detail: z.string().max(50).describe('a few more words, or ""') }))
          .max(5)
          .describe('timeline: 2 to 5 dates or stages, in order; [] for other kinds'),
        text: z.string().max(60).describe('term: the term or name as written; "" for other kinds'),
        sub: z.string().max(70).describe('term: a short second line (what it means, or a role), or ""'),
        picture: z.string().max(300).describe('picture: what to draw, in one or two sentences: the thing described, and what it does while it is spoken about; "" for other kinds'),
        search: z.string().max(80).describe('cutaway: what the footage shows, in two to six plain words a stock library would find ("harbour at dawn", "hands typing on a laptop"); "" for other kinds'),
        saved: z.string().max(12).describe('the id of one of the space’s saved graphics (G1, G2 …) when it fits this moment exactly; otherwise ""'),
        whole_screen: z.boolean().describe('true only for the biggest moment that needs the room (a list, bars, a comparison or a timeline with many parts); the footage steps aside for it; otherwise false'),
      }),
    )
    .max(80),
  names: z.array(z.string().max(80)).max(20).describe(`For all the graphics together. ${NAMES_ASKED_FOR}`),
})
type AnswerBeat = z.infer<typeof AnswerSchema>['beats'][number]

/** One beat as the rest of this file reads it: the fields its kind uses, the empty ones left out. */
export interface AiBeat {
  from: number
  to: number
  kind: string
  why: string
  value?: string
  label?: string
  title?: string
  items?: string[]
  left?: { title: string; points: string[] }
  right?: { title: string; points: string[] }
  bars?: Array<{ label: string; value: number }>
  unit?: string
  events?: Array<{ label: string; detail?: string }>
  text?: string
  sub?: string
  picture?: string
  search?: string
  saved?: string
  whole_screen?: boolean
}

/** The answer's beat with what its kind doesn't use taken out: "" and [] and a side with nothing on it. */
export function tidyBeat(b: AnswerBeat | AiBeat): AiBeat {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(b)) {
    if (typeof v === 'string' && !v.trim() && k !== 'why') continue
    if (Array.isArray(v) && !v.length) continue
    if ((k === 'left' || k === 'right') && v && typeof v === 'object') {
      const side = v as { title?: string; points?: string[] }
      if (!side.title?.trim() && !side.points?.some((x) => x.trim())) continue
    }
    if (k === 'events' && Array.isArray(v)) {
      out[k] = (v as Array<{ label: string; detail?: string }>).map((e) => (e.detail?.trim() ? e : { label: e.label }))
      continue
    }
    if (k === 'whole_screen' && v !== true) continue
    out[k] = v
  }
  return out as unknown as AiBeat
}

export const GRAPHICS_SYSTEM = `You help edit a video of someone talking to camera. Pick the moments that deserve an on-screen graphic beside the speaker, and write each graphic's few words.

A graphic only where it adds something the words alone don't:
- stat: a number worth seeing ("3× faster", "40% of customers", "$1,200 a month").
- list: two to five points said as a list, or steps in order.
- compare: two things set against each other (before / after, us / them, old way / new way).
- bars: two to six values compared that were actually said.
- timeline: dates or stages said in order.
- term: a name, a product, or a term worth seeing written (with a short second line, or none).
- picture: something the speaker describes that can be pictured but not written: an object, a process with things in it, a small scene. An AI animator draws it beside them, and that costs money, so at most two in a recording and only where seeing it really helps; never for a number, a list or a name (the kinds above do those for free). Describe what to draw: the thing itself and what it does, not a style.
- cutaway: a few seconds of real footage over the whole screen while the speaker keeps talking, for a moment better shown than said: a place, an object, people doing something ("the harbour at dawn", "a crowded train", "hands typing on a laptop"). Give search: two to six plain words a stock footage library would find, of what is literally in the shot (never an idea, a feeling, a brand or a person's name). Never for a number, a list or a comparison (those are graphics). At most one in 30 seconds, none in the first 5 seconds, and none at all in a recording under 40 seconds.

Rules:
- Never decoration. If in doubt, leave it out. About one graphic a minute at most; never two within 15 seconds.
- Use only what is said. Never invent numbers, items or names. Keep the speaker's own words, shortened.
- Words on screen are a few, not a sentence: list items up to six words, a stat's label up to eight.
- A graphic sits beside the speaker. Only for the biggest moment that needs the room (a list, bars, a comparison or a timeline with many parts) set whole_screen: the footage steps aside for it. Rarely: at most one in two minutes, and none in a short recording.
- A program has marked some candidate moments; use them when they are good, skip them when not, and add moments it missed.
- Answer with the line numbers (L1, L2 …) the graphic belongs to: from the line where it starts being said to the line where it ends.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/**
 * The question for the AI: the numbered lines and what code found, and (part 4b) the labels of the space's most used
 * saved graphics, as G1, G2 …, which it may pick instead of writing a new one.
 */
export function graphicsPrompt(lines: BeatLine[], offered: SavedGraphic[] = []): string {
  const cands = beatCandidates(lines)
  const ls = lines.map((l, i) => `L${i + 1} [${clock(l.start)}] ${l.text}`)
  const cs = cands.map((c) => `- L${c.from + 1}${c.to > c.from ? `–L${c.to + 1}` : ''}: ${c.why}`)
  const lib = offered.length
    ? `\n\nTHE SPACE’S SAVED GRAPHICS (${offered.length}, most used first)\nGraphics this space has put on before. Where a moment says exactly the same thing as one (the same number, the same words, the same thing pictured), give its id in saved, with its kind, and it is reused as it is. Never for a moment that only looks alike.\n${offered.map((g, k) => `- G${k + 1}: ${BEAT_KIND_NAMES[g.graphic.kind]}: ${graphicSummary(g.graphic).slice(0, 140)}`).join('\n')}`
    : ''
  return `THE TRANSCRIPT (${lines.length} lines)\n${ls.join('\n')}\n\nCANDIDATES A PROGRAM FOUND (${cands.length})\n${cs.join('\n') || '(none)'}${lib}\n\nPick the moments for graphics and write each one.`
}

/** The saved graphics the AI is shown: the most used ones that can be used as they are (a picture with its file). */
export function offeredGraphics(saved: SavedGraphic[]): SavedGraphic[] {
  return rankSaved(saved.filter(savedUsable)).slice(0, SAVED_OFFERED)
}

/**
 * The AI's beats as beats: line numbers to times, each graphic cleaned to what fits; unusable ones dropped. A saved
 * graphic it picked (part 4b, from `offered`) is reused only when it fits what is said there (core savedFits).
 */
export function beatsFromAnswer(lines: BeatLine[], answer: AiBeat[], offered: SavedGraphic[] = []): Beat[] {
  const out: Beat[] = []
  for (const a of answer) {
    const from = Math.min(Math.max(1, a.from), lines.length) - 1
    const to = Math.min(Math.max(a.from, a.to), lines.length) - 1
    const raw: Record<string, unknown> = { ...a }
    if (a.kind === 'bars') raw.items = a.bars
    if (a.kind === 'timeline') raw.items = a.events
    if (a.kind === 'picture') raw.description = a.picture
    const pick = /^G(\d+)$/i.exec(a.saved?.trim() ?? '')
    const said = lines.slice(from, Math.max(from, to) + 1).map((l) => l.text).join(' ')
    const saved = pick ? offered[Number(pick[1]) - 1] : undefined
    const reuse = saved && savedFits(saved.graphic, said) ? saved : undefined
    const graphic = normalizeGraphic(a.kind, raw) ?? reuse?.graphic ?? null
    if (!graphic || !lines[from]) continue
    if (reuse) {
      const base: Beat = { id: `b${out.length + 1}`, start: lines[from].start, end: lines[Math.max(from, to)].end, graphic, why: a.why.trim().slice(0, 120) || graphic.kind, on: true, from: 'ai' }
      out.push(fromSaved(base, reuse))
      continue
    }
    const start = lines[from].start
    // the whole screen only for a graphic with parts, and never two within two minutes of each other
    const screen = a.whole_screen === true && graphic.kind !== 'stat' && graphic.kind !== 'term' && !out.some((b) => b.layout === 'screen' && Math.abs(b.start - start) < SCREEN_GAP)
    // a picture is drawn by the AI at a price: offered switched off, for the person to choose
    const picture = graphic.kind === 'picture'
    if (picture && out.filter((b) => b.graphic.kind === 'picture').length >= MAX_PICTURES) continue
    out.push({ id: `b${out.length + 1}`, start, end: lines[Math.max(from, to)].end, graphic, why: a.why.trim().slice(0, 120) || graphic.kind, on: !picture, from: 'ai', ...(screen ? { layout: 'screen' as const } : {}) })
  }
  return out
}

/** The most pictures the AI may offer in one recording (each is drawn at a price). */
const MAX_PICTURES = 2

/** Whole-screen graphics are at least this far apart (seconds). */
const SCREEN_GAP = 120

const FramingSchema = z.object({
  person_visible: z.boolean().describe('true when a person (the speaker) is in the frames'),
  left: z.number().describe('the left edge of the person (head and shoulders) as a fraction of one frame’s width, 0 to 1'),
  right: z.number().describe('the right edge of the person, 0 to 1'),
  top: z.number().describe('the top of the person’s head, as a fraction of the frame’s height, 0 to 1'),
  bottom: z.number().describe('the bottom of the person in the frame, 0 to 1'),
})

export const FRAMING_SYSTEM =
  'You help place graphics beside a person talking in a video. You are shown frames from across the recording, side by side, left to right. Say where the person is within ONE frame (all frames are the same shot), as fractions of that single frame, covering their head and shoulders and where they move to across the frames.'

/** The test hook for reading the recording's frames (a filmstrip sprite: frames side by side) into grey pixels. */
export const FRAMES = {
  async grey(strip: string, frames: number, work: string, signal: AbortSignal): Promise<Uint8Array[]> {
    const out = path.join(work, 'strip.gray')
    await ffmpeg(['-v', 'error', '-i', strip, '-vf', `scale=${64 * frames}:36,format=gray`, '-f', 'rawvideo', out], { signal })
    const buf = fs.readFileSync(out)
    const fw = 64
    return Array.from({ length: frames }, (_, k) => {
      const f = new Uint8Array(fw * 36)
      for (let y = 0; y < 36; y++) f.set(buf.subarray(y * fw * frames + k * fw, y * fw * frames + (k + 1) * fw), y * fw)
      return f
    })
  },
}

/**
 * Where the person is in the recording: kept from the AI's earlier look, else the space's AI looks once at the
 * recording's filmstrip (ten frames from across it), else a guess from the picture. Null for a sound-only file or
 * one this space can't read; the graphics then go on the right as before.
 */
export async function recordingFraming(jc: JobContext, i: RecordingGraphicsInput): Promise<Framing | null> {
  if (!i.look?.assetId) return null
  const row = (await ctx().db.select().from(assets).where(and(eq(assets.id, i.look.assetId), eq(assets.workspaceId, i.workspaceId))).limit(1))[0]
  if (!row) return null
  if (row.meta?.framing?.from === 'ai') return row.meta.framing
  const strip = row.meta?.filmstrip
  if (!row.filmstripKey || !strip?.frames) return null
  jc.progress(0.02, 'Looking at where you are in the frame')
  const work = tmpDir('graphic-framing')
  try {
    const file = await localSource(row, work, row.filmstripKey)
    let framing: Framing | null = null
    try {
      const provider = await getProvider(i.workspaceId, 'script')
      if ((await provider.status()).available) {
        const out = await provider.structured({
          system: FRAMING_SYSTEM,
          prompt: `${strip.frames} frames from across the recording, each ${strip.frameWidth}×${strip.frameHeight}, side by side. Where is the person within one frame?`,
          images: [{ label: 'Frames from the recording:', mediaType: 'image/jpeg', data: fs.readFileSync(file).toString('base64') }],
          schema: FramingSchema,
          signal: jc.signal,
          effort: 'low',
        })
        const person = out.person_visible ? cleanPersonBox(out) : null
        framing = { person, free: freeSideOf(person), from: 'ai' }
      }
    } catch (err) {
      if (jc.signal.aborted || err instanceof CancelledError) throw err
      log.warn('recording graphics: the AI could not look at the frames; guessing from the picture', { err })
    }
    if (!framing) framing = framingFromFrames(await FRAMES.grey(file, strip.frames, work, jc.signal), 64, 36)
    await mergeAssetMeta(row.id, { framing }).catch((err) => log.warn('recording graphics: the framing could not be kept', { err }))
    return framing
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('recording graphics: where the person is could not be worked out', { err })
    return null
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** The beat map for the lines (the job's work, also callable inline in tests). */
export async function recordingGraphicsPlan(jc: JobContext, i: RecordingGraphicsInput): Promise<BeatPlan> {
  const lines = i.lines.filter((l) => l.text.trim() && l.end >= l.start)
  if (!lines.length) return { beats: [], note: 'No speech was found in this recording, so there is nothing to put graphics on.' }
  jc.progress(0.05, 'Finding the moments')
  // part 4b: the space's graphics library, offered first (by code; the AI is shown the most used)
  const saved = await listGraphics(i.workspaceId, { assets: true }).catch((err) => {
    log.warn('recording graphics: the graphics library could not be read', { err })
    return [] as SavedGraphic[]
  })
  const offered = offeredGraphics(saved)
  const found = beatsFromCandidates(lines, beatCandidates(lines))
  const fallback = (why: string): BeatPlan => {
    const beats = spaceBeats(offerSaved(found, saved), { from: i.from })
    return { beats, note: `${why} So only the numbers and spoken lists a program could find are offered${beats.length ? '' : ', and there were none'}: your AI would pick better.` }
  }
  let provider
  try {
    provider = await getProvider(i.workspaceId, 'script', { rules: 'graphics' })
    const s = await provider.status()
    if (!s.available) return fallback(`Your AI isn’t available (${s.detail.replace(/\.$/, '')}).`)
  } catch (err) {
    return fallback(`Your AI isn’t available (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unknown'}).`)
  }
  jc.progress(0.2, 'Your AI is picking the moments')
  try {
    const out = await provider.structured({ system: GRAPHICS_SYSTEM, prompt: graphicsPrompt(lines, offered), images: [], schema: AnswerSchema, signal: jc.signal, onActivity: () => jc.progress(0.6, 'Your AI is picking the moments'), effort: 'low' })
    const spaced = spaceBeats(offerSaved(beatsFromAnswer(lines, out.beats.map(tidyBeat), offered), saved), { from: i.from })
    // step 47b: a name the space's list has wrong here is put right; one it doesn't have is asked about
    const { ask, fix } = askNames(out.names, spaced.flatMap((b) => (b.library ? [] : graphicTexts(b.graphic))), await listNames(i.workspaceId))
    const beats = fix.length ? spaced.map((b) => (b.library ? b : respellBeats([b], fix)[0]!)) : spaced
    jc.progress(0.9, `${beats.filter((b) => b.on).length} graphics`)
    const rules = provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}
    return beats.length ? { beats, ...rules, ...(ask.length ? { names: ask } : {}) } : { beats, ...rules, note: 'Your AI found nothing in this recording that a graphic would add to. You can still mark a moment yourself.' }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('recording graphics: the AI could not pick the moments; offering what code found', { err })
    return fallback(`Your AI couldn’t pick the moments (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}).`)
  }
}

/** Graphics over speech get their sound this much quieter than a built video's (the voice matters more). */
const UNDER_SPEECH_DB = 9

/** The space's copies of the takes a graphic makes as it appears (a soft pop), or none when this install has none. */
export async function graphicSounds(jc: JobContext, i: RecordingGraphicsInput): Promise<GraphicSound[]> {
  const m = sfxManifest()
  const role = m?.kits[sfxKitFor(undefined)]?.roles.pop
  if (!m || !role?.takes.length) return []
  const work = tmpDir('graphic-sound')
  try {
    const out: GraphicSound[] = []
    for (const take of role.takes) {
      jc.check()
      const asset = await sfxAsset({ workspaceId: i.workspaceId, userId: jc.job.userId, projectId: i.projectId, jobId: jc.job.id, take, role: 'pop', work }, { signal: jc.signal, check: jc.check, progress: () => undefined })
      out.push({ asset, sync: take.sync, volume: Math.round(Math.min(1, Math.max(0.05, 10 ** ((role.level_db - UNDER_SPEECH_DB) / 20))) * 1000) / 1000 })
    }
    return out
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

/** The 'ai.recording.graphics' job. */
export async function recordingGraphicsJob(jc: JobContext): Promise<{ plan: BeatPlan; sounds: GraphicSound[]; framing: Framing | null }> {
  const i = jc.job.input as unknown as RecordingGraphicsInput
  const framing = await recordingFraming(jc, i)
  const found = await recordingGraphicsPlan(jc, i)
  const plan = { ...found, beats: beatsForFraming(found.beats, framing) }
  let sounds: GraphicSound[] = []
  if (i.sound !== false && plan.beats.length) {
    try {
      sounds = await graphicSounds(jc, i)
    } catch (err) {
      if (jc.signal.aborted || err instanceof CancelledError) throw err
      log.warn('recording graphics: the sound could not be prepared', { err })
    }
  }
  jc.progress(1, 'Beat map ready')
  return { plan, sounds, framing }
}
