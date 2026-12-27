// Producer shows itself (roadmap step 38): which demos are made, one at a time in the background, on the hosted server;
// what each cost, and whether the screens it shows have changed since. An operator starts them (Operator → Demo videos)
// and says which ones Producer's own first screen may show; nothing goes on the website from here. State is one row of
// platform_settings; the files are in storage under demos/.
import path from 'node:path'
import { and, eq, inArray, ne } from 'drizzle-orm'
import { DEMOS, DEMO_KIT_COLOURS, DEMO_LOOK, demoBlocked, demoOf, demoRecordingProblem, type AssetRecord, type BrandKitDoc, type DemoFailed, type DemoId, type DemoMade, type DemosView, type ShownDemo } from '@producer/core'
import { SERVER_ROOT } from '../config'
import { ctx } from '../context'
import { assets, jobs, platformSettings, projects } from '../db/schema'
import { HttpError } from '../http'
import { cancelJob } from '../jobs/queue'
import { log } from '../log'
import { rehearsalRunning } from '../rehearsal'
import { fingerprint } from '../rehearsal/code'
import { membersBusy, spentThisMonth } from '../rehearsal/night'
import { Caller, ensureHouseSpace, joinHouseSpace } from '../rehearsal/space'
import { assetRecord } from '../dto'
import { DEMO_SPACE, DEMO_USER } from './ids'
import { demoPrefix, makeDemo, stoppedPicture } from './make'

const KEY = 'demos'
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** How long a demo waits for members' jobs to finish before it gives up. */
const WAIT_MS = 2 * 3600_000

interface State {
  recordingId?: string
  made: Partial<Record<DemoId, DemoMade>>
  failed: Partial<Record<DemoId, DemoFailed>>
}
let current: { id: DemoId; doing: string; since: number; waiting: DemoId[]; stop?: string } | undefined
export const demosRunning = () => !!current

/** What a demo shows, as files: the screens it walks through and what they press. It is out of date when they change. */
const E = 'apps/web/src/editor'
const W = 'apps/web/src/shell'
const DEMO_FILES: Record<DemoId, string[]> = {
  cleanup: [`${W}/Layout.tsx`, `${W}/EditRecording.tsx`, `${E}/RecordingCleanup.tsx`, `${E}/recording.css`],
  shorts: [`${W}/Layout.tsx`, `${W}/MakeShorts.tsx`, `${W}/EditRecording.tsx`],
  graphics: [`${E}/GraphicsOverFootage.tsx`, 'packages/core/src/overlays.ts'],
  idea: [`${W}/producer`],
  brandkit: [`${W}/BrandFromSite.tsx`, `${W}/pages/BrandPage.tsx`],
}
let codes: Partial<Record<DemoId, string>> = {}
/** The web app's source is on the server that builds it; where it isn't, nothing is said to have changed. */
const codeOf = (id: DemoId) => (codes[id] ??= fingerprint(path.resolve(SERVER_ROOT, '..', '..'), [...DEMO_FILES[id], 'packages/core/src/demos.ts', 'apps/server/src/demos']))

/** Why this server doesn't make demos, or null. */
export function demosOff(): string | null {
  const c = ctx().config
  if (c.mode !== 'cloud') return 'Only the website’s server makes them.'
  if (!c.chromePath) return 'The browser that exports use isn’t on this server.'
  return null
}

async function readState(): Promise<State> {
  const [row] = await ctx().db.select().from(platformSettings).where(eq(platformSettings.key, KEY)).limit(1)
  const v = (row?.value ?? {}) as Partial<State>
  return { ...(v.recordingId ? { recordingId: v.recordingId } : {}), made: v.made ?? {}, failed: v.failed ?? {} }
}
async function change(by: string, f: (s: State) => void) {
  const s = await readState()
  f(s)
  const value = { ...s } as unknown as Record<string, unknown>
  await ctx().db.insert(platformSettings).values({ key: KEY, value, updatedBy: by, updatedAt: Date.now() }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: by, updatedAt: Date.now() } })
}
async function recordingOf(s: State): Promise<AssetRecord | undefined> {
  if (!s.recordingId) return undefined
  const [row] = await ctx().db.select().from(assets).where(and(eq(assets.id, s.recordingId), eq(assets.workspaceId, DEMO_SPACE))).limit(1)
  return row && row.status === 'ready' && !row.trashedAt ? assetRecord(row) : undefined
}

