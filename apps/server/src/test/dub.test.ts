// Other languages (roadmap step 11, part 11c): dubbing. POST /api/captions/dub queues 'ai.dub'; each caption line is
// spoken by Gemini's speech model on the space's own key (a stand-in here that answers with a real WAV the way
// Google's speech guide says: `output_audio`, 24 kHz mono), fitted to its time and mixed into one sound file.
import fs from 'node:fs'
import path from 'node:path'
import { DUB } from '@producer/core'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dubJob, mixFilter, tempoFilter } from '../ai/dub'
import { setKeyClients } from '../ai/keys'
import { generationCapabilities, setGenerateClients } from '../ai/generate/capabilities'
import { speechRequest } from '../ai/generate/speech'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { probe } from '../media/process'
import { type Client, setup, signup, type TestEnv } from './helpers'

let t: TestEnv
let client: Client
let viewer: Client
let workspaceId = ''
let noKeySpace = ''
const GEMINI_KEY = 'AIzaSyDUBBINGKEY0123456789abcdef'
const create = vi.fn()
const wav: Record<number, string> = {}

/** A WAV of `seconds` of tone, base64, the way Google sends speech. */
async function speech(seconds: number): Promise<string> {
  if (!wav[seconds]) {
    const f = path.join(t.dataDir, `speech-${seconds}.wav`)
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', `sine=frequency=300:duration=${seconds}`, '-ar', '24000', '-ac', '1', '-c:a', 'pcm_s16le', f])
    wav[seconds] = fs.readFileSync(f).toString('base64')
  }
  return wav[seconds]
}

const LINES = [
  { id: 'a', text: 'Hola a todos', start: 0.5, end: 2.5 },
  { id: 'b', text: 'Esto es demasiado largo para su tiempo', start: 3, end: 4 },
  { id: 'c', text: 'Gracias', start: 6, end: 7 },
]

