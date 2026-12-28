// Worker loop: claims jobs up to WORKER_CONCURRENCY (plus QUICK_JOB_CONCURRENCY slots for quick jobs), runs handlers with an AbortSignal (cancellation kills
// child processes), heartbeats, recovers stale locks, pushes throttled progress over the event bus. Every job
// ends: one that runs past its kind's time limit or goes quiet for too long is stopped with a reason, and one that
// another worker took over, or whose rows were deleted, is dropped here.
import { and, eq, inArray } from 'drizzle-orm'
import type { JobKind } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, workspaces } from '../db/schema'
import { log, withLogContext } from '../log'
import { recordJobMetrics, treeRss } from '../metrics'
import { failAssetOfJob, reconcileAssets } from '../services/asset-recovery'
import { recoverRelays } from '../routes/voice'
import { assetPrefix, sweepTempDirs } from '../services/assets'
import { sweepResults } from '../results'
import { pruneOldRows } from '../services/retention'
import { pruneUsage, recordJobRun, withActor } from '../services/metering'
import { publicJobError, rawJobError } from './errors'
import { type JobRow, cancelJob, claimNext, failJob, finishJob, onCancel, onWake, recoverStale, requeueForShutdown, updateProgress } from './queue'

export class CancelledError extends Error {
  constructor() {
    super('Cancelled')
    this.name = 'CancelledError'
  }
}

export interface JobContext {
  /** `lockedBy`: the worker holding a claimed job (absent inline): a handler finishing the job itself must still hold it. */
  job: Pick<JobRow, 'id' | 'kind' | 'workspaceId' | 'userId' | 'projectId' | 'input'> & { lockedBy?: string | null }
  signal: AbortSignal
  /** Report progress 0..1 (or -1 indeterminate) with an optional message; throttled. */
  progress(p: number, message?: string): void
  /** Throw CancelledError if the job was cancelled. Call between steps. */
  check(): void
}

export type Handler = (jc: JobContext) => Promise<unknown>
const handlers = new Map<JobKind, Handler>()

export function registerHandler(kind: JobKind, h: Handler) {
  handlers.set(kind, h)
}

/** Map a child step's 0..1 progress into [from, to] of the parent. */
export function subContext(jc: JobContext, from: number, to: number, prefix?: string): JobContext {
  return {
    ...jc,
    progress: (p, m) => jc.progress(p < 0 ? -1 : from + (to - from) * Math.max(0, Math.min(1, p)), m !== undefined && prefix && !m.startsWith(prefix) ? `${prefix}: ${m}` : m),
  }
}

/** A context for running handler logic inline (e.g. from a route or test) without a queued job. */
export function inlineContext(job: JobContext['job'], signal: AbortSignal = new AbortController().signal): JobContext {
  return {
    job,
    signal,
    progress: () => undefined,
    check: () => {
      if (signal.aborted) throw new CancelledError()
    },
  }
}

/** Why the worker stopped a job from outside its handler (the abort reason on its signal). */
export type StopReason =
  | { kind: 'cancelled' }
  /** Ran past its time limit, or reported no progress for too long: ends as an error with `message`. */
  | { kind: 'limit'; message: string }
  /** Stale recovery gave it to another worker: that worker finishes it, this one writes nothing. */
  | { kind: 'lost' }
  /** Its job row is gone (the workspace was deleted): nothing left to report to. */
  | { kind: 'gone' }
  /** This server is shutting down (a deploy): the job is back in the queue and runs again after the restart. */
  | { kind: 'shutdown' }

export function stopReason(signal: AbortSignal): StopReason | undefined {
  const r = signal.aborted ? (signal.reason as StopReason | undefined) : undefined
  return r && typeof r === 'object' && 'kind' in r ? r : signal.aborted ? { kind: 'cancelled' } : undefined
}

/** The worker's reason for stopping this job when it ran too long (shown on the job and its clip), if that's why. */
export function limitMessage(signal: AbortSignal): string | undefined {
  const r = stopReason(signal)
  return r?.kind === 'limit' ? r.message : undefined
}

