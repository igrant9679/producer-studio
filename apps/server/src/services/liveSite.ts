// What happens on the live site (roadmap step 25): the rows behind the Operator page's Live site tab. Only what the
// server keeps anyway is read (jobs, uploads, exports, share links, usage totals, agent keys), and only plain columns:
// kinds, states, times, lengths and which space. No names, titles, words or files leave here; failures carry the
// sentence the person saw, which core's plainReason strips of anything quoted. The adding up is core/liveSite.ts.
// Producer's own spaces (the nightly rehearsal's, the demo videos') are left out: their jobs are the server's, not members'.
import { and, eq, gte, inArray, isNotNull, ne, notInArray, sql } from 'drizzle-orm'
import { LIVE_WEEKS, WEEK_MS, summariseLiveSite, type FunnelStep, type LiveSite, type LiveSpaceRow, type LiveTrialRow, type SpaceWeek } from '@producer/core'
import { ctx } from '../context'
import { agentKeys, assets, exportsTable, jobs, projects, shareLinks, spaceSettings, usageDaily, workspacePlans, workspaces } from '../db/schema'
import { utcDay } from './metering'
import { HOUSE_SPACES } from './house'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'

/** The space ids a lookup found. */
const setOf = (rows: Array<{ id: string | null }>) => new Set(rows.map((r) => r.id).filter((x): x is string => Boolean(x)))

/** Spaces that are Producer's own: the house spaces, and the rehearsal's trial member (step 41c), signed up like anybody. */
export async function leftOut(): Promise<string[]> {
  const trial = await ctx().db.select({ id: workspacePlans.workspaceId }).from(workspacePlans).where(eq(workspacePlans.externalId, REHEARSAL_TRIAL_ID))
  return [...HOUSE_SPACES, ...trial.map((t) => t.id)]
}

