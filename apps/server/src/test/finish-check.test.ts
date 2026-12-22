// "A finish check" (roadmap step 3, part 3a): the export.check job. An export with a black second, a still stretch
// and a silent second put in on purpose is watched by ffmpeg, and each fault is reported where the timeline shows a
// moving clip with words; the same export of a project whose clip is itself black, still and silent there reports
// nothing (the picture is meant). Only an editor of the export's space can ask.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { beforeAll, describe, expect, it } from 'vitest'
import type { ExportResult, FinishCheckResult, Job, Project, TranscriptWord } from '@producer/core'
import { addAsset, addItem, createVideoItem } from '@producer/core'
import { assetDoc } from '../dto'
import { finishJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { type RenderSteps, exportRender } from '../render/export'
import { CHECK_JOB, exportCheckJob, parseScan, scanFile } from '../render/finishCheck'
import { createAssetFromFile, loadAsset, localSource } from '../services/assets'
import { type Client, claimJob, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let userId = ''
let other: Client
let good = ''
let bad = ''
let held = ''

/** Words every half second over the whole clip. */
const talk = (to: number): TranscriptWord[] => Array.from({ length: Math.floor(to / 0.5) - 1 }, (_, i) => ({ w: `w${i}`, start: i * 0.5, end: i * 0.5 + 0.4 }))

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Checker')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await client.json('GET', '/api/auth/me')).body.user.id
  other = (await signup(t.app, 'Someone else')).client
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-check-'))
  good = path.join(tmp, 'good.mp4')
  bad = path.join(tmp, 'bad.mp4')
  // the clip: a moving test pattern with a tone, 7 s
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=7', '-f', 'lavfi', '-i', 'sine=f=440:d=7', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', good])
  // the "export": the pattern, a black second (2–3), a still picture (3–4.5), the pattern again; the tone silent 4.5–5.5
  await ffmpeg([
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2',
    '-f', 'lavfi', '-i', 'color=c=black:s=320x180:r=30:d=1',
    '-f', 'lavfi', '-i', 'color=c=0x336699:s=320x180:r=30:d=1.5',
    '-f', 'lavfi', '-i', 'testsrc2=s=320x180:r=30:d=2.5',
    '-f', 'lavfi', '-i', 'sine=f=440:d=7',
    '-filter_complex', "[0:v][1:v][2:v][3:v]concat=n=4:v=1:a=0[v];[4:a]volume=enable='between(t,4.5,5.5)':volume=0[a]",
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', bad,
  ])
  // a page that scrolls (0.5–1.6), holds (1.6–2.7) and scrolls on, as a recorded website does
  held = path.join(tmp, 'held.mp4')
  const page = path.join(tmp, 'page.png')
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=s=1280x2160:r=1:d=1', '-vf', 'noise=alls=40:allf=0,gblur=1.5', '-frames:v', '1', page])
  await ffmpeg(['-loop', '1', '-framerate', '30', '-t', '7', '-i', page, '-vf', "crop=1280:720:0:'700*(1-pow(1-clip((t-0.5)/1.1,0,1),2))+160*max(0,t-2.7)',format=yuv420p", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '14', held])
}, 120_000)