const WHAT: Partial<Record<JobKind, string>> = {
  'export.render': 'The export',
  'asset.process': 'Processing this clip',
  'ai.transcribe': 'The transcription',
  'ai.tts': 'The voiceover',
  'ai.produce.script': 'Producer AI',
  'ai.produce.rough': 'The rough cut',
  'ai.produce.assemble': 'Producer AI',
  'voicestudio.install': 'Installing VoiceStudio',
  'media.scenes': 'Finding scene changes',
  'media.stabilise': 'Stabilising',
  'media.denoise': 'Denoising',
  'media.bgremove': 'Removing the background',
  'media.track': 'Finding where you are in the frame',
  'media.conversation': 'Working out who speaks when',
  'media.smooth': 'Smooth slow motion',
  'media.sketch': 'Sketching the picture in',
  'asset.copy': 'Copying the clip',
  'library.make': 'Making a media library item',
  'library.custom': 'Customizing a library item',
  'project.music': 'Changing the music',
  'ai.recording.cut': 'Planning the cut',
  'ai.recording.shorts': 'Picking moments for shorts',
  'recipe.run': 'Editing by your recipe',
  'media.voice': 'Polishing the voice',
  'ai.recording.graphics': 'Finding the moments for graphics',
  'ai.recording.picture': 'Drawing a picture',
  'ai.recording.picture.render': 'Rendering a picture',
  'export.check': 'Checking the export',
  'export.look': 'The AI looking at the export',
  'media.website': 'Recording the website',
  'brand.site': 'Reading the website',
  'media.import': 'Bringing in the video',
  'media.cutaway': 'Finding footage',
  'ai.record.script': 'Writing your script',
  'ai.captions.translate': 'Translating captions',
  'ai.dub': 'Dubbing',
  'publisher.send': 'Sending to Publisher',
  'ai.export.post': 'Writing the words to post',
  'ai.export.thumbs': 'Making the thumbnails',
  'ai.export.pictures': 'Making pictures to post',
  'publisher.pictures': 'Sending pictures to Publisher',
}

/**
 * Short jobs people wait on: they get slots long exports and assemblies can't take (QUICK_JOB_CONCURRENCY). Writing a
 * script is one of them: it is one AI answer (under a minute) the person watches a progress screen for, and it used to
 * wait behind two half-hour assemblies.
 */
export const QUICK_KINDS: readonly JobKind[] = ['asset.process', 'media.import', 'brand.site', 'ai.transcribe', 'ai.tts', 'media.scenes', 'asset.copy', 'ai.produce.script', 'ai.produce.rough', 'ai.recording.cut', 'ai.recording.shorts', 'ai.export.post', 'ai.record.script', 'ai.captions.translate']

/** The longest a job of this kind may run: renders long, processing medium, voice short. */
export function maxRunMs(kind: string): number {
  const l = ctx().config.jobLimits
  if (kind === 'export.render' || kind === 'ai.produce.assemble' || kind === 'voicestudio.install' || kind === 'recipe.run' || kind === 'media.conversation') return l.renderMs
  if (kind === 'ai.tts') return l.voiceMs
  return l.processingMs
}

const span = (ms: number) => (ms >= 120 * 60_000 && ms % 3600_000 === 0 ? `${ms / 3600_000} hours` : ms >= 60_000 ? `${Math.round(ms / 60_000)} minutes` : `${Math.round(ms / 1000)} seconds`)

/** After a stop, how long the handler gets to wind down (its processes get SIGTERM, then SIGKILL at 3 s) before its slot is freed anyway. */
const STOP_GRACE_MS = 10_000

interface Running {
  ac: AbortController
  job: JobRow
  startedAt: number
  /** Last progress report: the no-progress watchdog's clock. */
  lastProgress: number
  /** P-7: the most memory this worker (and the tools it runs) held while this job ran, sampled at each heartbeat. */
  peakRss: number
}

const running = new Map<string, Running>()
const inflight = new Set<Promise<void>>()
let started = false
let wakeNow: () => void = () => undefined
let graceMs = STOP_GRACE_MS
/** What the worker health check reads (P-9): when the claim loop last went round, and this worker's slots. */
const loopState = { lastLoopAt: 0, concurrency: 0, quick: 0 }

export function runningJobIds() {
  return [...running.keys()]
}

/** This process's worker, for its health check: null when it runs no worker. */
export function workerState(): { lastLoopAt: number; running: Array<{ kind: string }>; concurrency: number; quick: number } | null {
  if (!started) return null
  return { lastLoopAt: loopState.lastLoopAt, running: [...running.values()].map((r) => ({ kind: r.job.kind })), concurrency: loopState.concurrency, quick: loopState.quick }
}

function stop(id: string, reason: StopReason) {
  const r = running.get(id)
  if (r && !r.ac.signal.aborted) r.ac.abort(reason)
}