/** The Operator page's view; the operator looking is made an owner of the demos' space, so its projects open for them. */
export async function demosView(operatorId?: string): Promise<DemosView> {
  const off = demosOff()
  if (!off && operatorId) {
    await space()
    await joinHouseSpace(DEMO_SPACE, operatorId)
  }
  const s = await readState()
  const rec = await recordingOf(s)
  return {
    enabled: !off,
    ...(off ? { off } : { spaceId: DEMO_SPACE }),
    ...(rec ? { recording: { assetId: rec.asset.id, name: rec.asset.name, seconds: Math.round(rec.asset.duration ?? 0) } } : {}),
    ...(current ? { running: { id: current.id, doing: current.doing, since: current.since, waiting: current.waiting } } : {}),
    demos: DEMOS.map(({ id, title, line, needsRecording, usd }) => {
      const made = s.made[id]
      const failed = s.failed[id]
      return { id, title, line, needsRecording, usd, ...(made ? { made, changed: made.code !== codeOf(id) } : {}), ...(failed ? { failed } : {}) }
    }),
    monthUsd: Math.round((await spentThisMonth(DEMO_SPACE)) * 100) / 100,
    capUsd: ctx().config.demosMonthlyUsd,
  }
}

const space = () => ensureHouseSpace({ spaceId: DEMO_SPACE, userId: DEMO_USER, email: 'demo-videos@producer.invalid', name: 'Producer demos' })

/** The recording three of the demos use: a video in the demos' space, of someone who agrees to be in an advertisement. */
export async function setDemoRecording(by: string, assetId: string) {
  const [row] = await ctx().db.select().from(assets).where(and(eq(assets.id, assetId), eq(assets.workspaceId, DEMO_SPACE))).limit(1)
  if (!row || row.trashedAt) throw new HttpError(404, 'not_found', 'That recording isn’t in the demos’ space.')
  if (row.status !== 'ready') throw new HttpError(409, 'conflict', 'That recording is still being processed. Try again in a moment.')
  const problem = demoRecordingProblem(assetRecord(row).asset)
  if (problem) throw new HttpError(400, 'invalid', problem)
  await change(by, (s) => void (s.recordingId = assetId))
}

export async function showDemo(by: string, id: string, shown: boolean) {
  const s = await readState()
  if (!demoOf(id) || !s.made[id as DemoId]) throw new HttpError(404, 'not_found', 'That demo hasn’t been made yet.')
  await change(by, (x) => void (x.made[id as DemoId]!.shown = shown))
}

/** The demos Producer's own first screen may show. */
export async function shownDemos(): Promise<ShownDemo[]> {
  const s = await readState()
  return DEMOS.flatMap((d) => {
    const m = s.made[d.id]
    return m?.shown ? [{ id: d.id, title: d.title, line: d.line, seconds: m.seconds, at: m.at }] : []
  })
}

/** A made demo's file: 'video', 'poster', or a picture by its part. */
export async function demoFile(id: string, file: string, o: { shownOnly?: boolean } = {}): Promise<{ key: string; contentType: string; filename: string }> {
  const s = await readState()
  const m = s.made[id as DemoId]
  const gone = () => new HttpError(404, 'not_found', 'That demo isn’t here.')
  if (file === 'stopped' && !o.shownOnly && s.failed[id as DemoId]?.pictured) return { key: stoppedPicture(id), contentType: 'image/png', filename: `producer-${id}-stopped.png` }
  if (!m || (o.shownOnly && !m.shown)) throw gone()
  const at = demoPrefix(m.id, m.at)
  if (file === 'video') return { key: `${at}video.mp4`, contentType: 'video/mp4', filename: `producer-${id}.mp4` }
  if (file === 'poster') return { key: `${at}poster.jpg`, contentType: 'image/jpeg', filename: `producer-${id}-poster.jpg` }
  if (!m.stills.some((x) => x.id === file)) throw gone()
  return { key: `${at}${file}.png`, contentType: 'image/png', filename: `producer-${id}-${file}.png` }
}

