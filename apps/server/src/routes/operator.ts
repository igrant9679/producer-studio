// Operator tools (P-10), mounted at /api/operator: support without database access. Find a person, disable or enable
// them, send a reset; inspect, requeue or cancel any job; storage per space; orphaned storage. Only operators
// (OPERATOR_EMAILS) get past requireOperator, and everyone else gets 404. Every action is written to the audit log.
// Routes are listed in packages/core/src/operations.ts.
import { Hono } from 'hono'
import { type SQL, and, count, desc, eq, gt, ilike, inArray, max, or, sql, sum } from 'drizzle-orm'
import * as z from 'zod/v4'
import { REHEARSAL_TURNS, type EndedMembership, type EndedMemberships, type ExportResult, type MembershipsView, type OperatorJob, type OperatorUser, type OperatorUserDetail, type ProblemProject, type RehearsalTurnId, type StorageUsageRow } from '@producer/core'
import { type AppEnv, appUrl, clientIp, endSessions } from '../auth'
import { ctx } from '../context'
import { assets, auditLog, devices, jobs, memberships, sessions, users, workspacePlans, workspaces } from '../db/schema'
import { HttpError, body, invalid, notFound, requireRole } from '../http'
import { rehearsalView, startRehearsal, stopRehearsal } from '../rehearsal'
import { backupsView, startBackupWork } from '../services/backups'
import { answerScore, scoreFile, scoreView, startScoring, stopScoring } from '../scoring'
import { demoFile, demosView, setDemoRecording, showDemo, startDemos, stopDemos } from '../demos'
import { serveObject } from '../media/serve'
import { cancelJob, getJob, requeueJob } from '../jobs/queue'
import { mailEnabled, sendMail } from '../mail'
import { resetMail } from '../mail/messages'
import { afterCursor, pageOrder, pageQuery, toPage } from '../paging'
import { issueToken } from '../services/account'
import { audit, listAudit } from '../services/audit'
import { requireOperator } from '../services/operator'
import { platformAiView, setPlatformAi } from '../services/platform-ai'
import { dryRunOrphans, removeOrphans } from '../services/orphans'
import { listCrashes, markCrash } from '../services/crashes'
import { listProblems, markProblem, problemProject } from '../services/problems'
import { liveSite, spaceWeeks } from '../services/liveSite'
import { libraryStatus, makeLibrary } from '../services/media-library'

export const operatorRoutes = new Hono<AppEnv>()

// everything here is the operator's: the check runs before any route (an unknown path is a 404 either way)
operatorRoutes.use('*', async (c, next) => {
  requireOperator(c)
  await next()
})

type UserRow = typeof users.$inferSelect
const like = (q: string) => `%${q.replace(/[\\%_]/g, (m) => `\\${m}`)}%`

async function describeUsers(rows: UserRow[]): Promise<OperatorUser[]> {
  if (!rows.length) return []
  const ids = rows.map((r) => r.id)
  const db = ctx().db
  const now = Date.now()
  const [spaces, live, devs, signins] = await Promise.all([
    db.select({ id: memberships.userId, n: count() }).from(memberships).where(inArray(memberships.userId, ids)).groupBy(memberships.userId),
    db.select({ id: sessions.userId, n: count() }).from(sessions).where(and(inArray(sessions.userId, ids), gt(sessions.expiresAt, now))).groupBy(sessions.userId),
    db.select({ id: devices.userId, n: count() }).from(devices).where(inArray(devices.userId, ids)).groupBy(devices.userId),
    db.select({ id: auditLog.actorId, at: max(auditLog.at) }).from(auditLog).where(and(eq(auditLog.kind, 'signin.ok'), inArray(auditLog.actorId, ids))).groupBy(auditLog.actorId),
  ])
  const by = <T extends { id: string | null }>(xs: T[]) => new Map(xs.map((x) => [x.id, x]))
  const [s, l, d, si] = [by(spaces), by(live), by(devs), by(signins)]
  return rows.map((u) => ({
    id: u.id,
    email: u.email,
    name: u.name,
    createdAt: u.createdAt,
    emailVerified: u.emailVerifiedAt != null,
    ...(u.disabledAt ? { disabledAt: u.disabledAt } : {}),
    spaces: Number(s.get(u.id)?.n ?? 0),
    sessions: Number(l.get(u.id)?.n ?? 0),
    devices: Number(d.get(u.id)?.n ?? 0),
    ...(si.get(u.id)?.at != null ? { lastSignInAt: Number(si.get(u.id)!.at) } : {}),
  }))
}

