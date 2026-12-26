// Problem reports (roadmap step 42, core/problem.ts): kept for Operator → Problems and emailed to the operators' mailbox
// (OPERATOR_MAIL_TO, else OPERATOR_EMAILS), where a reply goes to the member. What they were shown is what is kept; the
// server only checks the ids: a job or a space that isn't theirs is dropped, and so is a project they couldn't edit.
//
// "You may open this project" is the one way an operator sees into a space they aren't in. It covers that project's
// document and the clips it uses, read-only (sharedClip, in the media route), while the report is unanswered and for 30
// days at most. Giving it and every opening are in the space's audit log, where its owners see them.
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { PROBLEM_LIMITS, type Problem, type ProblemProject, type ProblemReport, type ProblemSent, pagePattern } from '@producer/core'
import type { UserRow } from '../auth'
import { ctx } from '../context'
import { type assets, jobs, problemReports, projects, users, workspaces } from '../db/schema'
import { memberRole, roleAtLeast } from '../http'
import { newId } from '../ids'
import { mailEnabled, sendMail } from '../mail'
import { problemMail } from '../mail/messages'
import { hydrateAssets } from './projects'
import { isOperator, operatorMailTo } from './operator'

const DAY = 24 * 3600_000
type Row = typeof problemReports.$inferSelect

export async function recordProblem(r: ProblemReport, user: UserRow, now = Date.now()): Promise<ProblemSent & { workspaceId?: string; projectId?: string }> {
  const db = ctx().db
  const mine = r.workspaceId ? await memberRole(user.id, r.workspaceId) : null
  const space = mine ? (await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, r.workspaceId!)).limit(1))[0]?.name : undefined
  let jobId: string | null = null
  if (r.job?.id) {
    const [j] = await db.select({ ws: jobs.workspaceId }).from(jobs).where(eq(jobs.id, r.job.id)).limit(1)
    if (j?.ws && (await memberRole(user.id, j.ws))) jobId = r.job.id
  }
  let project: { id: string; ws: string } | undefined
  if (r.openProjectId) {
    const [p] = await db.select({ id: projects.id, ws: projects.workspaceId }).from(projects).where(eq(projects.id, r.openProjectId)).limit(1)
    const role = p ? await memberRole(user.id, p.ws) : null
    // a viewer can't share the space's work outside it, here either
    if (p && role && roleAtLeast(role, 'editor')) project = p
  }
  const row: Row = {
    id: newId('prb'),
    at: now,
    userId: user.id,
    // the space it is about; a project in another of their spaces decides, so it goes when that space does
    workspaceId: project?.ws ?? (mine ? r.workspaceId! : null),
    space: space ?? r.space ?? null,
    text: r.text,
    page: pagePattern(r.page),
    version: r.version,
    app: r.app,
    browser: r.browser,
    jobId,
    jobWhat: r.job?.what ?? null,
    jobError: r.job?.error ?? null,
    projectId: project?.id ?? null,
    openUntil: project ? now + PROBLEM_LIMITS.openDays * DAY : null,
    emailed: false,
    answeredAt: null,
  }
  await db.insert(problemReports).values(row)
  if (mailEnabled()) {
    const base = (ctx().config.publicUrl ?? '').replace(/\/+$/, '')
    const p = dto(row, user)
    let sent = 0
    for (const to of operatorMailTo()) if (await sendMail(problemMail({ to, problem: p, url: base ? `${base}/operator?tab=problems` : '' }))) sent++
    if (sent) await db.update(problemReports).set({ emailed: true }).where(eq(problemReports.id, row.id))
  }
  return { id: row.id, answerTo: user.email, ...(r.openProjectId ? { project: !!project } : {}), ...(row.workspaceId ? { workspaceId: row.workspaceId } : {}), ...(project ? { projectId: project.id } : {}) }
}

