// Media generation for videos made without recordings: which key and model a workspace gets (capabilities), AI stills
// per provider with model fallback, AI clips (polling, cancel, timeout), Pexels stock search/download, and clean errors
// that never carry key material. Fake SDK clients, fetch, ffprobe and clock: no network.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { and, eq } from 'drizzle-orm'
import OpenAI from 'openai'
import { ApiError } from '@google/genai'
import { ctx } from '../context'
import { aiKeys, usageDaily } from '../db/schema'
import { setKeyClients } from '../ai/keys'
import { iconWords } from '../ai/generate/iconNames'
import { downloadStock, findIllustration, generateImage, generateVideo, generationCapabilities, illustrationPng, searchStock, type StockClip } from '../ai/generate'
import { commonsLicence } from '../ai/generate/stock'
import { type GenInteraction, type MediaInfo, setGenerateClients } from '../ai/generate/capabilities'
import { EXTEND_WORDS, FROM_FRAME } from '../ai/generate/video'
import { CancelledError } from '../jobs/worker'
import { setup, signup, type TestEnv } from './helpers'

const OPENAI_KEY = 'sk-proj-GENKEY0123456789abcdefWXYZ'
const GEMINI_KEY = 'AIzaSyGENKEY0123456789abcdefgh'
const BAD_KEY = 'sk-proj-REJECTEDREJECTEDREJECT0000'
const PEXELS_KEY = 'pexels-test-key-0123456789'

const JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01])
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)])
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(32, 7)])

const openAiError = (status: number, error: Record<string, unknown>) => OpenAI.APIError.generate(status, { error }, undefined, new Headers())
const geminiError = (status: number, message: string) => new ApiError({ status, message: JSON.stringify({ error: { code: status, message } }) })

// ---------------- fakes ----------------

const keysSeen: string[] = []
const openai = { generate: vi.fn() }
const gemini = { generateContent: vi.fn(), create: vi.fn(), get: vi.fn(), cancel: vi.fn(), delete: vi.fn() }
const fetchMock = vi.fn()
/** Joins pieces of an extended shot: the bytes one after another (ffmpeg's job, not tested here). */
const joinMock = vi.fn(async (files: string[], out: string) => fs.writeFileSync(out, Buffer.concat(files.map((x) => fs.readFileSync(x)))))
let probeResult: (file: string) => Promise<MediaInfo>
let clock = 0
const sleeps: number[] = []

let t: TestEnv
let outDir: string
beforeAll(async () => {
  delete process.env.PEXELS_API_KEY
  t = await setup()
  outDir = path.join(t.dataDir, 'generated')
  // key validation on PUT /api/ai/keys/* (the text providers' model list)
  setKeyClients({
    openai: (key) => ({
      responses: { create: async () => (async function* () {})() },
      models: {
        async *list() {
          if (key === BAD_KEY) throw openAiError(401, { message: `Incorrect API key provided: ${key}` })
          yield* [{ id: 'gpt-5.5' }]
        },
      },
    }),
    gemini: () => ({
      models: {
        generateContentStream: async () => (async function* () {})(),
        list: async () => (async function* () {
          yield { name: 'models/gemini-3-pro', supportedActions: ['generateContent'] }
        })(),
      },
    }),
  })
})
afterAll(() => {
  setKeyClients(undefined)
  setGenerateClients(undefined)
})

beforeEach(() => {
  for (const f of [openai.generate, ...Object.values(gemini), fetchMock]) f.mockReset()
  joinMock.mockClear()
  gemini.cancel.mockResolvedValue({})
  gemini.delete.mockResolvedValue(undefined)
  keysSeen.length = 0
  sleeps.length = 0
  clock = 1_000_000
  probeResult = async () => ({ width: 1536, height: 864 })
  ctx().config.pexelsApiKey = undefined
  ctx().config.pixabayApiKey = undefined
  // the keyless libraries are tested on their own (below); off here so nothing else reaches for them
  ctx().config.freeMedia = false
  // also clears the model memo, so every test starts from the first candidate
  setGenerateClients({
    openai: (key) => {
      keysSeen.push(key)
      return { images: { generate: openai.generate } }
    },
    gemini: (key) => {
      keysSeen.push(key)
      return {
        models: { generateContent: gemini.generateContent },
        interactions: { create: gemini.create, get: gemini.get, cancel: gemini.cancel, delete: gemini.delete },
      }
    },
    fetch: fetchMock as unknown as typeof fetch,
    probe: (file) => probeResult(file),
    now: () => clock,
    sleep: async (ms, signal) => {
      if (signal?.aborted) throw new CancelledError()
      sleeps.push(ms)
      clock += ms
    },
    join: joinMock,
  })
})

/** A workspace with the given keys stored through the settings API (and optionally a default provider). */
async function space(keys: { openai?: string; gemini?: string; defaultProvider?: 'openai' | 'gemini' } = {}) {
  const A = await signup(t.app, 'Maker')
  if (keys.openai) expect((await A.client.json('PUT', '/api/ai/keys/openai', { workspaceId: A.workspaceId, key: keys.openai })).status).toBe(200)
  if (keys.gemini) expect((await A.client.json('PUT', '/api/ai/keys/gemini', { workspaceId: A.workspaceId, key: keys.gemini })).status).toBe(200)
  if (keys.defaultProvider) expect((await A.client.json('PUT', '/api/ai/settings', { workspaceId: A.workspaceId, defaultProvider: keys.defaultProvider })).status).toBe(200)
  return A.workspaceId
}

/** Rejects with an HttpError-like value; checks no key material is in its message. */
async function failure(p: Promise<unknown>): Promise<{ status: number; message: string }> {
  const err = (await p.then(
    () => {
      throw new Error('expected a failure')
    },
    (e: unknown) => e,
  )) as { status: number; message: string }
  for (const k of [OPENAI_KEY, GEMINI_KEY, BAD_KEY, PEXELS_KEY]) expect(err.message).not.toContain(k)
  return err
}

const imageOk = (b64 = JPEG.toString('base64')) => ({ created: 1, data: [{ b64_json: b64 }], output_format: 'jpeg' })
const geminiImageOk = (data = PNG) => ({ candidates: [{ content: { parts: [{ text: 'Here you go' }, { inlineData: { mimeType: 'image/png', data: data.toString('base64') } }] }, finishReason: 'STOP' }] })
const running = (status = 'in_progress'): GenInteraction => ({ id: 'int-1', status })
const done = (): GenInteraction => ({ id: 'int-1', status: 'completed', output_video: { data: MP4.toString('base64'), mime_type: 'video/mp4' } })

// ---------------- capabilities ----------------

const NONE = { video: [], photo: [] }