async function loadUser(id: string): Promise<UserRow> {
  const u = (await ctx().db.select().from(users).where(eq(users.id, id)).limit(1))[0]
  if (!u) throw notFound('No such account')
  return u
}

async function userDetail(u: UserRow): Promise<OperatorUserDetail> {
  const db = ctx().db
  const [summary] = await describeUsers([u])
  const spaces = await db
    .select({ id: workspaces.id, name: workspaces.name, personal: workspaces.personal, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, u.id))
    .orderBy(workspaces.name)
  const devs = await db.select().from(devices).where(eq(devices.userId, u.id)).orderBy(desc(devices.createdAt))
  const recent = await listAudit({ userId: u.id, limit: 20 })
  const weeks = await spaceWeeks(spaces.map((w) => w.id))
  return {
    ...summary,
    memberships: spaces.map((w) => ({ workspaceId: w.id, name: w.name, role: w.role, personal: w.personal, ...(weeks.get(w.id) ? { week: weeks.get(w.id) } : {}) })),
    deviceList: devs.map((x) => ({ id: x.id, name: x.name, createdAt: x.createdAt, ...(x.lastSeenAt ? { lastSeenAt: x.lastSeenAt } : {}) })),
    recent: recent.items,
  }
}

// ---- people ----

operatorRoutes.get('/users', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200)
  const where = q ? or(ilike(users.email, like(q)), ilike(users.name, like(q)), eq(users.id, q)) : undefined
  const rows = await ctx().db.select().from(users).where(where).orderBy(desc(users.createdAt)).limit(50)
  return c.json(await describeUsers(rows))
})

operatorRoutes.get('/users/:id', async (c) => c.json(await userDetail(await loadUser(c.req.param('id')))))

/** Disable: they can't sign in, and every session and app link of theirs ends now. */
operatorRoutes.post('/users/:id/disable', async (c) => {
  const op = requireOperator(c)
  const b = await body(c, z.object({ reason: z.string().trim().max(500).optional() }))
  const u = await loadUser(c.req.param('id'))
  if (u.id === op.id) throw new HttpError(409, 'conflict', 'You can’t disable your own account.')
  if (!u.disabledAt) await ctx().db.update(users).set({ disabledAt: Date.now() }).where(eq(users.id, u.id))
  const ended = await endSessions(u.id, { devices: true })
  await audit(c, { kind: 'operator.user.disabled', targetId: u.id, target: u.email, data: { ...(b.reason ? { reason: b.reason } : {}), ...ended } })
  return c.json(await userDetail(await loadUser(u.id)))
})

operatorRoutes.post('/users/:id/enable', async (c) => {
  const u = await loadUser(c.req.param('id'))
  if (u.disabledAt) await ctx().db.update(users).set({ disabledAt: null }).where(eq(users.id, u.id))
  await audit(c, { kind: 'operator.user.enabled', targetId: u.id, target: u.email })
  return c.json(await userDetail(await loadUser(u.id)))
})

/**
 * A password reset for someone who can't get in: mailed to them (mail on), or a one-time link the operator passes on
 * by another channel (it's shown once and never stored; the audit log records only that one was made).
 */
