// Review and approve (roadmap step 18): what people answered on share links that ask for a decision, where a project's
// review stands, and telling the team. Contract and rules: packages/core/src/review.ts. Nobody who answers has an
// account: the link is what lets them, and the name is what they typed.
import {
  decidedBy,
  normalizeNotifications,
  reviewBadge,
  reviewState,
  samePerson,
  standing,
  timePieces,
  type ProjectReview,
  type ReviewBadge,
  type ReviewDecision,
  type ReviewEvent,
  type SharedReview,
  type TimePiece,
} from '@producer/core'
import { and, desc, eq, inArray } from 'drizzle-orm'
import { ctx } from '../context'
import { exportsTable, projects, shareDecisions, shareLinks, users, workspaces } from '../db/schema'
import { newId } from '../ids'
import { hit } from '../limits'
import { log } from '../log'
import { mailEnabled, sendMail } from '../mail'
import { reviewMail } from '../mail/messages'
import { recordActivity } from './activity'

type LinkRow = typeof shareLinks.$inferSelect
type ExportRow = typeof exportsTable.$inferSelect
type ProjectRow = typeof projects.$inferSelect
type DecisionRow = typeof shareDecisions.$inferSelect

/** A project changes a moment after its export is recorded (its thumbnail): that isn't an edit. */
const EDIT_SLACK_MS = 2000

export const shareUrl = (token: string) => `${ctx().config.publicUrl ?? ''}/r/${token}`

/** Notes are part of asking for a decision, so a link that asks has them whatever its comments setting is. */
export const takesNotes = (l: Pick<LinkRow, 'allowComments' | 'askApproval'>) => l.allowComments || l.askApproval

const decisionOf = (r: DecisionRow): ReviewDecision => ({ id: r.id, exportId: r.exportId, verdict: r.verdict, name: r.name, ...(r.note ? { note: r.note } : {}), at: r.createdAt })

/** Where each item of the edit was in an export; one made before v34 counts as the project does now, while it's unchanged. */
export function exportPieces(ex: Pick<ExportRow, 'pieces' | 'createdAt'> | undefined, project: Pick<ProjectRow, 'doc' | 'updatedAt'>): TimePiece[] | undefined {
  if (ex?.pieces) return ex.pieces
  return ex && project.updatedAt <= ex.createdAt + EDIT_SLACK_MS ? timePieces(project.doc) : undefined
}

/** What the share page shows: the answers on this link about the video it shows now. */
export async function linkReview(link: Pick<LinkRow, 'token' | 'exportId'>): Promise<SharedReview> {
  const rows = await decisionsOn([link.token])
  return sharedReview(rows.filter((d) => d.exportId === link.exportId))
}

export function sharedReview(rows: DecisionRow[]): SharedReview {
  const all = rows.map(decisionOf)
  return { state: reviewState(all), people: standing(all).map((d) => ({ name: d.name, verdict: d.verdict, at: d.at })) }
}

export async function decisionsOn(tokens: string[]): Promise<DecisionRow[]> {
  return tokens.length ? ctx().db.select().from(shareDecisions).where(inArray(shareDecisions.token, tokens)).orderBy(shareDecisions.createdAt) : []
}

/** The last video export of each project: what "a newer version" is. */
export async function latestVideos(projectIds: string[]): Promise<Map<string, { id: string; name: string; createdAt: number }>> {
  if (!projectIds.length) return new Map()
  const rows = await ctx()
    .db.selectDistinctOn([exportsTable.projectId], { id: exportsTable.id, name: exportsTable.name, createdAt: exportsTable.createdAt, projectId: exportsTable.projectId })
    .from(exportsTable)
    .where(and(inArray(exportsTable.projectId, projectIds), inArray(exportsTable.format, ['mp4', 'webm'])))
    .orderBy(exportsTable.projectId, desc(exportsTable.createdAt))
  return new Map(rows.map((r) => [r.projectId, r]))
}

/**
 * Where each project's review stands, for those that have one: the newest export somebody is being asked about through a
 * link that still works, or has answered on.
 */
export async function projectReviews(ps: Array<Pick<ProjectRow, 'id' | 'updatedAt'>>): Promise<Map<string, ProjectReview>> {
  const out = new Map<string, ProjectReview>()
  const ids = ps.map((p) => p.id)
  if (!ids.length) return out
  const db = ctx().db
  const now = Date.now()
  const asking = (await db.select().from(shareLinks).where(and(inArray(shareLinks.projectId, ids), eq(shareLinks.askApproval, true)))).filter((l) => l.exportId && (l.expiresAt == null || l.expiresAt > now))
  const answers = await db.select().from(shareDecisions).where(inArray(shareDecisions.projectId, ids)).orderBy(shareDecisions.createdAt)
  const about = [...new Set([...asking.map((l) => l.exportId!), ...answers.map((d) => d.exportId)])]
  if (!about.length) return out
  const exs = await db.select({ id: exportsTable.id, name: exportsTable.name, projectId: exportsTable.projectId, createdAt: exportsTable.createdAt }).from(exportsTable).where(inArray(exportsTable.id, about))
  const latest = await latestVideos([...new Set(exs.map((e) => e.projectId))])
  for (const p of ps) {
    const ex = exs.filter((e) => e.projectId === p.id).sort((a, b) => b.createdAt - a.createdAt)[0]
    if (!ex) continue
    const all = answers.filter((d) => d.exportId === ex.id).map(decisionOf)
    const newest = latest.get(p.id)
    out.set(p.id, {
      state: reviewState(all),
      exportId: ex.id,
      exportName: ex.name,
      people: standing(all),
      links: asking.filter((l) => l.exportId === ex.id).sort((a, b) => b.createdAt - a.createdAt).map((l) => ({ token: l.token, url: shareUrl(l.token) })),
      ...(newest && newest.createdAt > ex.createdAt ? { newer: { exportId: newest.id, name: newest.name, at: newest.createdAt } } : {}),
      edited: p.updatedAt > ex.createdAt + EDIT_SLACK_MS,
    })
  }
  return out
}