function dto(r: Row, u: Pick<UserRow, 'id' | 'name' | 'email' | 'emailVerifiedAt'>, now = Date.now()): Problem {
  return {
    id: r.id,
    at: r.at,
    from: { id: u.id, name: u.name, email: u.email, confirmed: u.emailVerifiedAt != null },
    text: r.text,
    page: r.page,
    version: r.version,
    app: r.app as Problem['app'],
    browser: r.browser,
    ...(r.space ? { space: r.space } : {}),
    ...(r.workspaceId ? { workspaceId: r.workspaceId } : {}),
    ...(r.jobWhat ? { job: { what: r.jobWhat, ...(r.jobId ? { id: r.jobId } : {}), ...(r.jobError ? { error: r.jobError } : {}) } } : {}),
    ...(r.projectId && r.openUntil && r.openUntil > now ? { openUntil: r.openUntil } : {}),
    emailed: r.emailed,
    ...(r.answeredAt ? { answeredAt: r.answeredAt } : {}),
  }
}

/** The unanswered first, each part newest first. */
export async function listProblems(): Promise<Problem[]> {
  const rows = await ctx()
    .db.select({ r: problemReports, u: users })
    .from(problemReports)
    .innerJoin(users, eq(users.id, problemReports.userId))
    .orderBy(sql`${problemReports.answeredAt} IS NOT NULL`, desc(problemReports.at))
    .limit(200)
  return rows.map((x) => dto(x.r, x.u))
}

/** Answered: the project can't be opened any more, and marking it unanswered again doesn't bring that back. */
export async function markProblem(id: string, answered: boolean, now = Date.now()): Promise<Problem | undefined> {
  const [r] = await ctx()
    .db.update(problemReports)
    .set(answered ? { answeredAt: now, openUntil: null } : { answeredAt: null })
    .where(eq(problemReports.id, id))
    .returning()
  if (!r) return undefined
  const [u] = await ctx().db.select().from(users).where(eq(users.id, r.userId)).limit(1)
  return u ? dto(r, u) : undefined
}

const open = (now: number) => and(isNull(problemReports.answeredAt), gt(problemReports.openUntil, now))

/** The project a member let the Producer team open, or undefined when they didn't, or it has ended. */
export async function problemProject(id: string, now = Date.now()): Promise<(ProblemProject & { id: string; workspaceId: string }) | undefined> {
  const [x] = await ctx()
    .db.select({ p: projects })
    .from(problemReports)
    // the space as it was then: a project moved elsewhere since isn't what they shared
    .innerJoin(projects, and(eq(projects.id, problemReports.projectId), eq(projects.workspaceId, problemReports.workspaceId)))
    .where(and(eq(problemReports.id, id), open(now)))
    .limit(1)
  return x ? { id: x.p.id, workspaceId: x.p.workspaceId, name: x.p.name, project: await hydrateAssets(x.p.doc, x.p.workspaceId) } : undefined
}

/** Whether an operator may read this clip because a project shared with a report uses it. */
export async function sharedClip(user: UserRow, asset: Pick<typeof assets.$inferSelect, 'id' | 'workspaceId'>, now = Date.now()): Promise<boolean> {
  if (!isOperator(user)) return false
  const [x] = await ctx()
    .db.select({ id: problemReports.id })
    .from(problemReports)
    .innerJoin(projects, and(eq(projects.id, problemReports.projectId), eq(projects.workspaceId, problemReports.workspaceId)))
    .where(and(open(now), eq(projects.workspaceId, asset.workspaceId), sql`jsonb_exists(${projects.doc}->'assets', ${asset.id})`))
    .limit(1)
  return !!x
}

/** For the morning report: how many wait for an answer. */
export async function unansweredProblems(): Promise<number> {
  const [r] = await ctx().db.select({ n: sql<number>`count(*)::int` }).from(problemReports).where(isNull(problemReports.answeredAt))
  return Number(r?.n ?? 0)
}

/** Ninety days after the answer, and a year whatever happened. */
export async function pruneProblems(now = Date.now()): Promise<number> {
  const gone = await ctx()
    .db.delete(problemReports)
    .where(or(lt(problemReports.answeredAt, now - PROBLEM_LIMITS.answeredDays * DAY), lt(problemReports.at, now - PROBLEM_LIMITS.keptDays * DAY)))
    .returning({ id: problemReports.id })
  return gone.length
}
