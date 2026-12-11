// Follow the speaker (roadmap step 7, part 7b): the 'media.track' job finds where the person's head is about twice a
// second over parts of a recording, with the cut-out model (a stand-in here, and the real one on the real interview).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { PersonSample } from '@producer/core'
import { assetDoc } from '../dto'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { builtinMatting, setMattingMissingForTests, setMattingModelForTests } from '../media/matting'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { TRACK_LIMITS, cleanRanges, trackJob, trackStep } from '../media/track'
import { createAssetFromFile } from '../services/assets'
import { type Client, setup, signup } from './helpers'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const SPEAKER = path.join(HERE, 'fixtures', 'speaker.mp4')

let client: Client
let other: Client
let workspaceId: string
let userId: string
let tmp: string
let walking: string
let walkingId: string

/** A stand-in model: the bright pixels are the person. */
const brightIsPerson = async (rgb: Uint8Array, w: number, h: number) => {
  const m = new Float32Array(w * h)
  for (let p = 0; p < w * h; p++) m[p] = rgb[p * 3] > 128 ? 1 : 0
  return m
}

async function addClip(file: string, name: string) {
  const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name, mime: 'video/mp4', kind: 'video', origin: 'upload' })
  return assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
}

async function track(assetId: string, ranges: Array<{ start: number; end: number }>): Promise<{ samples: PersonSample[]; step: number }> {
  const r = await client.json<{ id: string }>('POST', `/api/assets/${assetId}/track`, { ranges })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('media.track')
  return trackJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

/** The walking person's head middle at `t` (the box below is 120 px wide, its left edge at 40 + 20 t, in 640). */
const headAt = (t: number) => (40 + 20 * t + 60) / 640

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  other = (await signup(t.app, 'Someone else')).client
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-track-'))
  // black, with a white "person" (a head and wider shoulders) walking right at 20 px a second
  walking = path.join(tmp, 'walking.mp4')
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=10:d=20',
    '-f', 'lavfi', '-i', 'color=c=white:s=60x70:r=10',
    '-f', 'lavfi', '-i', 'color=c=white:s=120x230:r=10',
    '-filter_complex', "[0][2]overlay=x='40+20*t':y=130:shortest=1[a];[a][1]overlay=x='70+20*t':y=60:shortest=1",
    '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', walking,
  ])
  walkingId = (await addClip(walking, 'walking.mp4')).id
}, 120_000)

afterEach(() => {
  setMattingModelForTests(null)
  setMattingMissingForTests(null)
})

describe('the step and the parts', () => {
  it('samples twice a second, less often when there is a lot to follow', () => {
    expect(trackStep(60)).toBe(0.5)
    expect(trackStep(300)).toBe(0.5)
    expect(trackStep(600)).toBe(1)
    expect(trackStep(1200) * TRACK_LIMITS.samples).toBeGreaterThanOrEqual(1200)
  })
  it('keeps parts inside the file, in order, merged where they overlap', () => {
    expect(cleanRanges([{ start: 30, end: 40 }, { start: -2, end: 5 }, { start: 38, end: 45 }, { start: 50, end: 70 }], 60)).toEqual([
      { start: 0, end: 5 },
      { start: 30, end: 45 },
      { start: 50, end: 60 },
    ])
    expect(cleanRanges([{ start: 61, end: 70 }], 60)).toEqual([])
  })
})

describe('following a person', () => {
  it('finds the head twice a second over each part asked for (up to its end), in the recording’s seconds', async () => {
    setMattingModelForTests(brightIsPerson)
    const { samples, step } = await track(walkingId, [{ start: 10, end: 12 }, { start: 2, end: 4 }])
    expect(step).toBe(0.5)
    expect(samples.map((s) => s.t)).toEqual([2, 2.5, 3, 3.5, 4, 10, 10.5, 11, 11.5, 12])
    for (const s of samples) {
      expect(s.head, `at ${s.t}`).not.toBeNull()
      // the head, not the shoulders: its middle, to within a pixel or two of the model's small size and a frame
      expect(Math.abs(s.head!.x - headAt(s.t)), `at ${s.t}`).toBeLessThan(0.02)
      expect(s.head!.y).toBeLessThan(0.4)
    }
  })

  it('stops at a part’s end when it isn’t a whole number of steps long', async () => {
    setMattingModelForTests(brightIsPerson)
    const { samples } = await track(walkingId, [{ start: 2, end: 3.9 }])
    expect(samples.map((s) => s.t)).toEqual([2, 2.5, 3, 3.5])
  })

  it('says nobody where nobody is', async () => {
    setMattingModelForTests(async (_rgb, w, h) => new Float32Array(w * h))
    const { samples } = await track(walkingId, [{ start: 0, end: 1 }])
    expect(samples.length).toBe(3)
    expect(samples.every((s) => s.head === null)).toBe(true)
  })

  it('refuses what it can’t follow, and anyone outside the space', async () => {
    const post = (c: Client, id: string, ranges: unknown) => c.json<{ error: string }>('POST', `/api/assets/${id}/track`, { ranges })
    expect((await post(client, walkingId, [])).status).toBe(400)
    expect((await post(client, walkingId, [{ start: 5, end: 4 }])).status).toBe(400)
    expect((await post(client, walkingId, [{ start: 0, end: 200 }])).status).toBe(400)
    const many = Array.from({ length: 8 }, (_, i) => ({ start: i * 200, end: i * 200 + 170 }))
    const r = await post(client, walkingId, many)
    expect(r.status).toBe(400)
    expect(r.body.error).toMatch(/twenty minutes/)
    expect((await post(other, walkingId, [{ start: 0, end: 5 }])).status).toBe(404)
    setMattingMissingForTests('The cut-out model isn’t on this server.')
    const none = await post(client, walkingId, [{ start: 0, end: 5 }])
    expect(none.status).toBe(501)
    expect(none.body.error).toBe('The cut-out model isn’t on this server.')
  })
})

describe.runIf(builtinMatting().available)('the real model', () => {
  it('finds the interviewee’s head in the real interview clip, steadily, though the woman beside him leans in', async () => {
    const id = (await addClip(SPEAKER, 'speaker.mp4')).id
    // the clip cuts to a wide shot of another room at about 1.6 s: the part asked for stops well before it
    const { samples } = await track(id, [{ start: 0, end: 1.2 }])
    expect(samples.map((s) => s.t)).toEqual([0, 0.5, 1])
    const xs = samples.map((s) => s.head!.x)
    // the man's head, a little left of the middle (his hair at 0.40–0.52 of the width), not the woman's on the right
    for (const s of samples) {
      expect(s.head!.x).toBeGreaterThan(0.4)
      expect(s.head!.x).toBeLessThan(0.52)
      expect(s.head!.y).toBeLessThan(0.35)
    }
    expect(Math.max(...xs) - Math.min(...xs)).toBeLessThan(0.06)
  }, 120_000)
})
