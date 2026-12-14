// The signed-in person's own account (A-17): profile, email and password, sessions and app links, notification
// choices, and deleting the account. Mounted at /api/account; routes are listed in packages/core/src/account.ts.
import { Hono } from 'hono'
import { and, desc, eq, gt } from 'drizzle-orm'
import * as z from 'zod/v4'
import { type AccountInfo, type AccountSession, type EmailChangeResult, normalizeNotifications, type NotificationPrefs, type WhatsNewSeen } from '@producer/core'
import { deleteCookie } from 'hono/cookie'
import { type AppEnv, type UserRow, SESSION_COOKIE, appUrl, clientIp, endSessions, hashPassword, requireUser, verifyPassword } from '../auth'
import { ctx } from '../context'
import { sessions, users } from '../db/schema'
import { userDto } from '../dto'
import { HttpError, body, notFound } from '../http'
import { mailEnabled, sendMail } from '../mail'
import { emailChangeMail, passwordChangedNotice } from '../mail/messages'
import { checkTokenIpRate, deleteAccount, issueToken, pendingEmail, planAccountDelete } from '../services/account'
import { AVATAR_COLORS, sendVerification } from './auth'
import { audit } from '../services/audit'
import { UNSET_PASSWORD_PREFIX } from '../services/membership'

async function loadUser(id: string): Promise<UserRow> {
  const u = (await ctx().db.select().from(users).where(eq(users.id, id)).limit(1))[0]
  if (!u) throw notFound('This account no longer exists')
  return u
}

async function accountInfo(u: UserRow): Promise<AccountInfo> {
  const plan = await planAccountDelete(u.id)
  const pending = await pendingEmail(u.id)
  return {
    user: userDto(u),
    emailVerified: u.emailVerifiedAt != null,
    ...(pending ? { pendingEmail: pending } : {}),
    mail: mailEnabled(),
    notifications: normalizeNotifications(u.notify),
    soleOwnerOf: plan.blocked,
  }
}

/** The desktop app's local account isn't a real sign-in: its email, password and deletion live on the cloud. */
function cloudOnly() {
  if (ctx().config.mode !== 'cloud') throw new HttpError(409, 'conflict', 'Manage your email, password and account on Producer Studio cloud.')
}

/** Changing who the account is takes its password again: a session left open on someone else's screen isn't enough. */
async function confirmPassword(u: UserRow, password: string) {
  if (!(await verifyPassword(password, u.passwordHash))) throw new HttpError(403, 'forbidden', 'That password isn’t right')
}

export const accountRoutes = new Hono<AppEnv>()

accountRoutes.get('/', async (c) => c.json(await accountInfo(await loadUser(requireUser(c).id))))

accountRoutes.patch('/', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ name: z.string().trim().min(1).max(80).optional(), avatarColor: z.enum(AVATAR_COLORS as [string, ...string[]]).optional() }).strict())
  if (b.name !== undefined || b.avatarColor !== undefined) await ctx().db.update(users).set(b).where(eq(users.id, u.id))
  return c.json(await accountInfo(await loadUser(u.id)))
})

accountRoutes.post('/password', async (c) => {
  cloudOnly()
  const u = await loadUser(requireUser(c).id)
  const b = await body(c, z.object({ current: z.string().max(200).default(''), password: z.string().min(8, 'Use at least 8 characters').max(200) }))
  // an account a membership website made has no password to confirm: its first one is chosen after a sign-in link
  if (!u.passwordHash.startsWith(UNSET_PASSWORD_PREFIX)) await confirmPassword(u, b.current)
  await ctx().db.update(users).set({ passwordHash: await hashPassword(b.password) }).where(eq(users.id, u.id))
  // everyone else signed in as them is out; this browser stays in. App links stay (Sign out everywhere ends those).
  await endSessions(u.id, { except: c.get('sessionId') })
  void sendMail(passwordChangedNotice({ to: u.email, name: u.name }))
  await audit(c, { kind: 'password.changed', actor: u, targetId: u.id, target: u.email })
  return c.json({ ok: true })
})

/**
 * Change the sign-in email. With mail on, the new address gets a confirmation link and nothing changes until it's
 * used; with mail off nothing could confirm it, so the change (password-checked) is made at once.
 */
accountRoutes.post('/email', async (c) => {
  cloudOnly()
  const u = await loadUser(requireUser(c).id)
  const b = await body(c, z.object({ email: z.string().trim().email().max(254), password: z.string().max(200) }))
  await confirmPassword(u, b.password)
  const email = b.email.toLowerCase()
  if (email === u.email) throw new HttpError(400, 'invalid', 'That’s already your email')
  const db = ctx().db
  const taken = (await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1))[0]
  if (taken) throw new HttpError(409, 'conflict', 'Another account already uses that address')
  if (!mailEnabled()) {
    await db.update(users).set({ email, emailVerifiedAt: null }).where(eq(users.id, u.id))
    await audit(c, { kind: 'email.changed', actor: u, targetId: u.id, target: u.email, data: { from: u.email, to: email } })
    return c.json({ ok: true, email } satisfies EmailChangeResult)
  }
  await checkTokenIpRate(clientIp(c))
  const token = await issueToken(u.id, 'email', email, clientIp(c))
  if (!token) throw new HttpError(429, 'quota', 'Too many confirmation mails this hour. Try again later.')
  const sent = await sendMail(emailChangeMail({ to: email, name: u.name, url: appUrl(c, `/verify/${token}`) }))
  if (!sent) throw new HttpError(502, 'server', 'The confirmation mail couldn’t be sent. Try again in a moment.')
  await audit(c, { kind: 'email.change.requested', actor: u, targetId: u.id, target: u.email, data: { to: email } })
  return c.json({ ok: true, pending: email } satisfies EmailChangeResult)
})