describe('generationCapabilities', () => {
  it('nothing without keys; stock only with the server’s Pexels key', async () => {
    const ws = await space()
    expect(await generationCapabilities(ws)).toEqual({ stock: false, stockSources: NONE })
    ctx().config.pexelsApiKey = PEXELS_KEY
    expect(await generationCapabilities(ws)).toEqual({ stock: true, stockSources: { video: ['Pexels'], photo: ['Pexels'] } })
    // the free libraries need no key: stock is on without one
    ctx().config.pexelsApiKey = undefined
    ctx().config.freeMedia = true
    ctx().config.pixabayApiKey = 'pixabay-test-key'
    expect(await generationCapabilities(ws)).toEqual({ stock: true, stockSources: { video: ['Pixabay', 'Wikimedia Commons'], photo: ['Pixabay', 'Openverse', 'Wikimedia Commons'] } })
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('an OpenAI key makes stills (no clips: Sora is gone)', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    expect(await generationCapabilities(ws)).toEqual({ image: { provider: 'openai', model: 'gpt-image-2.5-flare' }, stock: false, stockSources: NONE })
  })

  it('a Gemini key makes stills and clips', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    expect(await generationCapabilities(ws)).toEqual({
      image: { provider: 'gemini', model: 'gemini-nano-banana-2.1' },
      // (a clip can be given reference pictures of a film's characters: the model takes them, and this key paints them)
      // (and a scene longer than one clip can be one shot: Omni 1.2 extends a clip up to 30 s)
      video: { provider: 'gemini', model: 'gemini-omni-1.2-flash', maxSeconds: 15, references: 6, extendTo: 30 },
      // (and it can speak: dubbing, step 11c)
      speech: { provider: 'gemini', model: 'gemini-3.8-flash-tts' },
      stock: false,
      stockSources: NONE,
    })
  })

  it('with both keys the default provider makes the stills', async () => {
    const both = await space({ openai: OPENAI_KEY, gemini: GEMINI_KEY })
    expect((await generationCapabilities(both)).image).toEqual({ provider: 'openai', model: 'gpt-image-2.5-flare' })
    const geminiFirst = await space({ openai: OPENAI_KEY, gemini: GEMINI_KEY, defaultProvider: 'gemini' })
    const caps = await generationCapabilities(geminiFirst)
    expect(caps.image).toEqual({ provider: 'gemini', model: 'gemini-nano-banana-2.1' })
    expect(caps.video?.provider).toBe('gemini')
    // no network to answer this
    expect(openai.generate).not.toHaveBeenCalled()
    expect(gemini.generateContent).not.toHaveBeenCalled()
  })

  it('a rejected key is passed over for a working one, and explains itself when it is the only one', async () => {
    // OpenAI is even the default here: its failed key still isn't used while the Gemini key works
    const ws = await space({ openai: BAD_KEY, gemini: GEMINI_KEY, defaultProvider: 'openai' })
    expect((await generationCapabilities(ws)).image?.provider).toBe('gemini')
    const only = await space({ openai: BAD_KEY })
    expect(await generationCapabilities(only)).toEqual({ stock: false, stockSources: NONE })
    const err = await failure(generateImage({ workspaceId: only, prompt: 'a lighthouse', aspect: '16:9', outDir }))
    expect(err).toMatchObject({ status: 503, message: 'The OpenAI API key was rejected. Check or replace it in Settings → AI.' })
  })

  it("a saved key that can't be decrypted stops with a reason (no fallback)", async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    await ctx().db.update(aiKeys).set({ tag: Buffer.alloc(16).toString('base64') }).where(and(eq(aiKeys.workspaceId, ws), eq(aiKeys.provider, 'gemini')))
    expect(await generationCapabilities(ws)).toEqual({ stock: false, stockSources: NONE })
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 8, outDir }))
    expect(err.status).toBe(503)
    expect(err.message).toMatch(/enter it again in Settings → AI/)
    expect(gemini.create).not.toHaveBeenCalled()
  })
})

// ---------------- stills ----------------

describe('generateImage', () => {
  it('no key → 503 telling people to add one in Settings → AI', async () => {
    const ws = await space()
    const err = await failure(generateImage({ workspaceId: ws, prompt: 'a red bicycle', aspect: '16:9', outDir }))
    expect(err).toMatchObject({ status: 503, message: 'AI images need your own OpenAI or Gemini API key. Add one in Settings → AI.' })
  })

  it('OpenAI: GPT Image with the workspace key, 16:9 → 1536×864, JPEG written to outDir', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockResolvedValue(imageOk())
    const ac = new AbortController()
    const r = await generateImage({ workspaceId: ws, prompt: '  a red bicycle at dawn ', aspect: '16:9', outDir, signal: ac.signal })
    expect(r).toMatchObject({ mime: 'image/jpeg', provider: 'openai', model: 'gpt-image-2.5-flare', width: 1536, height: 864 })
    expect(path.dirname(r.file)).toBe(outDir)
    expect(r.file.endsWith('.jpg')).toBe(true)
    expect(fs.readFileSync(r.file).equals(JPEG)).toBe(true)
    expect(keysSeen).toEqual([OPENAI_KEY])
    expect(openai.generate).toHaveBeenCalledWith(
      { model: 'gpt-image-2.5-flare', prompt: 'a red bicycle at dawn', n: 1, size: '1536x864', quality: 'medium', output_format: 'jpeg', output_compression: 90 },
      { signal: ac.signal },
    )
    await generateImage({ workspaceId: ws, prompt: 'portrait', aspect: '9:16', outDir })
    expect(openai.generate.mock.calls[1][0].size).toBe('864x1536')
  })

  it('OpenAI: a model the key can’t use (404) falls through to the next, which capabilities then reports', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockImplementation(async (body: { model: string }) => {
      if (body.model === 'gpt-image-2.5-flare') throw openAiError(404, { message: 'The model `gpt-image-2.5-flare` does not exist or you do not have access to it.', code: 'model_not_found' })
      return imageOk()
    })
    const r = await generateImage({ workspaceId: ws, prompt: 'a red bicycle', aspect: '1:1', outDir })
    expect(r.model).toBe('gpt-image-2')
    expect(openai.generate.mock.calls.map((c) => [c[0].model, c[0].size])).toEqual([
      ['gpt-image-2.5-flare', '1024x1024'],
      ['gpt-image-2', '1024x1024'],
    ])
    expect((await generationCapabilities(ws)).image).toEqual({ provider: 'openai', model: 'gpt-image-2' })
    // the dead model is skipped next time (no second 404)
    await generateImage({ workspaceId: ws, prompt: 'again', aspect: '16:9', outDir })
    expect(openai.generate.mock.calls.slice(2).map((c) => c[0].model)).toEqual(['gpt-image-2'])
  })

  it('OpenAI: a standard-size model gets the nearest standard size; none usable → a plain 503', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockImplementation(async (body: { model: string }) => {
      if (body.model !== 'gpt-image-1.5') throw openAiError(403, { message: `Project does not have access to model ${body.model}` })
      return imageOk()
    })
    const r = await generateImage({ workspaceId: ws, prompt: 'a red bicycle', aspect: '9:16', outDir })
    expect(r.model).toBe('gpt-image-1.5')
    expect(openai.generate.mock.calls[2][0].size).toBe('1024x1536')

    const ws2 = await space({ openai: OPENAI_KEY.replace('WXYZ', 'QRST') })
    openai.generate.mockRejectedValue(openAiError(404, { message: 'not found', code: 'model_not_found' }))
    const err = await failure(generateImage({ workspaceId: ws2, prompt: 'a red bicycle', aspect: '9:16', outDir }))
    expect(err.status).toBe(503)
    expect(err.message).toBe(
      'This OpenAI key can’t use any of the image models Producer Studio works with (gpt-image-2.5-flare, gpt-image-2, gpt-image-1.5). Check the key’s access in your OpenAI account, or add another provider’s key in Settings → AI.',
    )
    // capabilities stops offering stills for that key until the memo expires
    expect((await generationCapabilities(ws2)).image).toBeUndefined()
  })

  it('OpenAI: an unverified organization is told how to fix it', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockRejectedValue(openAiError(403, { message: 'Your organization must be verified to use the model `gpt-image-2`.' }))
    const err = await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '16:9', outDir }))
    expect(err).toMatchObject({ status: 403, message: expect.stringContaining('need a verified organization') })
  })

  it('OpenAI: a content-policy refusal is a readable 422, never the provider text; a rejected key never echoes the key', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockRejectedValue(
      openAiError(400, { message: `Your request was rejected by the safety system (key ${OPENAI_KEY}).`, type: 'image_generation_user_error', code: 'moderation_blocked' }),
    )
    const err = await failure(generateImage({ workspaceId: ws, prompt: 'something it refuses', aspect: '16:9', outDir }))
    expect(err).toEqual(expect.objectContaining({ status: 422, message: 'OpenAI declined to make this image (its content rules). Try describing the scene differently.' }))
    expect(err.message).not.toMatch(/safety system/)

    openai.generate.mockRejectedValue(openAiError(401, { message: `Incorrect API key provided: ${OPENAI_KEY}` }))
    const auth = await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '16:9', outDir }))
    expect(auth).toMatchObject({ status: 400, message: 'The OpenAI API key was rejected. Check or replace it in Settings → AI.' })
  })

  it('Gemini: generateContent with the aspect ratio (+ image size); the inline PNG is written', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.generateContent.mockResolvedValue(geminiImageOk())
    const r = await generateImage({ workspaceId: ws, prompt: 'a misty forest', aspect: '9:16', outDir })
    expect(r).toMatchObject({ mime: 'image/png', provider: 'gemini', model: 'gemini-nano-banana-2.1' })
    expect(r.file.endsWith('.png')).toBe(true)
    expect(fs.readFileSync(r.file).equals(PNG)).toBe(true)
    expect(keysSeen).toEqual([GEMINI_KEY])
    const req = gemini.generateContent.mock.calls[0][0]
    expect(req).toMatchObject({
      model: 'gemini-nano-banana-2.1',
      contents: [{ role: 'user', parts: [{ text: 'a misty forest' }] }],
      config: { imageConfig: { aspectRatio: '9:16', imageSize: '2K' } },
    })
  })

  it('Gemini: the first model 404s (advertised but not available), the second works', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.generateContent.mockImplementation(async (p: { model: string }) => {
      if (p.model === 'gemini-nano-banana-2.1') throw geminiError(404, `models/${p.model} is not found for API version v1beta, or is not supported for generateContent.`)
      return geminiImageOk()
    })
    const r = await generateImage({ workspaceId: ws, prompt: 'a misty forest', aspect: '16:9', outDir })
    expect(r.model).toBe('gemini-3.1-flash-image')
    expect(gemini.generateContent.mock.calls.map((c) => c[0].model)).toEqual(['gemini-nano-banana-2.1', 'gemini-3.1-flash-image'])
    expect((await generationCapabilities(ws)).image).toEqual({ provider: 'gemini', model: 'gemini-3.1-flash-image' })
  })

  it('Gemini: blocked prompts, safety stops and text-only answers are readable 422s', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.generateContent.mockResolvedValueOnce({ promptFeedback: { blockReason: 'PROHIBITED_CONTENT' } })
    const blocked = await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '1:1', outDir }))
    expect(blocked).toMatchObject({ status: 422, message: 'Gemini declined to make this image (its content rules). Try describing the scene differently.' })
    gemini.generateContent.mockResolvedValueOnce({ candidates: [{ content: { parts: [] }, finishReason: 'IMAGE_SAFETY' }] })
    expect((await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '1:1', outDir }))).status).toBe(422)
    gemini.generateContent.mockResolvedValueOnce({ candidates: [{ content: { parts: [{ text: 'I can’t draw that.' }] }, finishReason: 'STOP' }] })
    const textOnly = await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '1:1', outDir }))
    expect(textOnly).toMatchObject({ status: 422, message: 'Gemini answered without an image. Try describing the scene differently.' })
    gemini.generateContent.mockRejectedValueOnce(geminiError(400, `API key not valid. Please pass a valid API key. (${GEMINI_KEY})`))
    expect(await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '1:1', outDir }))).toMatchObject({ status: 400, message: expect.stringContaining('Gemini API key was rejected') })
  })

  it('account problems that look like rate limits get their real fix', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    openai.generate.mockRejectedValue(openAiError(429, { message: 'Rate limit reached for gpt-image-2.5-flare on tokens per min (TPM): Limit 0, Used 0, Requested 6240.' }))
    expect(await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '16:9', outDir }))).toMatchObject({ status: 403, message: expect.stringContaining('verified organization') })
    expect(openai.generate).toHaveBeenCalledTimes(1)
    const g = await space({ gemini: GEMINI_KEY })
    gemini.generateContent.mockRejectedValue(geminiError(429, 'Quota exceeded for metric: generate_content_free_tier_requests, limit: 0, model: gemini-nano-banana-2.1'))
    expect(await failure(generateImage({ workspaceId: g, prompt: 'x', aspect: '16:9', outDir }))).toMatchObject({ status: 429, message: expect.stringContaining('no billing') })
    gemini.create.mockRejectedValue(geminiError(429, 'Quota exceeded for metric: free_tier_requests, limit: 0'))
    expect(await failure(generateVideo({ workspaceId: g, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))).toMatchObject({ status: 429, message: expect.stringContaining('no billing') })
  })

  it('a key the redaction patterns don’t know is still kept out of messages', async () => {
    const odd = 'AQ.Ab8RN6-oddly-shaped-gemini-key'
    const ws = await space({ gemini: odd })
    gemini.generateContent.mockRejectedValue(geminiError(403, `Permission denied on resource project for key ${odd}`))
    const err = await failure(generateImage({ workspaceId: ws, prompt: 'x', aspect: '16:9', outDir }))
    expect(err.message).not.toContain(odd)
    gemini.create.mockResolvedValue(running())
    gemini.get.mockResolvedValue({ id: 'int-1', status: 'failed', errors: [{ message: `backend error (${odd})` }] })
    const v = await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))
    expect(v).toMatchObject({ status: 502, message: 'Gemini couldn’t make this clip: backend error ([redacted])' })
  })

  it('an aborted signal cancels', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    const ac = new AbortController()
    openai.generate.mockImplementation(async () => {
      ac.abort()
      throw new OpenAI.APIUserAbortError()
    })
    await expect(generateImage({ workspaceId: ws, prompt: 'x', aspect: '16:9', outDir, signal: ac.signal })).rejects.toBeInstanceOf(CancelledError)
  })
})

