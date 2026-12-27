// Faster exports (roadmap step 21): an export made in parts looks and sounds like the same export made whole. Runs
// only with REAL_RENDER=1 (it renders with HyperFrames and Chrome, a few minutes), here and in the Debian image
// production runs (.github/workflows/exports-in-parts.yml), whose ffmpeg is older than a developer's.
//
// One video with everything a piece can be: footage with nothing over it, captions and a title over it, a punch-in
// (the picture moving between pixels), a colour grade, and what only the browser draws (a crossfade, a picture in
// picture) between them. Every frame of the two exports is compared, and the sound.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addAsset, addItem, applyPunchIns, createTextItem, createTrack, createVideoItem, cutSourceRanges, exportPasses, generateCaptions, type Project, type VideoItem } from '@producer/core'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { assetDoc } from '../dto'
import { enqueue } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { exportRender, lintComposition, renderComposition, type RenderSteps } from '../render/export'
import { type PassResult, renderInPasses } from '../render/passes'
import { createAssetFromFile } from '../services/assets'
import { claimJob, type Client, setup, signup } from './helpers'

const REAL = process.env.REAL_RENDER === '1'
const W = 320
const H = 180
let client: Client
let workspaceId = ''
let userId = ''
let dir = ''

beforeAll(async () => {
  if (!REAL) return
  const t = await setup()
  const u = await signup(t.app, 'Parts')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await u.client.json('GET', '/api/auth/me')).body.user.id
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-parts-'))
}, 300_000)

async function exportWith(projectId: string, steps?: RenderSteps): Promise<string> {
  const job = await enqueue('export.render', { projectId, resolution: '720p', fps: 30, quality: 'standard', format: 'mp4' }, { workspaceId, userId, projectId })
  const result = await exportRender(inlineContext(await claimJob(job.id)), steps)
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, (result as { exportId: string }).exportId)))[0]
  const out = (await ctx().db.select().from(assets).where(eq(assets.id, ex.assetId)))[0]
  return ctx().storage.localPath!(out.sourceKey)
}

/** Every frame, small, as Y, U and V for each pixel. */
async function frames(file: string): Promise<Buffer[]> {
  const raw = path.join(dir, `${path.basename(file)}.${Math.random().toString(36).slice(2)}.yuv`)
  await ffmpeg(['-i', file, '-vf', `scale=${W}:${H}:flags=area,format=yuv444p`, '-f', 'rawvideo', raw])
  const all = fs.readFileSync(raw)
  const n = W * H * 3
  return Array.from({ length: Math.floor(all.length / n) }, (_, i) => all.subarray(i * n, (i + 1) * n))
}

/** The sound, as 16-bit samples at 8 kHz, one channel. */
async function sound(file: string): Promise<Int16Array> {
  const raw = path.join(dir, `${path.basename(file)}.${Math.random().toString(36).slice(2)}.pcm`)
  await ffmpeg(['-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', raw])
  const b = fs.readFileSync(raw)
  return new Int16Array(b.buffer, b.byteOffset, Math.floor(b.length / 2))
}

