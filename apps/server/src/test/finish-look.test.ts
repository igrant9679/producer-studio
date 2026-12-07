// "A finish check", part 3b: the AI's look (job export.look). A real export is laid out on contact sheets by ffmpeg
// (a 7 s file: frames at 1, 3 and 5 s on one sheet, three across, 480 px each), sent with what is said and what the code already
// found to the space's AI (a stand-in here), and what it says comes back as findings at timeline seconds: a misspelt
// word on the one title on screen with its fix, a thing past the end of the file dropped. Without an AI it can't be
// asked; only an editor of the export's space can ask.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { ExportResult, Job, LookResult, Project, TranscriptWord } from '@producer/core'
import { addAsset, addItem, createTextItem, createVideoItem, lookPlan } from '@producer/core'
import { type AiProvider, type ScriptImage, setProvider } from '../ai/provider'
import { assetDoc } from '../dto'
import { finishJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { probe, processAsset } from '../media/process'
import { type RenderSteps, exportRender } from '../render/export'
import { LOOK_JOB, contactSheets, exportLookJob, frameBox, sheetArgs } from '../render/finishLook'
import { createAssetFromFile } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let userId = ''
let other: Client
let clip = ''
let tmp = ''

const talk = (to: number): TranscriptWord[] => Array.from({ length: Math.floor(to / 0.5) - 1 }, (_, i) => ({ w: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }))

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Looker')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  other = (await signup(t.app, 'Someone else')).client
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-look-'))
  clip = path.join(tmp, 'clip.mp4')
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=7', '-f', 'lavfi', '-i', 'sine=f=440:d=7', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip])
}, 120_000)

afterEach(() => setProvider(undefined))

/** A project: the clip over the whole timeline with its words, and a title "Retreival matters" from 2 to 6 s. */
async function project(): Promise<string> {
  const created = await createAssetFromFile({ workspaceId, userId, filePath: clip, name: 'clip.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const asset = assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
  const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Looked at', width: 1280, height: 720 })
  let p = r.body.project as Project
  p = addAsset(p, { ...asset, transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 7, text: '', words: talk(7) }] } })
  p = addItem(p, createVideoItem(asset, 0, { duration: 7 }))
  p = addItem(p, createTextItem(2, 'heading', { id: 'T', duration: 4, text: 'Retreival matters' }, p))
  const s = await client.json('PUT', `/api/projects/${p.id}`, { project: p, baseVersion: r.body.version })
  expect(s.status, JSON.stringify(s.body)).toBe(200)
  return p.id
}

