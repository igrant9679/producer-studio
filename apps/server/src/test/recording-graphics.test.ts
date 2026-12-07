// Graphics over footage (roadmap step 2, part 2a): the route takes the recording's lines as they play on the timeline,
// the job asks the space's AI for the moments (from text only) and cleans its answer, keeps graphics spaced, falls back
// to what code finds without a usable AI, and hands back the space's copies of the graphics' sound (made once).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { type BeatLine, type BeatPlan, type Framing, type GraphicSound, type ProjectDocResponse } from '@producer/core'
import { type AiProvider, setProvider } from '../ai/provider'
import { FRAMING_SYSTEM, GRAPHICS_SYSTEM, recordingGraphicsJob } from '../ai/graphics'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { createAssetFromFile, loadAsset } from '../services/assets'
import { type Client, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let other: Client

const LINES: BeatLine[] = [
  { start: 0.5, end: 3, text: 'Hi, I want to talk about how we work.' },
  { start: 3.5, end: 7, text: 'Last year we grew 40 percent.' },
  { start: 20, end: 23, text: 'First of all, we plan everything.' },
  { start: 24, end: 27, text: 'Second, we build in small steps.' },
  { start: 28, end: 31, text: 'Finally, we ship every week.' },
  { start: 33, end: 36, text: 'Our old process was slow, the new one is fast.' },
]

async function newProject(c = client, ws = workspaceId): Promise<string> {
  const r = await c.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: ws, name: 'Talking head', width: 1920, height: 1080 })
  expect(r.status).toBe(200)
  return r.body.project.id
}