function makeContext(entry: Running, workerId: string): JobContext {
  const { job, ac } = entry
  let last = 0
  let pending: { p: number; m?: string } | undefined
  let timer: NodeJS.Timeout | undefined
  const flush = () => {
    timer = undefined
    if (!pending) return
    const { p, m } = pending
    pending = undefined
    last = Date.now()
    void updateProgress(job.id, p, m, workerId).catch((err) => log.warn('progress update failed', { err, jobId: job.id }))
  }
  return {
    job,
    signal: ac.signal,
    progress(p, m) {
      entry.lastProgress = Date.now()
      pending = { p: Math.round(p * 1000) / 1000, m: m ?? pending?.m }
      const wait = 300 - (Date.now() - last)
      if (wait <= 0) flush()
      else if (!timer) timer = setTimeout(flush, wait)
    },
    check() {
      if (ac.signal.aborted) throw new CancelledError()
    },
  }
}

/** The handler's outcome; or, once the job is stopped, CancelledError after the grace period if the handler hangs on. */
function untilStopped<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    let t: NodeJS.Timeout | undefined
    const onAbort = () => {
      t = setTimeout(() => reject(new CancelledError()), graceMs)
      t.unref()
    }
    if (signal.aborted) onAbort()
    else signal.addEventListener('abort', onAbort, { once: true })
    work.then(resolve, reject).finally(() => {
      clearTimeout(t)
      signal.removeEventListener('abort', onAbort)
    })
  })
}

/** How a job ended in this worker: finished, failed, or stopped from outside (StopReason). */
export type JobOutcome = StopReason['kind'] | 'done' | 'error'

/**
 * Everything that follows a job ending in this worker, whatever the outcome (the job row already says how it
 * ended). Runs after the slot is freed and never holds up the next claim. Add follow-ups (notifications) here.
 */
async function afterJob(job: JobRow, outcome: JobOutcome, ms: number, peakRss: number) {
  // P-7: what it waited, ran and used, on the job (the operator's view) and in this worker's metrics
  const waitMs = job.startedAt != null ? Math.max(0, job.startedAt - job.createdAt) : null
  recordJobMetrics(job.kind, outcome, ms, waitMs)
  if (outcome === 'gone') return
  // a job another worker took over gets that worker's numbers when it ends there
  if (outcome !== 'lost') await ctx().db.update(jobs).set({ waitMs, runMs: Math.round(ms), peakRss: Math.round(peakRss) }).where(eq(jobs.id, job.id))
  // the machine time was spent either way; a deleted space has nothing left to charge
  await recordJobRun(job, ms)
}

function runJob(job: JobRow, workerId: string) {
  // every log line the job causes names it
  return withLogContext({ jobId: job.id }, () => runJobNow(job, workerId))
}

