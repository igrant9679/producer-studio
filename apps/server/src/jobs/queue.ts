// Postgres-backed job queue: enqueue, claim (FOR UPDATE SKIP LOCKED), progress, finish, cancel, stale recovery.
import { and, desc, eq, inArray, lt, ne, sql } from 'drizzle-orm'
import type { Job, JobKind } from '@producer/core'
import { ctx } from '../context'
import { jobs } from '../db/schema'
import { jobDto } from '../dto'
import { newId } from '../ids'
import { ASSET_ERRORS, failAssetOfJob } from '../services/asset-recovery'
import { scrubPaths } from './errors'
import { jobEnded } from '../services/notify'

export type JobRow = typeof jobs.$inferSelect

export function emitJob(j: JobRow) {
  const dto = jobDto(j)
  // results (transcripts, scripts) can be large; other processes reload by id
  ctx().bus.publish(j.workspaceId, 'job', dto, { id: j.id, inline: j.result == null ? dto : undefined })
  // A-8: the person who started it hears about the end by email, if they chose to
  if (j.status === 'done' || j.status === 'error') void jobEnded(j)
}

export async function enqueue(kind: JobKind, input: Record<string, unknown>, meta: { workspaceId: string; userId: string; projectId?: string | null; message?: string }): Promise<JobRow> {
  const now = Date.now()
  const [row] = await ctx()
    .db.insert(jobs)
    .values({
      id: newId('j'),
      kind,
      status: 'queued',
      progress: 0,
      message: meta.message ?? 'Queued',
      input,
      workspaceId: meta.workspaceId,
      userId: meta.userId,
      projectId: meta.projectId ?? null,
      createdAt: now,
      updatedAt: now,
    })
    .returning()
  emitJob(row)
  wakeWorkers()
  return row
}

let wake: (() => void) | undefined
export function onWake(fn: () => void) {
  wake = fn
}
function wakeWorkers() {
  wake?.()
}

/**
 * Atomically claim the next queued job (of `kinds`, when given: a lane). Fair share (P-3): within the lane, the
 * space with the fewest jobs of that lane running goes first, then the oldest job; so one space's pile of exports
 * can't make every other space wait behind it. `workspaces` limits the claim to those spaces (tests on a shared
 * database). A recipe's recordings (up to twenty at once) go after other waiting work and leave a slot free
 * (recipeSlots), so an export asked for in the meantime isn't behind hours of them. Claims take turns (a transaction-level advisory lock): two workers claiming at the same moment would
 * otherwise both count the running jobs before either claim commits, and give one space two slots in one round. The
 * second claim's statement starts after the first committed, so it sees that job running.
 */
export const CLAIM_LOCK_KEY = 74318

/** How many recipe recordings run at once, whoever's: every shared slot but one (at least one). */
export const recipeSlots = (concurrency = ctx().config.workerConcurrency) => Math.max(1, concurrency - 1)

