// Conversations (roadmap step 16): who speaks when, where each sits, and several cameras lined up by their sound. The
// real models on a small real clip (two people side by side, one talking after the other), and stand-ins where only the
// plumbing matters.
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { Conversation, ConversationResult, Transcript } from '@producer/core'
import { assetDoc } from '../dto'
import { ctx } from '../context'
import { memberships } from '../db/schema'
import { getJob } from '../jobs/queue'
import { CancelledError, inlineContext } from '../jobs/worker'
import { conversationJob, levelOf, oneSeatEach, setVoiceModelsForTests, voicePcm } from '../media/conversation'
import { EMBEDDING_SHA256, SEGMENTATION_SHA256, VOICES_DIR, diarize, fbank, groupVoices, loadVoiceModels, normalise, powersetToVoices, stitch, voicesMissing } from '../media/diarize'
import { YUNET_PATH, YUNET_SHA256, setFaceModelForTests } from '../media/faces'
import { RATE, fft, lineUp, loudnessOf, readSound } from '../media/lineup'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { createAssetFromFile, loadAsset, mergeAssetMeta } from '../services/assets'
import { type Client, setup, signup } from './helpers'

const HERE = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'))
const CLIP = path.join(HERE, 'fixtures', 'conversation.mp4')

let appOf: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let other: Client
let workspaceId: string
let userId: string
let tmp: string

const words = (at: number, text: string) => text.split(' ').map((w, i) => ({ w, start: at + i * 0.4, end: at + i * 0.4 + 0.35 }))
/** A line across the moment (13 s in) where the second person takes over. */
const WORDS: Transcript = { language: 'en', engine: 'test', sounds: [], segments: [{ start: 11, end: 15.4, text: 'a b c d e f g h i j k', words: words(11, 'a b c d e f g h i j k') }] }

async function add(file: string, name: string, kind: 'video' | 'audio' = 'video', transcript?: Transcript) {
  const a = await createAssetFromFile({ workspaceId, userId, filePath: file, name, mime: kind === 'video' ? 'video/mp4' : 'audio/mp4', kind, origin: 'upload' })
  await processAsset(a.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} }))
  if (transcript) await mergeAssetMeta(a.id, { transcript })
  return a.id
}
const run = async (id: string, over: { signal?: AbortSignal } = {}) => {
  const job = (await getJob(id))!
  return (await conversationJob({ ...inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }), ...over })) as ConversationResult
}

beforeAll(async () => {
  const t = await setup()
  appOf = t.app
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  other = (await signup(t.app, 'Someone else')).client
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-talk-'))
}, 120_000)
afterEach(() => {
  setVoiceModelsForTests(null)
  setFaceModelForTests(null)
})
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))

describe('the models', () => {
  it('are the files their notes say, unchanged', () => {
    const sha = (f: string) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex')
    expect(sha(path.join(VOICES_DIR(), 'segmentation.onnx'))).toBe(SEGMENTATION_SHA256)
    expect(sha(path.join(VOICES_DIR(), 'embedding.onnx'))).toBe(EMBEDDING_SHA256)
    expect(sha(YUNET_PATH())).toBe(YUNET_SHA256)
    expect(voicesMissing(path.join(tmp, 'nowhere'))).toMatch(/isn’t|aren’t/)
  })
})