async function dub(b: Record<string, unknown> = {}, who = client) {
  const r = await who.json<{ id: string; kind: string; error?: string }>('POST', '/api/captions/dub', { workspaceId, language: 'es', voice: 'Puck', lines: LINES, ...b })
  return r
}
async function run(id: string) {
  const job = (await getJob(id))!
  expect(job.kind).toBe('ai.dub')
  return dubJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

beforeAll(async () => {
  t = await setup()
  setKeyClients({
    openai: () => ({ responses: { create: async () => (async function* () {})() }, models: { async *list() {} } }),
    gemini: () => ({
      models: {
        generateContentStream: async () => (async function* () {})(),
        list: async () =>
          (async function* () {
            yield { name: 'models/gemini-3-pro', supportedActions: ['generateContent'] }
          })(),
      },
    }),
  } as never)
  const u = await signup(t.app, 'Dubber')
  client = u.client
  workspaceId = u.workspaceId
  expect((await client.json('PUT', '/api/ai/keys/gemini', { workspaceId, key: GEMINI_KEY })).status).toBe(200)
  const v = await signup(t.app, 'Watcher')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'viewer' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
  noKeySpace = (await signup(t.app, 'No key')).workspaceId
}, 120_000)
afterAll(() => {
  setKeyClients(undefined)
  setGenerateClients(undefined)
})
beforeEach(() => {
  create.mockReset()
  setGenerateClients({
    gemini: () => ({ models: { generateContent: vi.fn() }, interactions: { create, get: vi.fn(), cancel: vi.fn(), delete: vi.fn().mockResolvedValue(undefined) } }),
    probe: async () => ({ duration: 1 }),
    now: () => Date.now(),
    sleep: async () => undefined,
  } as never)
})

describe('dubbing (step 11c)', () => {
  it('a space with a Gemini key can dub, with Gemini 3.8 Flash TTS first; one without can’t', async () => {
    expect((await generationCapabilities(workspaceId)).speech).toEqual({ provider: 'gemini', model: 'gemini-3.8-flash-tts' })
    expect((await generationCapabilities(noKeySpace)).speech).toBeUndefined()
    expect(speechRequest('gemini-3.8-flash-tts', 'Hola', 'Kore')).toEqual({ model: 'gemini-3.8-flash-tts', input: 'Hola', response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'Kore' }] } })
  })

  it('speaks each line in the voice, fits a long one to its time, and mixes them at the captions’ times', async () => {
    // a: 1.5 s in a 2 s slot (fits); b: 2.5 s in a 1 s slot (sped up as far as allowed, still runs on); c: 0.8 s
    const lengths: Record<string, number> = { 'Hola a todos': 1.5, 'Esto es demasiado largo para su tiempo': 2.5, Gracias: 0.8 }
    create.mockImplementation(async (body: { input: string }) => ({ id: `i-${body.input}`, status: 'completed', output_audio: { data: await speech(lengths[body.input]), mime_type: 'audio/wav' } }))
    // sent out of order: spoken and placed in time order
    const r = await dub({ lines: [LINES[2], LINES[0], LINES[1]] })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const out = await run(r.body.id)
    expect(create).toHaveBeenCalledTimes(3)
    for (const [body] of create.mock.calls) expect(body).toMatchObject({ model: 'gemini-3.8-flash-tts', response_format: { type: 'audio' }, generation_config: { speech_config: [{ voice: 'Puck' }] } })
    expect(create.mock.calls.map(([b]) => b.input)).toEqual(LINES.map((l) => l.text))
    expect(out).toMatchObject({ language: 'es', lines: 3, sped: 1, over: 1, model: 'gemini-3.8-flash-tts' })
    // the asset: a sound file named for the language, with the lines as placed (the recording ducks under each)
    expect(out.asset).toMatchObject({ kind: 'audio', name: 'Dub · Spanish.m4a' })
    const segs = out.asset.transcript!.segments
    expect(segs.map((s) => s.text)).toEqual(LINES.map((l) => l.text))
    expect(segs[0]).toMatchObject({ start: 0.5, end: 2 })
    expect(segs[1].start).toBe(3)
    expect(segs[1].end).toBeCloseTo(3 + 2.5 / DUB.maxSpeed, 2)
    expect(segs[2]).toMatchObject({ start: 6, end: 6.8 })
    expect(out.asset.transcript!.language).toBe('es')
    // the file holds the last line and a little after it
    expect(out.asset.duration).toBeGreaterThan(6.8)
    expect(out.asset.duration).toBeLessThan(7.6)
  }, 60_000)

  it('the mix: every line delayed to its time, sped up only when it has to be', () => {
    expect(tempoFilter(1)).toBe('anull')
    expect(tempoFilter(1.1)).toBe('atempo=1.1000')
    const f = mixFilter([{ at: 0.5, speed: 1 }, { at: 3, speed: 1.15 }])
    expect(f).toContain('[0:a]aresample=48000,aformat=channel_layouts=mono,anull,adelay=500:all=1[l0]')
    expect(f).toContain('atempo=1.1500,adelay=3000:all=1[l1]')
    expect(f).toContain('[l0][l1]amix=inputs=2:normalize=0')
  })

  it('a model Google doesn’t offer this key is passed over for Flash-Lite', async () => {
    create.mockImplementation(async (body: { model: string; input: string }) => {
      if (body.model === 'gemini-3.8-flash-tts') throw Object.assign(new Error('models/gemini-3.8-flash-tts is not found for API version v1beta'), { status: 404 })
      return { id: 'x', status: 'completed', output_audio: { data: await speech(0.8), mime_type: 'audio/wav' } }
    })
    const r = await dub({ lines: [LINES[2]] })
    const out = await run(r.body.id)
    expect(out.model).toBe('gemini-3.8-flash-lite-tts')
  }, 60_000)

  it('refuses what it can’t do, in words a person can act on', async () => {
    expect((await dub({ voice: 'Nobody' })).body.error).toContain('That isn’t one of the dubbing voices.')
    expect((await dub({ lines: [] })).body.error).toContain('There are no caption lines to speak.')
    expect((await dub({ language: 'not a language' })).body.error).toContain('That isn’t a language code.')
    expect((await dub({}, viewer)).status).toBe(403)
    // no Gemini key: the job says where to add one, and Google is never asked
    const noKey = await client.json<{ id: string }>('POST', '/api/workspaces', { name: 'Keyless' })
    const r = await dub({ workspaceId: noKey.body.id })
    expect(r.status).toBe(200)
    await expect(run(r.body.id)).rejects.toThrow('Dubbing needs a Gemini API key (Google’s speech voices). Add one in Settings → AI.')
    expect(create).not.toHaveBeenCalled()
  })

  it('Google’s error never carries the key', async () => {
    create.mockRejectedValue(new Error(`API key ${GEMINI_KEY} has run out of quota`))
    const r = await dub({ lines: [LINES[0]] })
    const err = await run(r.body.id).catch((e: Error) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as Error).message).not.toContain(GEMINI_KEY)
  })
})

// keep probe imported for a sanity check of the stand-in WAV
it('the stand-in speech is a real 24 kHz WAV', async () => {
  const f = path.join(t.dataDir, 'check.wav')
  fs.writeFileSync(f, Buffer.from(await speech(0.8), 'base64'))
  expect((await probe(f)).duration).toBeCloseTo(0.8, 1)
})