export async function claimNext(workerId: string, kinds?: readonly JobKind[], opts: { workspaces?: readonly string[] } = {}): Promise<JobRow | null> {
  const now = Date.now()
  const list = (xs: readonly string[]) => sql.join(xs.map((x) => sql`${x}`), sql`, `)
  const lane = (col: string) => (kinds ? sql`AND ${sql.raw(col)} IN (${list(kinds)})` : sql``)
  const only = opts.workspaces ? sql`AND q.workspace_id IN (${opts.workspaces.length ? list(opts.workspaces) : sql`NULL`})` : sql``
  const rows = await ctx().db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(${CLAIM_LOCK_KEY})`)
    return (
      tx
        .update(jobs)
        .set({ status: 'running', lockedBy: workerId, lockedAt: now, startedAt: now, updatedAt: now, attempts: sql`${jobs.attempts} + 1`, message: 'Starting' })
        // voice.relay jobs are claimed by the owning desktop over /api/voice/relay/claim, never by a local worker
        .where(
          eq(
            jobs.id,
            sql`(SELECT q.id FROM jobs q
          LEFT JOIN (SELECT r.workspace_id, count(*) AS n FROM jobs r WHERE r.status = 'running' AND r.kind <> 'voice.relay' ${lane('r.kind')} GROUP BY r.workspace_id) busy ON busy.workspace_id = q.workspace_id
          WHERE q.status = 'queued' AND q.kind <> 'voice.relay' ${lane('q.kind')} ${only}
            AND (q.kind <> 'recipe.run' OR (SELECT count(*) FROM jobs b WHERE b.status = 'running' AND b.kind = 'recipe.run') < ${recipeSlots()})
          ORDER BY coalesce(busy.n, 0), (q.kind = 'recipe.run'), q.created_at, q.id
          LIMIT 1 FOR UPDATE OF q SKIP LOCKED)`,
          ),
        )
        .returning()
    )
  })
  return rows[0] ?? null
}

export async function getJob(id: string): Promise<JobRow | null> {
  return (await ctx().db.select().from(jobs).where(eq(jobs.id, id)).limit(1))[0] ?? null
}

/** The newest job of this kind still queued or running for a project (one that was stopped is 'cancelled' already). */
export async function activeJob(projectId: string, kind: JobKind): Promise<JobRow | null> {
  const rows = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.projectId, projectId), eq(jobs.kind, kind), inArray(jobs.status, ['queued', 'running'])))
    .orderBy(desc(jobs.createdAt))
    .limit(1)
  return rows[0] ?? null
}

/** Running, and (when given) still held by `lockedBy`: a worker that lost its lock writes nothing more. */
const runningBy = (id: string, lockedBy?: string) => and(eq(jobs.id, id), eq(jobs.status, 'running'), lockedBy ? eq(jobs.lockedBy, lockedBy) : undefined)

export async function updateProgress(id: string, progress: number, message?: string, lockedBy?: string): Promise<JobRow | null> {
  const rows = await ctx()
    .db.update(jobs)
    .set({ progress, ...(message !== undefined ? { message } : {}), updatedAt: Date.now(), lockedAt: Date.now() })
    .where(runningBy(id, lockedBy))
    .returning()
  if (rows[0]) emitJob(rows[0])
  return rows[0] ?? null
}

export async function finishJob(id: string, result: unknown, lockedBy?: string): Promise<JobRow | null> {
  const rows = await ctx()
    .db.update(jobs)
    .set({ status: 'done', progress: 1, message: 'Done', result: result as never, updatedAt: Date.now(), lockedBy: null })
    .where(runningBy(id, lockedBy))
    .returning()
  if (rows[0]) emitJob(rows[0])
  return rows[0] ?? null
}

/**
 * End a running job. The error is shown to people, so any file path in it is dropped; `detail`, the raw error, is kept
 * on the job for operators (and callers log it).
 */
export async function failJob(id: string, error: string, status: 'error' | 'cancelled' = 'error', lockedBy?: string, detail?: string): Promise<JobRow | null> {
  const rows = await ctx()
    .db.update(jobs)
    .set({ status, error: scrubPaths(error).slice(0, 4000), ...(detail !== undefined ? { errorDetail: detail.slice(0, 8000) } : {}), message: status === 'cancelled' ? 'Cancelled' : 'Failed', updatedAt: Date.now(), lockedBy: null })
    .where(runningBy(id, lockedBy))
    .returning()
  if (rows[0]) emitJob(rows[0])
  return rows[0] ?? null
}

/** Cancel: queued jobs end immediately; running ones are flagged and the worker aborts them. */
export async function cancelJob(id: string, error = 'Cancelled by user'): Promise<JobRow | null> {
  const now = Date.now()
  const rows = await ctx()
    .db.update(jobs)
    .set({ status: 'cancelled', cancelRequested: true, message: 'Cancelled', error, updatedAt: now, lockedBy: null })
    .where(and(eq(jobs.id, id), sql`${jobs.status} IN ('queued', 'running')`))
    .returning()
  const row = rows[0] ?? (await getJob(id))
  if (rows[0]) {
    emitJob(rows[0])
    cancelHooks.forEach((h) => h(id, 'cancelled'))
    // a queued asset.process job never runs its own error path: its clip would stay "processing" for good
    await failAssetOfJob(rows[0], ASSET_ERRORS.cancelled)
  }
  return row
}

/**
 * An operator runs a job again (P-10): a failed, cancelled or stuck running one goes back in the queue as it is (same
 * id, same input), its attempts counted from zero. A worker still holding it drops it at its next heartbeat.
 */
export async function requeueJob(id: string, message = 'Requeued by an operator'): Promise<JobRow | null> {
  const rows = await ctx()
    .db.update(jobs)
    .set({ status: 'queued', lockedBy: null, lockedAt: null, cancelRequested: false, progress: 0, attempts: 0, error: null, message, updatedAt: Date.now() })
    .where(and(eq(jobs.id, id), sql`${jobs.status} IN ('error', 'cancelled', 'running')`, ne(jobs.kind, 'voice.relay')))
    .returning()
  if (!rows[0]) return null
  emitJob(rows[0])
  wakeWorkers()
  return rows[0]
}

/** Clip deleted: its processing and transcription jobs (queued or running) stop; nothing is left to work on. */
export async function cancelJobsOfAsset(assetId: string): Promise<void> {
  const open = await ctx()
    .db.select({ id: jobs.id })
    .from(jobs)
    .where(and(sql`${jobs.input}->>'assetId' = ${assetId}`, sql`${jobs.status} IN ('queued', 'running')`, sql`${jobs.kind} IN ('asset.process', 'ai.transcribe')`))
  for (const j of open) await cancelJob(j.id, 'The clip was deleted')
}

/** Job rows were deleted with their workspace: a worker in this process stops them now (others at their next heartbeat). */
export function jobsDeleted(ids: string[]) {
  for (const id of ids) cancelHooks.forEach((h) => h(id, 'gone'))
}

const cancelHooks = new Set<(id: string, why: 'cancelled' | 'gone') => void>()
export function onCancel(fn: (id: string, why: 'cancelled' | 'gone') => void) {
  cancelHooks.add(fn)
  return () => cancelHooks.delete(fn)
}

export const WORKER_GAVE_UP = 'The server running this job stopped responding three times, so it was stopped. Try again.'

/**
 * Requeue one stale running job (or error it after 3 attempts), only if it's still exactly as it was seen: a
 * worker that heartbeat meanwhile keeps its job, and two recoveries never both requeue it.
 */
export async function recoverJob(j: JobRow): Promise<boolean> {
  const giveUp = j.attempts >= 3
  const rows = await ctx()
    .db.update(jobs)
    .set(giveUp ? { status: 'error', error: WORKER_GAVE_UP, message: 'Failed', lockedBy: null, updatedAt: Date.now() } : { status: 'queued', lockedBy: null, lockedAt: null, message: 'Requeued', updatedAt: Date.now() })
    .where(and(eq(jobs.id, j.id), eq(jobs.status, 'running'), sql`${jobs.lockedBy} IS NOT DISTINCT FROM ${j.lockedBy}`, sql`${jobs.lockedAt} IS NOT DISTINCT FROM ${j.lockedAt}`))
    .returning()
  if (!rows[0]) return false
  emitJob(rows[0])
  // giving up on the job must not leave its clip "processing" forever
  if (giveUp) await failAssetOfJob(rows[0], ASSET_ERRORS.workerGaveUp)
  return true
}

/** This worker is shutting down (a deploy): its running jobs go back in the queue, and the run doesn't count as an attempt. */
export async function requeueForShutdown(ids: string[], workerId: string): Promise<number> {
  if (!ids.length) return 0
  const rows = await ctx()
    .db.update(jobs)
    .set({ status: 'queued', lockedBy: null, lockedAt: null, progress: 0, attempts: sql`greatest(${jobs.attempts} - 1, 0)`, message: 'Requeued: the server is restarting', updatedAt: Date.now() })
    .where(and(inArray(jobs.id, ids), eq(jobs.status, 'running'), eq(jobs.lockedBy, workerId)))
    .returning()
  rows.forEach(emitJob)
  return rows.length
}

/**
 * Requeue running jobs whose worker stopped heartbeating (or error them after 3 attempts). Not relayed voices: a
 * desktop holds those on its own lease (recoverRelays in routes/voice.ts).
 */
export async function recoverStale(staleMs: number, exceptWorker?: string): Promise<number> {
  const cutoff = Date.now() - staleMs
  const stale = await ctx()
    .db.select()
    .from(jobs)
    .where(and(eq(jobs.status, 'running'), ne(jobs.kind, 'voice.relay'), lt(jobs.lockedAt, cutoff)))
  let n = 0
  for (const j of stale) {
    if (exceptWorker && j.lockedBy === exceptWorker) continue
    if (await recoverJob(j)) n++
  }
  return n
}

export async function isCancelRequested(id: string): Promise<boolean> {
  const j = await getJob(id)
  return !j || j.cancelRequested || j.status === 'cancelled'
}

export type { Job }