/** A project with one clip over the whole timeline (its words in the project, as a voice's estimated timings are). */
async function projectWith(file: string, words?: TranscriptWord[]): Promise<string> {
  const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name: path.basename(file), mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const asset = assetDoc(await processAsset(created.id, inlineContext({ id: 't', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
  const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Checked', width: 1280, height: 720 })
  let p = r.body.project as Project
  p = addAsset(p, words ? { ...asset, transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 7, text: '', words }] } } : asset)
  p = addItem(p, createVideoItem(asset, 0, { duration: 7 }))
  const s = await client.json('PUT', `/api/projects/${p.id}`, { project: p, baseVersion: r.body.version })
  expect(s.status, JSON.stringify(s.body)).toBe(200)
  return p.id
}

/** Export through the API, the render stood in for by the file with the faults in it. */
async function exportOf(projectId: string, file = bad, quality: 'draft' | 'standard' = 'draft'): Promise<ExportResult> {
  const steps: RenderSteps = { lint: async () => ({ errors: [], warnings: 0 }), render: async (_dir, out) => fs.copyFileSync(file, out) }
  const r = await client.json('POST', `/api/projects/${projectId}/export`, { resolution: '720p', fps: 30, quality, format: 'mp4', preset: 'youtube' })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return (await exportRender(inlineContext(await claimJob(r.body.id)), steps)) as ExportResult
}

async function check(exportId: string): Promise<FinishCheckResult> {
  const r = await client.json<Job>('POST', `/api/exports/${exportId}/check`)
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = await claimJob(r.body.id)
  expect(job.kind).toBe(CHECK_JOB)
  const out = await exportCheckJob(inlineContext(job))
  await finishJob(job.id, out, 'test-worker')
  return out
}

describe('what ffmpeg prints', () => {
  it('black, still and silent stretches (one still open at the end runs to it), and the loudest sample', () => {
    const err = [
      '[blackdetect @ 0x1] black_start:2 black_end:3.0333 black_duration:1.0333',
      '[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 3.0333',
      '[freezedetect @ 0x2] lavfi.freezedetect.freeze_duration: 1.5',
      '[freezedetect @ 0x2] lavfi.freezedetect.freeze_end: 4.5333',
      '[freezedetect @ 0x2] lavfi.freezedetect.freeze_start: 6.2',
      '[silencedetect @ 0x3] silence_start: 4.51',
      '[silencedetect @ 0x3] silence_end: 5.49 | silence_duration: 0.98',
      '[Parsed_astats_1 @ 0x4] Overall',
      '[Parsed_astats_1 @ 0x4] Peak level dB: -1.5',
    ].join('\n')
    expect(parseScan(err, 7)).toEqual({
      black: [{ start: 2, end: 3.0333 }],
      freeze: [{ start: 3.0333, end: 4.5333 }, { start: 6.2, end: 7 }],
      silence: [{ start: 4.51, end: 5.49 }],
      peakDb: -1.5,
    })
  })

  it('a real file: the faults put in on purpose are found where they are', async () => {
    const s = await scanFile(bad, { measure: true })
    expect(s.hasAudio).toBe(true)
    expect(s.black).toHaveLength(1)
    expect(s.black[0].start).toBeCloseTo(2, 1)
    expect(s.black[0].end).toBeCloseTo(3, 1)
    expect(s.freeze.some((f) => f.start < 3.2 && f.end > 4.3)).toBe(true)
    expect(s.silence).toHaveLength(1)
    expect(s.silence[0].start).toBeCloseTo(4.5, 1)
    expect(s.lufs).toBeLessThan(0)
    const clean = await scanFile(good, { measure: false })
    expect(clean).toMatchObject({ black: [], freeze: [], silence: [] })
  }, 60_000)
})

describe('checking an export', () => {
  it('each fault is reported where the timeline shows a moving clip with words', async () => {
    const projectId = await projectWith(good, talk(7))
    const ex = await exportOf(projectId)
    const out = await check(ex.exportId)
    expect(out.request).toMatchObject({ format: 'mp4', resolution: '720p', preset: 'youtube' })
    expect(out.findings.map((f) => f.kind)).toEqual(['black', 'freeze', 'silence'])
    expect(out.findings[0].t).toBeCloseTo(2, 1)
    expect(out.findings[2].what).toContain('w9')
    expect(out.findings.every((f) => f.from === 'file' && f.reexport)).toBe(true)
    expect(out.changedSince).toBe(false)
  }, 120_000)

  it('a clip that is itself black, still and silent there: nothing is wrong with the export', async () => {
    const projectId = await projectWith(bad)
    const ex = await exportOf(projectId)
    const out = await check(ex.exportId)
    expect(out.findings).toEqual([])
  }, 120_000)

  it('a clip that holds still on purpose, whose proxy flickers there: nothing is wrong with the export', async () => {
    const projectId = await projectWith(held)
    const ex = await exportOf(projectId, held, 'standard')
    // the export stands still for a second, and the clip's small proxy (a keyframe every half second) doesn't quite
    expect((await scanFile(held, { measure: false })).freeze).toHaveLength(1)
    const doc = (await client.json('GET', `/api/projects/${projectId}`)).body.project as Project
    const clip = await loadAsset(Object.keys(doc.assets)[0]!)
    const proxy = await localSource(clip, os.tmpdir(), clip.proxyKey!)
    expect((await scanFile(proxy, { measure: false })).freeze).toEqual([])
    expect((await check(ex.exportId)).findings).toEqual([])
  }, 120_000)

  it('only an editor of the export’s space can ask; a missing export is not found', async () => {
    const projectId = await projectWith(good)
    const ex = await exportOf(projectId)
    const theirs = await other.json('POST', `/api/exports/${ex.exportId}/check`)
    expect([403, 404]).toContain(theirs.status)
    const none = await client.json('POST', '/api/exports/ex_nope/check')
    expect(none.status).toBe(404)
  }, 120_000)
})
