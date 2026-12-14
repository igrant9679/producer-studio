// "Clean up this recording" (Edit my recording, part 1a): the route checks the clip, the job plans the cuts from the
// clip's transcript, the space's AI chooses which take of a repeated line stays, and without a usable AI the plan
// keeps every last take and says so. The transcript is stored on the asset, so no whisper runs here.
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type CutPlan, type ProjectDocResponse, type Transcript, type TranscriptWord, uid } from '@producer/core'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { type AiProvider, setProvider } from '../ai/provider'
import { RECORDING_SYSTEM, recordingCutJob, recordingPrompt } from '../ai/recording'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type Client, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let otherWorkspaceId = ''
const userId = 'u_recording_test'

/** Words at a steady pace (0.3 s a word, 0.05 s between); `|n` is a pause of n seconds. */
function said(script: string, t0 = 0.4): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let t = t0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    const pause = /^\|(\d+(?:\.\d+)?)$/.exec(tok)
    if (pause) {
      t += Number(pause[1])
      continue
    }
    out.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
    t += 0.35
  }
  return out
}
const transcriptOf = (words: TranscriptWord[]): Transcript => ({ language: 'en', engine: 'whisper', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] })

const SCRIPT = 'Our price is ninety dollars. |1 Our price is ninety nine dollars a month. |0.8 That covers um everything.'
const words = said(SCRIPT)
const duration = words[words.length - 1].end + 0.5

async function addRecording(opts: { kind?: string; hasAudio?: boolean; ws?: string; transcript?: Transcript | null } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  const ws = opts.ws ?? workspaceId
  await ctx().db.insert(assets).values({
    id,
    workspaceId: ws,
    kind: opts.kind ?? 'video',
    name: 'me talking.mp4',
    mime: opts.kind === 'image' ? 'image/png' : 'video/mp4',
    status: 'ready',
    sourceKey: `ws/${ws}/assets/${id}/source.mp4`,
    meta: { duration, hasAudio: opts.hasAudio ?? true, ...(opts.transcript === null ? {} : { transcript: opts.transcript ?? transcriptOf(words) }) },
    createdBy: userId,
    createdAt: now,
    updatedAt: now,
  })
  return id
}

async function newProject(): Promise<string> {
  const r = await client.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId, name: 'Talking head', width: 1920, height: 1080 })
  expect(r.status).toBe(200)
  return r.body.project.id
}

