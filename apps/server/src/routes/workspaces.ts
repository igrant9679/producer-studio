import { type Context, Hono } from 'hono'
import { and, desc, eq, gt, inArray, isNull, sql } from 'drizzle-orm'
import * as z from 'zod/v4'
import { FONTS, INVITE_TTL_MS, type BrandKitDoc, type InviteInfo, type InviteStatus, type Member, type PendingInvite, type Role, type TrialInfo, type Workspace } from '@producer/core'
import { type AppEnv, appUrl, requireUser } from '../auth'
import { audit } from '../services/audit'
import { mailEnabled, sendMail } from '../mail'
import { inviteMail } from '../mail/messages'
import { ctx } from '../context'
import { agentKeys, activity, brandKits, comments, exportsTable, invites, jobs, memberships, projects, shareLinks, users, workspaces, workspacePlans, spaceCorrections, spaceGraphics, spaceNames, spaceRecipes, problemReports, spaceRules, publisherLinks } from '../db/schema'
import { recordActivity } from '../services/activity'
import { HttpError, body, memberRole, notFound, requireRole, roleAtLeast } from '../http'
import { newId, randomToken } from '../ids'
import { jobsDeleted } from '../jobs/queue'
import { changedMeanwhile, checkIfMatch, etagOf, matchRequired, setEtag } from '../etag'
import { checkSeat, makeClaim, mirroredReadOnly, mirroredTrial, planOf, provisioningOn, readOnlyFrom, trialInfoOf } from '../services/membership'
import { isWaiting } from '../services/trials'

export async function createWorkspace(userId: string, name: string, personal = false): Promise<Workspace> {
  const id = newId('ws')
  const now = Date.now()
  const db = ctx().db
  await db.insert(workspaces).values({ id, name, personal, createdBy: userId, createdAt: now })
  await db.insert(memberships).values({ workspaceId: id, userId, role: 'owner', createdAt: now })
  // a new space starts with a sample project to open (A-6)
  const { addSampleProject } = await import('../services/onboarding')
  await addSampleProject(id, userId)
  return { id, name, role: 'owner', personal, memberCount: 1, etag: etagOf({ name }) }
}

export async function listWorkspaces(userId: string): Promise<Workspace[]> {
  const db = ctx().db
  const rows = await db
    .select({ w: workspaces, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, userId))
    .orderBy(workspaces.createdAt)
  if (!rows.length) return []
  const counts = await db
    .select({ ws: memberships.workspaceId, n: sql<number>`count(*)::int` })
    .from(memberships)
    .where(inArray(memberships.workspaceId, rows.map((r) => r.w.id)))
    .groupBy(memberships.workspaceId)
  const byWs = new Map(counts.map((c) => [c.ws, Number(c.n)]))
  // spaces whose membership ended are read-only (step 29)
  const ended = new Map<string, { endedAt: number; until: number }>()
  // and spaces on a free trial show its days and AI left (step 31b)
  const trials = new Map<string, TrialInfo>()
  if (ctx().config.mode === 'cloud') {
    const plans = await db.select().from(workspacePlans).where(inArray(workspacePlans.workspaceId, rows.map((r) => r.w.id)))
    for (const p of plans) {
      const r = readOnlyFrom(p)
      if (r) ended.set(p.workspaceId, r)
      if (p.status === 'trialing') {
        const t = await trialInfoOf(p.workspaceId, p)
        if (t) trials.set(p.workspaceId, { ...t, usedUsd: Math.round(t.usedUsd * 100) / 100 })
      }
    }
  } else {
    // a linked desktop: what the website said at the last sync (steps 30b and 35a)
    for (const r of rows) {
      const ro = mirroredReadOnly(r.w.id)
      if (ro) ended.set(r.w.id, ro)
      const t = mirroredTrial(r.w.id)
      if (t) trials.set(r.w.id, t)
    }
  }
  // personal workspace first
  return rows
    .map((r) => {
      const readOnly = ended.get(r.w.id)
      const trial = trials.get(r.w.id)
      return { id: r.w.id, name: r.w.name, role: r.role as Role, personal: r.w.personal, memberCount: byWs.get(r.w.id) ?? 1, etag: etagOf({ name: r.w.name }), ...(readOnly ? { readOnly } : {}), ...(trial ? { trial } : {}) }
    })
    .sort((a, b) => Number(b.personal) - Number(a.personal))
}