// ---------------- clips ----------------

describe('generateVideo', () => {
  it('needs a Gemini or fal.ai key (OpenAI’s Sora API is gone)', async () => {
    const ws = await space({ openai: OPENAI_KEY })
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 8, outDir }))
    expect(err.status).toBe(503)
    expect(err.message).toBe('AI video clips need a Gemini or fal.ai API key (OpenAI shut down its Sora video API in September 2026). Add one in Settings → AI.')
    const none = await space()
    expect((await failure(generateVideo({ workspaceId: none, prompt: 'waves', aspect: '16:9', seconds: 8, outDir }))).message).toMatch(/Gemini or fal\.ai API key\. Add one in Settings → AI\./)
  })

  it('starts a background interaction, polls with backoff until it completes, writes the clip and reports progress', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    probeResult = async () => ({ duration: 9.96, width: 720, height: 1280 })
    gemini.create.mockResolvedValue(running('queued'))
    gemini.get.mockResolvedValueOnce(running('queued')).mockResolvedValueOnce(running()).mockResolvedValueOnce(running()).mockResolvedValueOnce(done())
    const progress: Array<[number, string]> = []
    const r = await generateVideo({ workspaceId: ws, prompt: 'waves at sunset', aspect: '9:16', seconds: 30, outDir, onProgress: (f, m) => progress.push([f, m]) })
    expect(r).toMatchObject({ mime: 'video/mp4', provider: 'gemini', model: 'gemini-omni-1.2-flash', seconds: 9.96, width: 720, height: 1280 })
    expect(fs.readFileSync(r.file).equals(MP4)).toBe(true)
    expect(keysSeen).toEqual([GEMINI_KEY])
    // 30 s asked for, 15 s is Omni 1.2's most
    expect(gemini.create.mock.calls[0][0]).toEqual({
      model: 'gemini-omni-1.2-flash',
      input: 'waves at sunset',
      response_format: { type: 'video', aspect_ratio: '9:16', resolution: '720p', duration: '15s' },
      background: true,
    })
    expect(gemini.get).toHaveBeenCalledTimes(4)
    expect(gemini.get.mock.calls.every((c) => c[0] === 'int-1')).toBe(true)
    expect(sleeps).toEqual([5000, 7500, 11250, 16875])
    const fractions = progress.map(([f]) => f)
    expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
    expect(progress[0]).toEqual([0, 'Starting the AI clip'])
    expect(progress[1][1]).toBe('Waiting in Gemini’s queue')
    expect(progress.at(-1)).toEqual([1, 'Clip ready'])
    expect(gemini.cancel).not.toHaveBeenCalled()
    expect(gemini.delete).toHaveBeenCalledWith('int-1', {}, expect.anything())
    // the clip is counted for the Usage page: one clip and the seconds Google returned (not the 15 asked for), under
    // the model that made it, and nothing as tokens
    const counted = await ctx().db.select().from(usageDaily).where(eq(usageDaily.workspaceId, ws))
    expect(counted.map((u) => [u.metric, u.subject, u.amount]).sort()).toEqual([
      ['clip.count', 'gemini|gemini-omni-1.2-flash', 1],
      ['clip.seconds', 'gemini|gemini-omni-1.2-flash', 9.96],
    ])
  })

  it('clamps short clips up to the model minimum; without ffprobe the clamped length is returned', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    probeResult = async () => {
      throw new Error('ffprobe failed')
    }
    gemini.create.mockResolvedValue(done())
    const r = await generateVideo({ workspaceId: ws, prompt: 'a spark', aspect: '1:1', seconds: 1, outDir })
    expect(r.seconds).toBe(3)
    expect(r.width).toBeUndefined()
    // 1:1 isn't offered: 16:9
    expect(gemini.create.mock.calls[0][0].response_format).toEqual({ type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '3s' })
    expect(gemini.get).not.toHaveBeenCalled()
  })

  it('falls back to a synchronous call when background mode is refused, then fetches the bytes', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockRejectedValueOnce(geminiError(400, 'background execution is not supported for model gemini-omni-1.1-flash')).mockResolvedValueOnce({ id: 'int-1', status: 'completed' })
    gemini.get.mockResolvedValue(done())
    const r = await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 6, outDir })
    expect(fs.readFileSync(r.file).equals(MP4)).toBe(true)
    expect(gemini.create.mock.calls.map((c) => c[0].background)).toEqual([true, false])
    expect(gemini.get).toHaveBeenCalledTimes(1)
  })

  it('reference pictures go before the words, as references and not a first frame; a request without them is as it was', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    const foxPic = path.join(outDir, 'ref-fox.png')
    const birdPic = path.join(outDir, 'ref-bird.jpg')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(foxPic, PNG)
    fs.writeFileSync(birdPic, JPEG)
    gemini.create.mockResolvedValue(done())
    const r = await generateVideo({ workspaceId: ws, prompt: 'the fox meets the bird', aspect: '16:9', seconds: 6, outDir, references: [foxPic, birdPic] })
    expect(r.references).toBe(2)
    expect(gemini.create.mock.calls[0][0]).toEqual({
      model: 'gemini-omni-1.2-flash',
      input: [
        { type: 'image', data: PNG.toString('base64'), mime_type: 'image/png' },
        { type: 'image', data: JPEG.toString('base64'), mime_type: 'image/jpeg' },
        { type: 'text', text: 'the fox meets the bird' },
      ],
      response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '6s' },
      generation_config: { video_config: { task: 'reference_to_video' } },
      background: true,
    })
    // none given: the plain request, with nothing new in it
    gemini.create.mockClear()
    const plain = await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 6, outDir, references: [] })
    expect(plain.references).toBeUndefined()
    expect(gemini.create.mock.calls[0][0]).toEqual({ model: 'gemini-omni-1.2-flash', input: 'waves', response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '6s' }, background: true })
    // more than the model takes: the first six
    gemini.create.mockClear()
    await generateVideo({ workspaceId: ws, prompt: 'a crowd', aspect: '16:9', seconds: 6, outDir, references: Array.from({ length: 8 }, () => foxPic) })
    expect((gemini.create.mock.calls[0][0].input as unknown[]).length).toBe(7)
    // a file that isn't a picture is said plainly, before anything is asked of Google
    const notPic = path.join(outDir, 'ref.txt')
    fs.writeFileSync(notPic, 'hello')
    gemini.create.mockClear()
    expect((await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 6, outDir, references: [notPic] }))).message).toBe('A reference picture isn’t a JPEG, PNG or WebP image.')
    expect(gemini.create).not.toHaveBeenCalled()
  })

  it('Google refusing the reference task, or the pictures, never costs the clip: it is made without them', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    const pic = path.join(outDir, 'ref-fox-2.png')
    fs.mkdirSync(outDir, { recursive: true })
    fs.writeFileSync(pic, PNG)
    // the task isn't known: the pictures are sent again without it, and still count
    gemini.create.mockRejectedValueOnce(geminiError(400, 'Invalid value at generation_config.video_config.task: unknown enum value reference_to_video')).mockResolvedValueOnce(done())
    const kept = await generateVideo({ workspaceId: ws, prompt: 'the fox runs', aspect: '16:9', seconds: 6, outDir, references: [pic] })
    expect(kept.references).toBe(1)
    expect(gemini.create.mock.calls.map((c) => [Array.isArray(c[0].input), 'generation_config' in c[0]])).toEqual([
      [true, true],
      [true, false],
    ])
    // the pictures themselves aren't taken: the words alone, as clips were always made
    gemini.create.mockReset()
    gemini.create
      .mockRejectedValueOnce(geminiError(400, 'Invalid value at generation_config.video_config.task'))
      .mockRejectedValueOnce(geminiError(400, 'Image input is not supported for video output with this model'))
      .mockResolvedValueOnce(done())
    const words = await generateVideo({ workspaceId: ws, prompt: 'the fox runs', aspect: '16:9', seconds: 6, outDir, references: [pic] })
    expect(words.references).toBeUndefined()
    expect(fs.readFileSync(words.file).equals(MP4)).toBe(true)
    expect(gemini.create.mock.calls[2][0]).toEqual({ model: 'gemini-omni-1.2-flash', input: 'the fox runs', response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '6s' }, background: true })
    // any other refusal is still a refusal
    gemini.create.mockReset()
    gemini.create.mockRejectedValue(geminiError(400, 'The prompt was blocked by our safety policy'))
    expect((await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 6, outDir, references: [pic] }))).status).toBe(422)
    expect(gemini.create).toHaveBeenCalledTimes(1)
  })

  it('a start frame begins the clip: the only picture, as image_to_video, the words saying so (no reference pictures beside it)', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    fs.mkdirSync(outDir, { recursive: true })
    const frame = path.join(outDir, 'last-frame.jpg')
    const foxPic = path.join(outDir, 'ref-fox-3.png')
    fs.writeFileSync(frame, JPEG)
    fs.writeFileSync(foxPic, PNG)
    gemini.create.mockResolvedValue(done())
    const r = await generateVideo({ workspaceId: ws, prompt: 'the fox runs on', aspect: '16:9', seconds: 6, outDir, startFrame: frame, references: [foxPic] })
    expect(r).toMatchObject({ fromFrame: true })
    expect(r.references).toBeUndefined()
    expect(gemini.create.mock.calls[0][0]).toEqual({
      model: 'gemini-omni-1.2-flash',
      input: [
        { type: 'image', data: JPEG.toString('base64'), mime_type: 'image/jpeg' },
        { type: 'text', text: `${FROM_FRAME}the fox runs on` },
      ],
      response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '6s' },
      generation_config: { video_config: { task: 'image_to_video' } },
      background: true,
    })
    // Google not taking the picture: the clip is made from the words alone (not told about a picture it doesn't have), and says it didn't start there
    gemini.create.mockReset()
    gemini.create
      .mockRejectedValueOnce(geminiError(400, 'Invalid value at generation_config.video_config.task: image_to_video'))
      .mockRejectedValueOnce(geminiError(400, 'Image input is not supported for video output with this model'))
      .mockResolvedValueOnce(done())
    const words = await generateVideo({ workspaceId: ws, prompt: 'the fox runs on', aspect: '16:9', seconds: 6, outDir, startFrame: frame })
    expect(words.fromFrame).toBe(false)
    expect(gemini.create.mock.calls[2][0].input).toBe('the fox runs on')
    // a start frame that isn't a picture is said plainly, before anything is asked of Google
    const notPic = path.join(outDir, 'frame.txt')
    fs.writeFileSync(notPic, 'hello')
    gemini.create.mockClear()
    expect((await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 6, outDir, startFrame: notPic }))).message).toBe('The starting frame isn’t a JPEG, PNG or WebP image.')
    expect(gemini.create).not.toHaveBeenCalled()
  })

  describe('long shots: a clip extended past one generation', () => {
    /** Clip lengths as ffprobe would measure them: the first generation, each extension's answer, and a joined shot. */
    const lengths = (first: number, more: number, joined?: number) => async (file: string) => {
      const name = path.basename(file)
      if (name.startsWith('ai-clip-more')) return { duration: more, width: 1280, height: 720 }
      if (name.startsWith('ai-clip-long')) return joined === undefined ? {} : { duration: joined, width: 1280, height: 720 }
      return { duration: first, width: 1280, height: 720 }
    }
    let n = 0
    const finished = (): GenInteraction => ({ id: `int-${++n}`, status: 'completed', output_video: { data: MP4.toString('base64'), mime_type: 'video/mp4' } })
    beforeEach(() => {
      n = 0
      gemini.create.mockImplementation(async () => finished())
    })

    it('extends 10 s at a time from the interaction before, joins what each turn adds, counts every second and deletes every interaction', async () => {
      const ws = await space({ gemini: GEMINI_KEY })
      // each turn answers with only what it adds (10 s, then the 3 s turn), and the pieces are joined into one 28 s shot
      probeResult = lengths(15, 10, 28)
      const progress: Array<[number, string]> = []
      const r = await generateVideo({ workspaceId: ws, prompt: 'a long walk through the forest', aspect: '16:9', seconds: 27.6, outDir, extend: true, onProgress: (f, m) => progress.push([f, m]) })
      expect(r).toMatchObject({ provider: 'gemini', model: 'gemini-omni-1.2-flash', seconds: 28, extendedFrom: 15, mime: 'video/mp4' })
      expect(r.notExtended).toBeUndefined()
      const sent = gemini.create.mock.calls.map((c) => c[0])
      expect(sent).toHaveLength(3)
      expect(sent[0].response_format.duration).toBe('15s')
      expect(sent[1]).toEqual({
        model: 'gemini-omni-1.2-flash',
        input: `${EXTEND_WORDS}a long walk through the forest`,
        previous_interaction_id: 'int-1',
        response_format: { type: 'video', aspect_ratio: '16:9', resolution: '720p', duration: '10s' },
        generation_config: { video_config: { task: 'extend' } },
        background: true,
      })
      // the last turn adds what is left (2.6 s, so the shortest turn: 3 s), from the turn before it
      expect(sent[2]).toMatchObject({ previous_interaction_id: 'int-2', response_format: { duration: '3s' } })
      expect(joinMock).toHaveBeenCalledTimes(1)
      expect(joinMock.mock.calls[0][0].map((x: string) => path.basename(x).startsWith('ai-clip-more'))).toEqual([false, true, true])
      expect(path.basename(r.file)).toMatch(/^ai-clip-long/)
      // every interaction is deleted once the shot is saved, not before (each turn needed the one before)
      expect(gemini.delete.mock.calls.map((c) => c[0]).sort()).toEqual(['int-1', 'int-2', 'int-3'])
      const fractions = progress.map(([f]) => f)
      expect(fractions).toEqual([...fractions].sort((a, b) => a - b))
      expect(progress.some(([, m]) => m === 'Extending the shot to 25 s')).toBe(true)
      expect(progress.at(-1)).toEqual([1, 'Clip ready'])
      // the Usage page counts the seconds of the whole shot
      const counted = await ctx().db.select().from(usageDaily).where(eq(usageDaily.workspaceId, ws))
      expect(counted.find((u) => u.metric === 'clip.seconds')?.amount).toBe(28)
    })

    it('a turn that answers with the whole shot so far replaces it; nothing is joined', async () => {
      const ws = await space({ gemini: GEMINI_KEY })
      probeResult = lengths(15, 24)
      const r = await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '9:16', seconds: 24, outDir, extend: true })
      expect(r).toMatchObject({ seconds: 24, extendedFrom: 15 })
      expect(path.basename(r.file)).toMatch(/^ai-clip-more/)
      expect(gemini.create).toHaveBeenCalledTimes(2)
      expect(gemini.create.mock.calls[1][0].response_format).toEqual({ type: 'video', aspect_ratio: '9:16', resolution: '720p', duration: '9s' })
      expect(joinMock).not.toHaveBeenCalled()
    })

    it('an extension that fails keeps the clip already made, and says why', async () => {
      const ws = await space({ gemini: GEMINI_KEY })
      probeResult = lengths(15, 10)
      gemini.create.mockImplementationOnce(async () => finished()).mockRejectedValueOnce(geminiError(400, 'previous_interaction_id: video extension is not supported for this interaction'))
      const r = await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 25, outDir, extend: true })
      expect(r).toMatchObject({ seconds: 15, model: 'gemini-omni-1.2-flash' })
      expect(r.extendedFrom).toBeUndefined()
      expect(r.notExtended).toBe('Gemini couldn’t extend it')
      expect(path.basename(r.file)).not.toMatch(/^ai-clip-(more|long)/)
      expect(fs.readFileSync(r.file).equals(MP4)).toBe(true)
      expect(gemini.delete).toHaveBeenCalledWith('int-1', {}, expect.anything())
    })

    it('not asked for, a scene within a clip, or a little past one: one generation, as before', async () => {
      const ws = await space({ gemini: GEMINI_KEY })
      probeResult = lengths(15, 10)
      await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 25, outDir })
      await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 12, outDir, extend: true })
      // 16.5 s: the timeline holds the last frame 1.5 s rather than pay for a 3 s turn
      await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 16.5, outDir, extend: true })
      expect(gemini.create.mock.calls.map((c) => [c[0].response_format.duration, 'previous_interaction_id' in c[0]])).toEqual([
        ['15s', false],
        ['12s', false],
        ['15s', false],
      ])
    })
  })

  it('a fired signal cancels the remote interaction and stops', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    const ac = new AbortController()
    const clips = () => (fs.existsSync(outDir) ? fs.readdirSync(outDir).filter((f) => f.startsWith('ai-clip')).length : 0)
    const before = clips()
    gemini.create.mockResolvedValue(running())
    gemini.get.mockResolvedValueOnce(running()).mockImplementationOnce(async () => {
      ac.abort()
      return running()
    })
    await expect(generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 8, outDir, signal: ac.signal })).rejects.toBeInstanceOf(CancelledError)
    expect(gemini.cancel).toHaveBeenCalledWith('int-1', {}, expect.anything())
    expect(gemini.get).toHaveBeenCalledTimes(2)
    expect(clips()).toBe(before)
  })

  it('gives up after 15 minutes: cancels the remote job and says so plainly', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockResolvedValue(running())
    gemini.get.mockResolvedValue(running())
    const start = clock
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 8, outDir }))
    expect(err).toMatchObject({ status: 504, message: expect.stringContaining('wasn’t ready after 15 minutes') })
    expect(clock - start).toBe(15 * 60_000)
    expect(Math.max(...sleeps)).toBe(20_000)
    expect(gemini.cancel).toHaveBeenCalledWith('int-1', {}, expect.anything())
  })

  it('rides out a few failed status checks', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockResolvedValue(running())
    gemini.get.mockRejectedValueOnce(geminiError(503, 'The service is currently unavailable.')).mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(done())
    const r = await generateVideo({ workspaceId: ws, prompt: 'waves', aspect: '16:9', seconds: 8, outDir })
    expect(r.model).toBe('gemini-omni-1.2-flash')
  })

  it('a safety failure is a readable 422; other failures are plain and redacted', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockResolvedValue(running())
    gemini.get.mockResolvedValueOnce({ id: 'int-1', status: 'failed', errors: [{ code: 'RAI_FILTERED', message: 'The prompt was blocked by safety filters (person generation).' }] })
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))
    expect(err).toMatchObject({ status: 422, message: 'Gemini declined to make this clip (its content rules). Try describing the scene differently.' })
    gemini.get.mockResolvedValueOnce({ id: 'int-1', status: 'failed', errors: [{ message: `internal error for key=${GEMINI_KEY}` }] })
    const other = await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))
    expect(other).toMatchObject({ status: 502, message: 'Gemini couldn’t make this clip: internal error for [redacted]' })
    gemini.create.mockRejectedValueOnce(geminiError(429, 'Resource has been exhausted (e.g. check quota).'))
    expect(await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))).toMatchObject({ status: 429 })
  })

  it('a video model the key can’t use → a plain 503 naming it, and capabilities stops offering clips', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockRejectedValue(geminiError(404, 'models/gemini-omni-1.x-flash is not found for API version v1beta'))
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))
    expect(err).toMatchObject({ status: 503, message: expect.stringContaining('can’t use any of the video models Producer Studio works with (gemini-omni-1.2-flash, gemini-omni-1.1-flash)') })
    expect((await generationCapabilities(ws)).video).toBeUndefined()
    expect((await generationCapabilities(ws)).image?.provider).toBe('gemini')
  })
})

