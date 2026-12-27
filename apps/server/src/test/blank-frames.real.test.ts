// REAL_RENDER=1: Chrome's own empty picture comes about once in a dozen exports on a small Linux machine, so here it is
// put in by hand, after a real render, and the export must come out right all the same: whole, and made in parts.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addAsset, addItem, createTextItem, createTrack, createVideoItem, generateCaptions, type Project, type VideoItem } from '@producer/core'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { assetDoc } from '../dto'
import { enqueue } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { frameSpreads, pageStarts } from '../render/blank'
import { exportRender, lintComposition, renderComposition, type RenderSteps } from '../render/export'
import { renderInPasses } from '../render/passes'
import { createAssetFromFile } from '../services/assets'
import { claimJob, type Client, setup, signup } from './helpers'

const REAL = process.env.REAL_RENDER === '1'
let client: Client
let workspaceId = ''
let userId = ''
let dir = ''
let projectId = ''

beforeAll(async () => {
  if (!REAL) return
  const t = await setup()
  const u = await signup(t.app, 'Blank real')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await u.client.json('GET', '/api/auth/me')).body.user.id
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-blank-'))
  const file = path.join(dir, 'source.mp4')
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-t', '10', '-c:v', 'libx264', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', file])
  const c = await createAssetFromFile({ workspaceId, userId, filePath: file, name: 'source.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
  const row = await processAsset(c.id, inlineContext({ id: 'p', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} }))
  const words = Array.from({ length: 20 }, (_, i) => ({ w: ['we', 'built', 'this'][i % 3], start: i * 0.5, end: i * 0.5 + 0.4 }))
  const a = { ...assetDoc(row), transcript: { language: 'en', engine: 'whisper', segments: [{ start: 0, end: 10, text: '', words }] } } as ReturnType<typeof assetDoc>
  const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Blank', width: 1280, height: 720 })
  projectId = r.body.project.id
  let p = generateCaptions(addItem(addAsset(r.body.project as Project, a), createVideoItem(a, 0, { in: 0, duration: 10 })))
  p = addItem(p, createTextItem(1, 'heading', { text: 'Not empty', duration: 1 } as never, { width: 1280, height: 720 }))
  // a picture in picture: 75 frames only the browser can draw, enough for a second page
  const track = createTrack('video')
  p = addItem({ ...p, tracks: [...p.tracks, track] }, { ...createVideoItem(a, 5, { in: 1, duration: 2.5 }), transform: { x: 380, y: -200, scale: 0.3, rotation: 0 } } as VideoItem, track.id)
  expect((await client.json('PUT', `/api/projects/${projectId}`, { project: p, baseVersion: r.body.version })).status).toBe(200)
}, 300_000)

async function exportWith(steps: RenderSteps): Promise<string> {
  const job = await enqueue('export.render', { projectId, resolution: '720p', fps: 30, quality: 'standard', format: 'mp4' }, { workspaceId, userId, projectId })
  const result = await exportRender(inlineContext(await claimJob(job.id)), steps)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, (result as { exportId: string }).exportId)))[0]
  return ctx().storage.localPath!((await ctx().db.select().from(assets).where(eq(assets.id, ex.assetId)))[0].sourceKey)
}

/** The renderer, whose first go at each folder's pages gives back the first picture of each page empty. */
function faulty() {
  const drawn: string[] = []
  const render: typeof renderComposition = async (d, out, o) => {
    await renderComposition(d, out, o)
    const name = path.basename(d)
    drawn.push(name)
    if (name === 'sound' || drawn.filter((x) => x === name).length > 1) return
    if (o.format === 'png-sequence') {
      const files = fs.readdirSync(out).filter((f) => f.endsWith('.png')).sort()
      for (const n of pageStarts(files.length, o.workers)) await ffmpeg(['-f', 'lavfi', '-i', 'color=black@0.0:size=1280x720,format=rgba', '-frames:v', '1', path.join(out, files[n])])
      return
    }
    const seconds = Number(/data-duration="([\d.]+)"/.exec(fs.readFileSync(path.join(d, 'index.html'), 'utf8'))![1])
    const at = pageStarts(Math.round(seconds * o.fps), o.workers)
    const spoiled = `${out}.spoiled.mp4`
    await ffmpeg(['-i', out, '-vf', at.map((n) => `drawbox=t=fill:color=black:enable='eq(n,${n})'`).join(','), '-c:v', 'libx264', '-crf', '12', '-c:a', 'copy', spoiled])
    fs.renameSync(spoiled, out)
  }
  return { drawn, render }
}

/** The frames as small grey pictures. */
async function grey(file: string): Promise<Buffer[]> {
  const raw = `${path.join(dir, path.basename(path.dirname(file)))}-${Math.random().toString(36).slice(2)}.gray`
  await ffmpeg(['-i', file, '-vf', 'scale=320:180:flags=area,format=gray', '-f', 'rawvideo', raw])
  const all = fs.readFileSync(raw)
  return Array.from({ length: all.length / (320 * 180) }, (_, i) => all.subarray(i * 320 * 180, (i + 1) * 320 * 180))
}
const worstOf = (a: Buffer[], b: Buffer[]) => Math.max(...a.map((x, n) => x.reduce((s, v, i) => s + Math.abs(v - b[n][i]), 0) / x.length))

describe.skipIf(!REAL)('an export whose browser gives back empty pictures', () => {
  let right: Buffer[]
  it('made whole: its frame is drawn by itself, and the video again', async () => {
    right = await grey(await exportWith({ lint: lintComposition, render: renderComposition }))
    const f = faulty()
    const file = await exportWith({ lint: lintComposition, render: f.render })
    // the folder of a whole export is named after its job; the frame alone is drawn in `look`
    expect(f.drawn).toHaveLength(3)
    expect(f.drawn[1]).toBe('look')
    expect((await frameSpreads(file, 0, 1, 30))[0]).toBeGreaterThan(40)
    expect(worstOf(right, await grey(file))).toBeLessThan(2.5)
  }, 600_000)

  it('made in parts: its captions and the browser’s frames are drawn again', async () => {
    const f = faulty()
    const file = await exportWith({
      lint: lintComposition,
      render: async () => Promise.reject(new Error('the export was made whole')),
      parts: async (p, w, d, o) => renderInPasses(p, w, d, { ...o, workers: 2, render: f.render }),
    })
    expect(f.drawn.filter((x) => x !== 'sound').sort()).toEqual(['drawn', 'drawn-again', 'full', 'full'])
    expect(worstOf(right, await grey(file))).toBeLessThan(2.5)
  }, 600_000)
})