operatorRoutes.post('/users/:id/reset', async (c) => {
  const b = await body(c, z.object({ mode: z.enum(['mail', 'link']) }))
  const u = await loadUser(c.req.param('id'))
  if (u.disabledAt) throw new HttpError(409, 'conflict', 'This account is disabled. Enable it before sending a reset.')
  if (b.mode === 'mail' && !mailEnabled()) throw new HttpError(409, 'conflict', 'This server sends no mail. Make a one-time link instead.')
  const token = await issueToken(u.id, 'reset', u.email, clientIp(c))
  if (!token) throw new HttpError(429, 'quota', 'This account was sent three resets in the last hour. Try again later.')
  const url = appUrl(c, `/reset/${token}`)
  if (b.mode === 'mail') {
    const emailed = await sendMail(resetMail({ to: u.email, name: u.name, url }))
    if (!emailed) throw new HttpError(502, 'server', 'The reset mail couldn’t be sent. Try again, or make a one-time link.')
    await audit(c, { kind: 'operator.reset.mailed', targetId: u.id, target: u.email })
    return c.json({ ok: true, mode: 'mail', emailed })
  }
  await audit(c, { kind: 'operator.reset.link', targetId: u.id, target: u.email })
  c.header('Cache-Control', 'no-store')
  return c.json({ ok: true, mode: 'link', url })
})

// ---- jobs ----

function operatorJob(j: typeof jobs.$inferSelect, workspaceName?: string, full = false): OperatorJob {
  return {
    id: j.id,
    kind: j.kind,
    status: j.status,
    progress: j.progress,
    message: j.message,
    workspaceId: j.workspaceId,
    ...(workspaceName ? { workspaceName } : {}),
    userId: j.userId,
    ...(j.projectId ? { projectId: j.projectId } : {}),
    attempts: j.attempts,
    ...(j.error ? { error: j.error } : {}),
    ...(j.errorDetail ? { errorDetail: j.errorDetail } : {}),
    ...(j.lockedBy ? { lockedBy: j.lockedBy } : {}),
    createdAt: j.createdAt,
    ...(j.startedAt != null ? { startedAt: j.startedAt } : {}),
    updatedAt: j.updatedAt,
    ...(j.waitMs != null ? { waitMs: j.waitMs } : {}),
    ...(j.runMs != null ? { runMs: j.runMs } : {}),
    ...(j.peakRss != null ? { peakRssBytes: j.peakRss } : {}),
    ...(j.kind === 'export.render' && (j.result as ExportResult | null)?.made ? { made: (j.result as ExportResult).made } : {}),
    ...(full ? { input: j.input } : {}),
  }
}

const STATUSES = ['queued', 'running', 'done', 'error', 'cancelled']

operatorRoutes.get('/jobs', async (c) => {
  const { limit, after } = pageQuery(c)
  const status = c.req.query('status')
  if (status && !STATUSES.includes(status)) throw invalid(`status must be one of ${STATUSES.join(', ')}`)
  const q = (c.req.query('q') ?? '').trim().slice(0, 200)
  const conds: Array<SQL | undefined> = [
    status ? eq(jobs.status, status) : undefined,
    c.req.query('kind') ? eq(jobs.kind, c.req.query('kind')!) : undefined,
    c.req.query('workspaceId') ? eq(jobs.workspaceId, c.req.query('workspaceId')!) : undefined,
    q ? or(eq(jobs.id, q), eq(jobs.userId, q), ilike(jobs.error, like(q)), ilike(jobs.errorDetail, like(q))) : undefined,
    afterCursor(jobs.createdAt, jobs.id, after),
  ]
  const rows = await ctx()
    .db.select({ j: jobs, ws: workspaces.name })
    .from(jobs)
    .leftJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    .where(and(...conds))
    .orderBy(...pageOrder(jobs.createdAt, jobs.id))
    .limit(limit + 1)
  return c.json(toPage(rows, limit, (r) => [r.j.createdAt, r.j.id], (r) => operatorJob(r.j, r.ws ?? undefined)))
})

async function jobWithSpace(id: string, full = true): Promise<OperatorJob> {
  const row = (await ctx().db.select({ j: jobs, ws: workspaces.name }).from(jobs).leftJoin(workspaces, eq(workspaces.id, jobs.workspaceId)).where(eq(jobs.id, id)).limit(1))[0]
  if (!row) throw notFound('Job not found')
  return operatorJob(row.j, row.ws ?? undefined, full)
}

operatorRoutes.get('/jobs/:id', async (c) => c.json(await jobWithSpace(c.req.param('id'))))

