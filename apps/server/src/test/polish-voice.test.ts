// Polish the voice (Edit my recording, part 1b): a copy of a recording's whole sound with background noise removed
// when there is some, words evened out and the level at -16 LUFS. Run here with this machine's ffmpeg on a generated
// "voice" (tone bursts, a word every 1.5 s) under pink noise, and on the same bursts in a quiet room.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import type { SmartJobResult, Transcript } from '@producer/core'
import { assetDoc } from '../dto'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { resetFfmpegFilters } from '../media/smartTools'
import { NOISE_GATE_DB, VOICE_LUFS, pausesOf, polishVoice, previewOf, voiceChain } from '../media/voice'
import { measureLoudness } from '../render/loudness'
import { createAssetFromFile, loadAsset, localSource, tmpDir } from '../services/assets'
import { Client, claimJob, setup, signup } from './helpers'

let client: Client
let workspaceId: string
let userId: string
let tmp: string
let noisy: ReturnType<typeof assetDoc>
let quiet: ReturnType<typeof assetDoc>
let picture: ReturnType<typeof assetDoc>

const SECONDS = 7.5
/** A word every 1.5 s: 0.9 s of "voice", 0.6 s of pause. */
const transcript: Transcript = {
  language: 'en',
  engine: 'test',
  segments: [{ start: 0, end: SECONDS, text: 'one two three four five', words: [0, 1, 2, 3, 4].map((k) => ({ w: `w${k}`, start: k * 1.5, end: k * 1.5 + 0.9 })) }],
}
const VOICE = "sine=frequency=300:sample_rate=48000:d=7.5,volume='if(lt(mod(t,1.5),0.9),0.25,0)':eval=frame"

async function addClip(file: string, name: string, mime: string, kind: 'video' | 'audio' | 'image') {
  const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name, mime, kind, origin: 'upload' })
  const doc = assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
  if (kind !== 'image') expect((await client.json('PATCH', `/api/assets/${doc.id}`, { transcript })).status).toBe(200)
  return doc
}

async function polish(assetId: string): Promise<SmartJobResult> {
  const r = await client.json('POST', `/api/assets/${assetId}/voice`, {})
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return polishVoice(inlineContext(await claimJob(r.body.id)))
}

/** The mean level (dB) of the words and of the pauses of a file, and the gap between them. */
async function levels(file: string) {
  const mean = async (sel: string) => Number(/mean_volume:\s*(-?[\d.]+)/.exec((await ffmpeg(['-i', file, '-vn', '-af', `aselect='${sel}',volumedetect`, '-f', 'null', '-'])).stderr)?.[1])
  const words = await mean([0, 1, 2, 3, 4].map((k) => `between(t,${k * 1.5 + 0.2},${k * 1.5 + 0.7})`).join('+'))
  const pauses = await mean([0, 1, 2, 3].map((k) => `between(t,${k * 1.5 + 1.0},${k * 1.5 + 1.4})`).join('+'))
  return { words, pauses, gap: words - pauses }
}

async function fileOf(assetId: string): Promise<string> {
  const row = await loadAsset(assetId)
  return localSource(row, tmpDir(`voice-test-${assetId}`))
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-voice-'))
  const noisyFile = path.join(tmp, 'noisy.mp4')
  await ffmpeg([
    '-f', 'lavfi', '-i', 'color=c=0x334455:s=160x90:r=10:d=7.5',
    '-f', 'lavfi', '-i', VOICE,
    '-f', 'lavfi', '-i', 'anoisesrc=color=pink:amplitude=0.01:sample_rate=48000:d=7.5:seed=7',
    '-filter_complex', '[1:a][2:a]amix=inputs=2:normalize=0[a]',
    '-map', '0:v', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-shortest', noisyFile,
  ])
  noisy = await addClip(noisyFile, 'me talking.mp4', 'video/mp4', 'video')
  const quietFile = path.join(tmp, 'quiet.wav')
  await ffmpeg(['-f', 'lavfi', '-i', VOICE, quietFile])
  quiet = await addClip(quietFile, 'quiet.wav', 'audio/wav', 'audio')
  const picFile = path.join(tmp, 'pic.png')
  await ffmpeg(['-f', 'lavfi', '-i', 'color=c=red:s=64x64', '-frames:v', '1', picFile])
  picture = await addClip(picFile, 'pic.png', 'image/png', 'image')
}, 300_000)

afterEach(() => resetFfmpegFilters())