accountRoutes.post('/verify', async (c) => {
  cloudOnly()
  const u = await loadUser(requireUser(c).id)
  if (u.emailVerifiedAt) return c.json({ ok: true, emailed: false })
  if (!mailEnabled()) throw new HttpError(409, 'conflict', 'This server sends no mail, so addresses can’t be confirmed.')
  await checkTokenIpRate(clientIp(c))
  const emailed = await sendVerification(c, u.id)
  if (!emailed) throw new HttpError(429, 'quota', 'A confirmation was sent recently. Check your inbox, or try again in an hour.')
  return c.json({ ok: true, emailed })
})

const NotifyPatch = z.object({ browser: z.boolean(), emailJobs: z.boolean(), emailReviews: z.boolean() }).partial().strict()

accountRoutes.put('/notifications', async (c) => {
  const u = await loadUser(requireUser(c).id)
  const patch = await body(c, NotifyPatch)
  const next: NotificationPrefs = normalizeNotifications({ ...normalizeNotifications(u.notify), ...patch })
  await ctx().db.update(users).set({ notify: { ...next } }).where(eq(users.id, u.id))
  return c.json(next)
})

// What's new (core/whatsNew.ts): when they last closed the banner; never closed counts from when the account was made
accountRoutes.get('/whats-new', async (c) => {
  const u = await loadUser(requireUser(c).id)
  return c.json({ seenAt: u.whatsNewSeenAt ?? u.createdAt } satisfies WhatsNewSeen)
})

accountRoutes.post('/whats-new/seen', async (c) => {
  const u = await loadUser(requireUser(c).id)
  const b = await body(c, z.object({ at: z.number().finite().nonnegative().optional() }).strict())
  // never in the future (a wrong clock would hide what ships next) and never back in time (another device closed it later)
  const at = Math.max(u.whatsNewSeenAt ?? u.createdAt, Math.min(b.at ?? Date.now(), Date.now()))
  await ctx().db.update(users).set({ whatsNewSeenAt: at }).where(eq(users.id, u.id))
  return c.json({ seenAt: at } satisfies WhatsNewSeen)
})

accountRoutes.get('/sessions', async (c) => {
  const u = requireUser(c)
  const current = c.get('sessionId')
  const rows = await ctx()
    .db.select()
    .from(sessions)
    .where(and(eq(sessions.userId, u.id), gt(sessions.expiresAt, Date.now())))
    .orderBy(desc(sessions.createdAt))
  const list: AccountSession[] = rows.map((s) => ({
    id: s.id,
    current: s.id === current,
    ...(s.userAgent ? { userAgent: s.userAgent } : {}),
    createdAt: s.createdAt,
    ...(s.lastSeenAt ? { lastSeenAt: s.lastSeenAt } : {}),
    expiresAt: s.expiresAt,
  }))
  // the one in use first
  return c.json(list.sort((a, b) => Number(b.current) - Number(a.current)))
})

accountRoutes.delete('/sessions/:id', async (c) => {
  const u = requireUser(c)
  const gone = await ctx()
    .db.delete(sessions)
    .where(and(eq(sessions.id, c.req.param('id')), eq(sessions.userId, u.id)))
    .returning({ id: sessions.id })
  if (!gone.length) throw notFound('That session already ended')
  ctx().bus.accessChanged(u.id)
  await audit(c, { kind: 'session.revoked', targetId: u.id, target: u.email })
  return c.json({ ok: true })
})

/** Every other browser session ends and every desktop app is unlinked; this browser stays signed in. */
accountRoutes.post('/sign-out-everywhere', async (c) => {
  const u = requireUser(c)
  const n = await endSessions(u.id, { except: c.get('sessionId'), devices: true })
  await audit(c, { kind: 'sessions.ended', targetId: u.id, target: u.email, data: n })
  return c.json({ ok: true, ...n })
})

accountRoutes.delete('/', async (c) => {
  cloudOnly()
  const u = await loadUser(requireUser(c).id)
  const b = await body(c, z.object({ password: z.string().max(200) }))
  await confirmPassword(u, b.password)
  await deleteAccount(u.id)
  // the entry outlives the account: who it was is kept as their email
  await audit(c, { kind: 'account.deleted', actor: { id: u.id, email: u.email }, targetId: u.id, target: u.email })
  deleteCookie(c, SESSION_COOKIE, { path: '/' })
  return c.json({ ok: true })
})