async function exportOf(projectId: string): Promise<ExportResult> {
  const steps: RenderSteps = { lint: async () => ({ errors: [], warnings: 0 }), render: async (_dir, out) => fs.copyFileSync(clip, out) }
  const r = await client.json('POST', `/api/projects/${projectId}/export`, { resolution: '720p', fps: 30, quality: 'draft', format: 'mp4' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return (await exportRender(inlineContext(await claimJob(r.body.id)), steps)) as ExportResult
}

/** A stand-in AI that answers with these things seen, and keeps what it was asked. */
function fakeAi(seen: unknown[] | (() => never)) {
  const asked: Array<{ system: string; prompt: string; images: ScriptImage[] }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => ({ available: true, detail: 'fake', model: 'fake-model' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: async (req: { system: string; prompt: string; images: ScriptImage[] }) => {
      asked.push(req)
      if (typeof seen === 'function') return seen()
      return { seen }
    },
  } as unknown as AiProvider)
  return asked
}

async function look(exportId: string): Promise<LookResult> {
  const r = await client.json<Job>('POST', `/api/exports/${exportId}/look`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = await claimJob(r.body.id)
  expect(job.kind).toBe(LOOK_JOB)
  const out = await exportLookJob(inlineContext(job))
  await finishJob(job.id, out, 'test-worker')
  return out
}

describe('the contact sheets', () => {
  it('a frame every two seconds from the middle of the first two, three across, one sheet for 7 s', async () => {
    const plan = lookPlan(7)
    expect(plan.sheets).toEqual([[1, 3, 5]])
    const work = fs.mkdtempSync(path.join(tmp, 'sheets-'))
    const images = await contactSheets(clip, work, { plan, width: 320, height: 180, duration: 7 })
    expect(images).toHaveLength(1)
    expect(images[0].label).toBe('Sheet 1 of 1, frames at 1 s, 3 s, 5 s (left to right, then top to bottom):')
    const f = path.join(work, 'check.jpg')
    fs.writeFileSync(f, Buffer.from(images[0].data, 'base64'))
    const info = await probe(f)
    // three frames of 480 across with 4 px between and around them, three rows high
    expect(info.width).toBe(3 * 480 + 2 * 4 + 2 * 4)
    expect(info.height).toBe(3 * 270 + 2 * 4 + 2 * 4)
  }, 60_000)

  it('a tall picture is fitted in a tall box; the sheets start half a step in', () => {
    expect(frameBox(1080, 1920)).toEqual({ w: 270, h: 480 })
    expect(frameBox(1080, 1080)).toEqual({ w: 360, h: 360 })
    expect(frameBox(1920, 1080)).toEqual({ w: 480, h: 270 })
    const args = sheetArgs('in.mp4', 'out', lookPlan(600), { w: 480, h: 270 })
    expect(args.slice(args.indexOf('-ss'), args.indexOf('-ss') + 2)).toEqual(['-ss', '1'])
    expect(args.join(' ')).toContain('fps=1/2,')
    expect(args.join(' ')).toContain('tile=3x3')
  })
})

describe('the AI’s look at an export', () => {
  it('sends the sheets, what is said and what was found; a misspelt title comes back with its fix', async () => {
    const asked = fakeAi([
      { at: 3, kind: 'spelling', what: 'The title says “Retreival”.', sure: true, wrong: 'Retreival', right: 'Retrieval' },
      { at: 30, kind: 'other', what: 'Past the end of the video.', sure: true },
    ])
    const projectId = await project()
    const ex = await exportOf(projectId)
    const out = await look(ex.exportId)
    expect(asked).toHaveLength(1)
    expect(asked[0].images).toHaveLength(1)
    expect(asked[0].images[0].label).toContain('1 s, 3 s, 5 s')
    expect(asked[0].prompt).toContain('0 s: w0 w1')
    expect(asked[0].prompt).toContain('Already found by the code')
    expect(out).toMatchObject({ exportId: ex.exportId, frames: 3, sheets: 1, every: 2, model: 'fake-model' })
    expect(out.findings).toHaveLength(1)
    expect(out.findings[0]).toMatchObject({ kind: 'look-spelling', from: 'look', t: 3, itemIds: ['T'], fix: { label: 'Change “Retreival” to “Retrieval”' } })
  }, 120_000)

  it('the space’s rules for the finish check reach the look, and say how many it followed ("Memory")', async () => {
    const add = async (text: string, where: string) => (await client.json<{ rule: { id: string } }>('POST', `/api/workspaces/${workspaceId}/rules`, { text, where })).body.rule.id
    const ids = [await add('The watermark in the corner is meant to be there.', 'check'), await add('Write short sentences.', 'writing')]
    try {
      const asked = fakeAi([])
      const ex = await exportOf(await project())
      const out = await look(ex.exportId)
      expect(asked[0].system).toContain('1. The watermark in the corner is meant to be there.')
      expect(asked[0].system).not.toContain('Write short sentences.')
      expect(out.rules).toBe(1)
    } finally {
      for (const id of ids) await client.json('DELETE', `/api/workspaces/${workspaceId}/rules/${id}`)
    }
  }, 120_000)

  it('the AI failing fails the look (the other checks stand on their own)', async () => {
    fakeAi(() => {
      throw new Error('The AI is busy')
    })
    const projectId = await project()
    const ex = await exportOf(projectId)
    const r = await client.json<Job>('POST', `/api/exports/${ex.exportId}/look`)
    expect(r.status).toBe(200)
    await expect(exportLookJob(inlineContext(await claimJob(r.body.id)))).rejects.toThrow('The AI is busy')
  }, 120_000)

  it('without an AI it can’t be asked; only an editor of the export’s space can ask; a missing export is not found', async () => {
    const projectId = await project()
    const ex = await exportOf(projectId)
    const none = await client.json('POST', `/api/exports/${ex.exportId}/look`)
    expect(none.status).toBe(503)
    fakeAi([])
    const theirs = await other.json('POST', `/api/exports/${ex.exportId}/look`)
    expect([403, 404]).toContain(theirs.status)
    expect((await client.json('POST', '/api/exports/ex_nope/look')).status).toBe(404)
  }, 120_000)
})