describe('Google’s generic stop on a clip (“There was a problem processing your request”)', () => {
  it('tries the other Omni model, then says what it usually means, and passes the key over for clips a while', async () => {
    const ws = await space({ gemini: GEMINI_KEY })
    gemini.create.mockResolvedValue(running())
    gemini.get.mockResolvedValue({ id: 'int-1', status: 'failed', errors: [{ message: 'There was a problem processing your request. You will only be charged for tokens successfully generated.' }] })
    const err = await failure(generateVideo({ workspaceId: ws, prompt: 'x', aspect: '16:9', seconds: 8, outDir }))
    expect(gemini.create.mock.calls.map((c) => c[0].model)).toEqual(['gemini-omni-1.2-flash', 'gemini-omni-1.1-flash'])
    expect(err).toMatchObject({ status: 503, message: expect.stringContaining('Google won’t run Gemini’s video models for this key') })
    expect(err.message).toMatch(/AI Studio → Logs: a 403 on these requests confirms it/)
    expect(err.message).toMatch(/add a fal\.ai key in Settings → AI/)
    // the next scene doesn't ask Google again: it gets the same reason at once
    gemini.create.mockClear()
    const again = await failure(generateVideo({ workspaceId: ws, prompt: 'y', aspect: '16:9', seconds: 8, outDir }))
    expect(again.message).toBe(err.message)
    expect(gemini.create).not.toHaveBeenCalled()
    expect((await generationCapabilities(ws)).video).toBeUndefined()
  })
})