export const projectReview = async (p: Pick<ProjectRow, 'id' | 'updatedAt'>): Promise<ProjectReview | null> => (await projectReviews([p])).get(p.id) ?? null

/** The chips for a list of projects. */
export async function reviewBadges(ps: Array<Pick<ProjectRow, 'id' | 'updatedAt'>>): Promise<Map<string, ReviewBadge>> {
  return new Map([...(await projectReviews(ps))].map(([id, r]) => [id, reviewBadge(r)]))
}

/** Tell the space's open screens where the review stands now; with a decision, who should hear of it wherever they are. */
export async function announceReview(project: Pick<ProjectRow, 'id' | 'workspaceId' | 'name' | 'updatedAt'>, said?: { decision: ReviewDecision; to: string[] }): Promise<void> {
  const ev: ReviewEvent = { projectId: project.id, projectName: project.name, review: await projectReview(project), ...(said ?? {}) }
  ctx().bus.publish(project.workspaceId, 'review', ev)
}

/** A video was exported: people looking at a review under way see there is a new version to show. */
export async function announceExport(projectId: string): Promise<void> {
  const p = (await ctx().db.select({ id: projects.id, workspaceId: projects.workspaceId, name: projects.name, updatedAt: projects.updatedAt }).from(projects).where(eq(projects.id, projectId)).limit(1))[0]
  if (p && (await projectReview(p))) await announceReview(p)
}

/**
 * Keep an answer and tell the team: the project's and the link's makers hear of it wherever they are in Producer, and
 * the link's maker by email where the server sends any. The same answer pressed twice is one answer.
 */
export async function decide(link: LinkRow, project: ProjectRow, exportId: string, b: { verdict: ReviewDecision['verdict']; name: string; note?: string }): Promise<SharedReview> {
  const before = (await decisionsOn([link.token])).filter((d) => d.exportId === exportId)
  const mine = standing(before.map(decisionOf)).find((d) => samePerson(d.name, b.name))
  if (mine && mine.verdict === b.verdict && !b.note) return sharedReview(before)
  const row: DecisionRow = { id: newId('rv'), token: link.token, projectId: project.id, workspaceId: project.workspaceId, exportId, verdict: b.verdict, name: b.name, note: b.note ?? null, createdAt: Math.max(Date.now(), (before.at(-1)?.createdAt ?? 0) + 1) }
  await ctx().db.insert(shareDecisions).values(row)
  await recordActivity({ workspaceId: project.workspaceId, projectId: project.id, actorName: b.name, kind: b.verdict === 'approved' ? 'review.approved' : 'review.changes', data: { project: project.name } })
  await announceReview(project, { decision: decisionOf(row), to: [...new Set([link.createdBy, project.createdBy])] })
  void mailDecision(link, project, row)
  return sharedReview([...before, row])
}

/** Never throws, and at most a few a day per link: anyone with the link can press the buttons. */
async function mailDecision(link: LinkRow, project: ProjectRow, d: DecisionRow): Promise<void> {
  try {
    if (!mailEnabled()) return
    const db = ctx().db
    const u = (await db.select().from(users).where(eq(users.id, link.createdBy)).limit(1))[0]
    const ws = (await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, project.workspaceId)).limit(1))[0]
    if (!u || !ws || !normalizeNotifications(u.notify).emailReviews) return
    await hit([{ key: `review-mail:${link.token}`, limit: 10, windowMs: 24 * 3600_000, message: 'Enough mail about this link today.' }])
    const base = (ctx().config.publicUrl ?? '').replace(/\/+$/, '')
    await sendMail(reviewMail({ to: u.email, name: u.name, space: ws.name, project: project.name, who: d.name, verdict: d.verdict, url: `${base}/edit/${encodeURIComponent(project.id)}?tab=comments` }))
  } catch (err) {
    log.info('review: no mail sent', { project: project.id, why: err instanceof Error ? err.message : String(err) })
  }
}

/** For a link in a list: where its own review stands. */
export function linkStanding(rows: DecisionRow[], link: Pick<LinkRow, 'token' | 'exportId'>): { state: SharedReview['state']; by: string[] } {
  const all = rows.filter((d) => d.token === link.token && d.exportId === link.exportId).map(decisionOf)
  const state = reviewState(all)
  return { state, by: decidedBy({ state, people: standing(all) }) }
}