operatorRoutes.post('/jobs/:id/requeue', async (c) => {
  const j = await getJob(c.req.param('id'))
  if (!j) throw notFound('Job not found')
  if (j.kind === 'voice.relay') throw new HttpError(409, 'conflict', 'A relayed voice waits for its desktop. Ask the person to start it again.')
  if (j.status === 'queued') throw new HttpError(409, 'conflict', 'This job is already waiting in the queue.')
  if (j.status === 'done') throw new HttpError(409, 'conflict', 'This job finished. Start the work again from the app instead.')
  const row = await requeueJob(j.id)
  if (!row) throw new HttpError(409, 'conflict', 'The job changed meanwhile. Reload and look again.')
  await audit(c, { kind: 'operator.job.requeued', workspaceId: j.workspaceId, targetId: j.id, target: `${j.id} (${j.kind})`, data: { from: j.status, kind: j.kind } })
  return c.json(await jobWithSpace(j.id))
})

operatorRoutes.post('/jobs/:id/cancel', async (c) => {
  const j = await getJob(c.req.param('id'))
  if (!j) throw notFound('Job not found')
  if (j.status !== 'queued' && j.status !== 'running') throw new HttpError(409, 'conflict', 'This job has already ended.')
  await cancelJob(j.id, 'Cancelled by an operator')
  await audit(c, { kind: 'operator.job.cancelled', workspaceId: j.workspaceId, targetId: j.id, target: `${j.id} (${j.kind})`, data: { from: j.status, kind: j.kind } })
  return c.json(await jobWithSpace(j.id))
})

// ---- storage ----

/** Storage per space (the clips and exports it holds, as its quota counts them), largest first. */
operatorRoutes.get('/storage', async (c) => {
  const q = (c.req.query('q') ?? '').trim().slice(0, 200)
  const db = ctx().db
  const rows = await db
    .select({ id: workspaces.id, name: workspaces.name, personal: workspaces.personal, bytes: sql<number>`coalesce(${sum(assets.size)}, 0)`, files: count(assets.id) })
    .from(workspaces)
    .leftJoin(assets, eq(assets.workspaceId, workspaces.id))
    .where(q ? or(ilike(workspaces.name, like(q)), eq(workspaces.id, q)) : undefined)
    .groupBy(workspaces.id, workspaces.name, workspaces.personal)
    .orderBy(desc(sql`coalesce(${sum(assets.size)}, 0)`), workspaces.id)
    .limit(200)
  const owners = rows.length
    ? await db
        .select({ ws: memberships.workspaceId, email: users.email })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(inArray(memberships.workspaceId, rows.map((r) => r.id)), eq(memberships.role, 'owner')))
    : []
  const ownerOf = new Map<string, string>()
  for (const o of owners) if (!ownerOf.has(o.ws)) ownerOf.set(o.ws, o.email)
  const out: StorageUsageRow[] = rows.map((r) => ({ workspaceId: r.id, name: r.name, personal: r.personal, ...(ownerOf.get(r.id) ? { owner: ownerOf.get(r.id) } : {}), bytes: Number(r.bytes), files: Number(r.files) }))
  return c.json(out)
})

/** Without scanId: a dry run (nothing removed). With the scanId of a dry run: remove what it listed. */
operatorRoutes.post('/storage/orphans', async (c) => {
  const op = requireOperator(c)
  const b = await body(c, z.object({ scanId: z.string().max(100).optional() }))
  if (!b.scanId) return c.json(await dryRunOrphans(op.id))
  const res = await removeOrphans(b.scanId, op.id)
  await audit(c, { kind: 'operator.storage.orphans', target: `${res.removed} objects`, data: { removed: res.removed, bytes: res.bytes, scanId: b.scanId } })
  return c.json(res)
})

// ---- the server's AI for spaces that chose none (services/platform-ai.ts) ----

operatorRoutes.get('/ai-default', async (c) => c.json(await platformAiView()))

operatorRoutes.put('/ai-default', async (c) => {
  const op = requireOperator(c)
  const b = await body(
    c,
    z.object({
      defaultProvider: z.enum(['anthropic', 'openrouter']).optional(),
      openrouterModel: z.string().trim().max(200).regex(/^[\w.:/@-]*$/).nullable().optional(),
    }),
  )
  await setPlatformAi(b, op.id)
  const now = await platformAiView()
  await audit(c, { kind: 'operator.ai.default', target: now.defaultProvider, data: { defaultProvider: now.defaultProvider, ...(b.openrouterModel ? { openrouterModel: b.openrouterModel } : {}) } })
  return c.json(now)
})

