// The morning report's facts and its sending (roadmap step 41; the words and when it is due are core/morning.ts). The
// worker looks every five minutes: from 7:00 Eastern once the night's rehearsal and backup are over, and by 8:30
// whatever has happened. One a day, claimed in membership_notices as the members' notices are, so a restart or a second
// server never sends it twice, and given back when no mail went out. It covers what happened since the one before.
// For the operators only (OPERATOR_MAIL_TO, else OPERATOR_EMAILS); nothing is sent while mail is off. It says spaces' names, never addresses, words or
// files, and a failed job's reason with anything quoted taken out.
import { and, asc, desc, eq, gte, inArray, isNotNull, like, ne, notInArray, sql } from 'drizzle-orm'
import { WEEK_MS, backupProblem, easternClock, morningDue, morningReport, type ExportMade, type MorningFacts, type RehearsalNight } from '@producer/core'
import { ctx } from '../context'
import { assets, exportsTable, jobs, membershipNotices, rehearsalNights, websiteCalls, workspacePlans, workspaces } from '../db/schema'
import { friendlyKind } from '../jobs/errors'
import { mailEnabled } from '../mail'
import { compose } from '../mail/messages'
import { rehearsalOff, rehearsalRunning, rehearsalView, toNight } from '../rehearsal'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'
import { backupsOff, backupsView } from './backups'
import { leftOut } from './liveSite'
import { once } from './notices'
import { operatorMailTo } from './operator'
import { checkPackages, chromeBehind } from './packages'
import { unansweredProblems } from './problems'
import { isWaiting, trialsView } from './trials'

const DAY_MS = 86_400_000
/** What the report is claimed under: no space has this id. */
const OPERATORS = 'operators'
const KEY = 'morning:'

/** When the last report went out, a week back at most; a day ago when there was none. */
async function lastSent(now: number): Promise<number> {
  const [r] = await ctx()
    .db.select({ at: membershipNotices.sentAt })
    .from(membershipNotices)
    .where(and(eq(membershipNotices.workspaceId, OPERATORS), like(membershipNotices.key, `${KEY}%`)))
    .orderBy(desc(membershipNotices.sentAt))
    .limit(1)
  return Math.max(now - WEEK_MS, r?.at ?? now - DAY_MS)
}