/** Rename a workspace (owner). The change_seq trigger republishes it to desktop replicas. */
/** `base` (an If-Match): rename only while the name is still that, in one UPDATE; otherwise 412. */
export async function renameWorkspace(userId: string, id: string, name: string, base?: string): Promise<Workspace> {
  await requireRole(userId, id, 'owner')
  const done = await ctx()
    .db.update(workspaces)
    .set({ name })
    .where(base === undefined ? eq(workspaces.id, id) : and(eq(workspaces.id, id), eq(workspaces.name, base)))
    .returning({ id: workspaces.id })
  if (!done.length && base !== undefined) throw changedMeanwhile('This space')
  const ws = (await listWorkspaces(userId)).find((w) => w.id === id)!
  ctx().bus.publish(id, 'workspace', { id, name, deleted: false }, { id, inline: { id, name, deleted: false } })
  return ws
}

/**
 * Permanently delete a workspace (owner; not a personal space). Projects, assets, memberships, invites, brand kit
 * and AI settings/keys cascade; jobs, exports, share links, comments and activity have no FK so they go explicitly. A running job is
 * stopped (here at once, on another worker at its next heartbeat, when it finds its row gone), and whatever it
 * writes to storage after this is swept when it ends. Membership deletes write tombstones so members' desktops drop
 * the space too.
 */
export async function deleteWorkspace(userId: string, id: string): Promise<void> {
  await requireRole(userId, id, 'owner', { whenReadOnly: 'allow' })
  const ws = (await ctx().db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1))[0]
  if (!ws) throw notFound()
  if (ws.personal) throw new HttpError(409, 'conflict', 'Personal spaces can’t be deleted')
  await purgeWorkspace(id)
}

/** Delete a workspace and everything in it, no questions asked (deleteWorkspace, and deleting an account). */
export async function purgeWorkspace(id: string): Promise<void> {
  const db = ctx().db
  const removed = await db.transaction(async (tx) => {
    await tx.delete(shareLinks).where(inArray(shareLinks.projectId, tx.select({ id: projects.id }).from(projects).where(eq(projects.workspaceId, id))))
    await tx.delete(exportsTable).where(eq(exportsTable.workspaceId, id))
    await tx.delete(comments).where(eq(comments.workspaceId, id))
    await tx.delete(activity).where(eq(activity.workspaceId, id))
    // no foreign key holds these to the space ("Memory", v23 and v24)
    await tx.delete(problemReports).where(eq(problemReports.workspaceId, id))
    await tx.delete(spaceRules).where(eq(spaceRules.workspaceId, id))
    await tx.delete(spaceNames).where(eq(spaceNames.workspaceId, id))
    await tx.delete(spaceGraphics).where(eq(spaceGraphics.workspaceId, id))
    await tx.delete(spaceRecipes).where(eq(spaceRecipes.workspaceId, id))
    await tx.delete(spaceCorrections).where(eq(spaceCorrections.workspaceId, id))
    await tx.delete(publisherLinks).where(eq(publisherLinks.workspaceId, id))
    const gone = await tx.delete(jobs).where(eq(jobs.workspaceId, id)).returning({ id: jobs.id })
    await tx.delete(workspaces).where(eq(workspaces.id, id))
    return gone
  })
  jobsDeleted(removed.map((j) => j.id))
  await ctx().storage.deletePrefix(`ws/${id}/`).catch(() => undefined)
  ctx().bus.publish(id, 'workspace', { id, deleted: true }, { id, inline: { id, deleted: true } })
}

export function defaultBrand(name: string): BrandKitDoc {
  return { name, colors: ['#0b1830', '#ff5a5f', '#f3f5fa', '#35e0ff'], fonts: { headline: 'Montserrat', body: 'Inter' }, captionPreset: 'clean', voice: 'af_heart' }
}

export async function getBrand(workspaceId: string): Promise<BrandKitDoc> {
  const db = ctx().db
  const row = (await db.select().from(brandKits).where(eq(brandKits.workspaceId, workspaceId)).limit(1))[0]
  if (row) return row.doc
  const ws = (await db.select().from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1))[0]
  return defaultBrand(ws?.name ?? 'Brand')
}