describe('telling voices apart', () => {
  it('reads who talks in each moment, two at once included', () => {
    const one = (k: number) => Array.from({ length: 7 }, (_, i) => (i === k ? 5 : 0))
    const r = powersetToVoices([...one(0), ...one(1), ...one(3), ...one(4)], 4)
    expect([0, 1, 2, 3].map((f) => [...r.on.slice(f * 3, f * 3 + 3)].join(''))).toEqual(['000', '100', '001', '110'])
  })
  it('groups stretches of the same voice, and into as many as asked', () => {
    const v = (a: number, b: number, c = 0) => normalise(Float32Array.from([a, b, c]))
    const vecs = [v(1, 0.05), v(0.05, 1), v(1, 0.1), v(0.1, 1), v(1, 0)]
    const g = groupVoices(vecs, [5, 5, 5, 5, 5], [0, 0, 1, 1, 2])
    expect(g[0]).toBe(g[2])
    expect(g[0]).toBe(g[4])
    expect(g[1]).toBe(g[3])
    expect(g[0]).not.toBe(g[1])
    expect(new Set(groupVoices(vecs, [5, 5, 5, 5, 5], [0, 1, 2, 3, 4], { count: 1 })).size).toBe(1)
  })
  it('makes 80 numbers of every hundredth of a second, silence included', () => {
    const f = fbank(new Float32Array(RATE))
    expect(f.length % 80).toBe(0)
    expect(f.every(Number.isFinite)).toBe(true)
  })
  it('gives no turns for silence', async () => {
    const pcm = path.join(tmp, 'silence.pcm')
    fs.writeFileSync(pcm, Buffer.alloc(RATE * 2 * 12))
    expect((await diarize({ pcm, models: await loadVoiceModels() })).turns).toEqual([])
    expect(stitch([], new Map(), 0)).toEqual([])
  }, 60_000)
  it('stops when told to', async () => {
    const pcm = path.join(tmp, 'silence.pcm')
    fs.writeFileSync(pcm, Buffer.alloc(RATE * 2 * 12))
    await expect(diarize({ pcm, models: await loadVoiceModels(), signal: AbortSignal.abort() })).rejects.toThrow()
  })
})

describe('one recording', () => {
  let id: string
  let first: ConversationResult
  beforeAll(async () => {
    id = await add(CLIP, 'talk.mp4', 'video', WORDS)
  }, 240_000)

  it('says nothing is known yet', async () => {
    expect((await client.json('GET', `/api/assets/${id}/conversation`)).body).toEqual({ conversation: null })
    expect((await client.json('PATCH', `/api/assets/${id}/conversation`, { people: [] })).status).toBe(409)
  })
  it('tells the two voices apart, finds both faces, and whose is whose', async () => {
    const r = await client.json<{ id: string; kind: string }>('POST', `/api/assets/${id}/conversation`, {})
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.kind).toBe('media.conversation')
    first = await run(r.body.id)
    const c = first.conversation
    expect(c.people).toHaveLength(2)
    expect(c.edited).toBeUndefined()
    // one talks to 13 s and sits on the left, the other from there and on the right
    expect(c.seats.map((s) => Math.round(s.box.x * 10) / 10)).toEqual([0.4, 0.6])
    expect(c.people.map((p) => [p.seat, p.match])).toEqual([['s1', 'sure'], ['s2', 'sure']])
    expect(c.turns.find((t) => t.who === 1)!.start).toBeGreaterThan(12)
    expect(c.turns.find((t) => t.who === 1)!.start).toBeLessThan(14)
  }, 240_000)
  it('puts the lines under their speakers, split where the speaker changes', async () => {
    expect(first.transcript!.segments.map((s) => s.speaker)).toEqual(['Speaker 1', 'Speaker 2'])
    expect((await client.json('GET', `/api/assets/${id}`)).body.asset.transcript.segments).toHaveLength(2)
  })
  it('takes the names, everywhere at once, and keeps them when it listens again', async () => {
    const r = await client.json('PATCH', `/api/assets/${id}/conversation`, { people: [{ id: 'p1', name: 'Sam' }, { id: 'p2', name: 'Ada' }] })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    expect(r.body.asset.asset.transcript.segments.map((s: { speaker: string }) => s.speaker)).toEqual(['Sam', 'Ada'])
    const again = await run((await client.json('POST', `/api/assets/${id}/conversation`, { count: 2 })).body.id)
    expect(again.conversation.people.map((p) => p.name)).toEqual(['Sam', 'Ada'])
    expect(again.transcript!.segments.map((s) => s.speaker)).toEqual(['Sam', 'Ada'])
  }, 240_000)
  it('follows a name changed on the transcript', async () => {
    const t = (await client.json('GET', `/api/assets/${id}`)).body.asset.transcript as Transcript
    const renamed = { ...t, segments: t.segments.map((s) => (s.speaker === 'Sam' ? { ...s, speaker: 'Samira' } : s)) }
    expect((await client.json('PATCH', `/api/assets/${id}`, { transcript: renamed })).status).toBe(200)
    expect((await client.json('GET', `/api/assets/${id}/conversation`)).body.conversation.people.map((p: { name: string }) => p.name)).toEqual(['Samira', 'Ada'])
  })
  it('is only for people in the space, and only editors start it', async () => {
    for (const [m, b] of [['GET'], ['POST', {}], ['PATCH', { people: [] }]] as const) expect([403, 404]).toContain((await other.json(m, `/api/assets/${id}/conversation`, b)).status)
    const v = await signup(appOf, 'Viewer')
    const viewerId = (await v.client.json('GET', '/api/auth/me')).body.user.id
    await ctx().db.insert(memberships).values({ workspaceId, userId: viewerId, role: 'viewer', createdAt: Date.now() } as never)
    const as = async (m: 'GET' | 'POST' | 'PATCH', b?: unknown) => (await v.client.json(m, `/api/assets/${id}/conversation`, b)).status
    expect([await as('GET'), await as('POST', {}), await as('PATCH', { people: [] })]).toEqual([200, 403, 403])
    expect((await client.json('POST', `/api/assets/${id}/conversation`, { count: 9 })).status).toBe(400)
  })
  it('keeps the voices when the picture can’t be read', async () => {
    setFaceModelForTests(async () => {
      throw new Error('no')
    })
    const r = await run((await client.json('POST', `/api/assets/${id}/conversation`, {})).body.id)
    expect(r.conversation.people).toHaveLength(2)
    expect(r.conversation.seats).toEqual([])
  }, 240_000)
  it('stops when cancelled, and leaves what was known', async () => {
    const before = (await loadAsset(id)).meta!.conversation
    const j = (await client.json('POST', `/api/assets/${id}/conversation`, {})).body.id
    await expect(run(j, { signal: AbortSignal.abort() })).rejects.toBeInstanceOf(CancelledError)
    expect((await loadAsset(id)).meta!.conversation).toEqual(before)
  })
  it('refuses a recording with no sound', async () => {
    const quiet = path.join(tmp, 'quiet.mp4')
    await ffmpeg(['-i', CLIP, '-an', '-c:v', 'copy', quiet])
    expect((await client.json('POST', `/api/assets/${await add(quiet, 'quiet.mp4')}/conversation`, {})).status).toBe(400)
  }, 60_000)
})