async function plan(body: Record<string, unknown>): Promise<{ plan: BeatPlan; sounds: GraphicSound[]; framing: Framing | null }> {
  const r = await client.json<{ id: string }>('POST', '/api/ai/recording/graphics-plan', body)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('ai.recording.graphics')
  return recordingGraphicsJob(inlineContext({ id: job.id, kind: 'ai.recording.graphics', workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

function fakeAi(answer: (req: { system: string; prompt: string; images: unknown[] }) => unknown, available = true) {
  const asked: Array<{ system: string; prompt: string; images: unknown[] }> = []
  setProvider({
    id: 'anthropic-key',
    status: async () => (available ? { available: true, detail: 'fake', model: 'fake' } : { available: false, detail: 'No AI key is set.', model: '' }),
    write: async () => '',
    runAgent: async () => ({ text: '' }),
    structured: (async (req: { system: string; prompt: string; images: unknown[] }) => {
      asked.push(req)
      return answer(req)
    }) as AiProvider['structured'],
  } as AiProvider)
  return asked
}

let userId = ''
let otherWorkspace = ''
let dir = ''
beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Graphics')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  const o = await signup(t.app, 'Someone else')
  other = o.client
  otherWorkspace = o.workspaceId
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gfx-'))
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
afterEach(() => setProvider(undefined))

describe('Graphics over footage: the moments', () => {
  it('the AI sees the numbered lines and what code found; its answer becomes timed graphics, cleaned and spaced', async () => {
    const asked = fakeAi(() => ({
      beats: [
        { from: 2, to: 2, kind: 'stat', why: 'a number: 40% growth', value: '40%', label: 'growth last year' },
        // too close to the one before: switched off (and the comparison, 13 s after the list)
        { from: 2, to: 2, kind: 'term', why: 'a term', text: 'Growth' },
        { from: 3, to: 5, kind: 'list', why: 'a list of 3', title: 'How we work', items: ['Plan everything', 'Build in small steps', 'Ship every week'] },
        // bars arrive as `bars`, a timeline as `events`
        { from: 6, to: 6, kind: 'compare', why: 'a comparison', left: { title: 'Old', points: ['slow'] }, right: { title: 'New', points: ['fast'] } },
        // nothing usable: dropped
        { from: 1, to: 1, kind: 'stat', why: 'not a number', value: 'many', label: 'x' },
        // a line number past the end is clamped to the last line
        { from: 99, to: 120, kind: 'term', why: 'a name', text: 'Acme' },
      ],
    }))
    const projectId = await newProject()
    const out = await plan({ projectId, from: 0, lines: LINES, sound: false })
    expect(asked).toHaveLength(1)
    expect(asked[0].system).toBe(GRAPHICS_SYSTEM)
    expect(asked[0].prompt).toContain('L2 [0:03] Last year we grew 40 percent.')
    expect(asked[0].prompt).toContain('- L2: a number: 40%')
    expect(asked[0].prompt).toMatch(/- L3–L5: a list of 3/)
    const beats = out.plan.beats
    expect(beats.map((b) => [b.graphic.kind, b.on])).toEqual([
      ['stat', true],
      ['term', false],
      ['list', true],
      ['compare', false],
      // clamped to the last line, 13 s after the list: switched off too
      ['term', false],
    ])
    expect(beats[0]).toMatchObject({ start: 3.5, end: 7, from: 'ai', why: 'a number: 40% growth', graphic: { kind: 'stat', value: '40%', label: 'growth last year' } })
    expect(beats[2]).toMatchObject({ start: 20, end: 31, graphic: { kind: 'list', title: 'How we work', items: ['Plan everything', 'Build in small steps', 'Ship every week'] } })
    expect(beats[4]).toMatchObject({ start: 33, end: 36, graphic: { kind: 'term', text: 'Acme' } })
    expect(out.plan.note).toBeUndefined()
    expect(out.sounds).toEqual([])
  })

  it('without a usable AI the numbers and spoken lists code found are offered, and it says so; a failing AI the same', async () => {
    fakeAi(() => ({ beats: [] }), false)
    const off = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false })
    expect(off.plan.note).toMatch(/Your AI isn’t available \(No AI key is set\)\. So only the numbers and spoken lists/)
    expect(off.plan.beats.map((b) => [b.graphic.kind, b.from, b.on])).toEqual([
      ['stat', 'found', true],
      ['list', 'found', true],
    ])
    fakeAi(() => {
      throw new Error('overloaded')
    })
    const failed = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false })
    expect(failed.plan.note).toMatch(/couldn’t pick the moments \(overloaded\)/)
    expect(failed.plan.beats).toHaveLength(2)
  })

  it('an AI that finds nothing says so', async () => {
    fakeAi(() => ({ beats: [] }))
    const out = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false })
    expect(out.plan.beats).toEqual([])
    expect(out.plan.note).toMatch(/found nothing/)
  })

  it('the sound a graphic makes: the space’s copies of a few takes, made once and reused', async () => {
    fakeAi(() => ({ beats: [{ from: 2, to: 2, kind: 'stat', why: 'a number', value: '40%', label: 'growth' }] }))
    const projectId = await newProject()
    const a = await plan({ projectId, from: 0, lines: LINES })
    expect(a.sounds.length).toBeGreaterThan(0)
    for (const s of a.sounds) {
      expect(s.asset.kind).toBe('audio')
      expect(s.volume).toBeGreaterThan(0)
      expect(s.volume).toBeLessThan(0.5)
      expect(s.sync).toBeGreaterThanOrEqual(0)
    }
    const b = await plan({ projectId, from: 0, lines: LINES })
    expect(b.sounds.map((s) => s.asset.id)).toEqual(a.sounds.map((s) => s.asset.id))
  }, 60_000)

  it('checks the request: lines with words, an editor of the project’s space', async () => {
    const projectId = await newProject()
    const empty = await client.json('POST', '/api/ai/recording/graphics-plan', { projectId, from: 0, lines: [{ start: 0, end: 1, text: '  ' }] })
    expect(empty.status).toBe(400)
    const stranger = await other.json('POST', '/api/ai/recording/graphics-plan', { projectId, from: 0, lines: LINES })
    expect(stranger.status).toBe(404)
  })
})

/**
 * A recording, made here: a flat wall with "the person" (a moving, detailed picture) on the right of the frame, run
 * through upload processing so it has its filmstrip like any upload.
 */