describe.skipIf(!REAL)('an export made in parts', () => {
  it('looks and sounds like the same export made whole, joins included', async () => {
    // a moving test pattern with a tone, and words said every half second
    const file = path.join(dir, 'source.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '14', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
    const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name: 'source.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
    const row = await processAsset(created.id, inlineContext({ id: 'p', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} }))
    const words = Array.from({ length: 28 }, (_, i) => ({ w: ['we', 'built', 'this', 'for', 'people', 'who', 'talk.'][i % 7], start: i * 0.5, end: i * 0.5 + 0.4 }))
    const a = { ...assetDoc(row), transcript: { language: 'en', engine: 'whisper', segments: [{ start: 0, end: 14, text: '', words }] } } as ReturnType<typeof assetDoc>
    const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Parts', width: 1280, height: 720 })
    let p = addAsset(r.body.project as Project, a)
    const first = createVideoItem(a, 0, { in: 0, duration: 10 })
    p = addItem(p, first)
    // a cut, captions, gentle punch-ins and a title
    p = cutSourceRanges(p, first.id, [{ start: 4, end: 4.4 }])
    p = generateCaptions(p)
    p = applyPunchIns(p, a.id, { style: 'slow' })
    p = addItem(p, createTextItem(0.5, 'heading', { text: 'In parts', duration: 2 } as never, { width: 1280, height: 720 }))
    // a crossfade into a second clip, a colour grade on it, and a picture in picture
    const main = p.tracks.find((t) => t.items.some((i) => i.type === 'video'))!
    const last = main.items.filter((i) => i.type === 'video').at(-1) as VideoItem
    p = addItem(p, { ...createVideoItem(a, last.start + last.duration, { in: 11, duration: 3 }), grade: { curves: { master: [[0, 0.05], [1, 0.95]] } } } as VideoItem, main.id)
    ;(p.tracks.find((t) => t.id === main.id)!.items.filter((i) => i.type === 'video').at(-2) as VideoItem).transitionOut = { type: 'crossfade', duration: 0.5 }
    const track = createTrack('video')
    p = addItem({ ...p, tracks: [...p.tracks, track] }, { ...createVideoItem(a, 6.5, { in: 1, duration: 1.5 }), transform: { x: 380, y: -200, scale: 0.3, rotation: 0 } } as VideoItem, track.id)
    expect((await client.json('PUT', `/api/projects/${r.body.project.id}`, { project: p, baseVersion: r.body.version })).status).toBe(200)

    const whole = await exportWith(r.body.project.id, { lint: lintComposition, render: renderComposition })
    let made: PassResult | null = null
    const parts = await exportWith(r.body.project.id, {
      lint: lintComposition,
      // made in parts or not at all: a fall back to the whole export would compare it with itself
      render: async () => Promise.reject(new Error('the export was made whole')),
      parts: async (...x) => (made = await renderInPasses(...x)),
    })
    expect(made).not.toBeNull()
    const m = made as unknown as PassResult
    console.log(JSON.stringify({ test: 'parts', browserFrames: m.browserFrames, pictures: m.pictures, pieces: m.pieces, frames: m.frames, seconds: m.seconds }))
    // the browser drew the crossfade and the picture in picture, and nothing else
    expect(m.browserFrames).toBeGreaterThanOrEqual(45)
    expect(m.browserFrames).toBeLessThan(m.frames / 3)
    expect(m.pieces).toBeGreaterThan(3)

    const [A, B] = await Promise.all([frames(whole), frames(parts)])
    expect(B.length).toBe(A.length)
    const rows = A.map((x, n) => {
      const y = B[n]
      const plane = (k: number) => {
        let shift = 0
        let off = 0
        for (let i = k * W * H; i < (k + 1) * W * H; i++) {
          shift += y[i] - x[i]
          off += Math.abs(y[i] - x[i])
        }
        return { shift: shift / (W * H), off: off / (W * H) }
      }
      return [plane(0), plane(1), plane(2)]
    })
    const worst = Math.max(...rows.map((q) => Math.max(...q.map((c) => c.off))))
    const shift = [0, 1, 2].map((k) => rows.reduce((s, q) => s + q[k].shift, 0) / rows.length)
    const ranked = rows.map((q, n) => ({ n, y: q[0].off, u: q[1].off, v: q[2].off, shiftY: q[0].shift })).sort((a, b) => b.y - a.y)
    console.log(JSON.stringify({ test: 'parts', frames: rows.length, worstFrame: worst, shift, worst: ranked.slice(0, 12).map((q) => `${q.n}:${q.y.toFixed(2)}/${q.shiftY.toFixed(2)}`).join(' ') }))
    if (process.env.PARTS_KEEP) fs.writeFileSync(process.env.PARTS_KEEP, JSON.stringify({ whole, parts, rows: rows.map((q) => q.map((c) => [+c.shift.toFixed(3), +c.off.toFixed(3)])) }))
    // what is left is the encoder's own noise: no frame out of place, no colour moved
    expect(worst).toBeLessThan(2.5)
    for (const s of shift) expect(Math.abs(s)).toBeLessThan(0.6)
    // a join shows as a step from one frame to the next that the whole export doesn't have
    for (let n = 1; n < rows.length; n++) for (let k = 0; k < 3; k++) expect(Math.abs(rows[n][k].shift - rows[n - 1][k].shift)).toBeLessThan(1)

    const [s1, s2] = await Promise.all([sound(whole), sound(parts)])
    expect(Math.abs(s1.length - s2.length)).toBeLessThan(800)
    let dot = 0
    let e1 = 0
    let e2 = 0
    for (let i = 0; i < Math.min(s1.length, s2.length); i++) {
      dot += s1[i] * s2[i]
      e1 += s1[i] * s1[i]
      e2 += s2[i] * s2[i]
    }
    expect(e1).toBeGreaterThan(0)
    expect(dot / Math.sqrt(e1 * e2)).toBeGreaterThan(0.99)
  }, 1_500_000)

  it('is made in parts whatever its number of pictures (one in three drew a picture too many, Dec 2026)', async () => {
    const file = path.join(dir, 'short.mp4')
    await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=1280x720:rate=30', '-f', 'lavfi', '-i', 'sine=frequency=330:sample_rate=48000', '-t', '9', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '18', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', file])
    const created = await createAssetFromFile({ workspaceId, userId, filePath: file, name: 'short.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
    const row = await processAsset(created.id, inlineContext({ id: 'p2', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} }))
    // a captioned clip, with a word fewer each time until its pictures are one of the counts that failed (3k + 2)
    let p: Project | undefined
    let pictures = 0
    const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Short', width: 1280, height: 720 })
    for (let n = 16; n > 4; n--) {
      const words = Array.from({ length: n }, (_, i) => ({ w: ['we', 'built', 'this', 'for', 'people', 'who', 'talk.'][i % 7], start: i * 0.5, end: i * 0.5 + 0.4 }))
      const a = { ...assetDoc(row), transcript: { language: 'en', engine: 'whisper', segments: [{ start: 0, end: 9, text: '', words }] } } as ReturnType<typeof assetDoc>
      p = generateCaptions(addItem(addAsset(r.body.project as Project, a), createVideoItem(a, 0, { in: 0, duration: 9 })))
      pictures = exportPasses(p, 30, 270).pictures.length
      if (pictures % 3 === 2) break
    }
    expect(pictures % 3).toBe(2)
    expect((await client.json('PUT', `/api/projects/${r.body.project.id}`, { project: p, baseVersion: r.body.version })).status).toBe(200)
    let made: PassResult | null = null
    const parts = await exportWith(r.body.project.id, {
      lint: lintComposition,
      render: async () => Promise.reject(new Error('the export was made whole')),
      parts: async (...x) => (made = await renderInPasses(...x)),
    })
    const m = made as unknown as PassResult
    console.log(JSON.stringify({ test: 'pictures', pictures: m.pictures, pieces: m.pieces, frames: m.frames, seconds: m.seconds }))
    expect(m.pictures).toBe(pictures)
    const whole = await exportWith(r.body.project.id, { lint: lintComposition, render: renderComposition })
    const [A, B] = await Promise.all([frames(whole), frames(parts)])
    expect(B.length).toBe(A.length)
    // every caption where it was, the last one included
    const off = A.map((x, n) => x.reduce((s, v, i) => s + Math.abs(v - B[n][i]), 0) / x.length)
    console.log(JSON.stringify({ test: 'pictures', worstFrame: Math.max(...off) }))
    expect(Math.max(...off)).toBeLessThan(2.5)
  }, 900_000)
})
