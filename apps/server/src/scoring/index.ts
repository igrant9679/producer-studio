// How good is the AI? (roadmap step 44): which recordings are scored, one at a time in the background on the hosted
// server, what each cost against the whole's limit (core SCORE_LIMIT_USD, not a month's), and the answers a person
// gives where code can't tell. An operator starts each one (Operator → AI quality). State is one row of
// platform_settings; the pictures are in storage under scoring/.
import fs from 'node:fs'
import path from 'node:path'
import { and, eq, inArray, isNull, ne } from 'drizzle-orm'
import { SCORE_LIMIT_USD, SCORE_TRIAL, sameScoring, scoreBlocked, scoreEstimate, type AssetRecord, type ScoreMaterial, type ScoreOnly, type ScoreRun, type ScoreView } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, platformSettings } from '../db/schema'
import { assetRecord } from '../dto'
import { HttpError } from '../http'
import { newId } from '../ids'
import { cancelJob } from '../jobs/queue'
import { log } from '../log'
import { rehearsalRunning } from '../rehearsal'
import { RECORDINGS_DIR, membersBusy, readRecordings, spentThisMonth } from '../rehearsal/night'
import { ensureHouseSpace, joinHouseSpace } from '../rehearsal/space'
import { aiConfigured } from '../ai/claude'
import { SCORE_SPACE, SCORE_USER, scoreTrial } from './ids'
import { ScoreStop, Scoring, scorePicture } from './run'

const KEY = 'ai-score'
const nap = (ms: number) => new Promise((r) => setTimeout(r, ms))
/** How long it waits for members' jobs to finish before it gives up. */
const WAIT_MS = 2 * 3600_000

type Running = { material: string; name: string; doing: string; since: number; stop?: string }
let current: Running | undefined
export const scoringRunning = () => !!current

/** Why this server doesn't score, or null. */
export function scoringOff(): string | null {
  const c = ctx().config
  if (c.mode !== 'cloud') return 'Only the website’s server does this.'
  if (!c.whisperCli || !c.whisperModel) return 'The speech model isn’t on this server.'
  if (!fs.existsSync(path.join(RECORDINGS_DIR, 'recordings.json'))) return 'The recordings it scores aren’t on this server.'
  return null
}

const space = () => ensureHouseSpace({ spaceId: SCORE_SPACE, userId: SCORE_USER, email: 'ai-scoring@producer.invalid', name: 'AI quality' })
/** Everything it has ever cost: the limit is for the whole of it. */
export const scoringSpent = () => spentThisMonth(SCORE_SPACE, '2026-01-01')

async function readRuns(): Promise<ScoreRun[]> {
  const [row] = await ctx().db.select().from(platformSettings).where(eq(platformSettings.key, KEY)).limit(1)
  return ((row?.value ?? {}) as { runs?: ScoreRun[] }).runs ?? []
}
/** Changes are made one after another, on what is there now: an answer given while a run ends is not lost. */
let turn: Promise<unknown> = Promise.resolve()
function change(by: string, f: (runs: ScoreRun[]) => ScoreRun[]): Promise<void> {
  const next = turn.then(async () => {
    const value = { runs: f(await readRuns()) } as unknown as Record<string, unknown>
    await ctx().db.insert(platformSettings).values({ key: KEY, value, updatedBy: by, updatedAt: Date.now() }).onConflictDoUpdate({ target: platformSettings.key, set: { value, updatedBy: by, updatedAt: Date.now() } })
  })
  turn = next.catch(() => undefined)
  return next
}

/** The recordings operators put in the space themselves (what a run uploads is the scoring account's). */
async function ownRecordings(): Promise<AssetRecord[]> {
  const rows = await ctx()
    .db.select()
    .from(assets)
    .where(and(eq(assets.workspaceId, SCORE_SPACE), eq(assets.origin, 'upload'), ne(assets.createdBy, SCORE_USER), eq(assets.status, 'ready'), eq(assets.kind, 'video'), isNull(assets.trashedAt)))
  return rows.map((r) => assetRecord(r)).filter((r) => r.asset.hasAudio !== false)
}

async function materials(): Promise<ScoreMaterial[]> {
  const rec = readRecordings()
  const ours = (['c', 'a', 'b'] as const).map((id) => ({ id, name: rec[id].title, seconds: Math.round(rec[id].duration), own: false, usd: scoreEstimate(rec[id].duration) }))
  const theirs = (await ownRecordings()).map(({ asset: a }) => ({ id: a.id, name: a.name, seconds: Math.round(a.duration ?? 0), own: true, usd: scoreEstimate(a.duration ?? 0, true) }))
  return [...ours, ...theirs]
}

export async function scoreView(operatorId?: string): Promise<ScoreView> {
  const off = scoringOff()
  if (off) return { enabled: false, off, limitUsd: SCORE_LIMIT_USD, spentUsd: 0, materials: [], runs: await readRuns() }
  if (operatorId) {
    await space()
    await joinHouseSpace(SCORE_SPACE, operatorId)
  }
  return {
    enabled: true,
    spaceId: SCORE_SPACE,
    limitUsd: SCORE_LIMIT_USD,
    spentUsd: Math.round((await scoringSpent()) * 100) / 100,
    materials: await materials(),
    runs: await readRuns(),
    ...(current ? { running: { material: current.material, name: current.name, doing: current.doing, since: current.since } } : {}),
  }
}

export interface ScoreOptions {
  /** Only what is written, none of the drawings; or only the drawn scene. */
  only?: ScoreOnly
  /** On the model being tried (core SCORE_TRIAL) instead of the server's own. */
  trial?: boolean
}