describe('lining up by sound', () => {
  const pcm = async (name: string, args: string[], af?: string) => {
    const file = path.join(tmp, `${name}.pcm`)
    await ffmpeg([...args, '-i', CLIP, '-vn', ...(af ? ['-af', af] : []), '-ac', '1', '-ar', '16000', '-f', 's16le', file])
    return { file, loud: await loudnessOf(file) }
  }
  it('turns a signal into its tones and back', () => {
    const re = Float64Array.from({ length: 64 }, (_, i) => Math.cos((2 * Math.PI * 5 * i) / 64))
    const im = new Float64Array(64)
    const was = [...re]
    fft(re, im)
    expect(re[5]).toBeCloseTo(32)
    fft(re, im, true)
    re.forEach((v, i) => expect(v).toBeCloseTo(was[i]))
  })
  it('reads past either end as silence', async () => {
    const a = await pcm('ends', [])
    expect([...readSound(a.file, -3, 3)]).toEqual([0, 0, 0])
    expect(readSound(a.file, 1e9, 4).every((v) => v === 0)).toBe(true)
  })
  it('finds where another microphone started, to the thousandth, through echo and a thin sound', async () => {
    const a = await pcm('a', [])
    const b = await pcm('b', ['-ss', '4.321'], 'volume=-12dB,highpass=f=250,lowpass=f=4000,aecho=0.8:0.6:31:0.4')
    const r = await lineUp(a, b)
    expect(r.heard).toBe(true)
    expect(Math.abs(r.offset - 4.321)).toBeLessThan(0.002)
    const back = await lineUp(b, a)
    expect(Math.abs(back.offset + 4.321)).toBeLessThan(0.002)
  })
  it('says when two recordings have nothing in common', async () => {
    const a = await pcm('a', [])
    const r = await lineUp(a, await pcm('rev', [], 'areverse'))
    expect(r.heard).toBe(false)
  })
})

