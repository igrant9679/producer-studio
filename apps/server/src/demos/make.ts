// One demo video made from start to end (roadmap step 38): its voice first, so each part's length is known; then the job
// itself, done on the screen (walks.ts); then the whole put together as a Producer project (core buildDemoProject),
// exported and checked like any other. Every job is started through the website's own routes as the demos' account.
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import path from 'node:path'
import {
  DEMO_MAX_SECONDS,
  FONTS,
  addAsset,
  addItem,
  buildDemoProject,
  createProject,
  createVideoItem,
  demoIdeaChecks,
  demoLook,
  demoPartSeconds,
  type Asset,
  type AssetRecord,
  type BrandKitDoc,
  type Demo,
  type DemoCheck,
  type DemoMade,
  type DemoPiece,
  type ExportResult,
  type FinishCheckResult,
  type Job,
  type Page,
  type ProjectDocResponse,
  type ProjectSummary,
} from '@producer/core'
import { and, desc, eq, gte } from 'drizzle-orm'
import { ctx } from '../context'
import { jobs } from '../db/schema'
import { assetRecord } from '../dto'
import { runOk } from '../media/proc'
import { probe, processAsset } from '../media/process'
import { Caller } from '../rehearsal/space'
import { createAssetFromFile, loadAsset, tmpDir } from '../services/assets'
import { DEMO_SPACE, DEMO_USER } from './ids'
import { Screen } from './screen'
import { WALKS } from './walks'

const VOICE = 'af_heart'
const JOB_LIMIT_MS = 60 * 60_000
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** What the finish check finds that means the video is broken, not merely worth a look. */
const BROKEN = new Set(['stand-in', 'black', 'silence', 'missing-glyph', 'text-outside'])

export interface MakeControl {
  /** Throws when it was stopped. */
  stopped(): void
  doing(what: string): void
}
export interface MadeFiles {
  made: Omit<DemoMade, 'usd' | 'code' | 'ms' | 'shown'>
}
/** Where a made demo's files are kept, by when it was made: a new one never writes over the one being watched. */
export const demoPrefix = (id: string, at: number) => `demos/${id}/${at}/`

/** The screen as it was when a demo last stopped. */
export const stoppedPicture = (id: string) => `demos/${id}/stopped.png`

/** Wait for a job the walk started through a route. */
async function job<T>(call: Caller, first: { id: string }, what: string, ctl: MakeControl): Promise<T> {
  const t0 = Date.now()
  for (;;) {
    await nap(Date.now() - t0 < 30_000 ? 1500 : 4000)
    const j = await call.json<Job>('GET', `/api/jobs/${first.id}`)
    if (j.status === 'done') return (j.result ?? {}) as T
    if (j.status === 'error' || j.status === 'cancelled') throw new Error(`${what}: ${j.error ?? 'it was cancelled'}`)
    try {
      ctl.stopped()
      if (Date.now() - t0 > JOB_LIMIT_MS) throw new Error(`${what} took longer than an hour`)
    } catch (e) {
      await call.json('POST', `/api/jobs/${first.id}/cancel`, {}).catch(() => undefined)
      throw e
    }
  }
}

/** A file made here, kept in the space like any other clip. */
async function keep(file: string, name: string, ctl: MakeControl): Promise<Asset> {
  const row = await createAssetFromFile({ workspaceId: DEMO_SPACE, userId: DEMO_USER, filePath: file, name, mime: 'video/mp4', kind: 'video', origin: 'demo' })
  return assetRecord(await processAsset(row.id, { signal: new AbortController().signal, progress: () => undefined, check: ctl.stopped })).asset
}
const exportAsset = (ex: ExportResult) => {
  const id = /\/api\/media\/([^/]+)\//.exec(ex.url)?.[1]
  if (!id) throw new Error('The export’s file wasn’t found.')
  return id
}