// ---------------- stock ----------------

const pexelsVideo = (id: number, duration: number, files: Array<[number | null, number | null, string?]>) => ({
  id,
  width: 1920,
  height: 1080,
  url: `https://www.pexels.com/video/clip-${id}/`,
  image: `https://images.pexels.com/videos/${id}/preview.jpeg`,
  duration,
  user: { id: 9, name: `Creator ${id}`, url: `https://www.pexels.com/@creator${id}` },
  video_files: files.map(([w, h, type], i) => ({ id: id * 10 + i, quality: 'hd', file_type: type ?? 'video/mp4', width: w, height: h, fps: 25, link: `https://videos.pexels.com/video-files/${id}/${w}x${h}.mp4` })),
})

describe('stock footage', () => {
  it('needs the server’s Pexels key', async () => {
    const err = await failure(searchStock({ query: 'ocean', aspect: '16:9' }))
    expect(err).toMatchObject({ status: 503, message: expect.stringContaining('free Pexels or Pixabay API key') })
  })

  it('searches by orientation, puts long-enough clips first and picks the rendition nearest 1080p', async () => {
    ctx().config.pexelsApiKey = PEXELS_KEY
    fetchMock.mockImplementation(async () =>
      Response.json({
        videos: [
          pexelsVideo(1, 4, [
            [640, 360],
            [3840, 2160],
            [1920, 1080],
            [null, null, 'application/x-mpegURL'],
          ]),
          pexelsVideo(2, 14, [
            [720, 1280],
            [1440, 2560],
          ]),
          pexelsVideo(3, 20, [[null, null, 'application/x-mpegURL']]),
        ],
      }),
    )
    const clips = await searchStock({ query: ' city at night ', aspect: '9:16', minSeconds: 6 })
    const [url, init] = fetchMock.mock.calls[0]
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe('https://api.pexels.com/v1/videos/search')
    expect(Object.fromEntries(u.searchParams)).toEqual({ query: 'city at night', orientation: 'portrait', per_page: '40' })
    expect(init.headers).toMatchObject({ Authorization: PEXELS_KEY })
    expect(clips.map((c) => c.id)).toEqual(['2', '1'])
    expect(clips[0]).toEqual({
      id: '2',
      kind: 'video',
      source: 'pexels',
      url: 'https://videos.pexels.com/video-files/2/1440x2560.mp4',
      previewImage: 'https://images.pexels.com/videos/2/preview.jpeg',
      width: 1440,
      height: 2560,
      duration: 14,
      author: 'Creator 2',
      authorUrl: 'https://www.pexels.com/@creator2',
      pageUrl: 'https://www.pexels.com/video/clip-2/',
    })
    expect(clips[1]).toMatchObject({ url: 'https://videos.pexels.com/video-files/1/1920x1080.mp4', width: 1920, height: 1080 })

    await searchStock({ query: 'ocean', aspect: '16:9' })
    await searchStock({ query: 'ocean', aspect: '1:1' })
    expect(fetchMock.mock.calls.slice(1).map((c) => new URL(c[0]).searchParams.get('orientation'))).toEqual(['landscape', 'square'])
  })

  it('maps Pexels errors to plain messages', async () => {
    ctx().config.pexelsApiKey = PEXELS_KEY
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 429 }))
    expect(await failure(searchStock({ query: 'ocean', aspect: '16:9' }))).toMatchObject({ status: 429, code: 'quota' })
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }))
    expect(await failure(searchStock({ query: 'ocean', aspect: '16:9' }))).toMatchObject({ status: 503, message: expect.stringContaining('Pexels key was rejected') })
    fetchMock.mockRejectedValueOnce(new TypeError('fetch failed'))
    expect(await failure(searchStock({ query: 'ocean', aspect: '16:9' }))).toMatchObject({ status: 502 })
  })

  it('downloads a clip from Pexels only', async () => {
    probeResult = async () => ({ duration: 14, width: 1440, height: 2560 })
    const clip: StockClip = {
      id: '2',
      url: 'https://videos.pexels.com/video-files/2/1440x2560.mp4',
      previewImage: '',
      width: 1440,
      height: 2560,
      duration: 14,
      author: 'Creator 2',
      authorUrl: 'https://www.pexels.com/@creator2',
      pageUrl: 'https://www.pexels.com/video/clip-2/',
    }
    fetchMock.mockResolvedValue(new Response(MP4, { headers: { 'content-type': 'video/mp4', 'content-length': String(MP4.length) } }))
    const r = await downloadStock(clip, outDir)
    expect(r).toMatchObject({ mime: 'video/mp4', provider: 'pexels', model: 'stock', width: 1440, height: 2560 })
    expect(fs.readFileSync(r.file).equals(MP4)).toBe(true)
    expect(fetchMock.mock.calls[0][0]).toBe(clip.url)

    for (const url of ['https://169.254.169.254/latest/meta-data', 'http://videos.pexels.com/x.mp4', 'https://evil.example/pexels.com.mp4', 'not a url']) {
      const err = await failure(downloadStock({ ...clip, url }, outDir))
      expect(err.status).toBe(400)
    }
    expect(fetchMock).toHaveBeenCalledTimes(1)

    fetchMock.mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } }))
    expect((await failure(downloadStock(clip, outDir))).status).toBe(502)
  })
})

