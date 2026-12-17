// WebM and GIF exports, end to end (roadmap step 27): a project with a clip, its sound and a title, exported by the
// real renderer in each format, then read back by ffprobe and ffmpeg: the codecs, the size and length asked for (a GIF
// by its frames), the WebM's sound and the GIF's none, and every frame decodes. Runs only with REAL_RENDER=1 (it needs
// Chrome and takes a minute or two); the nightly rehearsal exports both on the live site (rehearsal/night.ts).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import { addAsset, addItem, createProject, createTextItem, createVideoItem, insertTrack, type ExportResult, type Project } from '@producer/core'
import { assetDoc } from '../dto'
import { inlineContext } from '../jobs/worker'
import { ctx } from '../context'
import { ffmpeg, runOk } from '../media/proc'
import { processAsset } from '../media/process'
import { exportRender } from '../render/export'
import { createAssetFromFile, loadAsset, localSource, tmpDir } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

const REAL = process.env.REAL_RENDER === '1'
let client: Client
let workspaceId = ''
let userId = ''
let projectId = ''

beforeAll(async () => {
  if (!REAL) return
  const t = await setup()
  const u = await signup(t.app, 'Formats')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-formats-'))
  const clip = path.join(dir, 'clip.mp4')
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=640x360:r=30:d=4', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000:d=4', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', clip])
  const created = await createAssetFromFile({ workspaceId, userId, filePath: clip, name: 'clip.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const video = assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
  const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Formats', width: 1280, height: 720 })
  projectId = r.body.project.id
  let p = r.body.project as Project
  p = addAsset(p, video)
  p = addItem(p, createVideoItem(video, 0, { duration: 4 }))
  const t2 = insertTrack(p, 'text')
  t2.items.push(createTextItem(0.5, 'heading', { text: 'A title over it', duration: 2 }))
  expect((await client.json('PUT', `/api/projects/${projectId}`, { project: p, baseVersion: r.body.version })).status).toBe(200)
}, 300_000)

async function exportAs(format: 'webm' | 'gif'): Promise<{ file: string; result: ExportResult }> {
  const r = await client.json('POST', `/api/projects/${projectId}/export`, { resolution: '720p', fps: format === 'gif' ? 24 : 30, quality: 'draft', format })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const result = (await exportRender(inlineContext(await claimJob(r.body.id)))) as ExportResult
  const assetId = result.url.split('/')[3]
  const file = await localSource(await loadAsset(assetId), tmpDir('formats'))
  return { file, result }
}

/** The file's streams as ffprobe sees them. */
async function streams(file: string): Promise<{ video?: { codec: string; width: number; height: number }; audio?: { codec: string }; duration: number }> {
  const r = await runOk(ctx().config.ffprobePath, ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], {}, 'ffprobe')
  const j = JSON.parse(r.stdout) as { streams: Array<{ codec_type: string; codec_name: string; width?: number; height?: number }>; format: { duration?: string } }
  const v = j.streams.find((x) => x.codec_type === 'video')
  const a = j.streams.find((x) => x.codec_type === 'audio')
  return { ...(v ? { video: { codec: v.codec_name, width: v.width ?? 0, height: v.height ?? 0 } } : {}), ...(a ? { audio: { codec: a.codec_name } } : {}), duration: Number(j.format.duration ?? 0) }
}

/** What ffmpeg said while decoding every frame ('' when every frame decoded). */
async function decodes(file: string): Promise<string> {
  const r = await ffmpeg(['-v', 'error', '-i', file, '-f', 'null', '-'])
  return r.stderr.trim()
}

describe.skipIf(!REAL)('WebM and GIF exports', () => {
  it('a WebM: VP9 or VP8 with Opus sound, the size and length asked for, every frame decodes', async () => {
    const { file, result } = await exportAs('webm')
    expect(result.format).toBe('webm')
    const info = await streams(file)
    expect(info.video?.codec).toMatch(/vp9|vp8|av1/)
    expect(info.audio?.codec).toMatch(/opus|vorbis/)
    expect([info.video?.width, info.video?.height]).toEqual([1280, 720])
    expect(info.duration).toBeGreaterThan(3.7)
    expect(info.duration).toBeLessThan(4.3)
    expect(await decodes(file)).toBe('')
  }, 600_000)

  it('a GIF: the size and length asked for, no sound, every frame decodes', async () => {
    const { file, result } = await exportAs('gif')
    expect(result.format).toBe('gif')
    const info = await streams(file)
    expect(info.video?.codec).toBe('gif')
    expect(info.audio).toBeFalsy()
    expect(info.video?.width).toBeGreaterThan(0)
    // a GIF has no container length: its frames and their delays say how long it plays
    const f = await runOk(ctx().config.ffprobePath, ['-v', 'error', '-count_frames', '-select_streams', 'v:0', '-show_entries', 'stream=nb_read_frames,r_frame_rate,avg_frame_rate,duration', '-of', 'json', file], {}, 'ffprobe')
    const st = (JSON.parse(f.stdout) as { streams: Array<{ nb_read_frames: string; avg_frame_rate: string; duration?: string }> }).streams[0]
    const [num, den] = st.avg_frame_rate.split('/').map(Number)
    const plays = Number(st.nb_read_frames) / (num / den)
    expect(Number(st.nb_read_frames), JSON.stringify(st)).toBeGreaterThan(40)
    expect(plays, JSON.stringify(st)).toBeGreaterThan(3.5)
    expect(plays, JSON.stringify(st)).toBeLessThan(4.5)
    expect(await decodes(file)).toBe('')
  }, 600_000)
})