const hex = z.string().regex(/^#[0-9a-fA-F]{3,8}$/, 'must be a hex colour')
export const BrandSchema = z.object({
  name: z.string().trim().min(1).max(80),
  colors: z.array(hex).max(12),
  fonts: z.object({ headline: z.string().min(1).max(60), body: z.string().min(1).max(60) }),
  logoAssetId: z.string().max(80).optional(),
  captionPreset: z.string().max(40).optional(),
  voice: z.string().max(80).optional(),
  customFonts: z.array(z.string().max(60)).max(4).optional(),
})

/** The stored default kit (null: none saved yet, the space shows defaultBrand()), for an If-Match base. */
export async function storedDefaultKit(workspaceId: string): Promise<BrandKitDoc | null> {
  return (await ctx().db.select({ doc: brandKits.doc }).from(brandKits).where(eq(brandKits.workspaceId, workspaceId)).limit(1))[0]?.doc ?? null
}

/**
 * Save the space's default kit (fonts: bundled or uploaded to the space, see services/brand.ts). With `base` (an
 * If-Match: the stored kit that was checked, or null for none yet) it saves only while that is still what's stored,
 * in one statement; otherwise 412.
 */
export async function saveDefaultKit(workspaceId: string, raw: BrandKitDoc, base?: { doc: BrandKitDoc | null }): Promise<BrandKitDoc> {
  const { checkKitDoc } = await import('../services/brand')
  const doc = await checkKitDoc(workspaceId, raw)
  const now = Date.now()
  const db = ctx().db
  if (!base)
    await db
      .insert(brandKits)
      .values({ workspaceId, doc, updatedAt: now })
      .onConflictDoUpdate({ target: brandKits.workspaceId, set: { doc, updatedAt: now } })
  else {
    const saved = base.doc
      ? await db
          .update(brandKits)
          .set({ doc, updatedAt: now })
          .where(and(eq(brandKits.workspaceId, workspaceId), sql`${brandKits.doc} = ${JSON.stringify(base.doc)}::jsonb`))
          .returning({ id: brandKits.workspaceId })
      : await db.insert(brandKits).values({ workspaceId, doc, updatedAt: now }).onConflictDoNothing().returning({ id: brandKits.workspaceId })
    if (!saved.length) throw changedMeanwhile('The brand kit')
  }
  // open Brand kit pages and editors reload it
  const ev = { id: workspaceId, deleted: false, brand: true }
  ctx().bus.publish(workspaceId, 'workspace', ev, { id: workspaceId, inline: ev })
  return doc
}

export const workspaceRoutes = new Hono<AppEnv>()

workspaceRoutes.get('/', async (c) => c.json(await listWorkspaces(requireUser(c).id)))

workspaceRoutes.post('/', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80) }))
  return c.json(await createWorkspace(u.id, b.name))
})

const NameSchema = z.object({ name: z.string().trim().min(1).max(80) })

workspaceRoutes.patch('/:id', async (c) => {
  const u = requireUser(c)
  const b = await body(c, NameSchema)
  const cur = (await ctx().db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, c.req.param('id'))).limit(1))[0]
  if (cur) checkIfMatch(c, { name: cur.name }, 'This space')
  const ws = await renameWorkspace(u.id, c.req.param('id'), b.name, cur && matchRequired(c) ? cur.name : undefined)
  if (ws.etag) c.header('ETag', ws.etag)
  return c.json(ws)
})

workspaceRoutes.delete('/:id', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const name = (await ctx().db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, id)).limit(1))[0]?.name
  await deleteWorkspace(u.id, id)
  await audit(c, { kind: 'workspace.deleted', workspaceId: id, targetId: id, target: name ?? id, data: { name } })
  return c.json({ ok: true })
})

workspaceRoutes.get('/:id/members', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'viewer')
  const rows = await ctx()
    .db.select({ userId: users.id, name: users.name, email: users.email, role: memberships.role })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(eq(memberships.workspaceId, id))
    .orderBy(memberships.createdAt)
  return c.json(rows as Member[])
})

/** Tell everyone's open screens (and the person affected) that the member list changed. */
function membersChanged(workspaceId: string) {
  ctx().bus.publish(workspaceId, 'workspace', { id: workspaceId, deleted: false, members: true }, { id: workspaceId, inline: { id: workspaceId, deleted: false, members: true } })
}