async function runJobNow(job: JobRow, workerId: string) {
  const entry: Running = { ac: new AbortController(), job, startedAt: Date.now(), lastProgress: Date.now(), peakRss: sampleRss() }
  const { ac } = entry
  running.set(job.id, entry)
  log.info('job start', { jobId: job.id, kind: job.kind })
  const limit = maxRunMs(job.kind)
  const what = WHAT[job.kind as JobKind] ?? 'This job'
  const limitTimer = setTimeout(() => stop(job.id, { kind: 'limit', message: `${what} ran longer than its ${span(limit)} limit and was stopped. Try again.` }), limit)
  limitTimer.unref()
  const h = handlers.get(job.kind as JobKind)
  let work: Promise<unknown> = Promise.resolve()
  let settled = false
  let outcome: JobOutcome = 'error'
  try {
    if (!h) throw new Error(`No handler for job kind ${job.kind}`)
    const jc = makeContext(entry, workerId)
    // AI tokens the handler uses are charged to the person who started the job
    work = Promise.resolve().then(() => withActor(job.userId, () => h(jc)))
    void work.then(
      () => (settled = true),
      () => (settled = true),
    )
    const result = await untilStopped(work, ac.signal)
    jc.check()
    await finishJob(job.id, result ?? null, workerId)
    outcome = 'done'
    log.info('job done', { jobId: job.id, kind: job.kind, ms: Date.now() - entry.startedAt })
  } catch (err) {
    const why = ac.signal.aborted ? stopReason(ac.signal) : err instanceof CancelledError ? ({ kind: 'cancelled' } as const) : undefined
    outcome = why?.kind ?? 'error'
    if (why?.kind === 'shutdown') log.info('job requeued for after the restart', { jobId: job.id, kind: job.kind })
    else if (why?.kind === 'lost') log.warn('job taken over by another worker; dropped here', { jobId: job.id, kind: job.kind })
    else if (why?.kind === 'gone') log.info('job dropped: its rows were deleted', { jobId: job.id, kind: job.kind })
    else if (why?.kind === 'limit') {
      log.warn('job stopped', { jobId: job.id, kind: job.kind, reason: why.message })
      await failJob(job.id, why.message, 'error', workerId).catch(() => undefined)
      // the clips it was making will never finish either
      await failAssetOfJob(job, why.message)
    } else if (why?.kind === 'cancelled') await failJob(job.id, 'Cancelled', 'cancelled', workerId).catch(() => undefined)
    else {
      // the raw error (paths, ffprobe output) stays in the log; people get a sentence without them
      log.error('job failed', { jobId: job.id, kind: job.kind, err })
      await failJob(job.id, publicJobError(job.kind, err), 'error', workerId, rawJobError(err)).catch(() => undefined)
    }
  } finally {
    clearTimeout(limitTimer)
    void afterJob(job, outcome, Date.now() - entry.startedAt, Math.max(entry.peakRss, sampleRss())).catch((err) => log.warn('after-job steps failed', { err, jobId: job.id }))
    running.delete(job.id)
    wakeNow()
    // a job stopped because its clip or space was deleted may have written files since: sweep now, and again when
    // a handler that outlived the grace period finally ends
    if (outcome !== 'done' && outcome !== 'shutdown' && outcome !== 'lost') {
      const sweep = () => void sweepOrphans(job).catch((err) => log.warn('sweeping storage of a deleted clip or space failed', { err, jobId: job.id }))
      if (settled) sweep()
      else {
        sweep()
        void work.then(sweep, sweep)
      }
    }
  }
}

/** Delete what a job left in storage for a workspace or clip that no longer exists. */
export async function sweepOrphans(job: Pick<JobRow, 'id' | 'workspaceId' | 'input'>) {
  const db = ctx().db
  const s = ctx().storage
  const jobRow = await db.select({ id: jobs.id }).from(jobs).where(eq(jobs.id, job.id)).limit(1)
  const ws = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, job.workspaceId)).limit(1)
  // the space was deleted (its jobs go with it)
  if (!ws.length && !jobRow.length) return s.deletePrefix(`ws/${job.workspaceId}/`)
  const assetId = (job.input as { assetId?: unknown } | null)?.assetId
  if (typeof assetId === 'string' && /^[\w-]+$/.test(assetId) && !(await db.select({ id: assets.id }).from(assets).where(eq(assets.id, assetId)).limit(1)).length)
    await s.deletePrefix(`${assetPrefix(job.workspaceId, assetId)}/`)
}

/** Heartbeat our jobs, and drop the ones that were cancelled, taken over by another worker, or deleted. */
async function heartbeat(workerId: string) {
  const now = Date.now()
  const stallMs = ctx().config.jobLimits.stallMs
  if (running.size) {
    const rss = sampleRss()
    for (const r of running.values()) r.peakRss = Math.max(r.peakRss, rss)
  }
  for (const [id, r] of running) {
    if (now - r.lastProgress > stallMs) {
      const what = WHAT[r.job.kind as JobKind] ?? 'This job'
      stop(id, { kind: 'limit', message: `${what} made no progress for ${span(stallMs)} and was stopped. Try again.` })
    }
  }
  const ids = runningJobIds()
  if (!ids.length) return
  await ctx().db.update(jobs).set({ lockedAt: now }).where(and(inArray(jobs.id, ids), eq(jobs.status, 'running'), eq(jobs.lockedBy, workerId)))
  const rows = await ctx().db.select({ id: jobs.id, status: jobs.status, cancel: jobs.cancelRequested, lockedBy: jobs.lockedBy }).from(jobs).where(inArray(jobs.id, ids))
  const byId = new Map(rows.map((r) => [r.id, r]))
  for (const id of ids) {
    const r = byId.get(id)
    if (!r) stop(id, { kind: 'gone' })
    else if (r.cancel || r.status === 'cancelled') stop(id, { kind: 'cancelled' })
    else if (r.status !== 'running' || r.lockedBy !== workerId) stop(id, { kind: 'lost' })
  }
  // a clip deleted some other way (a desktop applying a delete from the cloud) stops its processing too
  const clipOf = new Map<string, string>()
  for (const [id, r] of running) {
    const assetId = (r.job.input as { assetId?: unknown } | null)?.assetId
    if ((r.job.kind === 'asset.process' || r.job.kind === 'ai.transcribe') && typeof assetId === 'string' && !r.ac.signal.aborted) clipOf.set(id, assetId)
  }
  if (!clipOf.size) return
  const present = new Set((await ctx().db.select({ id: assets.id }).from(assets).where(inArray(assets.id, [...new Set(clipOf.values())]))).map((a) => a.id))
  for (const [id, assetId] of clipOf) if (!present.has(assetId)) await cancelJob(id, 'The clip was deleted')
}

