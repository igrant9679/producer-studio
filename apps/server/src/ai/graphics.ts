// Graphics over footage, the beat map (roadmap step 2, part 2a; plans/graphics-over-footage.md on the reports branch).
// An 'ai.recording.graphics' job: the editor sends the recording's lines as they now play on the timeline (cuts made);
// code finds the candidate moments (packages/core/src/beats.ts: numbers, spoken lists, comparisons); one question to
// the space's AI, from text only, picks which moments get a graphic and writes its few words; code keeps them spaced.
// Without a usable AI the numbers and spoken lists code found are offered as they are, and the plan says so. The job
// also hands back the space's copies of the sound a graphic makes as it appears. Nothing here changes the project:
// the editor shows the beat map and the stills, and puts the graphics on on a yes.
import fs from 'node:fs'
import { type Beat, type BeatLine, type BeatPlan, type GraphicSound, BEAT_KINDS, beatCandidates, beatsFromCandidates, normalizeGraphic, sfxKitFor, spaceBeats } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext } from '../jobs/worker'
import { log } from '../log'
import { tmpDir } from '../services/assets'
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
}

const Side = z.object({ title: z.string().max(60), points: z.array(z.string().max(80)).max(3) })
const BeatsSchema = z.object({
  beats: z
    .array(
      z.object({
        from: z.number().int().min(1).describe('The first line the graphic belongs to (its L number)'),
        to: z.number().int().min(1).describe('The last line it belongs to (the same as from for one line)'),
        kind: z.enum(BEAT_KINDS as [string, ...string[]]),
        why: z.string().max(120).describe('A few words a person can check, starting with the kind: "a number: 3× faster"'),
        value: z.string().max(20).optional().describe('stat: the figure as shown ("40%", "3×", "$1,200")'),
        label: z.string().max(80).optional().describe('stat: a few words saying what the figure is'),
        title: z.string().max(60).optional().describe('list, bars, timeline: a short heading, or none'),
        items: z.array(z.string().max(60)).max(5).optional().describe('list: 2 to 5 items of a few words each, in the order said'),
        left: Side.optional().describe('compare: the first side'),
        right: Side.optional().describe('compare: the second side'),
        bars: z
          .array(z.object({ label: z.string().max(30), value: z.number() }))
          .max(6)
          .optional()
          .describe('bars: 2 to 6 values that were said'),
        unit: z.string().max(10).optional().describe('bars: the unit ("%", "$", "hours")'),
        events: z
          .array(z.object({ label: z.string().max(30), detail: z.string().max(50).optional() }))
          .max(5)
          .optional()
          .describe('timeline: 2 to 5 dates or stages, in order'),
        text: z.string().max(60).optional().describe('term: the term or name as written'),
        sub: z.string().max(70).optional().describe('term: a short second line (what it means, or a role), or none'),
      }),
    )
    .max(80),
})

export const GRAPHICS_SYSTEM = `You help edit a video of someone talking to camera. Pick the moments that deserve an on-screen graphic beside the speaker, and write each graphic's few words.

A graphic only where it adds something the words alone don't:
- stat: a number worth seeing ("3× faster", "40% of customers", "$1,200 a month").
- list: two to five points said as a list, or steps in order.
- compare: two things set against each other (before / after, us / them, old way / new way).
- bars: two to six values compared that were actually said.
- timeline: dates or stages said in order.
- term: a name, a product, or a term worth seeing written (with a short second line, or none).

Rules:
- Never decoration. If in doubt, leave it out. About one graphic a minute at most; never two within 15 seconds.
- Use only what is said. Never invent numbers, items or names. Keep the speaker's own words, shortened.
- Words on screen are a few, not a sentence: list items up to six words, a stat's label up to eight.
- A program has marked some candidate moments; use them when they are good, skip them when not, and add moments it missed.
- Answer with the line numbers (L1, L2 …) the graphic belongs to: from the line where it starts being said to the line where it ends.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question for the AI: the numbered lines and what code found. */
export function graphicsPrompt(lines: BeatLine[]): string {
  const cands = beatCandidates(lines)
  const ls = lines.map((l, i) => `L${i + 1} [${clock(l.start)}] ${l.text}`)
  const cs = cands.map((c) => `- L${c.from + 1}${c.to > c.from ? `–L${c.to + 1}` : ''}: ${c.why}`)
  return `THE TRANSCRIPT (${lines.length} lines)\n${ls.join('\n')}\n\nCANDIDATES A PROGRAM FOUND (${cands.length})\n${cs.join('\n') || '(none)'}\n\nPick the moments for graphics and write each one.`
}

type AiBeat = z.infer<typeof BeatsSchema>['beats'][number]

/** The AI's beats as beats: line numbers to times, each graphic cleaned to what fits; unusable ones dropped. */
export function beatsFromAnswer(lines: BeatLine[], answer: AiBeat[]): Beat[] {
  const out: Beat[] = []
  for (const a of answer) {
    const from = Math.min(Math.max(1, a.from), lines.length) - 1
    const to = Math.min(Math.max(a.from, a.to), lines.length) - 1
    const raw: Record<string, unknown> = { ...a }
    if (a.kind === 'bars') raw.items = a.bars
    if (a.kind === 'timeline') raw.items = a.events
    const graphic = normalizeGraphic(a.kind, raw)
    if (!graphic || !lines[from]) continue
    out.push({ id: `b${out.length + 1}`, start: lines[from].start, end: lines[Math.max(from, to)].end, graphic, why: a.why.trim().slice(0, 120) || graphic.kind, on: true, from: 'ai' })
  }
  return out
}

/** The beat map for the lines (the job's work, also callable inline in tests). */
export async function recordingGraphicsPlan(jc: JobContext, i: RecordingGraphicsInput): Promise<BeatPlan> {
  const lines = i.lines.filter((l) => l.text.trim() && l.end >= l.start)
  if (!lines.length) return { beats: [], note: 'No speech was found in this recording, so there is nothing to put graphics on.' }
  jc.progress(0.05, 'Finding the moments')
  const found = beatsFromCandidates(lines, beatCandidates(lines))
  const fallback = (why: string): BeatPlan => {
    const beats = spaceBeats(found, { from: i.from })
    return { beats, note: `${why} So only the numbers and spoken lists a program could find are offered${beats.length ? '' : ', and there were none'}: your AI would pick better.` }
  }
  let provider
  try {
    provider = await getProvider(i.workspaceId, 'script')
    const s = await provider.status()
    if (!s.available) return fallback(`Your AI isn’t available (${s.detail.replace(/\.$/, '')}).`)
  } catch (err) {
    return fallback(`Your AI isn’t available (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unknown'}).`)
  }
  jc.progress(0.2, 'Your AI is picking the moments')
  try {
    const out = await provider.structured({ system: GRAPHICS_SYSTEM, prompt: graphicsPrompt(lines), images: [], schema: BeatsSchema, signal: jc.signal, onActivity: () => jc.progress(0.6, 'Your AI is picking the moments'), effort: 'low' })
    const beats = spaceBeats(beatsFromAnswer(lines, out.beats), { from: i.from })
    jc.progress(0.9, `${beats.filter((b) => b.on).length} graphics`)
    return beats.length ? { beats } : { beats, note: 'Your AI found nothing in this recording that a graphic would add to. You can still mark a moment yourself.' }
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
export async function recordingGraphicsJob(jc: JobContext): Promise<{ plan: BeatPlan; sounds: GraphicSound[] }> {
  const i = jc.job.input as unknown as RecordingGraphicsInput
  const plan = await recordingGraphicsPlan(jc, i)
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
  return { plan, sounds }
}