/** What Producer said it had to do without when it put this project together ("no illustration found for…"). */
export async function assembleNotes(projectId: string, since: number): Promise<string[]> {
  const [row] = await ctx()
    .db.select({ result: jobs.result })
    .from(jobs)
    .where(and(eq(jobs.workspaceId, DEMO_SPACE), eq(jobs.projectId, projectId), eq(jobs.kind, 'ai.produce.assemble'), eq(jobs.status, 'done'), gte(jobs.createdAt, since)))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
  return (row?.result as { notes?: string[] } | null | undefined)?.notes ?? []
}

export async function makeDemo(demo: Demo, o: { at: number; recording?: AssetRecord; ctl: MakeControl; base: string }): Promise<MadeFiles> {
  const { ctl } = o
  const dir = tmpDir('demo')
  const { call, token } = await Caller.openWithToken(DEMO_USER, 6)
  let screen: Screen | undefined
  let part = ''
  try {
    // ---- the voice, one line a part ----
    const pieces = new Map<string, DemoPiece>(demo.parts.map((p) => [p.id, { part: p }]))
    for (const p of demo.parts) {
      if (!p.say) continue
      ctl.doing('Recording the voice')
      const r = await job<{ asset: AssetRecord; duration: number }>(call, await call.json('POST', '/api/ai/tts', { workspaceId: DEMO_SPACE, text: p.say, voice: VOICE, name: `Demo voice: ${p.id}` }), 'The voice', ctl)
      pieces.get(p.id)!.voice = { ...r.asset.asset, duration: r.duration }
    }

    // ---- the job, on the screen ----
    if (demo.id === 'brandkit') await call.json('PUT', `/api/workspaces/${DEMO_SPACE}/brand`, { name: 'My brand', colors: [], fonts: { headline: 'Inter', body: 'Inter' } })
    await call.json('POST', '/api/account/whats-new/seen', {})
    await call.json('PUT', `/api/workspaces/${DEMO_SPACE}/onboarding`, { dismissed: true })
    const madeOf: DemoCheck[] = []
    const stills: Array<{ id: string; name: string; png: Uint8Array }> = []
    screen = await Screen.open({ base: o.base, token, stopped: ctl.stopped })
    const s = screen
    await WALKS[demo.id]({
      s,
      ...(o.recording ? { recording: { id: o.recording.asset.id, name: o.recording.asset.name } } : {}),
      part: async (id, act) => {
        const piece = pieces.get(id)
        if (!piece) throw new Error(`The demo has no part called ${id}.`)
        part = id
        ctl.doing(`On the screen: ${id}`)
        await s.begin()
        await act()
        stills.push({ id, name: id, png: await s.still() })
        const file = path.join(dir, `${id}.mp4`)
        await s.save(file, demoPartSeconds({ voice: piece.voice?.duration }))
        piece.screen = await keep(file, `Demo screen: ${demo.id}, ${id}`, ctl)
      },
      recordingProject: async (name) => {
        const a = o.recording!.asset
        const p = addItem(addAsset(createProject({ name }), a), createVideoItem(a, 0))
        return (await call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: DEMO_SPACE, name, project: p })).project.id
      },
      projectsMade: async () => (await call.json<Page<ProjectSummary>>('GET', `/api/projects?workspaceId=${DEMO_SPACE}&limit=100`)).items.filter((p) => p.createdAt >= o.at).sort((a, b) => a.createdAt - b.createdAt).map((p) => ({ id: p.id, name: p.name })),
      result: async (id, from) => {
        ctl.doing('Exporting the result')
        const { project } = await call.json<ProjectDocResponse>('GET', `/api/projects/${id}`)
        if (demo.id === 'idea') madeOf.push(...demoIdeaChecks(project, await assembleNotes(id, o.at)))
        const ex = await job<ExportResult>(call, await call.json('POST', `/api/projects/${id}/export`, { resolution: '1080p', fps: 30, quality: 'high', format: 'mp4', loudness: 'youtube' }), 'Exporting the result', ctl)
        const piece = demo.parts.find((p) => p.kind === 'result')
        if (!piece) return
        // the export's file is a clip like any other once it is in the Library: here a copy of it
        const row = await loadAsset(exportAsset(ex))
        const file = path.join(dir, `${id}.mp4`)
        await ctx().storage.download(row.sourceKey, file)
        const asset = await keep(file, `Demo result: ${project.name}`, ctl)
        ;(pieces.get(piece.id)!.results ??= []).push({ asset, from: Math.min(from?.(project) ?? 0, Math.max(0, (asset.duration ?? 0) - 3)) })
      },
    })
    await screen.close()
    screen = undefined
    part = ''

    // ---- put together, exported, checked ----
    ctl.doing('Putting it together')
    const kit = await call.json<BrandKitDoc>('GET', `/api/workspaces/${DEMO_SPACE}/brand`)
    const logo = kit.logoAssetId ? await call.json<AssetRecord>('GET', `/api/assets/${kit.logoAssetId}`).then((a) => a.asset, () => undefined) : undefined
    const doc = buildDemoProject({ demo, pieces: demo.parts.map((p) => pieces.get(p.id)!), look: demoLook(kit, FONTS), ...(logo ? { logo } : {}) })
    const saved = await call.json<ProjectDocResponse>('POST', '/api/projects', { workspaceId: DEMO_SPACE, name: doc.name, project: doc })
    ctl.doing('Exporting the video')
    const ex = await job<ExportResult>(call, await call.json('POST', `/api/projects/${saved.project.id}/export`, { resolution: '1080p', fps: 30, quality: 'high', format: 'mp4', loudness: 'youtube' }), 'Exporting the video', ctl)
    ctl.doing('Checking it')
    const found = await job<FinishCheckResult>(call, await call.json('POST', `/api/exports/${ex.exportId}/check`, {}), 'The finish check', ctl)
    const bad = found.findings.filter((f) => BROKEN.has(f.kind))
    const file = path.join(dir, 'video.mp4')
    await ctx().storage.download((await loadAsset(exportAsset(ex))).sourceKey, file)
    const info = await probe(file)
    const long = info.duration ?? 0
    const checks: DemoCheck[] = [
      { what: 'It plays, with sound', ok: long > 1 && !!info.hasAudio, detail: `${long.toFixed(1)} s, ${((await fsp.stat(file)).size / 1e6).toFixed(1)} MB` },
      { what: `It is at most ${DEMO_MAX_SECONDS} seconds`, ok: long <= DEMO_MAX_SECONDS, detail: `${Math.round(long)} s` },
      { what: 'Nothing broken in it', ok: !bad.length, detail: bad.length ? bad.map((f) => f.what).join('; ').slice(0, 300) : `${found.findings.length} to look at` },
      ...madeOf,
    ]
    // the poster is the title card, once its words have come in
    const poster = path.join(dir, 'poster.jpg')
    await runOk(ctx().config.ffmpegPath, ['-y', '-v', 'error', '-ss', '1.5', '-i', file, '-frames:v', '1', '-q:v', '2', poster], {}, 'ffmpeg')
    const at = demoPrefix(demo.id, o.at)
    const store = ctx().storage
    await store.putFile(`${at}video.mp4`, file, 'video/mp4')
    await store.putFile(`${at}poster.jpg`, poster, 'image/jpeg')
    for (const p of stills) await store.put(`${at}${p.id}.png`, Buffer.from(p.png), { contentType: 'image/png' })
    return { made: { id: demo.id, at: o.at, seconds: Math.round(long * 10) / 10, bytes: (await fsp.stat(file)).size, projectId: saved.project.id, checks, stills: stills.map(({ id, name }) => ({ id, name })) } }
  } catch (e) {
    // the screen where it stopped, for whoever looks into it
    const seen = await screen?.still().catch(() => undefined)
    if (seen) await ctx().storage.put(stoppedPicture(demo.id), Buffer.from(seen), { contentType: 'image/png' }).catch(() => undefined)
    throw Object.assign(e instanceof Error ? e : new Error(String(e)), { part, pictured: !!seen })
  } finally {
    await screen?.close()
    await call.close().catch(() => undefined)
    fs.rm(dir, { recursive: true, force: true }, () => undefined)
  }
}
