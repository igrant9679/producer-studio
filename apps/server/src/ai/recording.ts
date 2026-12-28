// "Edit my recording", the cut (owner, 6 Dec 2026; plans/edit-my-recording.md on the reports branch). An
// 'ai.recording.cut' job: the clip's word-timed transcript (whisper, made once and kept on the clip), the candidates
// packages/core/src/retakes.ts finds (repeated lines, false starts, pauses, filler words), and one question to the
// space's AI, from text only: which take of each repeated line stays, or was the repeat meant. Without a usable AI the
// plan keeps every repeated line's last take and says so. The plan comes back to the editor, which shows it cut by
// cut and applies the cuts the person keeps (undoable): nothing here changes the project.
import { buildCutPlan, type CutPlan, type RepeatGroup, type Transcript } from '@producer/core'
import * as z from 'zod/v4'
import { CancelledError, type JobContext, subContext } from '../jobs/worker'
import { log } from '../log'
import { getProvider } from './provider'
import { ensureTranscript } from './speech'

export interface RecordingCutInput {
  workspaceId: string
  projectId: string
  itemId: string
  assetId: string
  /** The part of the media the clip shows (source seconds). */
  start: number
  end: number
}

/** Lines of context sent around each repeated line (the whole transcript when it is short). */
const CONTEXT_LINES = 3
const WHOLE_UNDER_WORDS = 4000

const DecisionsSchema = z.object({
  decisions: z
    .array(
      z.object({
        group: z.string().describe('The group id, as given (G1, G2 …)'),
        keep: z.number().int().min(-1).describe('The take to keep, counted from 0; -1 when the repeat was meant and every take stays'),
        why: z.string().max(200).describe('A few words a person can check'),
      }),
    )
    .max(200),
})

export const RECORDING_SYSTEM = `You help edit a video someone recorded of themselves talking. When people record, they stumble and say a line again until it comes out right. A program has found the places where a line seems to be said more than once. For each group, decide which take to keep.

Rules:
- Normally keep the LAST complete take: it is the one the speaker settled on.
- Keep an earlier take only when every later one is clearly worse: cut off mid-sentence, or obviously a slip.
- A later take that says only the beginning of an earlier, fuller one, in the same words, was given up: keep the fuller one. The transcript puts a full stop wherever the voice stops, so a full stop doesn't make the shorter take complete.
- If the repetition is meant (a list whose items start the same way, emphasis, a refrain, a quote, two different points that happen to begin alike), answer -1 so every take stays.
- A "restart" group (a few words said twice in a row) can only keep its last take, or -1.
- Never invent groups. Answer every group once.`

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** The question for the AI: the transcript's lines (all, or those around each group) and the groups by number. */
export function recordingPrompt(plan: CutPlan): { prompt: string; ids: Map<string, RepeatGroup> } {
  const ids = new Map<string, RepeatGroup>()
  plan.groups.forEach((g, i) => ids.set(`G${i + 1}`, g))
  const words = plan.lines.reduce((n, l) => n + l.text.split(/\s+/).length, 0)
  const near = new Set<number>()
  plan.lines.forEach((l, i) => {
    if (words < WHOLE_UNDER_WORDS || plan.groups.some((g) => g.takes.some((t) => Math.abs(t.start - l.start) < 0.01 || (t.start >= l.start && t.start < l.end))))
      for (let k = Math.max(0, i - CONTEXT_LINES); k <= Math.min(plan.lines.length - 1, i + CONTEXT_LINES); k++) near.add(k)
  })
  // each run of lines left out is one "…"
  const lines: string[] = []
  plan.lines.forEach((l, i) => {
    if (near.has(i)) lines.push(`[${clock(l.start)}] ${l.text}`)
    else if (lines.at(-1) !== '…') lines.push('…')
  })
  const groups = [...ids.entries()].map(([id, g]) => `${id} (${g.kind}):\n${g.takes.map((t, k) => `  take ${k} [${clock(t.start)}] ${t.text}`).join('\n')}`)
  return {
    prompt: `THE TRANSCRIPT\n${lines.join('\n')}\n\nTHE GROUPS (${ids.size})\n${groups.join('\n\n')}\n\nFor each group, answer which take to keep (or -1), with a few words why.`,
    ids,
  }
}

/** The plan for a clip of a recording (the job's work, also callable inline in tests). */
export async function recordingCutPlan(jc: JobContext, i: RecordingCutInput, o: { /** False: the AI isn't asked which take stays (a recipe that leaves repeats in). */ ask?: boolean } = {}): Promise<CutPlan> {
  jc.progress(0.02, 'Reading what was said')
  const transcript: Transcript = await ensureTranscript(i.assetId, subContext(jc, 0.02, 0.6, 'Transcribing'), { exact: true })
  jc.check()
  const clip = { itemId: i.itemId, assetId: i.assetId, range: { start: i.start, end: i.end } }
  const plan = buildCutPlan(transcript, clip)
  if (!plan.lines.length) return { ...plan, note: 'No speech was heard in this part of the recording, so there is nothing to cut by what is said.' }
  if (!plan.groups.length || o.ask === false) {
    jc.progress(1, 'Plan ready')
    return plan
  }
  jc.progress(0.65, `Choosing takes for ${plan.groups.length} repeated line${plan.groups.length === 1 ? '' : 's'}`)
  const fallback = (why: string): CutPlan => ({ ...plan, note: `${why} So every repeated line keeps its last finished take: check them before applying.` })
  let provider
  try {
    provider = await getProvider(i.workspaceId, 'script', { rules: 'cutting' })
    const s = await provider.status()
    if (!s.available) return fallback(`Your AI isn’t available (${s.detail.replace(/\.$/, '')}).`)
  } catch (err) {
    return fallback(`Your AI isn’t available (${err instanceof Error ? err.message.replace(/\.$/, '') : 'unknown'}).`)
  }
  const { prompt, ids } = recordingPrompt(plan)
  try {
    const out = await provider.structured({ system: RECORDING_SYSTEM, prompt, images: [], schema: DecisionsSchema, signal: jc.signal, onActivity: () => jc.progress(0.8, 'Choosing takes'), effort: 'low' })
    const decisions: Record<string, { keep: number; why?: string }> = {}
    for (const d of out.decisions) {
      const g = ids.get(d.group.trim().toUpperCase())
      if (!g) continue
      const keep = d.keep < 0 ? -1 : Math.min(g.takes.length - 1, d.keep)
      decisions[g.id] = { keep, ...(d.why.trim() ? { why: d.why.trim().slice(0, 200) } : {}) }
    }
    jc.progress(1, 'Plan ready')
    const decided = buildCutPlan(transcript, clip, { decisions })
    const missed = plan.groups.length - Object.keys(decisions).length
    const rules = provider.rulesFollowed ? { rules: provider.rulesFollowed } : {}
    return missed > 0 ? { ...decided, ...rules, note: `Your AI didn’t answer for ${missed} repeated line${missed === 1 ? '' : 's'}; those keep their last finished take.` } : { ...decided, ...rules }
  } catch (err) {
    if (jc.signal.aborted || err instanceof CancelledError) throw err
    log.warn('recording cut: the AI could not choose takes; the plan keeps every last take', { err })
    return fallback(`Your AI couldn’t choose the takes (${err instanceof Error ? err.message.replace(/\.$/, '').slice(0, 160) : 'it failed'}).`)
  }
}

/** The 'ai.recording.cut' job. */
export async function recordingCutJob(jc: JobContext): Promise<{ plan: CutPlan }> {
  return { plan: await recordingCutPlan(jc, jc.job.input as unknown as RecordingCutInput) }
}