// ---- the audit log ----

operatorRoutes.get('/audit', async (c) => {
  const kind = c.req.query('kind')
  return c.json(
    await listAudit({
      ...pageQuery(c),
      ...(c.req.query('workspaceId') ? { workspaceId: c.req.query('workspaceId') } : {}),
      ...(c.req.query('userId') ? { userId: c.req.query('userId') } : {}),
      ...(kind ? { kinds: [kind] } : {}),
      ...(c.req.query('q') ? { q: c.req.query('q')!.trim().slice(0, 200) } : {}),
    }),
  )
})

// ---------------- crash reports (roadmap step 20b) ----------------

operatorRoutes.get('/crashes', async (c) => c.json(await listCrashes()))

operatorRoutes.post('/crashes/:id/fixed', async (c) => {
  const b = await body(c, z.object({ fixed: z.boolean() }))
  const g = await markCrash(c.req.param('id'), b.fixed)
  if (!g) throw notFound('That crash isn’t listed any more')
  await audit(c, { kind: 'operator.crash.fixed', target: g.place ?? g.name, data: { fixed: b.fixed } })
  return c.json(g)
})

// ---------------- problem reports (roadmap step 42) ----------------

operatorRoutes.get('/problems', async (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json(await listProblems())
})

operatorRoutes.post('/problems/:id/answered', async (c) => {
  const b = await body(c, z.object({ answered: z.boolean() }))
  const p = await markProblem(c.req.param('id'), b.answered)
  if (!p) throw notFound('That report isn’t listed any more')
  await audit(c, { kind: 'operator.problem.answered', targetId: p.id, target: p.from.email, data: { answered: b.answered } })
  return c.json(p)
})

/** The project a member let the Producer team open. Each opening is in that space's audit log. */
operatorRoutes.get('/problems/:id/project', async (c) => {
  c.header('Cache-Control', 'no-store')
  const p = await problemProject(c.req.param('id'))
  if (!p) throw notFound('This project can’t be opened: the member didn’t share it, or that has ended')
  await audit(c, { kind: 'operator.problem.project', workspaceId: p.workspaceId, targetId: p.id, target: p.name, data: { report: c.req.param('id') } })
  return c.json({ name: p.name, project: p.project } satisfies ProblemProject)
})

// ---------------- the live site (roadmap step 25) ----------------

/** What happens on the live site, a week at a time: counts and times only (core/liveSite.ts). */
operatorRoutes.get('/live', async (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json(await liveSite())
})

// ---------------- the nightly rehearsal (roadmap step 26) ----------------

/** The nights kept (a week), the month's AI against its limit, and whether one runs now. */
operatorRoutes.get('/rehearsal', async (c) => {
  const u = requireOperator(c)
  c.header('Cache-Control', 'no-store')
  return c.json(await rehearsalView(u.id))
})

/** Run now: today's again (an earlier finished night today is replaced); with `turns`, those turns (step 32), due or not. */
operatorRoutes.post('/rehearsal/run', async (c) => {
  const u = requireOperator(c)
  const body = (await c.req.json().catch(() => ({}))) as { turns?: unknown }
  const known = new Set<string>(REHEARSAL_TURNS.map((t) => t.id))
  const turns = Array.isArray(body.turns) ? body.turns.filter((t): t is RehearsalTurnId => typeof t === 'string' && known.has(t)).slice(0, 3) : []
  const r = await startRehearsal(u.id, { turns })
  if ('refused' in r) throw new HttpError(409, 'conflict', r.refused)
  await audit(c, { kind: 'operator.rehearsal.run', targetId: r.id })
  return c.json(await rehearsalView(u.id))
})

operatorRoutes.post('/rehearsal/stop', async (c) => {
  const u = requireOperator(c)
  if (!stopRehearsal(`an operator stopped it (${u.email})`)) throw new HttpError(409, 'conflict', 'No rehearsal is running.')
  await audit(c, { kind: 'operator.rehearsal.stop' })
  return c.json({ ok: true })
})

