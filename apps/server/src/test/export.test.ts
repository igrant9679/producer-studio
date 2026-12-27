import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { and, eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it, vi } from 'vitest'
import { addAsset, addItem, createAudioItem, createProject, createTextItem, createVideoItem, exportVideoTiming, generateCaptions, mainTrack, type ExportResult, type Project } from '@producer/core'
import { buildProducerTimeline, syntheticTranscript } from '../ai/produce'
import { ctx } from '../context'
import { assets, exportsTable, jobs } from '../db/schema'
import { assetDoc } from '../dto'
import { cancelJob, enqueue, getJob, onCancel } from '../jobs/queue'
import { CancelledError, inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { probe, processAsset } from '../media/process'
import { type RenderSteps, exportRender, lintComposition, parseRenderProgress, partsFailure, prepareRenderDir, renderArgs, renderWorkers, targetSize } from '../render/export'
import { createAssetFromFile } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

// every ffmpeg call still runs; the spy shows how the reversed copies are made
vi.mock('../media/proc', async (importOriginal) => {
  const m = await importOriginal<typeof import('../media/proc')>()
  return { ...m, ffmpeg: vi.fn(m.ffmpeg) }
})

let workspaceId: string
let userId: string
let project: Project
let videoId: string
let freezeItemId: string
let clipFile: string
let client: Client

/** One frame of `file` at `t`, as 64×36 grey bytes. */
async function gray(file: string, t: number, dir: string): Promise<Buffer> {
  const out = path.join(dir, `frame-${Math.random().toString(36).slice(2)}.gray`)
  await ffmpeg(['-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=64:36', '-f', 'rawvideo', '-pix_fmt', 'gray', out])
  return fs.readFileSync(out)
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app)
  client = u.client
  workspaceId = u.workspaceId
  userId = (await u.client.json('GET', '/api/auth/me')).body.user.id
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-exp-'))
  const file = (clipFile = path.join(tmp, 'clip.mp4'))
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=440:sample_rate=48000', '-t', '3', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
  const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name: 'clip.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const row = await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} }))
  videoId = row.id
  const a = assetDoc(row)
  expect(a.proxySrc).toBeDefined()
  expect(a.filmstrip?.frames).toBe(10)
  expect(a.waveform!.length).toBeGreaterThan(100)
  let p = createProject({ name: 'Compile test', width: 1280, height: 720 })
  p = addAsset(p, { ...a, transcript: syntheticTranscript('Testing the export compile path.', 3) })
  p = addItem(p, createVideoItem(a, 0, { duration: 2, transitionOut: { type: 'crossfade', duration: 0.4 } }))
  const freeze = createVideoItem(a, 2, { duration: 1, freezeAt: 1.5, muted: true })
  freezeItemId = freeze.id
  p = addItem(p, freeze)
  p = addItem(p, createAudioItem(a, 0.2, { duration: 2.5 }))
  p = addItem(p, createTextItem(0.1, 'title-serif', { text: 'Compile', duration: 2 }))
  project = generateCaptions(p)
})