async function recording(ws = workspaceId): Promise<string> {
  const file = path.join(dir, `talk-${Math.random().toString(36).slice(2, 7)}.mp4`)
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=0x707070:s=320x180:d=4:r=15', '-f', 'lavfi', '-i', 'testsrc2=s=90x150:d=4:r=15', '-filter_complex', '[0][1]overlay=x=205+8*sin(t*3):y=24', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', file])
  const a = await createAssetFromFile({ workspaceId: ws, userId, filePath: file, name: 'talk.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  await processAsset(a.id, { ...inlineContext({ id: 'gfx-proc', kind: 'asset.process', workspaceId: ws, userId, projectId: null, input: {} }) })
  return a.id
}

describe('Graphics over footage: where the person is (part 2b)', () => {
  it('without an AI, a guess from the picture: the person on the right, so panels go on the left; kept with the recording', async () => {
    fakeAi(() => ({ beats: [] }), false)
    const assetId = await recording()
    const out = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false, look: { assetId } })
    expect(out.framing).toMatchObject({ from: 'picture', free: 'left' })
    expect(out.framing!.person!.left).toBeGreaterThan(0.5)
    expect(out.plan.beats.length).toBeGreaterThan(0)
    expect(out.plan.beats.every((b) => b.side === 'left')).toBe(true)
    expect((await loadAsset(assetId)).meta?.framing).toEqual(out.framing)
  }, 60_000)

  it('the space’s AI looks once at the frames; its answer is kept and used the next time without asking again', async () => {
    const asked = fakeAi((req) =>
      req.images.length
        ? { person_visible: true, left: 0.05, right: 0.4, top: 0.1, bottom: 1 }
        : {
            beats: [
              { from: 3, to: 5, kind: 'list', why: 'a list', items: ['Plan', 'Build', 'Ship'], whole_screen: true },
              // a second whole screen within two minutes, and a number, stay beside the speaker
              { from: 6, to: 6, kind: 'compare', why: 'a comparison', left: { title: 'Old', points: ['slow'] }, right: { title: 'New', points: ['fast'] }, whole_screen: true },
              { from: 2, to: 2, kind: 'stat', why: 'a number', value: '40%', label: 'growth', whole_screen: true },
            ],
          },
    )
    const assetId = await recording()
    const projectId = await newProject()
    const out = await plan({ projectId, from: 0, lines: LINES, sound: false, look: { assetId } })
    const looks = asked.filter((a) => a.images.length)
    expect(looks).toHaveLength(1)
    expect(looks[0].system).toBe(FRAMING_SYSTEM)
    expect(out.framing).toEqual({ person: { left: 0.05, right: 0.4, top: 0.1, bottom: 1 }, free: 'right', from: 'ai' })
    const byKind = Object.fromEntries(out.plan.beats.map((b) => [b.graphic.kind, b]))
    expect(byKind.list.layout).toBe('screen')
    expect(byKind.compare.layout).toBeUndefined()
    expect(byKind.stat.layout).toBeUndefined()
    expect(byKind.stat.side).toBe('right')
    await plan({ projectId, from: 0, lines: LINES, sound: false, look: { assetId } })
    expect(asked.filter((a) => a.images.length)).toHaveLength(1)
  }, 60_000)

  it('an AI that can’t look at pictures falls back to the guess; another space’s file, or none, gives no framing', async () => {
    fakeAi((req) => {
      if (req.images.length) throw new Error('this model reads text only')
      return { beats: [{ from: 2, to: 2, kind: 'stat', why: 'a number', value: '40%', label: 'growth' }] }
    })
    const assetId = await recording()
    const out = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false, look: { assetId } })
    expect(out.framing).toMatchObject({ from: 'picture', free: 'left' })
    const theirs = await recording(otherWorkspace)
    expect((await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false, look: { assetId: theirs } })).framing).toBeNull()
    const none = await plan({ projectId: await newProject(), from: 0, lines: LINES, sound: false })
    expect(none.framing).toBeNull()
    expect(none.plan.beats[0].side).toBeUndefined()
  }, 90_000)
})