describe('whose seat, when the sound and the pictures disagree', () => {
  const at = (seat: string, match: 'sure' | 'guess') => ({ seat, match })
  it('believes what is sure first, whoever says it, and the pictures before the sound otherwise', () => {
    expect(oneSeatEach(2, [at('s1', 'sure'), null], [at('s2', 'guess'), at('s1', 'guess')], [])).toEqual([at('s1', 'sure'), null])
    expect(oneSeatEach(2, [at('s1', 'guess'), at('s2', 'guess')], [at('s2', 'guess'), at('s1', 'guess')], [])).toEqual([at('s2', 'guess'), at('s1', 'guess')])
  })
  it('takes a camera of their own before the one with everybody, and gives nobody somebody else’s', () => {
    expect(oneSeatEach(3, [at('s1', 'guess'), null, null], [null, null, null], [[at('w1', 'sure'), at('w2', 'sure'), at('w2', 'guess')]])).toEqual([at('s1', 'guess'), at('w2', 'sure'), null])
  })
})

describe('several cameras', () => {
  let left: string
  let right: string
  let result: ConversationResult
  beforeAll(async () => {
    // a camera on each person: the second started 2.5 s later and stands further from everybody
    const cut = async (name: string, crop: string, at: number, af: string) => {
      const f = path.join(tmp, name)
      await ffmpeg(['-ss', String(at), '-i', CLIP, '-vf', `crop=${crop},scale=640:360`, '-af', af, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f])
      return f
    }
    left = await add(await cut('left.mp4', '400:224:140:40', 0, 'anull'), 'Left camera.mp4')
    right = await add(await cut('right.mp4', '400:224:420:60', 2.5, 'volume=-14dB,highpass=f=200,aecho=0.8:0.5:29:0.3'), 'Right camera.mp4')
  }, 240_000)

  it('refuses what can’t be lined up', async () => {
    const post = async (b: unknown) => (await client.json('POST', '/api/assets/line-up', b)).status
    expect(await post({ assetIds: [left] })).toBe(400)
    expect(await post({ assetIds: [left, left] })).toBe(400)
    expect(await post({ assetIds: [left, right], sound: 'nope' })).toBe(400)
    expect([403, 404]).toContain((await other.json('POST', '/api/assets/line-up', { assetIds: [left, right] })).status)
  })
  it('lines them up, makes one sound, and knows whose camera is whose', async () => {
    const r = await client.json<{ id: string }>('POST', '/api/assets/line-up', { assetIds: [right, left], count: 2 })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    result = await run(r.body.id)
    const c = result.conversation
    const of = (id: string) => c.cameras!.find((x) => x.assetId === id)!
    expect(of(right).offset - of(left).offset).toBeCloseTo(2.5, 2)
    expect(c.cameras!.every((x) => x.heard !== false)).toBe(true)
    const camera = (who: number) => c.seats.find((s) => s.id === c.people[who].seat)?.camera
    expect([camera(0), camera(1)]).toEqual([left, right])
    const sound = assetDoc(await loadAsset(result.assetId))
    expect(sound).toMatchObject({ kind: 'audio' })
    expect(sound.name).toContain('Left camera')
    expect(sound.duration).toBeGreaterThan(25)
  }, 240_000)
  it('keeps the cameras when it listens again', async () => {
    const r = await run((await client.json('POST', `/api/assets/${result.assetId}/conversation`, { count: 2 })).body.id)
    expect(r.conversation.cameras).toEqual(result.conversation.cameras)
    expect(r.conversation.seats.every((s) => s.camera)).toBe(true)
  }, 240_000)
  it('puts the sounds together when everybody was somewhere else, starting as one', async () => {
    const solo = async (name: string, on: string) => {
      const f = path.join(tmp, name)
      await ffmpeg(['-i', CLIP, '-vf', 'scale=640:360', '-af', `volume=0:enable='not(${on})'`, '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', f])
      return add(f, name)
    }
    const a = await solo('guest one.mp4', 'lt(t,13)')
    const b = await solo('guest two.mp4', 'gte(t,13)')
    const r = await run((await client.json('POST', '/api/assets/line-up', { assetIds: [a, b] })).body.id)
    expect(r.conversation.cameras!.filter((x) => x.heard === false)).toHaveLength(1)
    expect(r.conversation.cameras!.map((x) => x.offset)).toEqual([0, 0])
    expect(r.conversation.people).toHaveLength(2)
    // both are heard in the one sound
    const loud = await loudnessOf(await voicePcm(path.join(tmp, 'guest two.mp4'), path.join(tmp, 'g2.pcm')))
    const cam = r.conversation.cameras![1]
    const t: Conversation['turns'] = r.conversation.turns
    expect(levelOf(t, 1, cam, loud) - levelOf(t, 0, cam, loud)).toBeGreaterThan(20)
  }, 240_000)
})