/** Make these demos, one after another. The brand kit first: the others wear what it finds. */
export async function startDemos(ids: string[], by: string): Promise<void> {
  const off = demosOff()
  if (off) throw new HttpError(409, 'conflict', off)
  if (current) throw new HttpError(409, 'conflict', 'A demo is being made already.')
  const want = [...DEMOS].reverse().filter((d) => ids.includes(d.id))
  if (!want.length) throw new HttpError(400, 'invalid', 'Say which demo to make.')
  // taken before the first wait, so two presses can't both start
  current = { id: want[0]!.id, doing: 'Starting', since: Date.now(), waiting: want.slice(1).map((d) => d.id) }
  try {
    const rec = await recordingOf(await readState())
    const blocked = want.find((d) => demoBlocked(d, rec ? { recording: { assetId: rec.asset.id, name: rec.asset.name, seconds: 0 } } : {}))
    if (blocked) throw new HttpError(409, 'conflict', `“${blocked.title}” needs your recording first.`)
    await space()
  } catch (e) {
    current = undefined
    throw e
  }
  void (async () => {
    for (const [i, d] of want.entries()) {
      if (current!.stop) break
      current = { id: d.id, doing: 'Starting', since: Date.now(), waiting: want.slice(i + 1).map((x) => x.id) }
      await makeOne(d.id, by)
    }
  })()
    .catch((err) => log.error('making the demos failed', { err }))
    .finally(() => (current = undefined))
}

export function stopDemos(reason: string): boolean {
  if (!current) return false
  current.stop = reason
  current.waiting = []
  return true
}

async function makeOne(id: DemoId, by: string) {
  const run = current!
  const at = Date.now()
  const cap = ctx().config.demosMonthlyUsd
  const before = await spentThisMonth(DEMO_SPACE)
  /** Look again in 15 s, or at once when it is stopped. */
  const restOr = async (stop: () => boolean) => {
    for (let i = 0; i < 30 && !stop(); i++) await nap(500)
  }
  const stopped = () => {
    if (run.stop) throw new Error(`Stopped: ${run.stop}.`)
  }
  try {
    const demo = demoOf(id)!
    if (before + demo.usd > cap) throw new Error(`This month’s $${cap.toFixed(2)} for the demos’ AI doesn’t stretch to it ($${before.toFixed(2)} spent, about $${demo.usd.toFixed(2)} needed).`)
    // members first: it starts when none of their jobs is running (and once started, theirs still go ahead of its own)
    const scoring = (await import('../scoring')).scoringRunning
    for (; rehearsalRunning() || scoring() || (await membersBusy()); await restOr(() => !!run.stop)) {
      run.doing = rehearsalRunning() ? 'Waiting for the nightly rehearsal to finish' : scoring() ? 'Waiting for the AI’s scoring to finish' : 'Waiting for members’ jobs to finish'
      stopped()
      if (Date.now() - at > WAIT_MS) throw new Error('The server was busy with other jobs for two hours.')
    }
    const recording = demo.needsRecording ? await recordingOf(await readState()) : undefined
    await wearTheBrand()
    const { made } = await makeDemo(demo, { at, ...(recording ? { recording } : {}), base: `http://127.0.0.1:${ctx().config.port}`, ctl: { stopped, doing: (what) => void (run.doing = what) } })
    const usd = Math.max(0, (await spentThisMonth(DEMO_SPACE)) - before)
    const old = (await readState()).made[id]
    await change(by, (s) => {
      s.made[id] = { ...made, usd: Math.round(usd * 100) / 100, ms: Date.now() - at, code: codeOf(id), ...(old?.shown ? { shown: true } : {}) }
      delete s.failed[id]
    })
    log.info('demo made', { id, seconds: made.seconds, usd, ms: Date.now() - at })
    if (old) await ctx().storage.deletePrefix(demoPrefix(id, old.at)).catch((err) => log.warn('clearing the older demo failed', { err }))
  } catch (e) {
    const error = e instanceof Error ? e.message : String(e)
    const { part, pictured } = e as { part?: string; pictured?: boolean }
    log.warn('demo failed', { id, part, err: e })
    // what it left in the queue goes with it
    const left = await ctx().db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.workspaceId, DEMO_SPACE), inArray(jobs.status, ['queued', 'running'])))
    for (const j of left) await cancelJob(j.id, 'Stopped: the demo it was for stopped').catch(() => undefined)
    await change(by, (s) => void (s.failed[id] = { at: Date.now(), error: error.slice(0, 600), ...(part ? { part } : {}), ...(pictured ? { pictured } : {}) }))
  }
  await clearOld().catch((err) => log.warn('clearing older demos’ work failed', { err }))
}