async function ownerCount(workspaceId: string): Promise<number> {
  const [r] = await ctx()
    .db.select({ n: sql<number>`count(*)::int` })
    .from(memberships)
    .where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, 'owner')))
  return Number(r?.n ?? 0)
}

/** Change a member's role (owner). A space always keeps at least one owner. */
workspaceRoutes.patch('/:id/members/:userId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const target = c.req.param('userId')
  await requireRole(u.id, id, 'owner')
  const b = await body(c, z.object({ role: z.enum(['owner', 'editor', 'viewer']) }))
  const current = await memberRole(target, id)
  if (!current) throw notFound('This person is not a member of the space')
  if (current === 'owner' && b.role !== 'owner' && (await ownerCount(id)) <= 1)
    throw new HttpError(409, 'conflict', 'A space needs at least one owner. Make someone else an owner first.')
  await ctx().db.update(memberships).set({ role: b.role }).where(and(eq(memberships.workspaceId, id), eq(memberships.userId, target)))
  membersChanged(id)
  if (current !== b.role) {
    await recordActivity({ workspaceId: id, actorId: u.id, kind: 'member.role', data: { member: await userName(target), role: b.role } })
    await audit(c, { kind: 'member.role', workspaceId: id, targetId: target, target: await userEmail(target), data: { from: current, to: b.role } })
  }
  return c.json({ ok: true, role: b.role })
})

/**
 * Remove a member (owner), or leave (anyone, for themselves). The last owner can't go; a personal space is its
 * owner's for good. Their pending invites to this space are withdrawn too, so an old link can't bring them back.
 */
workspaceRoutes.delete('/:id/members/:userId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const target = c.req.param('userId')
  const self = target === u.id
  await requireRole(u.id, id, self ? 'viewer' : 'owner', { whenReadOnly: 'allow' })
  const current = await memberRole(target, id)
  if (!current) throw notFound('This person is not a member of the space')
  const ws = (await ctx().db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1))[0]
  if (ws?.personal && ws.createdBy === target) throw new HttpError(409, 'conflict', 'This is their personal space; it can’t be left.')
  if (current === 'owner' && (await ownerCount(id)) <= 1)
    throw new HttpError(409, 'conflict', self ? 'You’re the only owner. Make someone else an owner before you leave.' : 'A space needs at least one owner.')
  const email = (await ctx().db.select({ email: users.email }).from(users).where(eq(users.id, target)).limit(1))[0]?.email
  await ctx().db.transaction(async (tx) => {
    await tx.delete(memberships).where(and(eq(memberships.workspaceId, id), eq(memberships.userId, target)))
    // their agents leave with them: coming back doesn't bring an old key back to life
    await tx.delete(agentKeys).where(and(eq(agentKeys.workspaceId, id), eq(agentKeys.userId, target)))
    if (email)
      await tx
        .update(invites)
        .set({ revokedAt: Date.now() })
        .where(and(eq(invites.workspaceId, id), eq(invites.email, email.toLowerCase()), isNull(invites.acceptedAt), isNull(invites.revokedAt)))
  })
  membersChanged(id)
  await recordActivity(self ? { workspaceId: id, actorId: u.id, kind: 'member.left' } : { workspaceId: id, actorId: u.id, kind: 'member.removed', data: { member: await userName(target) } })
  await audit(c, { kind: self ? 'member.left' : 'member.removed', workspaceId: id, targetId: target, target: email ?? target, data: { role: current } })
  return c.json({ ok: true })
})

/**
 * Hand the space over (owner): the member becomes an owner and the one asking steps down to editor, in one go, so the
 * space is never without an owner. A personal space stays its creator's.
 */
