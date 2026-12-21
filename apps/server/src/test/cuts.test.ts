// "Cuts you can trust" (roadmap step 14) on the server: whisper.cpp asked for word times from its attention, an old
// transcript heard again before it is cut by, the finish check listening to the joins of an export, and agents fixing
// what it heard. The speech model is stood in for; the sound is made here, so where each word is, is known.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { type ExportResult, type FinishCheckResult, type Project, type Transcript, addAsset, addItem, createVideoItem, cutSourceRanges, itemEnd, mainTrack, uid } from '@producer/core'
import { and, eq } from 'drizzle-orm'
import { setAgentWait } from '../agents/common'
import { ensureTranscript } from '../ai/speech'
import { dtwModel, transcribeFile } from '../ai/whisper'
import { ctx } from '../context'
import { assets, exportsTable, jobs, projects } from '../db/schema'
import { assetDoc } from '../dto'
import { finishJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import * as proc from '../media/proc'
import { processAsset } from '../media/process'
import { type RenderSteps, exportRender } from '../render/export'
import { exportCheckJob } from '../render/finishCheck'
import { spliceWav } from '../render/listenJoins'
import { createAssetFromFile, loadAsset } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let workspaceId = ''
let userId = ''
let key = ''
let dir = ''
let talk = ''
const saved: { cli?: string; model?: string; multi?: string } = {}

// ten words, each 0.45 s with 0.15 s between, from 1 s; a pause of a second after the fifth
const NAMES = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot', 'golf', 'hotel', 'india', 'juliet']
const AT = NAMES.map((_, i) => 1 + i * 0.6 + (i > 4 ? 1 : 0))
const SECONDS = 9
type Said = { w: string; from: number; to: number; dtw?: number }
const TRUE: Said[] = NAMES.map((w, i) => ({ w, from: AT[i], to: AT[i] + 0.45 }))

/** Stands in for whisper.cpp: `hear` says what it writes for these arguments. */
function whisper(hear: (args: string[], n: number) => Said[] | Error) {
  const real = proc.runOk
  const calls: string[][] = []
  vi.spyOn(proc, 'runOk').mockImplementation(async (cmd, args, opts, what) => {
    if (cmd !== ctx().config.whisperCli) return real(cmd, args, opts, what)
    calls.push(args)
    const said = hear(args, calls.length)
    if (said instanceof Error) throw said
    const tokens = said.map((s) => ({ text: ` ${s.w}`, offsets: { from: Math.round(s.from * 1000), to: Math.round(s.to * 1000) }, ...(s.dtw !== undefined ? { t_dtw: Math.round(s.dtw * 100) } : {}) }))
    const last = said[said.length - 1]
    fs.writeFileSync(`${args[args.indexOf('-of') + 1]}.json`, JSON.stringify({ result: { language: 'en' }, transcription: said.length ? [{ text: ` ${said.map((s) => s.w).join(' ')}`, offsets: { from: 0, to: Math.round(last.to * 1000) }, tokens }] : [] }))
    return { code: 0, stdout: '', stderr: '' }
  })
  return calls
}
const jc = () => inlineContext({ id: 't', kind: 'ai.transcribe', workspaceId, userId, projectId: null, input: {} })
const wordsOf = (t: Transcript) => t.segments.flatMap((s) => s.words)

beforeAll(async () => {
  const t = await setup()
  app = t.app
  const u = await signup(t.app, 'Cutter')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  key = (await client.json('POST', `/api/agents/spaces/${workspaceId}/keys`, { name: 'Laptop', access: 'edit' })).body.secret
  ctx().config.limits.agentPerMinute = 10_000
  setAgentWait(0)
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-cuts-'))
  saved.cli = ctx().config.whisperCli
  saved.model = ctx().config.whisperModel
  saved.multi = ctx().config.whisperModelMulti
  const model = path.join(dir, 'ggml-small.en.bin')
  fs.writeFileSync(model, 'not a model')
  ctx().config.whisperCli = process.execPath
  ctx().config.whisperModel = model
  ctx().config.whisperModelMulti = undefined
  talk = path.join(dir, 'talk.mp4')
  const on = AT.map((a) => `between(t,${a.toFixed(2)},${(a + 0.45).toFixed(2)})`).join('+')
  await proc.ffmpeg(['-f', 'lavfi', '-i', `testsrc2=s=320x180:r=30:d=${SECONDS}`, '-f', 'lavfi', '-i', `aevalsrc='0.4*(${on})*(sin(2*PI*140*t)+0.5*sin(2*PI*700*t))':s=48000:d=${SECONDS}`, '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', talk])
}, 120_000)
afterEach(() => vi.restoreAllMocks())
afterAll(() => {
  ctx().config.whisperCli = saved.cli
  ctx().config.whisperModel = saved.model
  ctx().config.whisperModelMulti = saved.multi
  fs.rmSync(dir, { recursive: true, force: true })
})

async function recording(transcript?: Transcript) {
  const a = await createAssetFromFile({ workspaceId, userId, filePath: talk, name: 'talk.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const row = await processAsset(a.id, jc())
  if (transcript) await ctx().db.update(assets).set({ meta: { ...row.meta, transcript } }).where(eq(assets.id, row.id))
  return loadAsset(row.id)
}

describe('word times from the speech model', () => {
  it('asks whisper.cpp for them by the name it has for the model', () => {
    expect(dtwModel('/models/ggml-small.en.bin')).toBe('small.en')
    expect(dtwModel('C:\\m\\ggml-small-q5_1.bin'.replace(/\\/g, '/'))).toBe('small')
    expect(dtwModel('/m/ggml-large-v3-turbo-q5_0.bin')).toBe('large.v3.turbo')
    expect(dtwModel('/m/ggml-large-v2.bin')).toBe('large.v2')
    expect(dtwModel('/m/my-own.bin')).toBeUndefined()
  })
  it('puts each word where it is said, though the starts it wrote are late', async () => {
    const calls = whisper(() => TRUE.map((s, i) => ({ ...s, from: (TRUE[i + 1] ?? s).from + 0.2, to: (TRUE[i + 1] ?? s).to + 0.2, dtw: s.to - 0.08 })))
    const work = fs.mkdtempSync(path.join(dir, 'w-'))
    const t = await transcribeFile(talk, { workDir: work, language: 'en' })
    expect(calls[0].slice(-2)).toEqual(['-dtw', 'small.en'])
    for (const [i, w] of wordsOf(t).entries()) {
      expect(Math.abs(w.start - TRUE[i].from), w.w).toBeLessThan(0.1)
      expect(Math.abs(w.end - TRUE[i].to), w.w).toBeLessThan(0.1)
      expect(Object.keys(w)).toEqual(['w', 'start', 'end'])
    }
    expect(t.sounds).toBeDefined()
  })
  it('still transcribes when whisper.cpp can’t give them', async () => {
    const calls = whisper((args) => (args.includes('-dtw') ? new Error('whisper.cpp failed (exit 3)') : TRUE))
    const t = await transcribeFile(talk, { workDir: fs.mkdtempSync(path.join(dir, 'w-')), language: 'en' })
    expect(calls.map((c) => c.includes('-dtw'))).toEqual([true, false])
    expect(wordsOf(t)).toHaveLength(10)
  })
})

describe('a transcript from before', () => {
  const before = (): Transcript => ({ language: 'en', engine: 'whisper.cpp', segments: [{ start: 1, end: 8, text: 'Alpha bravo Charles', speaker: 'Ana', words: TRUE.map((s, i) => ({ w: i === 2 ? 'Charles' : s.w, start: s.from + 0.5, end: s.from + 0.9 })) }] })
  it('is heard again once before it is cut by, its words kept', async () => {
    const row = await recording(before())
    const calls = whisper(() => TRUE.map((s) => ({ ...s, dtw: s.to - 0.08 })))
    expect(wordsOf(await ensureTranscript(row.id, jc()))[0].start).toBe(1.5)
    expect(calls).toHaveLength(0)
    const t = await ensureTranscript(row.id, jc(), { exact: true })
    expect(wordsOf(t)[2].w).toBe('Charles')
    expect(t.segments[0].speaker).toBe('Ana')
    expect(Math.abs(wordsOf(t)[0].start - 1)).toBeLessThan(0.1)
    expect((await loadAsset(row.id)).meta.transcript).toEqual(t)
    await ensureTranscript(row.id, jc(), { exact: true })
    expect(calls).toHaveLength(1)
  })
  it('stays as it was when it can’t be, and one from a file is never touched', async () => {
    const row = await recording(before())
    whisper(() => new Error('no'))
    expect(wordsOf(await ensureTranscript(row.id, jc(), { exact: true }))[0].start).toBe(1.5)
    const theirs = await recording({ ...before(), engine: 'import' })
    const calls = whisper(() => TRUE)
    expect(wordsOf(await ensureTranscript(theirs.id, jc(), { exact: true }))[0].start).toBe(1.5)
    expect(calls).toHaveLength(0)
  })
})

/** A project of the recording with “echo” and “foxtrot” taken out, the cut `into` seconds into “delta”, exported. */
async function cutProject(into: number): Promise<{ projectId: string; exportId: string; project: Project; delta: string }> {
  const row = await recording({ language: 'en', engine: 'whisper.cpp', sounds: [], segments: [{ start: 1, end: 8, text: NAMES.join(' '), words: TRUE.map((s) => ({ w: s.w, start: s.from, end: s.to })) }] })
  const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Cut', width: 1280, height: 720 })
  let p = addAsset(r.body.project as Project, assetDoc(row))
  const item = createVideoItem(p.assets[row.id], 0)
  p = addItem(p, item, mainTrack(p)!.id)
  const from = AT[3] + 0.45 - into + (into ? 0 : 0.05)
  const to = AT[6] - 0.05
  p = cutSourceRanges(p, item.id, [{ start: from, end: to }])
  const s = await client.json('PUT', `/api/projects/${p.id}`, { project: p, baseVersion: r.body.version })
  expect(s.status, JSON.stringify(s.body)).toBe(200)
  const out = path.join(dir, `${uid('x')}.mp4`)
  await proc.ffmpeg(['-i', talk, '-filter_complex', `[0:v]trim=0:${from},setpts=PTS-STARTPTS[v0];[0:v]trim=${to}:${SECONDS},setpts=PTS-STARTPTS[v1];[0:a]atrim=0:${from},asetpts=PTS-STARTPTS[a0];[0:a]atrim=${to}:${SECONDS},asetpts=PTS-STARTPTS[a1];[v0][a0][v1][a1]concat=n=2:v=1:a=1[v][a]`, '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out])
  const steps: RenderSteps = { lint: async () => ({ errors: [], warnings: 0 }), render: async (_dir, file) => fs.copyFileSync(out, file) }
  const e = await client.json('POST', `/api/projects/${p.id}/export`, { resolution: '720p', fps: 30, quality: 'draft', format: 'mp4' })
  const made = (await exportRender(inlineContext(await claimJob(e.body.id)), steps)) as ExportResult
  return { projectId: p.id, exportId: made.exportId, project: p, delta: mainTrack(p)!.items[0].id }
}
const left = NAMES.filter((w) => w !== 'echo' && w !== 'foxtrot')
const heardAs = (swap: Record<string, string> = {}) => () => left.map((w, i) => ({ w: swap[w] ?? w, from: 0.6 + i * 0.5, to: 1 + i * 0.5 }))
async function runCheck(jobId: string): Promise<FinishCheckResult> {
  const job = await claimJob(jobId)
  const out = await exportCheckJob(inlineContext(job))
  await finishJob(job.id, out, 'test-worker')
  return out
}
const check = async (exportId: string) => runCheck((await client.json('POST', `/api/exports/${exportId}/check`)).body.id)
const clipped = (r: FinishCheckResult) => r.findings.filter((f) => f.kind === 'join-clipped')

describe('the finish check listens to the joins', () => {
  it('lists the word that came back wrong at a cut made inside it, with room as its fix', async () => {
    const { exportId, delta } = await cutProject(0.2)
    // what the video was is kept on its export, for Learn from results (step 19): what is left in it, not the recording
    const kept = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId)))[0].facts
    expect(kept).toMatchObject({ shape: 'wide', captions: false, music: false, overlays: 0, opening: left.join(' ') })
    const calls = whisper(heardAs({ delta: 'dell' }))
    const r = await check(exportId)
    expect(clipped(r)).toHaveLength(1)
    expect(clipped(r)[0]).toMatchObject({ join: { itemId: delta, side: 'end', word: 'delta' }, fix: { ops: [{ type: 'room', itemId: delta, edge: 'end' }] } })
    expect(r.joins).toBe(2)
    expect(r.notes).toContain('Listened to 2 joins.')
    // the quick way, and only the seconds around the joins
    expect(calls[0]).toEqual(expect.arrayContaining(['-bs', '1', '-bo', '1']))
  }, 60_000)
  it('lists nothing for a cut in the quiet, though the model writes the word another way', async () => {
    const { exportId } = await cutProject(0)
    whisper(heardAs({ delta: 'dell' }))
    const r = await check(exportId)
    expect(clipped(r)).toEqual([])
    expect(r.notes).toContain('Listened to 2 joins: no word sounds clipped.')
  }, 60_000)
  it('the rest of the check stands when they can’t be listened to', async () => {
    const { exportId } = await cutProject(0.2)
    whisper(() => new Error('whisper.cpp failed'))
    const r = await check(exportId)
    expect(r.notes.join(' ')).toContain('couldn’t be listened to this time')
    expect(r.joins).toBe(0)
    const cli = ctx().config.whisperCli
    ctx().config.whisperCli = undefined
    try {
      expect((await check(exportId)).notes.join(' ')).toContain('this server has no speech model')
    } finally {
      ctx().config.whisperCli = cli
    }
  }, 60_000)

  it('only the stretches asked for are in the file it hears, a second apart', async () => {
    const rate = 16000
    const pcm = Buffer.alloc(10 * rate * 2)
    for (let i = 0; i < 10 * rate; i++) pcm.writeInt16LE(Math.floor(i / rate) * 100 + 1, i * 2)
    const src = path.join(dir, 'src.wav')
    const raw = path.join(dir, 'src.raw')
    fs.writeFileSync(raw, pcm)
    await proc.ffmpeg(['-f', 's16le', '-ar', '16000', '-ac', '1', '-i', raw, '-c:a', 'pcm_s16le', src])
    const out = path.join(dir, 'out.wav')
    expect(spliceWav(src, out, [{ start: 2, end: 3 }, { start: 7, end: 12 }])).toEqual([0, 2])
    const got = fs.readFileSync(out)
    const at = (s: number) => got.readInt16LE(44 + Math.round(s * rate) * 2)
    expect([at(0.5), at(1.5), at(2.5), at(4.5)]).toEqual([201, 0, 701, 901])
    expect(got.readUInt32LE(40)).toBe(got.length - 44)
    expect((got.length - 44) / 2 / rate).toBe(6)
  })
})

describe('agents and the joins', () => {
  let n = 0
  async function tool(name: string, args: Record<string, unknown>) {
    const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })
    const b = (await res.json()) as any // eslint-disable-line @typescript-eslint/no-explicit-any
    const text = b.result.content[0].text as string
    return { isError: !!b.result.isError, text, data: text.startsWith('{') ? JSON.parse(text) : undefined }
  }
  const checks = () => ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'export.check')))

  it('check a finished video, wait for it, and give a clipped word room', async () => {
    const { exportId, projectId, delta } = await cutProject(0.2)
    whisper(heardAs({ delta: 'dell' }))
    expect((await tool('fix_findings', { projectId, exportId, ids: ['x'] })).text).toMatch(/hasn’t been checked yet/)
    const had = (await checks()).length
    const started = await tool('check_video', { exportId })
    expect(started.data).toMatchObject({ kind: 'export.check', status: 'queued' })
    // asked again while it waits: the same one
    expect((await tool('check_video', { exportId })).data.jobId).toBe(started.data.jobId)
    await runCheck(started.data.jobId)
    const r = await tool('check_video', { exportId })
    expect((await checks()).length).toBe(had + 1)
    // the timeline shows this one too (the cut is inside the word), so it is said once
    const said = r.data.found.filter((f: { what: string }) => f.what.includes('delta'))
    expect(said).toHaveLength(1)
    expect(said[0]).toMatchObject({ fix: expect.any(String) })
    // finish_videos (step 33) holds the review link back while a fault has a fix, unless told to leave it
    const [ex] = await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId))
    const at = Date.now()
    await ctx().db.insert(jobs).values({ id: ex.jobId ?? `j_render_${exportId}`, kind: 'export.render', status: 'done', progress: 1, input: { format: 'mp4' }, result: { exportId }, workspaceId, userId: ex.createdBy, projectId, createdAt: at, updatedAt: at } as never).onConflictDoUpdate({ target: jobs.id, set: { createdAt: at } })
    const held = (await tool('finish_videos', { projectIds: [projectId] })).data
    expect(held).toMatchObject({ finished: false, videos: [{ stands: 'to fix', exportId, next: expect.stringMatching(/fix_findings/) }] })
    expect(held.videos[0].found.map((x: { id: string }) => x.id)).toContain(said[0].id)
    expect(held.videos[0].reviewLink).toBeUndefined()
    expect((await tool('finish_videos', { projectIds: [projectId], asTheyAre: true })).data).toMatchObject({ finished: true, videos: [{ stands: 'finished', reviewLink: expect.stringContaining('/r/') }] })
    const f = await tool('fix_findings', { projectId, exportId, ids: [said[0].id, 'nothing'] })
    expect(f.isError, f.text).toBe(false)
    expect(f.data).toMatchObject({ fixed: [said[0].id], notFixed: ['nothing'] })
    const [row] = await ctx().db.select().from(projects).where(eq(projects.id, projectId))
    const first = mainTrack(row.doc as Project)!.items.find((i) => i.id === delta)!
    expect(itemEnd(first)).toBeGreaterThanOrEqual(AT[3] + 0.45)
    const again = await tool('check_video', { exportId })
    expect(again.data.found.filter((x: { what: string }) => x.what.includes('delta'))).toEqual([])
    expect((await tool('fix_findings', { projectId, exportId, ids: [said[0].id] })).text).toMatch(/Nothing was changed/)
  }, 60_000)

  it('about to cut by an old transcript, it is heard again first; until then its words are there as they were', async () => {
    const old = { language: 'en', engine: 'whisper.cpp', segments: [{ start: 1, end: 8, text: NAMES.join(' '), words: TRUE.map((x) => ({ w: x.w, start: x.from + 0.5, end: x.from + 0.9 })) }] }
    const row = await recording(old)
    const jobsNow = () => ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'ai.transcribe')))
    // reading it needs nothing
    const lines = await tool('get_recording_lines', { assetId: row.id })
    expect(lines.isError, lines.text).toBe(false)
    expect(await jobsNow()).toHaveLength(0)
    const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Old', width: 1280, height: 720 })
    let p = addAsset(r.body.project as Project, assetDoc(row))
    const item = createVideoItem(p.assets[row.id], 0)
    p = addItem(p, item, mainTrack(p)!.id)
    await client.json('PUT', `/api/projects/${p.id}`, { project: p, baseVersion: r.body.version })
    const cut = () => tool('remove_silences', { projectId: p.id, itemId: item.id, minGap: 0.6 })
    expect((await cut()).text).toMatch(/listened to again.*get_job/)
    const [j] = await jobsNow(); void (0)
    expect(j.input).toMatchObject({ assetId: row.id, keep: true })
    // a job that keeps the words: what a person corrected isn't written over
    whisper(() => TRUE.map((s) => ({ ...s, w: 'other' })))
    await ctx().db.update(jobs).set({ status: 'cancelled' }).where(eq(jobs.id, j.id))
    expect(wordsOf(await ensureTranscript(row.id, jc(), { exact: true })).map((w) => w.w)).toEqual(NAMES)
    const done = await cut()
    expect(done.isError, done.text).toBe(false)
  }, 60_000)

  it('make_shorts doesn’t pick by line numbers that moved when the recording was heard again', async () => {
    // Whisper ran every word on over the pause, so it read as one line; heard again, it is two
    const text = NAMES.join(' ')
    const row = await recording({ language: 'en', engine: 'whisper.cpp', segments: [{ start: 1, end: 8, text, words: TRUE.map((x, i) => ({ w: x.w, start: x.from, end: TRUE[i + 1]?.from ?? x.to })) }] })
    whisper(() => TRUE.map((s) => ({ ...s, dtw: s.to - 0.08 })))
    setAgentWait(20_000)
    try {
      const going = tool('make_shorts', { assetId: row.id, followSpeaker: false, moments: [{ fromLine: 0, toLine: 0, title: 'One' }] })
      let id = ''
      await vi.waitFor(async () => {
        const [j] = await ctx().db.select().from(jobs).where(and(eq(jobs.kind, 'ai.transcribe'), eq(jobs.status, 'queued')))
        expect(j).toBeDefined()
        id = j.id
      }, 10_000)
      const job = await claimJob(id)
      const transcript = await ensureTranscript(row.id, inlineContext(job), { exact: true })
      await finishJob(job.id, { assetId: row.id, transcript }, 'test-worker')
      expect((await going).text).toMatch(/line numbers have changed/)
    } finally {
      setAgentWait(0)
    }
  }, 60_000)

  it('a check from before joins were listened to is made again, and another project’s export is refused', async () => {
    const { exportId, projectId } = await cutProject(0)
    whisper(heardAs())
    const r = await check(exportId)
    const { joins: _j, ...old } = r
    const [j] = (await checks()).filter((x) => (x.input as { exportId?: string }).exportId === exportId)
    await ctx().db.update(jobs).set({ result: old }).where(eq(jobs.id, j.id))
    expect((await tool('check_video', { exportId })).data).toMatchObject({ status: 'queued' })
    const p2 = (await client.json('POST', '/api/projects', { workspaceId, name: 'Other', width: 1280, height: 720 })).body.project.id
    expect((await tool('fix_findings', { projectId: p2, exportId, ids: ['x'] })).text).toMatch(/isn’t one of project/)
    expect(projectId).not.toBe(p2)
  }, 60_000)
})