describe('export compile', () => {
  it('writes index.html, runtime, gsap, fonts, media and freeze stills into the render dir', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-render-'))
    const prep = await prepareRenderDir(project, workspaceId, dir)
    const must = ['index.html', 'runtime.js', 'gsap.min.js', `assets/${videoId}.mp4`, `stills/${freezeItemId}.png`]
    for (const f of must) expect(fs.existsSync(path.join(dir, f)), f).toBe(true)
    const fonts = fs.readdirSync(path.join(dir, 'fonts'))
    expect(fonts.some((f) => f.startsWith('playfair-display-latin-700-italic'))).toBe(true)
    expect(fonts.some((f) => f.startsWith('inter-latin-'))).toBe(true)
    const html = fs.readFileSync(prep.index, 'utf8')
    expect(html).toContain('data-composition-id="main"')
    expect(html).toContain(`src="assets/${videoId}.mp4"`)
    expect(html).toContain(`stills/${freezeItemId}.png`)
    expect(html).toContain("font-family:'Playfair Display'")
    expect(html).toContain('window.__timelines')
    const runtime = fs.readFileSync(path.join(dir, 'runtime.js'), 'utf8')
    expect(runtime).toContain('ProducerRuntime')
    expect(prep.duration).toBe(3)
    const lint = await lintComposition(dir)
    expect(lint.errors).toEqual([])
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('reverses a clip in short chunks at the output size, padded for its pre-roll (PIP-4, PIP-5)', async () => {
    const a = project.assets[videoId]
    let p = createProject({ name: 'Reverse', width: 1280, height: 720 })
    p = addAsset(p, a)
    p = addItem(p, createVideoItem(a, 0, { duration: 1.5, transitionOut: { type: 'crossfade', duration: 1 } }))
    // source 0..2 backwards; the 1 s of source after it is there to pre-roll into the crossfade
    p = addItem(p, createVideoItem(a, 1.5, { duration: 2, reverse: true }))
    const track = mainTrack(p)!
    const rev = track.items[1]
    const timing = exportVideoTiming(p, p.tracks.indexOf(track), 1)
    expect(timing.reversed).toEqual({ from: 0, to: 2.5 })
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-render-'))
    vi.mocked(ffmpeg).mockClear()
    await prepareRenderDir(p, workspaceId, dir, { output: { w: 320, h: 180 }, fps: 30 })
    const copy = path.join(dir, 'reversed', `${rev.id}.mp4`)
    const info = await probe(copy)
    expect({ w: info.width, h: info.height }).toEqual({ w: 320, h: 180 })
    expect(info.duration).toBeCloseTo(2.5, 1)
    // each reverse holds at most 2 s of decoded frames, never the whole clip
    const reverses = vi.mocked(ffmpeg).mock.calls.map((c) => c[0]).filter((args) => /reverse/.test(args[args.indexOf('-vf') + 1] ?? ''))
    expect(reverses.length).toBeGreaterThan(1)
    for (const args of reverses) expect(Number(args[args.indexOf('-t') + 1])).toBeLessThanOrEqual(2)
    // the copy runs the source backwards from 2.5 s, across the chunk joins
    const src = path.join(dir, 'assets', `${videoId}.mp4`)
    const frame = (file: string, t: number) => gray(file, t, dir)
    const diff = (x: Buffer, y: Buffer) => x.reduce((n, v, i) => n + Math.abs(v - y[i]), 0) / x.length
    for (const k of [3, 30, 59, 61]) {
      const f = (k + 0.5) / 30
      const shown = await frame(copy, f)
      const same = await frame(src, 2.5 - (k + 1) / 30 + 0.5 / 30)
      const other = await frame(src, 2.5 - (k + 6) / 30 + 0.5 / 30)
      expect(diff(shown, same)).toBeLessThan(diff(shown, other))
    }
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('extracts the frame a clip holds before its file starts (PIP-5 / EDT-3)', async () => {
    const a = project.assets[videoId]
    let p = createProject({ name: 'Hold', width: 1280, height: 720 })
    p = addAsset(p, a)
    p = addItem(p, createVideoItem(a, 0, { duration: 2, transitionOut: { type: 'crossfade', duration: 1 } }))
    p = addItem(p, createVideoItem(a, 2, { duration: 2 })) // from the source's first frame: nothing to pre-roll
    const b = mainTrack(p)!.items[1]
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-render-'))
    const prep = await prepareRenderDir(p, workspaceId, dir)
    expect(fs.existsSync(path.join(dir, 'stills', `${b.id}-hold.png`))).toBe(true)
    const html = fs.readFileSync(prep.index, 'utf8')
    expect(html).toContain(`<img data-ps-hold="2" src="stills/${b.id}-hold.png"`)
    const lint = await lintComposition(dir)
    expect(lint.errors).toEqual([])
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('refuses media from another workspace', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-render-'))
    await expect(prepareRenderDir(project, 'ws_other', dir)).rejects.toThrow(/not in this workspace/)
  })

  it('gives each export its share of the machine instead of all of it (PIP-19)', () => {
    // 8 GB, 8 cores, two job slots: HyperFrames alone starts 2 Chrome workers per export, 4 for two at once
    expect(renderWorkers({ memoryMb: 8192, cpus: 8, concurrency: 2, frames: 900 })).toBe(1)
    expect(renderWorkers({ memoryMb: 32768, cpus: 16, concurrency: 2, frames: 900 })).toBe(5)
    expect(renderWorkers({ memoryMb: 32768, cpus: 4, concurrency: 1, frames: 900 })).toBe(2)
    expect(renderWorkers({ memoryMb: 32768, cpus: 16, concurrency: 1, frames: 45 })).toBe(1)
    const args = renderArgs('dir', 'out.mp4', { fps: 30, quality: 'standard', format: 'mp4', workers: 3 })
    expect(args.slice(args.indexOf('--workers'), args.indexOf('--workers') + 2)).toEqual(['--workers', '3'])
  })

  it('targetSize and progress parsing', () => {
    expect(targetSize(1920, 1080, '720p')).toEqual({ w: 1280, h: 720 })
    expect(targetSize(1080, 1920, '1080p')).toEqual({ w: 1080, h: 1920 })
    expect(targetSize(1920, 1080, '4k')).toEqual({ w: 3840, h: 2160 })
    expect(parseRenderProgress('  ████░░░  64%  Streaming frame 180/281')).toBeCloseTo(0.64)
    expect(parseRenderProgress('{"totalFrames":200,"framesCompleted":50}')).toBeCloseTo(0.25)
    expect(parseRenderProgress('nothing here')).toBeUndefined()
  })

  it('buildProducerTimeline follows the house timing rules', () => {
    const a = project.assets[videoId]
    const voice = { id: 'as_vo', kind: 'audio' as const, name: 'vo', src: '', duration: 2, transcript: syntheticTranscript('This is scene one.', 2) }
    const p = buildProducerTimeline({
      project: createProject({ id: 'p_x', name: 'Prod' }),
      brief: { title: 'Prod test', audience: 'Team', goal: 'Show it', tone: 'warm', template: 'studio-dark', voice: 'af_heart', aspect: '16:9' },
      scenes: [
        { id: 's01', title: 'Hook', headline: 'One place', narration: 'This is scene one.', footage: [{ assetId: videoId, start: 0, end: 3 }] },
        { id: 's02', title: 'Close', headline: 'Thanks', narration: 'This is scene one.', footage: [] },
      ],
      footage: new Map([[videoId, a]]),
      voices: new Map([
        ['s01', { asset: voice, duration: 2 }],
        ['s02', { asset: { ...voice, id: 'as_vo2' }, duration: 2 }],
      ]),
    })
    const main = p.tracks.find((t) => t.main)!
    // title card 3 s, scene 1 = 2 + 0.5 + 1.4 = 3.9, scene 2 (close) = 2 + 0.5 + 1.8 = 4.3, close card 3.5
    expect(p.width).toBe(1920)
    expect(main.items[0]).toMatchObject({ type: 'shape', start: 0, duration: 3 })
    const s1 = main.items.filter((i) => i.name?.startsWith('s01'))
    expect(s1.reduce((n, i) => n + i.duration, 0)).toBeCloseTo(3.9, 3)
    // 3 s of footage for a 3.9 s scene → slowed to fill (≥ 60 % coverage), no hold needed
    expect((s1[0] as { speed: number }).speed).toBeCloseTo(3 / 3.9, 2)
    const voiceTrack = p.tracks.find((t) => t.kind === 'audio')!
    expect(voiceTrack.items[0].start).toBeCloseTo(3.5, 3)
    expect(voiceTrack.items[1].start).toBeCloseTo(3 + 3.9 + 0.5, 3)
    expect(p.tracks.some((t) => t.kind === 'caption' && t.items.length > 0)).toBe(true)
    expect(p.background).toBe('#0b1830')
  })
})

describe('saving an export (PIP-28, PIP-2)', () => {
  let projectId: string
  beforeAll(async () => {
    const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Save test', width: 1280, height: 720 })
    projectId = r.body.project.id
    let p = r.body.project as Project
    p = addAsset(p, project.assets[videoId])
    p = addItem(p, createVideoItem(project.assets[videoId], 0, { duration: 2 }))
    expect((await client.json('PUT', `/api/projects/${projectId}`, { project: p, baseVersion: r.body.version })).status).toBe(200)
  })

  /** A claimed export job, cancelled the way the worker cancels its running jobs; `saving` runs as it starts saving. */
  async function start(saving?: (id: string) => void) {
    const job = await enqueue('export.render', { projectId, resolution: '720p', fps: 30, quality: 'draft', format: 'mp4' }, { workspaceId, userId, projectId })
    // by id: on a shared Postgres another file's job may be queued too
    const claimed = await claimJob(job.id)
    const ac = new AbortController()
    const off = onCancel((id) => id === job.id && ac.abort())
    const jc = { ...inlineContext(claimed, ac.signal), progress: (_p: number, m?: string) => void (m === 'Saving export' && saving?.(job.id)) }
    return { id: job.id, jc, off }
  }
  /** A copy of the clip stands in for Chrome's render; `after` runs once it is "done". */
  const steps = (after?: () => Promise<unknown>): RenderSteps => ({
    lint: async () => ({ errors: [], warnings: 0 }),
    render: async (_dir, out) => {
      fs.copyFileSync(clipFile, out)
      await after?.()
    },
  })
  const renders = async () => (await ctx().db.select().from(assets).where(and(eq(assets.workspaceId, workspaceId), eq(assets.origin, 'render')))).length
  const exportsOf = (jobId: string) => ctx().db.select().from(exportsTable).where(eq(exportsTable.jobId, jobId))

  it('records the job on the exported video and finishes the job with the export', async () => {
    const { id, jc, off } = await start()
    const r = await exportRender(jc, steps())
    off()
    const [video] = await ctx().db.select().from(assets).where(eq(assets.id, (await exportsOf(id))[0].assetId))
    expect(video.meta).toMatchObject({ jobId: id })
    expect(await getJob(id)).toMatchObject({ status: 'done', result: r })
  })

  it('says why making it in parts failed, without quoting a command or a file', () => {
    const why = (m: string) => partsFailure(new Error(m))
    // as they came on the live site, 21 to 27 Dec 2026
    expect(why('240 pictures drawn of 239')).toBe('240 pictures drawn of 239')
    expect(why('piece 3 (video) has 58 frames of 60')).toBe('piece 3 (video) has 58 frames of 60')
    expect(why('ffmpeg failed (exit 1/1): [mjpeg @ 0x56351e316900] ff_frame_thread_encoder_init failed Error initializing output stream 0:0')).toBe('the server was short of threads')
    expect(why('ffmpeg failed (exit 1): [auto_scale_0 @ 0x558f84bd9f40] Failed to configure output pad | Failed to inject frame into filter network: Resource temporarily unavailable')).toBe('the server was short of threads')
    expect(why('ffmpeg stood still at frame 12 of a piece, 2 times')).toBe('something stood still twice while it drew')
    expect(why('ffmpeg failed (exit 1): /data/renders/j_1/Client name.mp4: Invalid data found')).toBe('ffmpeg failed')
    expect(why('ENOENT: no such file, open /data/renders/j_1/x')).toBe('the server’s log says why')
  })

  it('an export made in parts is saved as it is; one whose parts fail is made whole (step 21)', async () => {
    // the parts' video is the clip itself
    let rendered = 0
    const inParts: RenderSteps = {
      ...steps(async () => void rendered++),
      parts: async (_p, _w, dir, o) => {
        fs.mkdirSync(dir, { recursive: true })
        o.stuck?.()
        const file = path.join(dir, 'render.mp4')
        fs.copyFileSync(clipFile, file)
        return { file, duration: 2, frames: 60, browserFrames: 0, pictures: 0, pieces: 1, kept: 0, seconds: {} }
      },
    }
    const a = await start()
    const made = (await exportRender(a.jc, inParts)) as ExportResult
    a.off()
    expect(rendered).toBe(0)
    expect(made.duration).toBeGreaterThan(1.5)
    // and it says how it was made (step 41b), what stood still included
    expect(made.made).toEqual({ how: 'parts', pieces: 1, kept: 0, frozen: 1 })
    expect(await exportsOf(a.id)).toHaveLength(1)
    // a part that fails: the browser makes it all, as it always did
    const b = await start()
    const whole = (await exportRender(b.jc, { ...inParts, parts: async () => Promise.reject(new Error('ffmpeg went wrong')) })) as ExportResult
    expect(whole.made).toEqual({ how: 'whole', fellBack: true, why: 'ffmpeg failed' })
    b.off()
    expect(rendered).toBe(1)
    expect(await exportsOf(b.id)).toHaveLength(1)
    // a cancel while the parts are made is a cancel, not a reason to start again the slow way
    const c = await start()
    await expect(
      exportRender(c.jc, {
        ...inParts,
        parts: async () => {
          await cancelJob(c.id)
          await vi.waitFor(() => expect(c.jc.signal.aborted).toBe(true))
          throw new CancelledError()
        },
      }),
    ).rejects.toThrow(/Cancelled/)
    c.off()
    expect(rendered).toBe(1)
  })

  it('a cancel after the render finishes leaves no export and no video', async () => {
    const before = await renders()
    const { id, jc, off } = await start((jobId) => void cancelJob(jobId))
    await expect(exportRender(jc, steps())).rejects.toThrow(/Cancelled/)
    off()
    expect(await exportsOf(id)).toEqual([])
    expect(await renders()).toBe(before)
    expect((await getJob(id))!.status).toBe('cancelled')
  })

  it('a cancel this process has not heard about yet still leaves no export', async () => {
    const before = await renders()
    const { id, jc, off } = await start()
    // another server process cancelled it: the row says so, the local signal doesn't (yet)
    const cancelElsewhere = () => ctx().db.update(jobs).set({ status: 'cancelled', cancelRequested: true }).where(eq(jobs.id, id))
    await expect(exportRender(jc, steps(cancelElsewhere))).rejects.toThrow(/Cancelled/)
    off()
    expect(await exportsOf(id)).toEqual([])
    expect(await renders()).toBe(before)
  })

  it('a worker whose export another worker took over saves nothing and leaves the job to it', async () => {
    const before = await renders()
    const { id, jc, off } = await start()
    // stale recovery requeued it and a second worker claimed it while this one was still rendering
    const takenOver = () => ctx().db.update(jobs).set({ lockedBy: 'other-worker' }).where(eq(jobs.id, id))
    await expect(exportRender(jc, steps(takenOver))).rejects.toThrow(/Cancelled/)
    off()
    expect(await exportsOf(id)).toEqual([])
    expect(await renders()).toBe(before)
    expect(await getJob(id)).toMatchObject({ status: 'running', lockedBy: 'other-worker' })
  })
})
