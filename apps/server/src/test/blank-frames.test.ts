// A picture the browser gave back empty (render/blank.ts): found, told from a video's own black frame, and drawn again.
import fs from 'node:fs'
import path from 'node:path'
import { addAsset, addItem, createVideoItem, type Project } from '@producer/core'
import { eq } from 'drizzle-orm'
import { beforeAll, describe, expect, it } from 'vitest'
import { ctx } from '../context'
import { assets, exportsTable } from '../db/schema'
import { assetDoc } from '../dto'
import { enqueue } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { ffmpeg } from '../media/proc'
import { processAsset } from '../media/process'
import { aloneAndFlat, blankFrames, emptyPicture, frameSpreads, pageStarts } from '../render/blank'
import { exportRender, type RenderSteps } from '../render/export'
import { createAssetFromFile, tmpDir } from '../services/assets'
import { claimJob, type Client, setup, signup } from './helpers'

let client: Client
let workspaceId = ''
let userId = ''
let dir = ''

/** Two seconds of a test pattern; `black`: these frames painted over. */
async function clip(name: string, black: number[] = [], more = ''): Promise<string> {
  const file = path.join(dir, name)
  const vf = [...black.map((n) => `drawbox=t=fill:color=black:enable='eq(n,${n})'`), ...(more ? [more] : []), 'format=yuv420p'].join(',')
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=640x360:rate=30', '-t', '2', '-vf', vf, '-c:v', 'libx264', '-preset', 'veryfast', file])
  return file
}

beforeAll(async () => {
  const t = await setup()
  const u = await signup(t.app, 'Blank')
  client = u.client
  workspaceId = u.workspaceId
  userId = (await u.client.json('GET', '/api/auth/me')).body.user.id
  dir = tmpDir('blank-test')
}, 120_000)

describe('looking for an empty picture', () => {
  it('looks where each page began: HyperFrames shares the frames out in equal runs', () => {
    expect(pageStarts(378, 1)).toEqual([0])
    expect(pageStarts(378, 2)).toEqual([0, 189])
    expect(pageStarts(100, 3)).toEqual([0, 34, 68])
    // a run short of frames leaves the last workers without any
    expect(pageStarts(4, 3)).toEqual([0, 2])
    expect(pageStarts(0, 2)).toEqual([])
  })

  it('finds one at the start of a video or of a later page, and nothing in a video without', async () => {
    expect(await blankFrames(await clip('fine.mp4'), [0, 30], 30)).toEqual([])
    expect(await blankFrames(await clip('first.mp4', [0]), [0, 30], 30)).toEqual([0])
    expect(await blankFrames(await clip('both.mp4', [0, 30]), [0, 30], 30)).toEqual([0, 30])
    // one frame along is not where a page began: the video's own
    expect(await blankFrames(await clip('beside.mp4', [29]), [0, 30], 30)).toEqual([])
  }, 60_000)

  it('leaves a fade from black, a black stretch and a file with one frame alone', async () => {
    expect(await blankFrames(await clip('fade.mp4', [], 'fade=in:0:15'), [0], 30)).toEqual([])
    expect(await blankFrames(await clip('stretch.mp4', [0, 1, 2, 30, 31]), [0, 30], 30)).toEqual([])
    expect(aloneAndFlat([0], 0)).toBe(false)
    expect(aloneAndFlat([200, 0], 1)).toBe(false)
    expect(aloneAndFlat([], 0)).toBe(false)
  }, 60_000)

  it('reads the frames asked for', async () => {
    const s = await frameSpreads(await clip('read.mp4', [30]), 29, 3, 30)
    expect(s.map((x) => x > 40)).toEqual([true, false, true])
    expect(fs.readdirSync(dir).filter((f) => f.includes('.look'))).toEqual([])
  }, 30_000)

  it('knows a drawn picture with nothing in it', async () => {
    const png = async (name: string, ...source: string[]) => {
      const f = path.join(dir, name)
      await ffmpeg([...source, '-frames:v', '1', f])
      return f
    }
    expect(await emptyPicture(await png('clear.png', '-f', 'lavfi', '-i', 'color=black@0.0:size=320x180,format=rgba'))).toBe(true)
    // one small mark is a picture
    expect(await emptyPicture(await png('mark.png', '-f', 'lavfi', '-i', 'color=black@0.0:size=320x180,format=rgba,drawbox=x=300:y=170:w=2:h=2:color=white:t=fill:replace=1'))).toBe(false)
    expect(await emptyPicture(await png('full.png', '-f', 'lavfi', '-i', 'testsrc2=size=320x180'))).toBe(false)
  }, 30_000)
})