export async function morningFacts(now = Date.now(), get: typeof fetch = fetch): Promise<MorningFacts> {
  const db = ctx().db
  const { day } = easternClock(now)
  const since = await lastSent(now)
  const out = await leftOut()
  const nights = (await db.select().from(rehearsalNights).orderBy(asc(rehearsalNights.day))).map(toNight)
  const off = rehearsalOff()
  const view = await rehearsalView()
  const made = await db
    .select({ space: workspaces.name, ms: jobs.runMs, seconds: exportsTable.duration, at: exportsTable.createdAt, made: sql<ExportMade | null>`${jobs.result}->'made'` })
    .from(exportsTable)
    .innerJoin(jobs, eq(jobs.id, exportsTable.jobId))
    .innerJoin(workspaces, eq(workspaces.id, exportsTable.workspaceId))
    .where(and(gte(exportsTable.createdAt, now - 4 * WEEK_MS), eq(jobs.kind, 'export.render'), isNotNull(jobs.runMs), notInArray(exportsTable.workspaceId, out)))
    .orderBy(asc(exportsTable.createdAt))
  // the rehearsal's own are in it: on a quiet week they are what tells how the server is doing (`keep`: nothing was heard)
  const heard = await db
    .select({ space: workspaces.name, ms: jobs.runMs, seconds: sql<number>`(${assets.meta}->>'duration')::float`, at: jobs.updatedAt })
    .from(jobs)
    .innerJoin(assets, eq(assets.id, sql`${jobs.input}->>'assetId'`))
    .innerJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    .where(and(eq(jobs.kind, 'ai.transcribe'), eq(jobs.status, 'done'), gte(jobs.updatedAt, now - 4 * WEEK_MS), isNotNull(jobs.runMs), sql`(${assets.meta}->>'duration')::float >= 30`, sql`${jobs.input}->>'keep' IS NULL`))
    .orderBy(asc(jobs.updatedAt))
  const joined = await db
    .select({ space: workspaces.name, p: workspacePlans })
    .from(workspacePlans)
    .innerJoin(workspaces, eq(workspaces.id, workspacePlans.workspaceId))
    .where(and(gte(workspacePlans.createdAt, since), ne(workspacePlans.externalId, REHEARSAL_TRIAL_ID), inArray(workspacePlans.status, ['trialing', 'active'])))
    .orderBy(asc(workspacePlans.createdAt))
  const failed = await db
    .select({ space: workspaces.name, kind: jobs.kind, error: jobs.error })
    .from(jobs)
    .innerJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    .where(and(eq(jobs.status, 'error'), gte(jobs.updatedAt, since), notInArray(jobs.workspaceId, out)))
    .orderBy(asc(jobs.updatedAt))
  const [refused] = await db
    .select({ n: sql<number>`coalesce(sum(${websiteCalls.times}), 0)::int` })
    .from(websiteCalls)
    // 401 wasn't the website's own; 404 on a change is answered by a sign-up
    .where(and(gte(websiteCalls.at, since), inArray(websiteCalls.kind, ['signup', 'change']), gte(websiteCalls.status, 400), notInArray(websiteCalls.status, [401, 404])))
  const backups = await backupsView()
  const trials = await trialsView(now)
  const [holes, behind] = await Promise.all([checkPackages(get), chromeBehind(get)])
  return {
    day,
    night: nights.find((n) => n.day === day) ?? null,
    before: nights.filter((n): n is RehearsalNight => n.day < day),
    ...(off ? { nightOff: off } : {}),
    monthUsd: view.monthUsd,
    capUsd: view.capUsd,
    runsOut: view.runsOut ?? null,
    exports: made.map((e) => ({ space: e.space, ms: Number(e.ms), seconds: e.seconds, fresh: e.at >= since, ...(e.made ? { made: e.made } : {}) })),
    heard: heard.map((h) => ({ space: h.space, ms: Number(h.ms), seconds: Number(h.seconds), fresh: h.at >= since })),
    backup: { ...(backups.off ? { off: backups.off } : {}), problem: backupProblem(backups, now), run: backups.runs.find((r) => r.day === day) ?? null },
    joined: joined.map((j) => ({ space: j.space, trial: j.p.status === 'trialing', waiting: isWaiting(j.p) })),
    places: trials.places,
    taken: trials.taken,
    waiting: trials.waiting,
    failed: failed.map((j) => ({ space: j.space, what: friendlyKind(j.kind), error: j.error })),
    refused: Number(refused?.n ?? 0),
    problems: await unansweredProblems(),
    ...(holes ? { holes } : {}),
    ...(behind !== undefined ? { chromeBehind: behind } : {}),
  }
}

/** Whether last night's rehearsal and backup are both behind us. */
async function nightOver(day: string): Promise<boolean> {
  if (!rehearsalOff()) {
    if (rehearsalRunning()) return false
    const [n] = await ctx().db.select({ status: rehearsalNights.status }).from(rehearsalNights).where(eq(rehearsalNights.day, day)).limit(1)
    if (!n || n.status === 'running') return false
  }
  return !!backupsOff() || (await backupsView()).runs.some((r) => r.day === day)
}

/** The worker's look: send today's report when it is due. True when it went out. */
export async function morningTick(now = Date.now()): Promise<boolean> {
  const to = operatorMailTo()
  if (ctx().config.mode !== 'cloud' || !to.length || !mailEnabled()) return false
  const { day } = easternClock(now)
  const [sent] = await ctx().db.select({ at: membershipNotices.sentAt }).from(membershipNotices).where(and(eq(membershipNotices.workspaceId, OPERATORS), eq(membershipNotices.key, KEY + day))).limit(1)
  if (sent || !morningDue(now, await nightOver(day))) return false
  const r = morningReport(await morningFacts(now))
  const base = (ctx().config.publicUrl ?? '').replace(/\/+$/, '')
  return once(
    OPERATORS,
    KEY + day,
    to,
    (a) => compose({ to: a, subject: r.subject, heading: r.heading, lines: r.lines, ...(base ? { button: { label: 'Open the Operator page', url: `${base}/operator?tab=rehearsal` } } : {}), foot: 'This address gets a report for Producer Studio’s operators every morning.' }),
    now,
  )
}