export async function liveSite(now = Date.now()): Promise<LiveSite> {
  const db = ctx().db
  const out = await leftOut()
  const since = now - LIVE_WEEKS * WEEK_MS
  const fromDay = utcDay(since)

  const jobRows = await db
    .select({ kind: jobs.kind, status: jobs.status, workspaceId: jobs.workspaceId, createdAt: jobs.createdAt })
    .from(jobs)
    .where(and(gte(jobs.createdAt, since), notInArray(jobs.workspaceId, out)))
  const failures = await db
    .select({ kind: jobs.kind, error: jobs.error, at: jobs.updatedAt })
    .from(jobs)
    .where(and(eq(jobs.status, 'error'), gte(jobs.createdAt, since), notInArray(jobs.workspaceId, out)))
  const waits = await db
    .select({ startedAt: jobs.startedAt, waitMs: jobs.waitMs })
    .from(jobs)
    .where(and(gte(jobs.startedAt, since), isNotNull(jobs.waitMs), notInArray(jobs.workspaceId, out)))
  const exportRows = await db
    .select({ runMs: jobs.runMs, seconds: exportsTable.duration })
    .from(exportsTable)
    .innerJoin(jobs, eq(jobs.id, exportsTable.jobId))
    .where(and(gte(exportsTable.createdAt, since), eq(jobs.kind, 'export.render'), eq(jobs.status, 'done'), isNotNull(jobs.runMs), notInArray(jobs.workspaceId, out)))
  const uploads = await db
    .select({ workspaceId: assets.workspaceId, createdAt: assets.createdAt, seconds: sql<number | null>`(${assets.meta}->>'duration')::double precision` })
    .from(assets)
    .where(and(eq(assets.origin, 'upload'), gte(assets.createdAt, since), notInArray(assets.workspaceId, out)))
  const day = (metric: 'clip.count' | 'agent.calls') =>
    db
      .select({ day: usageDaily.day, workspaceId: usageDaily.workspaceId, amount: sql<number>`sum(${usageDaily.amount})` })
      .from(usageDaily)
      .where(and(eq(usageDaily.metric, metric), gte(usageDaily.day, fromDay), notInArray(usageDaily.workspaceId, out)))
      .groupBy(usageDaily.day, usageDaily.workspaceId)
  const clips = await day('clip.count')
  const agentCalls = await day('agent.calls')
  const [connected] = await db.select({ n: sql<number>`count(distinct ${agentKeys.workspaceId})` }).from(agentKeys)

  // where new spaces stop: each step looked up for the spaces made in the four weeks
  // (the rehearsal's own trial member, step 31e, isn't a new space either)
  const fresh = await db
    .select({ id: workspaces.id, createdAt: workspaces.createdAt })
    .from(workspaces)
    .where(and(gte(workspaces.createdAt, since), notInArray(workspaces.id, out)))
  const ids = fresh.map((w) => w.id)
  const steps = new Map<FunnelStep, Set<string>>()
  if (ids.length) {
    steps.set('uploaded', setOf(await db.selectDistinct({ id: assets.workspaceId }).from(assets).where(and(inArray(assets.workspaceId, ids), eq(assets.origin, 'upload')))))
    // every new space comes with a sample project (services/onboarding.ts): that one isn't the person starting a video
    steps.set(
      'project',
      setOf(
        await db
          .selectDistinct({ id: projects.workspaceId })
          .from(projects)
          .leftJoin(spaceSettings, eq(spaceSettings.workspaceId, projects.workspaceId))
          .where(
            and(
              inArray(projects.workspaceId, ids),
              eq(projects.isTemplate, false),
              sql`${projects.id} IS DISTINCT FROM (${spaceSettings.doc}->>'sampleProjectId')`,
            ),
          ),
      ),
    )
    steps.set('exported', setOf(await db.selectDistinct({ id: exportsTable.workspaceId }).from(exportsTable).where(inArray(exportsTable.workspaceId, ids))))
    const shared = new Set<string>([
      ...setOf(await db.selectDistinct({ id: exportsTable.workspaceId }).from(exportsTable).where(and(inArray(exportsTable.workspaceId, ids), isNotNull(exportsTable.published)))),
      ...setOf(
        await db
          .selectDistinct({ id: projects.workspaceId })
          .from(shareLinks)
          .innerJoin(projects, eq(projects.id, shareLinks.projectId))
          .where(inArray(projects.workspaceId, ids)),
      ),
      ...setOf(await db.selectDistinct({ id: jobs.workspaceId }).from(jobs).where(and(inArray(jobs.workspaceId, ids), eq(jobs.kind, 'publisher.pictures'), eq(jobs.status, 'done')))),
    ])
    steps.set('shared', shared)
  }
  // free trials begun in the four weeks, apart (step 31d): their first export, and whether one was downloaded or sent
  const trialPlans = await db
    .select({ id: workspacePlans.workspaceId, startedAt: workspacePlans.trialStartedAt })
    .from(workspacePlans)
    .where(and(isNotNull(workspacePlans.trialStartedAt), gte(workspacePlans.trialStartedAt, since), ne(workspacePlans.externalId, REHEARSAL_TRIAL_ID)))
  const trialIds = trialPlans.map((t) => t.id)
  const trials: LiveTrialRow[] = []
  if (trialIds.length) {
    const firsts = new Map(
      (await db.select({ id: exportsTable.workspaceId, at: sql<number>`min(${exportsTable.createdAt})` }).from(exportsTable).where(inArray(exportsTable.workspaceId, trialIds)).groupBy(exportsTable.workspaceId)).map((r) => [r.id, Number(r.at)]),
    )
    const downloaded = setOf(await db.selectDistinct({ id: usageDaily.workspaceId }).from(usageDaily).where(and(inArray(usageDaily.workspaceId, trialIds), eq(usageDaily.metric, 'export.downloads'))))
    const sent = new Set<string>([
      ...setOf(await db.selectDistinct({ id: exportsTable.workspaceId }).from(exportsTable).where(and(inArray(exportsTable.workspaceId, trialIds), isNotNull(exportsTable.published)))),
      ...setOf(await db.selectDistinct({ id: projects.workspaceId }).from(shareLinks).innerJoin(projects, eq(projects.id, shareLinks.projectId)).where(inArray(projects.workspaceId, trialIds))),
      ...setOf(await db.selectDistinct({ id: jobs.workspaceId }).from(jobs).where(and(inArray(jobs.workspaceId, trialIds), eq(jobs.kind, 'publisher.pictures'), eq(jobs.status, 'done')))),
    ])
    for (const t of trialPlans) trials.push({ startedAt: t.startedAt!, firstVideoAt: firsts.get(t.id) ?? null, downloaded: downloaded.has(t.id), sent: sent.has(t.id) })
  }
  const spaces: LiveSpaceRow[] = fresh.map((w) => ({
    createdAt: w.createdAt,
    steps: Object.fromEntries([...steps].map(([k, set]) => [k, set.has(w.id)])) as LiveSpaceRow['steps'],
  }))

  return summariseLiveSite({
    now,
    jobs: jobRows,
    failures: failures.map((f) => ({ kind: f.kind, error: f.error, at: f.at })),
    uploads,
    clips: clips.map((r) => ({ ...r, amount: Number(r.amount) })),
    agentCalls: agentCalls.map((r) => ({ ...r, amount: Number(r.amount) })),
    agentsConnected: Number(connected?.n ?? 0),
    exports: exportRows.map((r) => ({ runMs: Number(r.runMs), seconds: Number(r.seconds) })),
    waits: waits.filter((w) => w.startedAt != null).map((w) => ({ startedAt: w.startedAt!, waitMs: Number(w.waitMs) })),
    spaces,
    trials,
    keptDays: ctx().config.retention.jobDays,
  })
}

/** For the operator's person page: each of these spaces' last 7 days, counts only. */
export async function spaceWeeks(workspaceIds: string[], now = Date.now()): Promise<Map<string, SpaceWeek>> {
  const out = new Map<string, SpaceWeek>(workspaceIds.map((id) => [id, { jobs: 0, failed: 0, exports: 0 }]))
  if (!workspaceIds.length) return out
  const db = ctx().db
  const since = now - WEEK_MS
  const js = await db
    .select({ id: jobs.workspaceId, n: sql<number>`count(*)`, failed: sql<number>`count(*) filter (where ${jobs.status} = 'error')` })
    .from(jobs)
    .where(and(inArray(jobs.workspaceId, workspaceIds), gte(jobs.createdAt, since)))
    .groupBy(jobs.workspaceId)
  for (const r of js) Object.assign(out.get(r.id)!, { jobs: Number(r.n), failed: Number(r.failed) })
  const ex = await db
    .select({ id: exportsTable.workspaceId, n: sql<number>`count(*)` })
    .from(exportsTable)
    .where(and(inArray(exportsTable.workspaceId, workspaceIds), gte(exportsTable.createdAt, since)))
    .groupBy(exportsTable.workspaceId)
  for (const r of ex) out.get(r.id)!.exports = Number(r.n)
  return out
}