// ---------------- the free libraries (no key) and the other keyed one ----------------

const commonsPage = (title: string, index: number, o: { mime: string; licence: string; width?: number; height?: number; size?: number; duration?: number; restrictions?: string; artist?: string }) => ({
  pageid: index,
  ns: 6,
  title: `File:${title}`,
  index,
  imageinfo: [
    {
      url: `https://upload.wikimedia.org/wikipedia/commons/a/ab/${encodeURIComponent(title)}`,
      thumburl: `https://upload.wikimedia.org/wikipedia/commons/thumb/a/ab/${encodeURIComponent(title)}/1920px-${encodeURIComponent(title)}.jpg`,
      thumbwidth: 1920,
      thumbheight: 1080,
      width: o.width ?? 3840,
      height: o.height ?? 2160,
      size: o.size ?? 5_000_000,
      duration: o.duration,
      mime: o.mime,
      descriptionurl: `https://commons.wikimedia.org/wiki/File:${encodeURIComponent(title)}`,
      extmetadata: {
        LicenseShortName: { value: o.licence },
        Artist: { value: o.artist ?? '<a href="//commons.wikimedia.org/wiki/User:Ana">Ana &amp; Bo</a>' },
        ...(o.restrictions ? { Restrictions: { value: o.restrictions } } : {}),
      },
    },
  ],
})