// ---------------- backups (roadmap step 37) ----------------

/** The copies kept and the restore checks, newest first, and where they go. */
operatorRoutes.get('/backups', async (c) => {
  requireOperator(c)
  c.header('Cache-Control', 'no-store')
  return c.json(await backupsView())
})

/** Back up now (`{ kind: 'backup' }`) or Check a restore now (`{ kind: 'drill' }`): started in the background. */
operatorRoutes.post('/backups/run', async (c) => {
  const u = requireOperator(c)
  const body = (await c.req.json().catch(() => ({}))) as { kind?: unknown }
  const kind = body.kind === 'drill' ? 'drill' : 'backup'
  const r = startBackupWork(kind, u.id)
  if ('refused' in r) throw new HttpError(409, 'conflict', r.refused)
  await audit(c, { kind: kind === 'drill' ? 'operator.backup.drill' : 'operator.backup.run' })
  return c.json(await backupsView())
})

// ---------------- demo videos (roadmap step 38) ----------------

/** The five demos: what is made, what it cost, whether its screens have changed since, and the recording they use. */
operatorRoutes.get('/demos', async (c) => {
  const u = requireOperator(c)
  c.header('Cache-Control', 'no-store')
  return c.json(await demosView(u.id))
})

/** Make one, or several one after another: `{ ids: [...] }`. In the background; it uses the server's AI. */
operatorRoutes.post('/demos/make', async (c) => {
  const u = requireOperator(c)
  const b = (await c.req.json().catch(() => ({}))) as { ids?: unknown }
  const ids = Array.isArray(b.ids) ? b.ids.filter((x): x is string => typeof x === 'string').slice(0, 10) : []
  await startDemos(ids, u.id)
  await audit(c, { kind: 'operator.demos.make', target: ids.join(', ') })
  return c.json(await demosView(u.id))
})

operatorRoutes.post('/demos/stop', async (c) => {
  const u = requireOperator(c)
  if (!stopDemos('an operator stopped it')) throw new HttpError(409, 'conflict', 'No demo is being made.')
  await audit(c, { kind: 'operator.demos.stop' })
  return c.json(await demosView(u.id))
})

/** The recording three of them use: `{ assetId, agreed: true }`, agreed by the person in it. */
operatorRoutes.put('/demos/recording', async (c) => {
  const u = requireOperator(c)
  const b = (await c.req.json().catch(() => ({}))) as { assetId?: unknown; agreed?: unknown }
  if (typeof b.assetId !== 'string') throw new HttpError(400, 'invalid', 'Say which recording.')
  if (b.agreed !== true) throw new HttpError(400, 'invalid', 'The person in it has to agree to be shown in an advertisement.')
  await setDemoRecording(u.id, b.assetId)
  await audit(c, { kind: 'operator.demos.recording', targetId: b.assetId })
  return c.json(await demosView(u.id))
})

/** Show one on Producer's own first screen, or stop: `{ shown }`. Nothing goes on the website from here. */
operatorRoutes.put('/demos/:id/shown', async (c) => {
  const u = requireOperator(c)
  const b = (await c.req.json().catch(() => ({}))) as { shown?: unknown }
  const id = c.req.param('id')
  await showDemo(u.id, id, b.shown === true)
  await audit(c, { kind: 'operator.demos.show', targetId: id, data: { shown: b.shown === true } })
  return c.json(await demosView(u.id))
})

/** A made demo's file: video, poster, or a screen's picture by its part. `?download=1` saves it. */
operatorRoutes.on(['GET', 'HEAD'], '/demos/:id/:file', async (c) => {
  requireOperator(c)
  const f = await demoFile(c.req.param('id'), c.req.param('file'))
  return serveObject(c, { key: f.key, contentType: f.contentType, ...(c.req.query('download') ? { filename: f.filename } : {}) }, { cache: 'private, max-age=3600' })
})

// ---------------- how good the AI is (roadmap step 44) ----------------