workspaceRoutes.post('/:id/members/:userId/transfer', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const target = c.req.param('userId')
  await requireRole(u.id, id, 'owner', { whenReadOnly: 'allow' })
  if (target === u.id) throw new HttpError(400, 'invalid', 'Choose someone else to hand the space to')
  const ws = (await ctx().db.select().from(workspaces).where(eq(workspaces.id, id)).limit(1))[0]
  if (ws?.personal) throw new HttpError(409, 'conflict', 'A personal space can’t be handed over. Create a team space to share work.')
  if (!(await memberRole(target, id))) throw notFound('This person is not a member of the space')
  await ctx().db.transaction(async (tx) => {
    await tx.update(memberships).set({ role: 'owner' }).where(and(eq(memberships.workspaceId, id), eq(memberships.userId, target)))
    await tx.update(memberships).set({ role: 'editor' }).where(and(eq(memberships.workspaceId, id), eq(memberships.userId, u.id)))
  })
  membersChanged(id)
  await recordActivity({ workspaceId: id, actorId: u.id, kind: 'member.role', data: { member: await userName(target), role: 'owner' } })
  await audit(c, { kind: 'member.transfer', workspaceId: id, targetId: target, target: await userEmail(target), data: { to: 'owner', fromOwner: u.id } })
  return c.json({ ok: true })
})

const inviteUrl = (token: string) => `${ctx().config.publicUrl ?? ''}/invite/${token}`

type InviteRow = typeof invites.$inferSelect

/** Rows made before v7 have no expires_at: they count 7 days from creation. */
const inviteExpiry = (inv: InviteRow) => inv.expiresAt ?? inv.createdAt + INVITE_TTL_MS

function inviteStatus(inv: InviteRow, now = Date.now()): InviteStatus {
  if (inv.acceptedAt) return 'accepted'
  if (inv.revokedAt) return 'revoked'
  if (inviteExpiry(inv) <= now) return 'expired'
  return 'pending'
}

/** Invite mails one owner can send in an hour; past it the invite is still made, and its link is copied by hand. */
export const INVITE_MAILS_PER_HOUR = 50
/** Resend waits this long after the last send. */
export const RESEND_AFTER_MS = 60_000
/** Expired invites stay in the owner's list this long, so they can be sent again. */
const EXPIRED_LISTED_MS = 30 * 24 * 3600 * 1000

const pendingDto = (r: InviteRow, now = Date.now()): PendingInvite => ({
  token: r.token,
  email: r.email,
  role: r.role as Role,
  createdAt: r.createdAt,
  expiresAt: inviteExpiry(r),
  inviteUrl: inviteUrl(r.token),
  status: inviteStatus(r, now) === 'expired' ? 'expired' : 'pending',
  ...(r.sentAt ? { sentAt: r.sentAt } : {}),
})

/** Email an invite (when mail is on and the owner is under the hourly cap); records the send. */
async function mailInvite(c: Context, inv: InviteRow, inviter: { id: string; name: string }): Promise<boolean> {
  if (!mailEnabled()) return false
  const db = ctx().db
  const [r] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(invites)
    .where(and(eq(invites.createdBy, inviter.id), gt(invites.sentAt, Date.now() - 3600_000)))
  if (Number(r?.n ?? 0) >= INVITE_MAILS_PER_HOUR) return false
  const ws = (await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, inv.workspaceId)).limit(1))[0]
  const sent = await sendMail(inviteMail({ to: inv.email, inviter: inviter.name, space: ws?.name ?? 'a space', role: inv.role, url: appUrl(c, `/invite/${inv.token}`), expiresAt: inviteExpiry(inv) }))
  if (sent) await db.update(invites).set({ sentAt: Date.now(), sends: sql`${invites.sends} + 1` }).where(eq(invites.token, inv.token))
  return sent
}

workspaceRoutes.post('/:id/invites', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'owner')
  const b = await body(c, z.object({ email: z.string().trim().email().max(254), role: z.enum(['owner', 'editor', 'viewer']).default('editor') }))
  // a membership's seats: members and pending invitations together
  await checkSeat(id)
  const token = randomToken(24)
  const now = Date.now()
  const expiresAt = now + INVITE_TTL_MS
  const [row] = await ctx().db.insert(invites).values({ token, workspaceId: id, email: b.email.toLowerCase(), role: b.role, createdBy: u.id, createdAt: now, expiresAt }).returning()
  const emailed = await mailInvite(c, row, u)
  await audit(c, { kind: 'invite.created', workspaceId: id, target: row.email, data: { role: b.role, emailed } })
  return c.json({ ok: true, inviteUrl: inviteUrl(token), expiresAt, emailed })
})

// ---------------- the space's membership (bought on the membership website) ----------------