/** Score one recording, in the background. It uses the server's AI. */
export async function startScoring(material: string, by: string, o: ScoreOptions = {}): Promise<void> {
  const off = scoringOff()
  if (off) throw new HttpError(409, 'conflict', off)
  if (current) throw new HttpError(409, 'conflict', 'A recording is being scored already.')
  if (o.trial && !aiConfigured()) throw new HttpError(409, 'conflict', `The server has no Claude key to try ${SCORE_TRIAL.name} on.`)
  // taken before the first wait, so two presses can't both start
  const run: Running = (current = { material, name: '', doing: 'Starting', since: Date.now() })
  try {
    const v = await scoreView(by)
    const m = v.materials.find((x) => x.id === material)
    if (!m) throw new HttpError(404, 'not_found', 'That recording isn’t here.')
    const blocked = scoreBlocked({ ...m, usd: scoreEstimate(m.seconds, m.own, o.only) }, v)
    if (o.only === 'drawn' && m.own) throw new HttpError(400, 'invalid', 'Your own recording has no drawn scene.')
    if (blocked) throw new HttpError(409, 'conflict', blocked)
    run.name = m.name
    const own = m.own ? (await ownRecordings()).find((r) => r.asset.id === material) : undefined
    void scoreOne(m, by, run, o, own)
      .catch((err) => log.error('scoring failed to run', { err }))
      .finally(() => {
        scoreTrial.model = undefined
        current = undefined
      })
  } catch (e) {
    current = undefined
    throw e
  }
}

export function stopScoring(reason: string): boolean {
  if (!current) return false
  current.stop = reason
  return true
}

async function scoreOne(m: ScoreMaterial, by: string, run: Running, o: ScoreOptions, own?: AssetRecord) {
  const at = Date.now()
  const id = newId('sc')
  const before = await scoringSpent()
  const stopped = () => {
    if (run.stop) throw new ScoreStop(run.stop)
  }
  const s = new Scoring({ id, material: m.id, only: o.only, ...(own ? { own } : {}) }, {
    stopped,
    go: async (about = 0.2) => {
      stopped()
      if ((await scoringSpent()) + about > SCORE_LIMIT_USD) throw new ScoreStop(`what is left of the $${SCORE_LIMIT_USD} doesn’t cover the next part`)
    },
    doing: (what) => void (run.doing = what),
  })
  let why: string | undefined
  try {
    // members first, as the demo videos do; and never beside a rehearsal or a demo
    while (rehearsalRunning() || (await import('../demos')).demosRunning() || (await membersBusy())) {
      run.doing = 'Waiting for other jobs to finish'
      stopped()
      if (Date.now() - at > WAIT_MS) throw new ScoreStop('the server was busy with other jobs for two hours')
      for (let i = 0; i < 30 && !run.stop; i++) await nap(500)
    }
    scoreTrial.model = o.trial ? SCORE_TRIAL.model : undefined
    await s.score()
  } catch (e) {
    why = e instanceof Error ? e.message : String(e)
    if (!(e instanceof ScoreStop)) log.warn('scoring stopped', { id, err: e })
    // what it left in the queue goes with it
    await cancelLeft('Stopped: the scoring it was for stopped')
  }
  const usd = Math.max(0, (await scoringSpent()) - before)
  const r = s.result()
  const done: ScoreRun = { id, material: m.id, name: m.name, seconds: m.seconds, ...(m.own ? { own: true } : {}), ...(o.only ? { only: o.only } : {}), ...(o.trial ? { trial: SCORE_TRIAL.model } : {}), at, ms: Date.now() - at, usd: Math.round(usd * 100) / 100, ...r, ...(why ? { stopped: why.slice(0, 400) } : {}) }
  // the newest run takes the place of the older ones of its kind, unless it was stopped with nothing to show
  await change(by, (runs) => (why && !r.items.length && runs.some((x) => sameScoring(x, done) && x.items.length) ? runs : [done, ...runs.filter((x) => !sameScoring(x, done))]))
  log.info('scoring finished', { id, material: m.id, usd, items: r.items.length, failed: r.failed.length, stopped: why })
}

/** A person's answer to one question, by its part's rule (null takes it back). */
export async function answerScore(by: string, runId: string, itemId: string, ok: boolean | null, note?: string): Promise<void> {
  const item = (await readRuns()).find((r) => r.id === runId)?.items.find((i) => i.id === itemId)
  if (!item) throw new HttpError(404, 'not_found', 'That question isn’t here any more.')
  if (item.by !== 'person') throw new HttpError(400, 'invalid', 'Code answered that one.')
  await change(by, (runs) => runs.map((r) => (r.id !== runId ? r : { ...r, items: r.items.map((i) => (i.id !== itemId ? i : { ...i, ok, note: note?.trim().slice(0, 500) || undefined })) })))
}

/** An item's picture. */
export async function scoreFile(runId: string, itemId: string): Promise<{ key: string; contentType: string }> {
  const item = (await readRuns()).find((r) => r.id === runId)?.items.find((i) => i.id === itemId)
  if (!item?.picture) throw new HttpError(404, 'not_found', 'That picture isn’t here.')
  return { key: scorePicture(runId, itemId), contentType: item.part === 'graphics' ? 'image/webp' : 'image/jpeg' }
}

async function cancelLeft(why: string) {
  const left = await ctx().db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.workspaceId, SCORE_SPACE), inArray(jobs.status, ['queued', 'running'])))
  for (const j of left) await cancelJob(j.id, why).catch(() => undefined)
}

/** After a restart: a run that was going is gone, and its jobs left in the queue go with it. */
export async function recoverScoring() {
  if (ctx().config.mode === 'cloud') await cancelLeft('Stopped: the scoring was cut short by a restart')
}