/** The recordings scored, what each cost against the whole's limit, and the questions that wait for an answer. */
operatorRoutes.get('/score', async (c) => {
  const u = requireOperator(c)
  c.header('Cache-Control', 'no-store')
  return c.json(await scoreView(u.id))
})

/** Score one recording: `{ material, only?, trial? }` (only: 'words', none of the drawings, or 'drawn', the drawn scene alone; trial: on the model being tried). In the background; it uses the server's AI. */
operatorRoutes.post('/score/run', async (c) => {
  const u = requireOperator(c)
  const b = (await c.req.json().catch(() => ({}))) as { material?: unknown; only?: unknown; trial?: unknown }
  if (typeof b.material !== 'string') throw new HttpError(400, 'invalid', 'Say which recording.')
  await startScoring(b.material, u.id, { only: b.only === 'words' || b.only === 'drawn' ? b.only : undefined, trial: b.trial === true })
  await audit(c, { kind: 'operator.score.run', targetId: b.material })
  return c.json(await scoreView(u.id))
})

operatorRoutes.post('/score/stop', async (c) => {
  const u = requireOperator(c)
  if (!stopScoring('an operator stopped it')) throw new HttpError(409, 'conflict', 'Nothing is being scored.')
  await audit(c, { kind: 'operator.score.stop' })
  return c.json(await scoreView(u.id))
})

/** A person's answer to one question: `{ ok: true | false | null, note? }` (null takes it back). */
operatorRoutes.put('/score/:run/:item', async (c) => {
  const u = requireOperator(c)
  const b = (await c.req.json().catch(() => ({}))) as { ok?: unknown; note?: unknown }
  if (b.ok !== true && b.ok !== false && b.ok !== null) throw new HttpError(400, 'invalid', 'Say yes or no.')
  await answerScore(u.id, c.req.param('run'), c.req.param('item'), b.ok, typeof b.note === 'string' ? b.note : undefined)
  return c.json(await scoreView(u.id))
})

/** What a question is about: a drawing over the footage, or six frames of a drawn scene. */
operatorRoutes.on(['GET', 'HEAD'], '/score/:run/:item/picture', async (c) => {
  requireOperator(c)
  return serveObject(c, await scoreFile(c.req.param('run'), c.req.param('item')), { cache: 'private, max-age=3600' })
})

// ---------------- ended memberships (roadmap step 29) ----------------

async function endedMemberships(): Promise<EndedMemberships> {
  const { ENDED_STATUSES, readOnlyFrom } = await import('../services/membership')
  const { storageOf } = await import('../services/metering')
  const db = ctx().db
  const rows = await db
    .select({ p: workspacePlans, name: workspaces.name, personal: workspaces.personal })
    .from(workspacePlans)
    .innerJoin(workspaces, eq(workspaces.id, workspacePlans.workspaceId))
    .where(inArray(workspacePlans.status, [...ENDED_STATUSES]))
  if (!rows.length) return { readOnly: [], toDelete: [] }
  const ids = rows.map((r) => r.p.workspaceId)
  const owners = await db
    .select({ ws: memberships.workspaceId, email: users.email })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(inArray(memberships.workspaceId, ids), eq(memberships.role, 'owner')))
  const stored = await storageOf(ids)
  const now = Date.now()
  const all: EndedMembership[] = rows.map((r) => {
    const ro = readOnlyFrom(r.p)!
    const s = stored.get(r.p.workspaceId)
    return {
      workspaceId: r.p.workspaceId,
      name: r.name,
      personal: r.personal,
      plan: r.p.plan,
      status: r.p.status,
      owners: owners.filter((o) => o.ws === r.p.workspaceId).map((o) => o.email),
      ...(r.p.email ? { email: r.p.email } : {}),
      endedAt: ro.endedAt,
      until: ro.until,
      bytes: s?.bytes ?? 0,
      files: s?.files ?? 0,
    }
  })
  return {
    readOnly: all.filter((m) => m.until > now).sort((a, b) => a.until - b.until),
    toDelete: all.filter((m) => m.until <= now).sort((a, b) => a.until - b.until),
  }
}