describe('free stock libraries', () => {
  beforeEach(() => {
    ctx().config.freeMedia = true
  })

  it('reads Commons licences: free ones in, NC / ND and unknown ones out, credit only where it is asked for', () => {
    expect(commonsLicence('CC0')).toBe('')
    expect(commonsLicence('Public domain')).toBe('')
    expect(commonsLicence('CC BY 4.0')).toBe('CC BY 4.0')
    expect(commonsLicence('CC BY-SA 3.0')).toBe('CC BY-SA 3.0')
    expect(commonsLicence('CC BY-NC 2.0')).toBeUndefined()
    expect(commonsLicence('CC BY-ND 4.0')).toBeUndefined()
    expect(commonsLicence('GFDL')).toBeUndefined()
  })

  it('finds clips on Wikimedia Commons with no key: free, big enough, the right shape, credited', async () => {
    fetchMock.mockImplementation(async () =>
      Response.json({
        query: {
          pages: {
            1: commonsPage('Waves.webm', 2, { mime: 'video/webm', licence: 'CC BY-SA 4.0', duration: 12 }),
            2: commonsPage('Short.ogv', 1, { mime: 'application/ogg', licence: 'CC0', duration: 3 }),
            3: commonsPage('NonCommercial.webm', 3, { mime: 'video/webm', licence: 'CC BY-NC 4.0', duration: 20 }),
            4: commonsPage('Logo.webm', 4, { mime: 'video/webm', licence: 'CC0', duration: 20, restrictions: 'trademarked' }),
            5: commonsPage('Tiny.webm', 5, { mime: 'video/webm', licence: 'CC0', duration: 20, width: 320, height: 240 }),
            6: commonsPage('Tall.webm', 6, { mime: 'video/webm', licence: 'CC0', duration: 20, width: 1080, height: 1920 }),
            7: commonsPage('Huge.webm', 7, { mime: 'video/webm', licence: 'CC0', duration: 20, size: 99e9 }),
          },
        },
      }),
    )
    const clips = await searchStock({ query: 'ocean waves', aspect: '16:9', minSeconds: 6 })
    const [url, init] = fetchMock.mock.calls[0]
    const u = new URL(url)
    expect(u.origin + u.pathname).toBe('https://commons.wikimedia.org/w/api.php')
    expect(u.searchParams.get('gsrsearch')).toBe('ocean waves filetype:video')
    expect(init.headers['User-Agent']).toMatch(/ProducerStudio/)
    // long enough first; the rest dropped
    expect(clips.map((c) => c.id)).toEqual(['Waves.webm', 'Short.ogv'])
    expect(clips[0]).toMatchObject({ kind: 'video', source: 'commons', author: 'Ana & Bo', licence: 'CC BY-SA 4.0', pageUrl: 'https://commons.wikimedia.org/wiki/File:Waves.webm' })
    expect(clips[1].licence).toBeUndefined()
  })

  it('finds photos on Openverse first, and moves on to Commons when Openverse is down', async () => {
    fetchMock.mockImplementationOnce(async () =>
      Response.json({
        results: [
          { id: '0aa1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b', creator: 'Kim', creator_url: 'https://www.flickr.com/photos/kim', license: 'by', license_version: '2.0', foreign_landing_url: 'https://www.flickr.com/photos/kim/1', width: 4000, height: 2250, thumbnail: 'https://api.openverse.org/v1/images/x/thumb/' },
          { id: '1bb1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b', creator: 'Lee', license: 'cc0', foreign_landing_url: 'https://www.flickr.com/photos/lee/2', url: 'https://live.staticflickr.com/65535/2_o.jpg', width: 3000, height: 2000 },
          { id: '2cc1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b', creator: 'Max', license: 'by-nc', foreign_landing_url: 'https://www.flickr.com/photos/max/3', width: 3000, height: 2000 },
          { id: '3dd1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b', creator: 'Ned', license: 'cc0', foreign_landing_url: 'https://www.flickr.com/photos/ned/4', width: 300, height: 200 },
        ],
      }),
    )
    const photos = await searchStock({ query: 'wheat field', aspect: '16:9', media: 'photo' })
    const u = new URL(fetchMock.mock.calls[0][0])
    expect(u.origin + u.pathname).toBe('https://api.openverse.org/v1/images/')
    expect(u.searchParams.get('license_type')).toBe('commercial,modification')
    expect(u.searchParams.get('aspect_ratio')).toBe('wide')
    expect(photos.map((p) => p.author)).toEqual(['Kim', 'Lee'])
    // one held somewhere else comes through Openverse's own endpoint
    expect(photos[0]).toMatchObject({ kind: 'photo', source: 'openverse', licence: 'CC BY 2.0', url: 'https://api.openverse.org/v1/images/0aa1b2c3-d4e5-4f60-8a9b-0c1d2e3f4a5b/thumb/?full_size=true&compressed=true' })
    // one on Flickr is fetched from Flickr itself
    expect(photos[1].url).toBe('https://live.staticflickr.com/65535/2_o.jpg')

    fetchMock.mockReset()
    fetchMock.mockResolvedValueOnce(new Response('error code: 504', { status: 504 }))
    fetchMock.mockImplementationOnce(async () => Response.json({ query: { pages: { 1: commonsPage('Field.jpg', 1, { mime: 'image/jpeg', licence: 'CC BY 4.0' }) } } }))
    const fallback = await searchStock({ query: 'wheat field', aspect: '16:9', media: 'photo' })
    expect(new URL(fetchMock.mock.calls[1][0]).searchParams.get('gsrsearch')).toBe('wheat field filetype:bitmap')
    // the 1920 px rendition, not the 4K original
    expect(fallback[0]).toMatchObject({ source: 'commons', kind: 'photo', width: 1920, url: expect.stringContaining('/thumb/'), licence: 'CC BY 4.0' })

    // every library down: the first failure is what's said
    fetchMock.mockReset()
    fetchMock.mockResolvedValue(new Response('', { status: 503 }))
    expect(await failure(searchStock({ query: 'wheat field', aspect: '16:9', media: 'photo' }))).toMatchObject({ status: 502, message: expect.stringContaining('Openverse') })
  })

  it('a keyed library comes first: Pexels photos, then Pixabay clips', async () => {
    ctx().config.pexelsApiKey = PEXELS_KEY
    fetchMock.mockImplementationOnce(async () => Response.json({ photos: [{ id: 7, width: 6000, height: 4000, url: 'https://www.pexels.com/photo/7/', photographer: 'Pat', photographer_url: 'https://www.pexels.com/@pat', src: { original: 'https://images.pexels.com/photos/7/p.jpeg', medium: 'https://images.pexels.com/photos/7/m.jpeg' } }] }))
    const [photo] = await searchStock({ query: 'desk', aspect: '16:9', media: 'photo' })
    expect(new URL(fetchMock.mock.calls[0][0]).pathname).toBe('/v1/search')
    expect(photo).toMatchObject({ source: 'pexels', kind: 'photo', width: 2400, height: 1600, url: 'https://images.pexels.com/photos/7/p.jpeg?auto=compress&cs=tinysrgb&w=2400' })
    expect(photo.licence).toBeUndefined()

    ctx().config.pexelsApiKey = undefined
    ctx().config.pixabayApiKey = 'pixabay-test-key'
    fetchMock.mockReset()
    fetchMock.mockImplementationOnce(async () =>
      Response.json({
        hits: [
          { id: 5, pageURL: 'https://pixabay.com/videos/id-5/', user: 'Sam', user_id: 3, duration: 18, videos: { large: { url: 'https://cdn.pixabay.com/video/5/large.mp4', width: 3840, height: 2160 }, medium: { url: 'https://cdn.pixabay.com/video/5/medium.mp4', width: 1920, height: 1080, thumbnail: 'https://cdn.pixabay.com/video/5/t.jpg' } } },
          { id: 6, pageURL: 'https://pixabay.com/videos/id-6/', user: 'Sam', user_id: 3, duration: 18, videos: { medium: { url: 'https://cdn.pixabay.com/video/6/medium.mp4', width: 1080, height: 1920 } } },
        ],
      }),
    )
    const clips = await searchStock({ query: 'desk', aspect: '16:9' })
    expect(new URL(fetchMock.mock.calls[0][0]).searchParams.get('key')).toBe('pixabay-test-key')
    // landscape only, and the 1080p rendition
    expect(clips).toHaveLength(1)
    expect(clips[0]).toMatchObject({ source: 'pixabay', url: 'https://cdn.pixabay.com/video/5/medium.mp4', authorUrl: 'https://pixabay.com/users/Sam-3/' })
  })

  it('downloads only from the library the file came from, and keeps its format', async () => {
    probeResult = async () => ({ width: 1920, height: 1080 })
    const base: StockClip = { id: 'Waves.webm', kind: 'video', source: 'commons', url: 'https://upload.wikimedia.org/wikipedia/commons/a/ab/Waves.webm', previewImage: '', width: 1920, height: 1080, duration: 12, author: 'Ana', authorUrl: 'https://commons.wikimedia.org/wiki/File:Waves.webm', pageUrl: 'https://commons.wikimedia.org/wiki/File:Waves.webm' }
    fetchMock.mockResolvedValueOnce(new Response(MP4, { headers: { 'content-type': 'video/webm' } }))
    const r = await downloadStock(base, outDir)
    expect(r).toMatchObject({ mime: 'video/webm', provider: 'commons' })
    expect(r.file.endsWith('.webm')).toBe(true)
    // a Commons clip can't be fetched from Pexels' hosts, nor an Openverse photo from the site it points at
    expect((await failure(downloadStock({ ...base, url: 'https://videos.pexels.com/x.mp4' }, outDir))).status).toBe(400)
    expect((await failure(downloadStock({ ...base, kind: 'photo', source: 'openverse', url: 'https://cdn.example-photos.com/1/2.jpg' }, outDir))).status).toBe(400)
    // a photo that turns out to be a page
    fetchMock.mockResolvedValueOnce(new Response('<html>', { headers: { 'content-type': 'text/html' } }))
    expect((await failure(downloadStock({ ...base, kind: 'photo', url: 'https://upload.wikimedia.org/x.jpg' }, outDir))).status).toBe(502)
    // a redirect off the library's hosts
    const moved = new Response(JPEG, { headers: { 'content-type': 'image/jpeg' } })
    Object.defineProperty(moved, 'url', { value: 'https://evil.example/x.jpg' })
    fetchMock.mockResolvedValueOnce(moved)
    expect((await failure(downloadStock({ ...base, kind: 'photo', source: 'openverse', url: 'https://api.openverse.org/v1/images/abc/thumb/' }, outDir))).status).toBe(502)
  })

  it('stays off when FREE_MEDIA is off and there is no key', async () => {
    ctx().config.freeMedia = false
    expect((await failure(searchStock({ query: 'ocean', aspect: '16:9', media: 'photo' }))).status).toBe(503)
    expect(await findIllustration('rocket')).toBeNull()
    expect(fetchMock).not.toHaveBeenCalled()
  })
})