/** This process and the tools it runs (ffmpeg, the renderer), in bytes; never throws. */
function sampleRss(): number {
  try {
    return treeRss()
  } catch {
    return 0
  }
}

/**
 * Which jobs this worker may claim now. `concurrency` slots take any job; `quick` more take only quick ones, which
 * also use a free shared slot first. Two long exports can't hold up processing for every new upload.
 */
export function claimable(jobsNow: Iterable<{ kind: string }>, concurrency: number, quick: number): 'any' | 'quick' | 'none' {
  let nQuick = 0
  let nLong = 0
  for (const j of jobsNow) QUICK_KINDS.includes(j.kind as JobKind) ? nQuick++ : nLong++
  if (nLong + Math.max(0, nQuick - quick) < concurrency) return 'any'
  return nLong + nQuick < concurrency + quick ? 'quick' : 'none'
}

export function startWorker(opts: { concurrency: number; quickConcurrency?: number; heartbeatMs?: number; graceMs?: number }) {
  if (started) return
  started = true
  // this start's own flag: a loop from an earlier start still sleeping must not carry on after a restart
  const life = { stopped: false }
  graceMs = opts.graceMs ?? STOP_GRACE_MS
  const quick = opts.quickConcurrency ?? ctx().config.quickJobConcurrency
  const workerId = ctx().instanceId
  Object.assign(loopState, { lastLoopAt: Date.now(), concurrency: opts.concurrency, quick })
  let wakeResolve: (() => void) | undefined
  wakeNow = () => wakeResolve?.()
  onWake(() => wakeResolve?.())
  const offCancel = onCancel((id, why) => stop(id, { kind: why }))

  const loop = async () => {
    if (ctx().database.driver === 'pglite') await recoverStale(0).catch(() => 0) // single process: anything "running" is from a previous run
    while (!life.stopped) {
      loopState.lastLoopAt = Date.now()
      try {
        while (!life.stopped) {
          const room = claimable([...running.values()].map((r) => r.job), opts.concurrency, quick)
          if (room === 'none') break
          const job = await claimNext(workerId, room === 'quick' ? QUICK_KINDS : undefined)
          if (!job) break
          const p = runJob(job, workerId)
          inflight.add(p)
          void p.finally(() => inflight.delete(p))
        }
      } catch (err) {
        log.error('claim failed', { err })
      }
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, 1000)
        wakeResolve = () => {
          clearTimeout(t)
          resolve()
        }
      })
      wakeResolve = undefined
    }
  }
  void loop()

  // heartbeat, the no-progress watchdog and cross-process cancellation
  const hb = setInterval(() => void heartbeat(workerId).catch((err) => log.warn('heartbeat failed', { err })), opts.heartbeatMs ?? 5000)
  const rec = setInterval(() => {
    void recoverStale(90_000, workerId).catch(() => 0)
    // relayed voices: a desktop gone mid-voice, or one that never picked the request up
    void recoverRelays().catch((err) => log.warn('relay recovery failed', { err }))
  }, 30_000)
  // clips that can no longer finish (abandoned uploads, dead or cancelled processing) are marked failed
  const sweep = () => void reconcileAssets().catch((err) => log.warn('asset reconcile failed', { err }))
  const first = setTimeout(sweep, 30_000)
  const recon = setInterval(sweep, 5 * 60_000)
  // temp and render folders a crash left behind (now, and hourly)
  const sweepTmp = () =>
    void sweepTempDirs()
      .then((n) => n && log.info('removed leftover temp folders', { n }))
      .catch((err) => log.warn('temp folder sweep failed', { err }))
  sweepTmp()
  const tmpSweeps = setInterval(sweepTmp, 3600_000)
  tmpSweeps.unref()
  // expired sessions, old finished jobs and spent invites
  const prune = () => {
    void pruneOldRows().catch((err) => log.warn('pruning old rows failed', { err }))
    void pruneUsage().catch((err) => log.warn('pruning usage failed', { err }))
  }
  const firstPrune = setTimeout(prune, 3 * 60_000)
  const pruning = setInterval(prune, 6 * 3600_000)
  // how the videos sent to Publisher did (step 19): asked twice a day, so it is there when shorts are picked
  const askResults = () => void sweepResults().catch((err) => log.warn('asking Publisher for results failed', { err }))
  const firstAsk = setTimeout(askResults, 5 * 60_000)
  const asking = setInterval(askResults, 3600_000)
  // the notices a membership needs (step 31c): looked at hourly, each sent once
  const tellMembers = () => void import('../services/notices').then((n) => n.sweepMembershipNotices()).catch((err) => log.warn('membership notices failed', { err }))
  const firstTell = setTimeout(tellMembers, 4 * 60_000)
  const telling = setInterval(tellMembers, 3600_000)
  firstTell.unref()
  telling.unref()
  // the nightly rehearsal (step 26): its timetable looked at every five minutes
  const rehearse = () => void import('../rehearsal').then((r) => r.rehearsalTick()).catch((err) => log.warn('the rehearsal timetable failed', { err }))
  // first a minute after starting: a release inside the night's hours doesn't wait five more minutes
  const firstRehearse = setTimeout(rehearse, 60_000)
  firstRehearse.unref()
  const rehearsing = setInterval(rehearse, 5 * 60_000)
  rehearsing.unref()
  // the morning report (step 41): one email a day to the operators, once the night is over
  const report = () => void import('../services/morning').then((m) => m.morningTick()).catch((err) => log.warn('the morning report failed', { err }))
  const firstReport = setTimeout(report, 3 * 60_000)
  firstReport.unref()
  const reporting = setInterval(report, 5 * 60_000)
  reporting.unref()
  // backups (step 37): tonight's copy once its hour has come, and the weekly restore check, looked at every ten minutes
  const backUp = () => void import('../services/backups').then((b) => b.backupTick()).catch((err) => log.warn('the backup timetable failed', { err }))
  const firstBackUp = setTimeout(backUp, 2 * 60_000)
  firstBackUp.unref()
  const backingUp = setInterval(backUp, 10 * 60_000)
  backingUp.unref()
  firstAsk.unref()
  asking.unref()
  hb.unref()
  rec.unref()
  first.unref()
  recon.unref()
  firstPrune.unref()
  pruning.unref()
  stopWorkerFn = async () => {
    life.stopped = true
    wakeResolve?.()
    offCancel()
    clearInterval(hb)
    clearInterval(rec)
    clearTimeout(first)
    clearInterval(recon)
    clearInterval(tmpSweeps)
    clearTimeout(firstPrune)
    clearInterval(pruning)
    clearTimeout(firstAsk)
    clearInterval(asking)
    clearTimeout(firstTell)
    clearInterval(telling)
    clearTimeout(firstRehearse)
    clearInterval(rehearsing)
    clearTimeout(firstReport)
    clearInterval(reporting)
    clearTimeout(firstBackUp)
    clearInterval(backingUp)
    // a release stops the night's rehearsal; its line says so
    await import('../rehearsal').then((r) => r.stopRehearsal('the server was stopped for a release')).catch(() => undefined)
    await import('../demos').then((d) => d.stopDemos('the server was stopped for a release')).catch(() => undefined)
    await import('../scoring').then((s) => s.stopScoring('the server was stopped for a release')).catch(() => undefined)
    // a deploy is not a failed attempt: the jobs go back in the queue first, then their processes are stopped
    const ids = runningJobIds()
    await requeueForShutdown(ids, workerId).catch((err) => log.warn('requeue on shutdown failed', { err }))
    for (const id of ids) stop(id, { kind: 'shutdown' })
    // a moment for handlers to wind down (a clip put back to processing) before the database closes
    await Promise.race([Promise.allSettled([...inflight]), new Promise((r) => setTimeout(r, 2000).unref())])
  }
  log.info('worker started', { workerId, concurrency: opts.concurrency, quick })
}

let stopWorkerFn: (() => Promise<void>) | undefined
/** Stop claiming, requeue this worker's running jobs without counting an attempt, and stop them. */
export async function stopWorker() {
  const fn = stopWorkerFn
  stopWorkerFn = undefined
  started = false
  await fn?.()
}
