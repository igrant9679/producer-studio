// How many free trials run at once (roadmap step 40, the owner's answer of 26 Dec 2026: "Let's only allow 5 trials").
// TRIAL_PLACES trials (default 5; 0 = no limit) have the server's AI at the same time. A trial holds its place for its
// 14 days, or until its membership is paid for or ends. One that begins while every place is taken still gets its
// account and space, and everything that needs no AI: only its 14 days and its AI wait (trial_waiting_since), first come
// first served. A place that opens goes to whoever has waited longest, by itself (fillPlaces: after any membership
// change, and hourly with the notices); an operator can also start one at once (Operator → Memberships).
// The nightly rehearsal's own trial member holds no place and never waits.
import { and, asc, eq, gt, inArray, isNotNull, isNull, ne, or } from 'drizzle-orm'
import { TRIAL_DAYS, trialEndsAt, type TrialRow, type TrialsView } from '@producer/core'
import { ctx } from '../context'
import { workspacePlans, workspaces } from '../db/schema'
import { log } from '../log'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'

type PlanRow = typeof workspacePlans.$inferSelect

/** A trial whose 14 days haven't begun because every place was taken. */
export const isWaiting = (p: Pick<PlanRow, 'status' | 'trialStartedAt' | 'trialWaitingSince'>) => p.status === 'trialing' && p.trialStartedAt == null && p.trialWaitingSince != null

/** One at a time: two sign-ups at once must not both take the last place. One process serves the API. */
let queue: Promise<unknown> = Promise.resolve()
export function inPlaces<T>(work: () => Promise<T>): Promise<T> {
  const run = queue.catch(() => undefined).then(work)
  queue = run.catch(() => undefined)
  return run
}

/** Trials running now, of spaces that still exist. */
async function running(now: number): Promise<PlanRow[]> {
  const rows = await ctx()
    .db.select({ p: workspacePlans })
    .from(workspacePlans)
    .innerJoin(workspaces, eq(workspaces.id, workspacePlans.workspaceId))
    .where(
      and(
        eq(workspacePlans.status, 'trialing'),
        ne(workspacePlans.externalId, REHEARSAL_TRIAL_ID),
        or(gt(workspacePlans.trialStartedAt, now - TRIAL_DAYS * 86_400_000), and(isNull(workspacePlans.trialStartedAt), isNull(workspacePlans.trialWaitingSince), gt(workspacePlans.createdAt, now - TRIAL_DAYS * 86_400_000))),
      ),
    )
  return rows.map((r) => r.p)
}

async function waiting(): Promise<PlanRow[]> {
  const rows = await ctx()
    .db.select({ p: workspacePlans })
    .from(workspacePlans)
    .innerJoin(workspaces, eq(workspaces.id, workspacePlans.workspaceId))
    .where(and(eq(workspacePlans.status, 'trialing'), isNull(workspacePlans.trialStartedAt), isNotNull(workspacePlans.trialWaitingSince)))
    .orderBy(asc(workspacePlans.trialWaitingSince), asc(workspacePlans.workspaceId))
  return rows.map((r) => r.p)
}

/** Begin a waiting trial's 14 days now. False when it wasn't waiting any more. */
async function begin(workspaceId: string, now: number): Promise<boolean> {
  const done = await ctx()
    .db.update(workspacePlans)
    .set({ trialStartedAt: now, updatedAt: now })
    .where(and(eq(workspacePlans.workspaceId, workspaceId), eq(workspacePlans.status, 'trialing'), isNull(workspacePlans.trialStartedAt), isNotNull(workspacePlans.trialWaitingSince)))
    .returning({ id: workspacePlans.workspaceId })
  if (!done.length) return false
  const { forgetPlan } = await import('./membership')
  forgetPlan(workspaceId)
  // its open windows show the trial from now
  ctx().bus.publish(workspaceId, 'workspace', { id: workspaceId, deleted: false })
  log.info('a waiting trial started', { workspaceId })
  return true
}

/** Give the open places to those waiting, longest first (call it inside inPlaces). Returns how many places are left. */
async function fill(now: number): Promise<number> {
  const max = ctx().config.trialPlaces
  const queued = await waiting()
  if (!max) {
    for (const p of queued) await begin(p.workspaceId, now)
    return Infinity
  }
  let free = Math.max(0, max - (await running(now)).length)
  for (const p of queued) {
    if (free <= 0) break
    if (await begin(p.workspaceId, now)) free--
  }
  return free
}

export const fillPlaces = (now = Date.now()): Promise<number> => inPlaces(() => fill(now))

/** Whether a trial that begins now has a place, after those already waiting have had theirs (inside inPlaces). */
export async function placeFor(externalId: string, now: number): Promise<boolean> {
  return externalId === REHEARSAL_TRIAL_ID || (await fill(now)) > 0
}

/** An operator lets a waiting trial start now, past the limit. False when it isn't waiting. */
export const startTrialNow = (workspaceId: string, now = Date.now()): Promise<boolean> => inPlaces(() => begin(workspaceId, now))

/** The places and who has them, for Operator → Memberships and the notices. */
export async function trialsView(now = Date.now()): Promise<TrialsView> {
  const { ownerEmails } = await import('./notices')
  const { trialAiOf } = await import('./membership')
  const [on, queued] = [await running(now), await waiting()]
  const all = [...on.sort((a, b) => (a.trialStartedAt ?? a.createdAt) - (b.trialStartedAt ?? b.createdAt)), ...queued]
  const ids = all.map((p) => p.workspaceId)
  const owners = await ownerEmails(ids)
  const names = new Map(ids.length ? (await ctx().db.select({ id: workspaces.id, name: workspaces.name }).from(workspaces).where(inArray(workspaces.id, ids))).map((w) => [w.id, w.name]) : [])
  const rows: TrialRow[] = []
  for (const p of all) {
    const start = p.trialStartedAt ?? p.createdAt
    const ai = isWaiting(p) ? null : await trialAiOf(p.workspaceId, p)
    rows.push({
      workspaceId: p.workspaceId,
      name: names.get(p.workspaceId) ?? '',
      plan: p.plan,
      owners: owners.get(p.workspaceId) ?? [],
      ...(p.email ? { email: p.email } : {}),
      ...(isWaiting(p) ? { waitingSince: p.trialWaitingSince! } : { startedAt: start, endsAt: trialEndsAt(start) }),
      usedUsd: Math.round((ai?.usedUsd ?? 0) * 100) / 100,
      limitUsd: ctx().config.trialAiUsd,
    })
  }
  return { places: ctx().config.trialPlaces, taken: on.length, waiting: queued.length, trials: rows }
}