/** GET: the membership, if the space has one, and where to get or manage one; owners can start a claim. */
workspaceRoutes.get('/:id/membership', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  const p = await planOf(id)
  const on = ctx().config.mode === 'cloud' && provisioningOn()
  return c.json({
    ...(p ? { membership: { source: p.source, plan: p.plan, status: p.status, seats: p.seats, updatedAt: p.updatedAt, ...(isWaiting(p) ? { trialWaiting: true } : {}) } } : {}),
    membershipUrl: ctx().config.membershipUrl,
    canClaim: on && role === 'owner' && (!p || (p.status !== 'active' && p.status !== 'trialing')),
  })
})

/** POST (owners): a link to the membership website that puts the membership bought there on this space. */
workspaceRoutes.post('/:id/membership/claim', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'owner', { whenReadOnly: 'allow' })
  if (ctx().config.mode !== 'cloud' || !provisioningOn()) throw new HttpError(404, 'not_found', 'Memberships aren’t set up on this server.')
  const held = await planOf(id)
  if (held?.status === 'active' || held?.status === 'trialing') throw new HttpError(409, 'conflict', 'This space already has a running membership')
  const { token, expiresAt } = makeClaim(id, u.id)
  const url = new URL(ctx().config.membershipUrl)
  url.searchParams.set('ps_claim', token)
  await audit(c, { kind: 'membership.claim', workspaceId: id })
  return c.json({ url: url.toString(), claim: token, expiresAt })
})

workspaceRoutes.get('/:id/invites', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'owner')
  const rows = await ctx().db.select().from(invites).where(eq(invites.workspaceId, id)).orderBy(desc(invites.createdAt)).limit(200)
  const now = Date.now()
  const list: PendingInvite[] = rows
    .filter((r) => {
      const s = inviteStatus(r, now)
      return s === 'pending' || (s === 'expired' && inviteExpiry(r) > now - EXPIRED_LISTED_MS)
    })
    .map((r) => pendingDto(r, now))
  return c.json(list)
})

/** Send an invite again: a fresh 7 days, and another email when mail is on (the link stays the same). */
workspaceRoutes.post('/:id/invites/:token/resend', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'owner')
  const db = ctx().db
  const inv = (await db.select().from(invites).where(and(eq(invites.token, c.req.param('token')), eq(invites.workspaceId, id))).limit(1))[0]
  if (!inv || inv.acceptedAt || inv.revokedAt) throw notFound('Invite not found, or it was already used or withdrawn')
  const now = Date.now()
  if (inv.sentAt && now - inv.sentAt < RESEND_AFTER_MS) throw new HttpError(429, 'quota', 'It was just sent. Wait a minute before sending it again.')
  const [row] = await db.update(invites).set({ expiresAt: now + INVITE_TTL_MS }).where(eq(invites.token, inv.token)).returning()
  const emailed = await mailInvite(c, row, u)
  const fresh = (await db.select().from(invites).where(eq(invites.token, inv.token)).limit(1))[0] ?? row
  await audit(c, { kind: 'invite.resent', workspaceId: id, target: inv.email, data: { role: inv.role, emailed } })
  return c.json({ ...pendingDto(fresh), emailed } satisfies PendingInvite)
})

workspaceRoutes.delete('/:id/invites/:token', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'owner', { whenReadOnly: 'allow' })
  const rows = await ctx()
    .db.update(invites)
    .set({ revokedAt: Date.now() })
    .where(and(eq(invites.token, c.req.param('token')), eq(invites.workspaceId, id), isNull(invites.acceptedAt)))
    .returning({ token: invites.token, email: invites.email, role: invites.role })
  if (!rows.length) throw notFound('Invite not found, or it was already used')
  await audit(c, { kind: 'invite.withdrawn', workspaceId: id, target: rows[0].email, data: { role: rows[0].role } })
  return c.json({ ok: true })
})

workspaceRoutes.get('/:id/brand', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'viewer')
  const doc = await getBrand(id)
  setEtag(c, doc)
  return c.json(doc)
})

workspaceRoutes.put('/:id/brand', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const raw = (await body(c, BrandSchema)) as BrandKitDoc
  const stored = await storedDefaultKit(id)
  checkIfMatch(c, await getBrand(id), 'The brand kit')
  const doc = await saveDefaultKit(id, raw, matchRequired(c) ? { doc: stored } : undefined)
  setEtag(c, doc)
  return c.json(doc)
})