/** Until the brand kit demo has read the website, the space wears the colours the website had when this was written. */
async function wearTheBrand() {
  const call = await Caller.open(DEMO_USER, 1)
  try {
    const kit = await call.json<BrandKitDoc>('GET', `/api/workspaces/${DEMO_SPACE}/brand`)
    if (!kit.colors.length || kit.name === 'My brand') await call.json('PUT', `/api/workspaces/${DEMO_SPACE}/brand`, { name: 'MeYouSocial', colors: DEMO_KIT_COLOURS, fonts: { headline: DEMO_LOOK.headline, body: DEMO_LOOK.body } })
  } finally {
    await call.close().catch(() => undefined)
  }
}

/**
 * What the demos made along the way (voices, screens, the projects a walk left) is deleted a week later, through the
 * app's own delete path. The recording, uploads, logos and each demo's own project and its clips stay.
 */
async function clearOld() {
  const db = ctx().db
  const s = await readState()
  const cutoff = Date.now() - 7 * 86_400_000
  const kept = Object.values(s.made).map((m) => m!.projectId)
  const docs = kept.length ? await db.select({ doc: projects.doc }).from(projects).where(inArray(projects.id, kept)) : []
  const used = new Set(docs.flatMap((d) => Object.keys((d.doc as { assets?: Record<string, unknown> }).assets ?? {})))
  const old = (await db.select({ id: projects.id, createdAt: projects.createdAt }).from(projects).where(eq(projects.workspaceId, DEMO_SPACE))).filter((p) => p.createdAt < cutoff && !kept.includes(p.id))
  const clips = (await db.select({ id: assets.id, createdAt: assets.createdAt }).from(assets).where(and(eq(assets.workspaceId, DEMO_SPACE), ne(assets.origin, 'upload')))).filter((a) => a.createdAt < cutoff && !used.has(a.id))
  if (!old.length && !clips.length) return
  const call = await Caller.open(DEMO_USER, 1)
  try {
    for (const p of old) {
      await call.req('PATCH', `/api/projects/${p.id}`, { trashed: true })
      await call.req('DELETE', `/api/projects/${p.id}`)
    }
    for (const a of clips) await call.req('DELETE', `/api/assets/${a.id}`)
    if (clips.length) await call.req('POST', '/api/assets/trash/empty', { workspaceId: DEMO_SPACE, ids: clips.map((a) => a.id) })
  } finally {
    await call.close().catch(() => undefined)
  }
}

/** After a restart: a demo that was being made is gone, and its jobs left in the queue go with it. */
export async function recoverDemos() {
  if (ctx().config.mode !== 'cloud') return
  const left = await ctx().db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.workspaceId, DEMO_SPACE), inArray(jobs.status, ['queued', 'running'])))
  for (const j of left) await cancelJob(j.id, 'Stopped: the demo was cut short by a restart').catch(() => undefined)
}