describe('illustrations (Iconify, no key)', () => {
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><circle cx="16" cy="16" r="12" fill="#f43"/><image href="https://evil.example/x.png" width="4" height="4"/></svg>'
  beforeEach(() => {
    ctx().config.freeMedia = true
  })

  it('picks an exact name from the preferred set, and falls back to a word of the phrase', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url)
      if (u.pathname === '/search') {
        const q = u.searchParams.get('query')
        expect(u.searchParams.get('prefixes')).toBe('fluent-emoji,fluent-emoji-flat,noto')
        return Response.json({ icons: q === 'rocket' ? ['noto:rocket', 'fluent-emoji-flat:rocket', 'fluent-emoji:rocket-launch', 'twemoji:rocket'] : [] })
      }
      return new Response(SVG, { headers: { 'content-type': 'image/svg+xml' } })
    })
    // the flat Fluent one is found; its colour twin (same name, not in the search index) is what's drawn
    const found = await findIllustration('shiny rocket')
    expect(found?.icon).toBe('fluent-emoji:rocket')
    const tried = fetchMock.mock.calls.map((c) => new URL(c[0]))
    expect(tried.filter((u) => u.pathname === '/search').map((u) => u.searchParams.get('query'))).toEqual(['shiny rocket', 'rocket'])
    expect(tried.at(-1)!.pathname).toBe('/fluent-emoji/rocket.svg')
  })

  it('knows what the sets call an everyday thing, one of it or several, alone or in a phrase', async () => {
    const asked: string[] = []
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url)
      if (u.pathname !== '/search') return new Response(SVG)
      const q = u.searchParams.get('query')!
      asked.push(q)
      return Response.json({ icons: q === 'globe showing americas' ? ['noto:globe-showing-americas', 'fluent-emoji-flat:globe-showing-americas'] : q === 'battery' ? ['noto:battery'] : [] })
    })
    for (const name of ['Earth', 'the planet earth', 'worlds']) expect((await findIllustration(name))?.icon, name).toBe('fluent-emoji:globe-showing-americas')
    expect(asked).toEqual(['globe showing americas', 'the planet earth', 'globe showing americas', 'globe showing americas'])
    expect((await findIllustration('batteries'))?.icon).toBe('noto:battery')
    // a word found by its letters alone: a screwdriver is no river
    expect(iconWords('river')).toEqual(['water wave'])
    expect(iconWords('rocket')).toEqual(['rocket'])
    expect(iconWords('glass')).toEqual(['glass'])
  })

  it('draws the flat one when the colour one is missing', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url)
      if (u.pathname === '/search') return Response.json({ icons: ['fluent-emoji-flat:rocket'] })
      return u.pathname.startsWith('/fluent-emoji/') ? new Response('404', { status: 404 }) : new Response(SVG)
    })
    expect((await findIllustration('rocket'))?.icon).toBe('fluent-emoji-flat:rocket')
  })

  it('tries a mirror when Iconify is down, and finds nothing for nonsense', async () => {
    fetchMock.mockImplementation(async (url: string) => {
      const u = new URL(url)
      if (u.host === 'api.iconify.design') throw new TypeError('fetch failed')
      return u.pathname === '/search' ? Response.json({ icons: [] }) : new Response(SVG)
    })
    expect(await findIllustration('zzqx')).toBeNull()
    expect(fetchMock.mock.calls.some((c) => new URL(c[0]).host === 'api.simplesvg.com')).toBe(true)
  })

  it('draws an SVG to a 1024 px transparent PNG, without loading anything it points at', async () => {
    const png = await illustrationPng(SVG, outDir)
    expect(png).toMatchObject({ mime: 'image/png', width: 1024, height: 1024 })
    const sharp = (await import('sharp')).default
    const meta = await sharp(png.file).metadata()
    expect(meta).toMatchObject({ format: 'png', width: 1024, height: 1024, hasAlpha: true })
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