// ---- invites (mounted at /api/invites) ----
export const inviteRoutes = new Hono<AppEnv>()

async function loadInvite(token: string): Promise<InviteRow> {
  const inv = (await ctx().db.select().from(invites).where(eq(invites.token, token)).limit(1))[0]
  if (!inv) throw notFound('Invite not found')
  return inv
}

inviteRoutes.get('/:token', async (c) => {
  const u = requireUser(c)
  const inv = await loadInvite(c.req.param('token'))
  const ws = (await ctx().db.select().from(workspaces).where(eq(workspaces.id, inv.workspaceId)).limit(1))[0]
  const info: InviteInfo = {
    workspaceId: inv.workspaceId,
    workspaceName: ws?.name ?? '',
    role: inv.role as Role,
    email: inv.email,
    status: inviteStatus(inv),
    expiresAt: inviteExpiry(inv),
    ...(inv.acceptedAt ? { acceptedAt: inv.acceptedAt } : {}),
    forYou: u.email.toLowerCase() === inv.email.toLowerCase(),
    member: (await memberRole(u.id, inv.workspaceId)) !== null,
  }
  return c.json(info)
})

/**
 * Accept: only the account the invite was sent to, only once, only while it's live. The claim is one conditional
 * UPDATE, so two people racing on one link can't both join. An existing member keeps their role unless the
 * invite raises it.
 */
inviteRoutes.post('/:token/accept', async (c) => {
  const u = requireUser(c)
  const db = ctx().db
  const inv = await loadInvite(c.req.param('token'))
  if (u.email.toLowerCase() !== inv.email.toLowerCase())
    throw new HttpError(403, 'forbidden', `This invite is for ${inv.email}. Sign in with that address to accept it.`)
  const status = inviteStatus(inv)
  if (status === 'accepted') {
    if (inv.acceptedBy === u.id) return c.json((await listWorkspaces(u.id)).find((w) => w.id === inv.workspaceId))
    throw new HttpError(409, 'conflict', 'This invite has already been used')
  }
  if (status === 'revoked') throw new HttpError(410, 'conflict', 'This invite was withdrawn by an owner of the space')
  if (status === 'expired') throw new HttpError(410, 'conflict', 'This invite has expired. Ask an owner of the space for a new one.')
  const member = (await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.workspaceId, inv.workspaceId), eq(memberships.userId, u.id))).limit(1))[0]
  if (!member) await checkSeat(inv.workspaceId, { accepting: true })
  const now = Date.now()
  await db.transaction(async (tx) => {
    const claimed = await tx
      .update(invites)
      .set({ acceptedAt: now, acceptedBy: u.id })
      .where(and(eq(invites.token, inv.token), isNull(invites.acceptedAt), isNull(invites.revokedAt)))
      .returning({ token: invites.token })
    if (!claimed.length) throw new HttpError(409, 'conflict', 'This invite has already been used')
    const existing = (await tx.select().from(memberships).where(and(eq(memberships.workspaceId, inv.workspaceId), eq(memberships.userId, u.id))).limit(1))[0]
    if (!existing) await tx.insert(memberships).values({ workspaceId: inv.workspaceId, userId: u.id, role: inv.role, createdAt: now })
    else if (!roleAtLeast(existing.role as Role, inv.role as Role))
      await tx.update(memberships).set({ role: inv.role }).where(and(eq(memberships.workspaceId, inv.workspaceId), eq(memberships.userId, u.id)))
  })
  await recordActivity({ workspaceId: inv.workspaceId, actorId: u.id, kind: 'member.joined', data: { role: inv.role } })
  await audit(c, { kind: 'invite.accepted', workspaceId: inv.workspaceId, targetId: u.id, target: inv.email, data: { role: inv.role, invitedBy: inv.createdBy } })
  const ws = (await listWorkspaces(u.id)).find((w) => w.id === inv.workspaceId)
  return c.json(ws)
})

const userName = async (id: string) => (await ctx().db.select({ name: users.name }).from(users).where(eq(users.id, id)).limit(1))[0]?.name ?? 'someone'
const userEmail = async (id: string) => (await ctx().db.select({ email: users.email }).from(users).where(eq(users.id, id)).limit(1))[0]?.email ?? id