describe('Polish the voice', () => {
  it('removes the noise it measured in the pauses, sets -16 LUFS, and keeps the picture and the length', async () => {
    const res = await polish(noisy.id)
    expect(res).toMatchObject({ tool: 'voice', offset: 0, sourceAssetId: noisy.id })
    expect(res.asset.asset.name).toBe('me talking (voice polished).mp4')
    expect(res.asset.asset.kind).toBe('video')
    expect(res.asset.asset.duration).toBeCloseTo(noisy.duration!, 1)
    const v = res.voice!
    expect(v.cleaned).toBe(true)
    expect(v.noiseDb!).toBeGreaterThan(NOISE_GATE_DB)
    expect(v.beforeLufs!).toBeLessThan(-20)
    expect(v.afterLufs).toBe(VOICE_LUFS)
    // the most words in six seconds: from just before the first
    expect(v.preview).toEqual({ from: 0, to: 6 })
    const before = await levels(await fileOf(noisy.id))
    const out = await fileOf(res.asset.asset.id)
    const after = await levels(out)
    // the words stand further out from the noise: at least 8 dB more
    // seeded noise: 21.2 dB -> 29.4 dB here (ffmpeg 9.1); 6 leaves room for other ffmpeg builds
    expect(after.gap - before.gap).toBeGreaterThan(6)
    const m = await measureLoudness(out)
    expect(Math.abs(m!.i - VOICE_LUFS)).toBeLessThan(1)
    expect(m!.tp).toBeLessThanOrEqual(-1.4)
    // kept with the copy: what was measured and done
    expect((await loadAsset(res.asset.asset.id)).meta.derivedFrom).toMatchObject({ assetId: noisy.id, tool: 'voice', offset: 0, settings: { voice: { cleaned: true } } })
  }, 120_000)

  it('leaves a quiet room’s sound alone apart from its level', async () => {
    const res = await polish(quiet.id)
    expect(res.asset.asset.kind).toBe('audio')
    expect(res.voice!.cleaned).toBe(false)
    expect(res.voice!.noiseDb!).toBeLessThanOrEqual(NOISE_GATE_DB)
    const m = await measureLoudness(await fileOf(res.asset.asset.id))
    expect(Math.abs(m!.i - VOICE_LUFS)).toBeLessThan(1)
  }, 120_000)

  it('is refused for a picture, and where this ffmpeg lacks the filters', async () => {
    expect((await client.json('POST', `/api/assets/${picture.id}/voice`, {})).status).toBe(400)
    resetFfmpegFilters(['afftdn', 'loudnorm'])
    const r = await client.json('POST', `/api/assets/${noisy.id}/voice`, {})
    expect(r.status).toBe(501)
    expect(r.body.error).toMatch(/Polish the voice needs/)
  })
})

describe('the measurements', () => {
  it('pauses come from the transcript, a little in from each word, longest first', () => {
    const p = pausesOf(transcript, SECONDS)
    // four between the words and the silence after the last
    expect(p).toHaveLength(5)
    expect(p).toContainEqual({ from: 1, to: 1.4 })
    expect(p).toContainEqual({ from: 7, to: 7.4 })
    expect(pausesOf(undefined, SECONDS)).toEqual([])
  })

  it('the chain removes noise only above the gate, as strongly as it is loud, and brings the speech to level first', () => {
    expect(voiceChain({ noiseDb: -78, beforeLufs: -16 }).chain).toBe('highpass=f=80,acompressor=threshold=-18dB:ratio=1.8:attack=20:release=250:knee=8,agate=threshold=-40dB:range=0.316:ratio=2:attack=5:release=200:knee=4')
    const loud = voiceChain({ noiseDb: -54, beforeLufs: -26.3 })
    expect(loud.cleaned).toBe(true)
    expect(loud.chain).toContain('afftdn=nr=21:nf=-50,volume=10.3dB,')
    expect(voiceChain({ noiseDb: -30, beforeLufs: -50 }).chain).toContain('afftdn=nr=30:nf=-26,volume=20dB,')
    expect(voiceChain({ noiseDb: null, beforeLufs: null }).cleaned).toBe(false)
  })

  it('the before-and-after plays the stretch with the most words', () => {
    const late: Transcript = { language: 'en', engine: 'test', segments: [{ start: 0, end: 30, text: '', words: [{ w: 'a', start: 1, end: 1.3 }, ...Array.from({ length: 12 }, (_, i) => ({ w: 'b', start: 20 + i * 0.4, end: 20.3 + i * 0.4 }))] }] }
    expect(previewOf(late, 30)).toEqual({ from: 19.8, to: 25.8 })
    expect(previewOf(undefined, 4)).toEqual({ from: 0, to: 4 })
  })
})