/** Ask for a plan, then run its job here (tests run no worker). */
async function plan(body: Record<string, unknown>): Promise<CutPlan> {
  const r = await client.json<{ id: string }>('POST', '/api/ai/recording/cut-plan', body)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.recording.cut')
  const out = await recordingCutJob(inlineContext({ id: job.id, kind: 'ai.recording.cut', workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
  return out.plan
}

function fakeAi(answer: (req: { system: string; prompt: string }) => unknown, available = true) {
  const asked: Array<{ system: string; prompt: string }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string }) => {
      asked.push(req)
      return answer(req)
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Recording')
  client = u.client
  workspaceId = u.workspaceId
  otherWorkspaceId = (await signup(t.app, 'Someone else')).workspaceId
})
afterEach(() => setProvider(undefined))

describe('Clean up this recording', () => {
  it('the AI chooses the take: it sees the transcript and the takes, and keeping the first take cuts the second', async () => {
    const asked = fakeAi(() => ({ decisions: [{ group: 'G1', keep: 0, why: 'the second take misstates the price' }] }))
    const projectId = await newProject()
    const assetId = await addRecording()
    const p = await plan({ projectId, itemId: 'it_1', assetId, start: 0, end: duration })
    expect(asked).toHaveLength(1)
    expect(asked[0].system).toBe(RECORDING_SYSTEM)
    expect(asked[0].prompt).toContain('take 0 [0:00] Our price is ninety dollars.')
    expect(asked[0].prompt).toContain('take 1 [0:03] Our price is ninety nine dollars a month.')
    expect(asked[0].prompt).toContain('That covers um everything.')
    expect(p.decidedBy).toBe('ai')
    expect(p.note).toBeUndefined()
    expect(p.groups[0].why).toBe('the second take misstates the price')
    expect(p.cuts.filter((c) => c.kind === 'retake').map((c) => c.text)).toEqual(['Our price is ninety nine dollars a month.'])
    expect(p.cuts.filter((c) => c.kind === 'filler').map((c) => c.reason)).toEqual(['“um”'])
    expect(p.itemId).toBe('it_1')
    expect(p.assetId).toBe(assetId)
  })

  it('the space’s rules for cutting (and everywhere) reach the AI that chooses takes, and no others ("Memory")', async () => {
    const add = async (text: string, where: string) => (await client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${workspaceId}/rules`, { text, where })).body.rule.id
    const ids = [await add('Keep the take that names the price.', 'cutting'), await add('Never put a graphic over the logo.', 'graphics')]
    try {
      const asked = fakeAi(() => ({ decisions: [{ group: 'G1', keep: 0, why: 'the first names the price' }] }))
      const p = await plan({ projectId: await newProject(), itemId: 'it_1', assetId: await addRecording(), start: 0, end: duration })
      expect(asked[0].system).toContain('1. Keep the take that names the price.')
      expect(asked[0].system).not.toContain('graphic over the logo')
      expect(p.rules).toBe(1)
    } finally {
      for (const id of ids) await client.json('DELETE', `/api/workspaces/${workspaceId}/rules/${id}`)
    }
  })

  it('an answer for a group that does not exist is ignored, and an out-of-range take is clamped', async () => {
    fakeAi(() => ({ decisions: [{ group: 'G7', keep: 0, why: 'made up' }, { group: 'g1', keep: 9, why: 'the last one' }] }))
    const p = await plan({ projectId: await newProject(), itemId: 'it_1', assetId: await addRecording(), start: 0, end: duration })
    expect(p.groups).toHaveLength(1)
    expect(p.groups[0].keep).toBe(1)
    expect(p.cuts.filter((c) => c.kind === 'retake').map((c) => c.text)).toEqual(['Our price is ninety dollars.'])
  })

  it('without a usable AI the plan keeps every last take and says so; an AI that fails does the same', async () => {
    fakeAi(() => ({ decisions: [] }), false)
    const off = await plan({ projectId: await newProject(), itemId: 'it_1', assetId: await addRecording(), start: 0, end: duration })
    expect(off.decidedBy).toBe('default')
    expect(off.note).toMatch(/^Your AI isn’t available \(No AI key is set\)\. So every repeated line keeps its last finished take/)
    expect(off.cuts.filter((c) => c.kind === 'retake').map((c) => c.text)).toEqual(['Our price is ninety dollars.'])
    fakeAi(() => {
      throw new Error('overloaded')
    })
    const failed = await plan({ projectId: await newProject(), itemId: 'it_1', assetId: await addRecording(), start: 0, end: duration })
    expect(failed.note).toMatch(/^Your AI couldn’t choose the takes \(overloaded\)/)
    expect(failed.cuts.filter((c) => c.kind === 'retake')).toHaveLength(1)
  })

  it('a recording with nothing said twice never asks the AI', async () => {
    const asked = fakeAi(() => ({ decisions: [] }))
    const w = said('Hello there. |1.5 This is the plan.')
    const assetId = await addRecording({ transcript: transcriptOf(w) })
    const p = await plan({ projectId: await newProject(), itemId: 'it_1', assetId, start: 0, end: w[w.length - 1].end + 0.5 })
    expect(asked).toHaveLength(0)
    expect(p.groups).toEqual([])
    expect(p.cuts.length).toBeGreaterThan(0)
    expect(p.cuts.every((c) => c.kind === 'pause')).toBe(true)
  })

  it('the route refuses a picture, a clip without sound, media from another space and an empty range', async () => {
    const projectId = await newProject()
    const post = (b: Record<string, unknown>) => client.json<{ error?: string }>('POST', '/api/ai/recording/cut-plan', { projectId, itemId: 'it_1', start: 0, end: 4, ...b })
    expect((await post({ assetId: await addRecording({ kind: 'image' }) })).status).toBe(400)
    const mute = await post({ assetId: await addRecording({ hasAudio: false }) })
    expect(mute.status).toBe(400)
    expect(mute.body.error).toMatch(/no sound/)
    expect((await post({ assetId: await addRecording({ ws: otherWorkspaceId }) })).status).toBe(404)
    expect((await post({ assetId: await addRecording(), start: 3, end: 3 })).status).toBe(400)
  })

  it('the prompt for a long recording sends only the lines around each repeated line', () => {
    const many = Array.from({ length: 900 }, (_, i) => `Line number ${i} is here today.`).join(' |0.6 ')
    const w = said(`${many} |0.6 Our price is ninety dollars. |1 Our price is ninety nine dollars a month.`)
    const lines = []
    let cur: TranscriptWord[] = []
    for (const x of w) {
      cur.push(x)
      if (/[.]$/.test(x.w)) {
        lines.push({ start: cur[0].start, end: x.end, text: cur.map((y) => y.w).join(' ') })
        cur = []
      }
    }
    const groups = [{ id: 'retake-1', kind: 'retake' as const, keep: 1, takes: lines.slice(-2).map((l) => ({ ...l })) }]
    const { prompt, ids } = recordingPrompt({ itemId: 'i', assetId: 'a', range: { start: 0, end: 9999 }, lines, groups, cuts: [], decidedBy: 'default' })
    expect(ids.get('G1')).toBe(groups[0])
    expect(prompt).not.toContain('Line number 3 is here today.')
    expect(prompt).toContain('Line number 899 is here today.')
    expect(prompt).toContain('…')
  })
})