async function membershipsView(): Promise<MembershipsView> {
  const { trialsView } = await import('../services/trials')
  const { latestCalls } = await import('../services/website-calls')
  const [ended, trials, calls] = await Promise.all([endedMemberships(), trialsView(), latestCalls()])
  return { ...ended, connected: !!ctx().config.provisionSecret, trials, calls }
}

/** Free trials, the website's calls, and spaces whose membership ended (read-only 30 days, then a person deletes them). */
operatorRoutes.get('/memberships', async (c) => {
  c.header('Cache-Control', 'no-store')
  return c.json(await membershipsView())
})

/** Start a waiting free trial now, past the number of places (step 40). */
operatorRoutes.post('/memberships/:workspaceId/start-trial', async (c) => {
  const id = c.req.param('workspaceId')
  const { startTrialNow } = await import('../services/trials')
  if (!(await startTrialNow(id))) throw new HttpError(409, 'conflict', 'This trial isn’t waiting for a place any more. Reload and look again.')
  const [ws] = await ctx().db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, id)).limit(1)
  await audit(c, { kind: 'operator.trial.started', workspaceId: id, targetId: id, target: ws?.name })
  // its owner is told now rather than within the hour
  void import('../services/notices').then((n) => n.sweepMembershipNotices()).catch(() => undefined)
  return c.json(await membershipsView())
})

/** Delete a space whose 30 read-only days are over (the owner's own delete, done for them). Its name confirms it. */
operatorRoutes.post('/memberships/:workspaceId/delete', async (c) => {
  const id = c.req.param('workspaceId')
  const b = await body(c, z.object({ name: z.string() }))
  const { planOf, readOnlyFrom } = await import('../services/membership')
  const [ws] = await ctx().db.select({ name: workspaces.name, personal: workspaces.personal, createdBy: workspaces.createdBy }).from(workspaces).where(eq(workspaces.id, id)).limit(1)
  if (!ws) throw notFound('That space isn’t there any more')
  const p = await planOf(id)
  const ro = readOnlyFrom(p)
  if (!p || !ro) throw new HttpError(409, 'conflict', 'This space’s membership hasn’t ended, so it isn’t deleted from here.')
  if (Date.now() < ro.until) throw new HttpError(409, 'conflict', 'This space is still in its 30 read-only days.')
  if (b.name.trim() !== ws.name.trim()) throw invalid('Type the space’s name exactly to delete it.')
  const { createWorkspace, purgeWorkspace } = await import('./workspaces')
  const { ownerEmails, spaceDeletedNotice } = await import('../services/notices')
  const owners = (await ownerEmails([id])).get(id) ?? []
  // a member from the website has it as their personal space, and every account keeps one: they get a new, empty one
  // (with no membership) and their account stays; the space, its data and its keys go
  const fresh = ws.personal ? await createWorkspace(ws.createdBy, ws.name, true) : undefined
  await purgeWorkspace(id)
  // and its owners are told it was deleted (step 31c; the FAQ's promise)
  void spaceDeletedNotice({ workspaceId: id, name: ws.name, personal: ws.personal, owners }).catch(() => undefined)
  await audit(c, { kind: 'operator.space.deleted', workspaceId: id, targetId: id, target: ws.name, data: { name: ws.name, plan: p.plan, status: p.status, endedAt: ro.endedAt, ...(fresh ? { newPersonalSpace: fresh.id } : {}) } })
  return c.json({ ok: true })
})

// ---------------- the media library (21 Nov 2026) ----------------

operatorRoutes.get('/library', async (c) => c.json(await libraryStatus()))

operatorRoutes.post('/library/make', async (c) => {
  const u = requireOperator(c)
  const b = await body(c, z.object({ workspaceId: z.string().min(1), kinds: z.array(z.enum(['music', 'motion', 'animation'])).max(3).optional() }))
  // made with that space's keys, on its credit: its owner says so
  await requireRole(u.id, b.workspaceId, 'owner')
  const r = await makeLibrary({ workspaceId: b.workspaceId, userId: u.id, kinds: b.kinds })
  if (r.queued.length) await audit(c, { kind: 'operator.library.make', workspaceId: b.workspaceId, data: { items: r.queued.length, kinds: b.kinds ?? ['music', 'motion', 'animation'] } })
  return c.json(r)
})