describe('a whole export with an empty first picture', () => {
  let projectId = ''
  let fine = ''
  let bad = ''
  beforeAll(async () => {
    fine = await clip('render-fine.mp4')
    bad = await clip('render-bad.mp4', [0])
    const c = await createAssetFromFile({ workspaceId, userId, filePath: await clip('source.mp4'), name: 'source.mp4', mime: 'video/mp4', kind: 'video', origin: 'upload' })
    const a = assetDoc(await processAsset(c.id, inlineContext({ id: 'p', kind: 'asset.process', workspaceId, userId, projectId: null, input: {} })))
    const r = await client.json('POST', '/api/projects', { workspaceId, name: 'Blank', width: 1280, height: 720 })
    projectId = r.body.project.id
    const p = addItem(addAsset(r.body.project as Project, a), createVideoItem(a, 0, { duration: 2 }))
    expect((await client.json('PUT', `/api/projects/${projectId}`, { project: p, baseVersion: r.body.version })).status).toBe(200)
  }, 60_000)

  /** An export whose whole renders give these files in turn; `alone` is what the frame drawn by itself looks like. */
  async function exported(whole: string[], alone: string | Error, format: 'mp4' | 'mp3' = 'mp4') {
    const made = { whole: 0, alone: 0 }
    const steps: RenderSteps = {
      lint: async () => ({ errors: [], warnings: 0 }),
      render: async (d, out) => {
        const look = path.basename(d) === 'look'
        if (look && alone instanceof Error) throw alone
        if (look) expect(fs.readFileSync(path.join(d, 'index.html'), 'utf8')).toContain('stage-0')
        fs.copyFileSync(look ? (alone as string) : whole[made.whole], out)
        if (look) made.alone++
        else made.whole++
      },
    }
    const job = await enqueue('export.render', { projectId, resolution: '720p', fps: 30, quality: 'draft', format }, { workspaceId, userId, projectId })
    const r = await exportRender(inlineContext(await claimJob(job.id)), steps)
    const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, (r as { exportId: string }).exportId)))[0]
    const row = (await ctx().db.select().from(assets).where(eq(assets.id, ex.assetId)))[0]
    return { made, file: ctx().storage.localPath!(row.sourceKey) }
  }

  it('is rendered again, and the good one kept', async () => {
    const { made, file } = await exported([bad, fine], fine)
    expect(made).toEqual({ whole: 2, alone: 1 })
    expect((await frameSpreads(file, 0, 1, 30))[0]).toBeGreaterThan(40)
  }, 60_000)

  it('is left as it is when the video really starts on black', async () => {
    const { made, file } = await exported([bad], await clip('own.mp4', [0, 1, 2]))
    expect(made).toEqual({ whole: 1, alone: 1 })
    expect((await frameSpreads(file, 0, 1, 30))[0]).toBeLessThan(10)
  }, 60_000)

  it('is rendered again once, not for ever, and an export never fails for the look', async () => {
    expect((await exported([bad, bad], fine)).made).toEqual({ whole: 2, alone: 1 })
    expect((await exported([bad], new Error('Chrome would not start'))).made).toEqual({ whole: 1, alone: 0 })
  }, 60_000)

  it('costs nothing more when the pictures are right', async () => {
    expect((await exported([fine], fine)).made).toEqual({ whole: 1, alone: 0 })
  }, 60_000)
})
