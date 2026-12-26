// Memberships bought on a membership website (meyousocial.com, WordPress + MemberPress) for a Producer Studio space,
// and the provisioning that keeps them in step (routes/provision.ts; the contract is docs/integrations/meyousocial.md).
//
//   The website signs every call with PROVISION_SECRET (HMAC-SHA256 over "<timestamp>.<body>", ±5 minutes, each
//   signature once). A signup creates the space (and the account, when the email has none) and returns a one-time
//   sign-in link the website sends its member to; a status or plan change updates the membership; a "claim" (made in
//   the app by a space's owner, carried through the website's checkout) puts a membership on a space that already exists.
//
// What a membership gives a space (roadmap step 29, from the owner's answers of 17 Dec 2026, after meyousocial.com's
// membership page): the same Producer at every tier (tiers differ in which tools and how much part a member takes, never
// in how much of a tool), and its seats (members + pending invites).
//   - trialing: the server's own AI, up to TRIAL_AI_USD ($10) for the whole trial (trialSpend), counted from its start.
//   - active (paid): the member's own AI keys (Settings → AI). The server's AI only where an operator turned it on.
//   - past_due, paused: no server AI; everything else as active.
//   - cancelled, expired: read-only for 30 days from when it ended (open, watch, export and download still work; see
//     readOnlyOf, enforced in http.ts requireRole), then listed on Operator → Memberships until a person deletes it.
// Spaces with no membership are as before.
import crypto from 'node:crypto'
import { and, eq, isNull, sql } from 'drizzle-orm'
import { TRIAL_WAITING, trialEndsAt, trialDay, type TrialInfo, type Workspace } from '@producer/core'
import { ctx } from '../context'
import { invites, memberships, users, workspacePlans, workspaces } from '../db/schema'
import { HttpError } from '../http'
import { newId } from '../ids'
import { fillPlaces, inPlaces, isWaiting, placeFor } from './trials'
import { issueToken } from './account'

export type PlanRow = typeof workspacePlans.$inferSelect

export const MEMBERSHIP_STATUSES = ['trialing', 'active', 'past_due', 'paused', 'cancelled', 'expired'] as const
export type MembershipStatus = (typeof MEMBERSHIP_STATUSES)[number]

/** Statuses that end a membership: the space goes read-only. */
export const ENDED_STATUSES: readonly string[] = ['cancelled', 'expired']
/** How long an ended membership's space stays readable before it waits for deletion. */
export const READ_ONLY_DAYS = 30
const DAY = 24 * 3600_000
/** Who turned the server's AI on, when an operator did (usage route): kept through a membership's changes. */
export const OPERATOR_GRANT = 'operator:'

/** How far a signed call's timestamp may be from this server's clock. */
export const SIGNATURE_WINDOW_MS = 5 * 60_000
/** A claim link from the app lasts this long (time to go through the website's checkout). */
export const CLAIM_TTL_MS = 7 * 24 * 3600_000
/** A password hash nobody can sign in with: an account the website made, until its person chooses a password. */
export const UNSET_PASSWORD_PREFIX = 'unset$'

export const provisioningOn = () => !!ctx().config.provisionSecret

const hmac = (key: string, data: string) => crypto.createHmac('sha256', key).update(data).digest()
const b64url = (b: Buffer) => b.toString('base64url')

// ---------------- signed calls from the website ----------------

/** Signatures already used within the window (a replayed call is refused). One process serves the API. */
const seen = new Map<string, number>()

/**
 * Check a provisioning call's signature: `X-PS-Timestamp` (milliseconds or seconds since 1970) and
 * `X-PS-Signature: sha256=<hex HMAC-SHA256 of "<timestamp>.<raw body>">`. Throws 401 with the reason.
 */
export function verifySignature(o: { timestamp?: string | null; signature?: string | null; body: string; now?: number }): void {
  const secret = ctx().config.provisionSecret
  if (!secret) throw new HttpError(404, 'not_found', 'Provisioning isn’t set up on this server (PROVISION_SECRET).')
  const now = o.now ?? Date.now()
  const ts = Number(o.timestamp)
  if (!o.timestamp || !Number.isFinite(ts)) throw new HttpError(401, 'unauthorized', 'Missing X-PS-Timestamp')
  const ms = ts < 1e12 ? ts * 1000 : ts
  if (Math.abs(now - ms) > SIGNATURE_WINDOW_MS) throw new HttpError(401, 'unauthorized', 'X-PS-Timestamp is more than 5 minutes from the server’s clock')
  const m = /^sha256=([0-9a-f]{64})$/i.exec(o.signature?.trim() ?? '')
  if (!m) throw new HttpError(401, 'unauthorized', 'Missing or malformed X-PS-Signature (sha256=<hex>)')
  const want = hmac(secret, `${o.timestamp}.${o.body}`)
  const got = Buffer.from(m[1].toLowerCase(), 'hex')
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new HttpError(401, 'unauthorized', 'Bad signature')
  for (const [k, at] of seen) if (now - at > 2 * SIGNATURE_WINDOW_MS) seen.delete(k)
  const key = m[1].toLowerCase()
  if (seen.has(key)) throw new HttpError(401, 'unauthorized', 'This signed request was already used')
  seen.set(key, now)
}

/** The headers for a call signed with `secret` (tests; docs show the same in PHP). */
export function signedHeaders(secret: string, body: string, now = Date.now()): Record<string, string> {
  const ts = String(now)
  return { 'x-ps-timestamp': ts, 'x-ps-signature': `sha256=${hmac(secret, `${ts}.${body}`).toString('hex')}` }
}

// ---------------- claims: a space's owner buys a membership for it ----------------

/** A claim for `workspaceId` by its owner `userId`: "v1.<ws>.<user>.<exp>.<sig>" (signed with the provisioning secret). */
export function makeClaim(workspaceId: string, userId: string, now = Date.now()): { token: string; expiresAt: number } {
  const secret = ctx().config.provisionSecret
  if (!secret) throw new HttpError(404, 'not_found', 'Memberships aren’t set up on this server.')
  const exp = now + CLAIM_TTL_MS
  const payload = `v1.${workspaceId}.${userId}.${exp}`
  return { token: `${payload}.${b64url(hmac(secret, `claim.${payload}`))}`, expiresAt: exp }
}

/** The space and owner a claim names, or 400 when it is malformed, forged or expired. */
export function readClaim(token: string, now = Date.now()): { workspaceId: string; userId: string } {
  const secret = ctx().config.provisionSecret
  const parts = token.split('.')
  if (!secret || parts.length !== 5 || parts[0] !== 'v1') throw new HttpError(400, 'invalid', 'That claim isn’t one this server made')
  const [, ws, uid, exp, sig] = parts
  const want = hmac(secret, `claim.v1.${ws}.${uid}.${exp}`)
  const got = Buffer.from(sig, 'base64url')
  if (got.length !== want.length || !crypto.timingSafeEqual(got, want)) throw new HttpError(400, 'invalid', 'That claim isn’t one this server made')
  if (!(Number(exp) > now)) throw new HttpError(400, 'invalid', 'That claim has expired: start again from the space’s settings')
  return { workspaceId: ws, userId: uid }
}

// ---------------- the memberships ----------------

export async function planOf(workspaceId: string): Promise<PlanRow | undefined> {
  return (await ctx().db.select().from(workspacePlans).where(eq(workspacePlans.workspaceId, workspaceId)).limit(1))[0]
}

/** A few seconds of memory per space for requireRole, which asks on every change (cleared when a membership changes). */
const recent = new Map<string, { at: number; row: PlanRow | undefined }>()
const RECENT_MS = 5_000
export function forgetPlan(workspaceId?: string) {
  if (workspaceId) recent.delete(workspaceId)
  else recent.clear()
}
async function planSoon(workspaceId: string): Promise<PlanRow | undefined> {
  const hit = recent.get(workspaceId)
  if (hit && Date.now() - hit.at < RECENT_MS) return hit.row
  const row = await planOf(workspaceId)
  if (recent.size > 5000) recent.clear()
  recent.set(workspaceId, { at: Date.now(), row })
  return row
}

export interface ReadOnly {
  /** When the membership ended. */
  endedAt: number
  /** The end of its 30 read-only days; after it the space waits for deletion (still read-only). */
  until: number
}

/** The read-only days of a space whose membership ended (cancelled or expired), or null. Cloud only. */
export function readOnlyFrom(p: Pick<PlanRow, 'status' | 'endedAt' | 'updatedAt'> | undefined): ReadOnly | null {
  if (!p || !ENDED_STATUSES.includes(p.status)) return null
  const endedAt = p.endedAt ?? p.updatedAt
  return { endedAt, until: endedAt + READ_ONLY_DAYS * DAY }
}

export async function readOnlyOf(workspaceId: string): Promise<ReadOnly | null> {
  if (ctx().config.mode === 'desktop') return mirroredReadOnly(workspaceId)
  if (ctx().config.mode !== 'cloud') return null
  return readOnlyFrom(await planSoon(workspaceId))
}

/**
 * A linked desktop (step 30b): which of its spaces the website says are read-only, as the sync cycle last heard it
 * (desktop/membership.ts keeps it). Memberships live on the website; a space only on this computer has none.
 */
let mirrored = new Map<string, ReadOnly>()
export function setMirroredReadOnly(spaces: Record<string, ReadOnly>) {
  mirrored = new Map(Object.entries(spaces))
}
export function mirroredReadOnly(workspaceId: string): ReadOnly | null {
  return mirrored.get(workspaceId) ?? null
}

/** And which of them are on a free trial, with its days and AI as the website counts them (step 35a). */
let mirroredTrials = new Map<string, TrialInfo>()
export function setMirroredTrials(spaces: Record<string, TrialInfo>) {
  mirroredTrials = new Map(Object.entries(spaces))
}
export function mirroredTrial(workspaceId: string): TrialInfo | null {
  return mirroredTrials.get(workspaceId) ?? null
}

const day = (t: number) => new Date(t).toLocaleDateString('en-US', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' })

/** What a person is told when they try to change something in a read-only space. */
export function readOnlyMessage(r: ReadOnly, now = Date.now()): string {
  const renew = `Renew at ${ctx().config.membershipUrl} to make changes again.`
  return now < r.until
    ? `This space’s membership ended on ${day(r.endedAt)}, so it’s read-only until ${day(r.until)}: you can still open, watch, export and download everything. ${renew}`
    : `This space’s membership ended on ${day(r.endedAt)}. Its 30 read-only days are over and it is waiting to be deleted: export what you want to keep now. ${renew}`
}

/** 403 when the space is read-only (requireRole, for anything that changes it). */
export async function assertWritable(workspaceId: string): Promise<void> {
  const r = await readOnlyOf(workspaceId)
  if (r) throw new HttpError(403, 'forbidden', readOnlyMessage(r), { readOnly: r })
}

// ---------------- the free trial's server AI ----------------

/**
 * What this space has spent of the server's AI since `since` (US dollars, by the day): what the provider said it cost
 * where it says (OpenRouter), else its tokens at the model's list price (core estimateCost).
 */
export async function serverAiSpend(workspaceId: string, since: number): Promise<number> {
  const { usageDaily } = await import('../db/schema')
  const { estimateCost } = await import('@producer/core')
  const fromDay = new Date(since).toISOString().slice(0, 10)
  const rows = await ctx()
    .db.select({ subject: usageDaily.subject, metric: usageDaily.metric, n: sql<number>`sum(${usageDaily.amount})` })
    .from(usageDaily)
    .where(and(eq(usageDaily.workspaceId, workspaceId), sql`${usageDaily.day} >= ${fromDay}`, sql`${usageDaily.metric} in ('ai.input_tokens', 'ai.output_tokens', 'ai.cost_microusd')`, sql`split_part(${usageDaily.subject}, '|', 1) in ('anthropic-api', 'openrouter-api')` /* the server's own AI: its Claude key, the shared OpenRouter key */))
    .groupBy(usageDaily.subject, usageDaily.metric)
  const by = new Map<string, { input: number; output: number; micro: number }>()
  for (const r of rows) {
    const b = by.get(r.subject) ?? { input: 0, output: 0, micro: 0 }
    const n = Number(r.n) || 0
    if (r.metric === 'ai.input_tokens') b.input += n
    else if (r.metric === 'ai.output_tokens') b.output += n
    else b.micro += n
    by.set(r.subject, b)
  }
  let usd = 0
  for (const [subject, b] of by) {
    const [provider, ...model] = subject.split('|')
    usd += b.micro > 0 ? b.micro / 1_000_000 : estimateCost(provider, model.join('|'), b.input, b.output)
  }
  return usd
}

export interface TrialAi {
  usedUsd: number
  /** 0 = no limit. */
  limitUsd: number
  since: number
  /** Every trial place is taken (services/trials.ts): it begins when one opens. */
  waiting?: true
}

/** A trialing space's use of the server's AI against its limit; null for a space not on a trial. */
export async function trialAiOf(workspaceId: string, p?: PlanRow): Promise<TrialAi | null> {
  const row = p ?? (await planOf(workspaceId))
  if (row?.status !== 'trialing') return null
  // waiting for a place (step 40): its 14 days and its AI haven't begun
  if (isWaiting(row)) return { usedUsd: 0, limitUsd: ctx().config.trialAiUsd, since: row.trialWaitingSince!, waiting: true }
  const since = row.trialStartedAt ?? row.createdAt
  return { usedUsd: await serverAiSpend(workspaceId, since), limitUsd: ctx().config.trialAiUsd, since }
}

/** A trialing space's trial as its member sees it (step 31b, core/trial.ts); null for a space not on a trial. */
export async function trialInfoOf(workspaceId: string, p?: PlanRow): Promise<TrialInfo | null> {
  const row = p ?? (await planOf(workspaceId))
  const t = await trialAiOf(workspaceId, row)
  return t ? { startedAt: t.since, endsAt: trialEndsAt(t.since), usedUsd: t.usedUsd, limitUsd: t.limitUsd, ...(t.waiting ? { waiting: true as const } : {}) } : null
}

const usd = (n: number) => `$${n % 1 ? n.toFixed(2) : n}`

/** What a paid member is told about the server's AI. */
export const OWN_KEYS = 'This space’s membership runs on your own AI keys: add one in Settings → AI. The server’s AI comes with the 14-day free trial.'

/**
 * Why a space whose owner turned the server's AI on can't use it now (ai/resolve.ts, before each call), or null when it
 * can: a trial that has spent its limit, a paid membership (own keys, unless an operator turned it on), an ended one.
 */
export async function serverAiHold(workspaceId: string): Promise<string | null> {
  if (ctx().config.mode !== 'cloud') return null
  const p = await planSoon(workspaceId)
  if (!p) return null
  if (p.status === 'trialing') {
    if (isWaiting(p)) return `${TRIAL_WAITING.text} ${TRIAL_WAITING.next}`
    // day 14 with no word from the website: the space stays, its server AI stops, as for a paid member (step 31b)
    const ends = trialEndsAt(p.trialStartedAt ?? p.createdAt)
    if (Date.now() >= ends)
      return `This space’s 14-day free trial ended on ${trialDay(ends)}. Add your own AI key in Settings → AI to keep going; everything you made is here, and everything that doesn’t need the AI keeps working.`
    const t = await trialAiOf(workspaceId, p)
    if (t && t.limitUsd > 0 && t.usedUsd >= t.limitUsd)
      return `This space’s free trial has used its ${usd(t.limitUsd)} of the server’s AI. Add your own AI key in Settings → AI to keep going; everything that doesn’t need the AI keeps working.`
    return null
  }
  if (p.status === 'active') return (await operatorGranted(workspaceId)) ? null : OWN_KEYS
  return builtinAiBlocked(workspaceId)
}

async function operatorGranted(workspaceId: string): Promise<boolean> {
  const { workspaceUsageSettings } = await import('../db/schema')
  const [row] = await ctx().db.select({ on: workspaceUsageSettings.builtinAi, by: workspaceUsageSettings.updatedBy }).from(workspaceUsageSettings).where(eq(workspaceUsageSettings.workspaceId, workspaceId)).limit(1)
  return Boolean(row?.on && row.by?.startsWith(OPERATOR_GRANT))
}

export async function planByExternal(source: string, externalId: string): Promise<PlanRow | undefined> {
  return (await ctx().db.select().from(workspacePlans).where(and(eq(workspacePlans.source, source), eq(workspacePlans.externalId, externalId))).limit(1))[0]
}

/**
 * What the space gets from its membership's status: the server's AI during a free trial; off otherwise (paid members
 * use their own keys), except where an operator turned it on for a paid membership.
 */
async function applyMembership(row: PlanRow, by: string): Promise<void> {
  forgetPlan(row.workspaceId)
  const { setBuiltinAi } = await import('./metering')
  if (row.status === 'trialing') return setBuiltinAi(row.workspaceId, true, by)
  if (row.status === 'active' && (await operatorGranted(row.workspaceId))) return
  await setBuiltinAi(row.workspaceId, false, by)
}

/**
 * The dates a status change sets: a trial's start (once), or since when it waits for a place (step 40; `place`: whether
 * one is free), and when it ended (cleared when it runs again).
 */
function datesFor(prev: Pick<PlanRow, 'status' | 'trialStartedAt' | 'trialWaitingSince' | 'endedAt'> | undefined, status: string, now: number, place: boolean): Pick<PlanRow, 'trialStartedAt' | 'trialWaitingSince' | 'endedAt'> {
  const ended = ENDED_STATUSES.includes(status)
  const started = prev?.trialStartedAt ?? (status === 'trialing' && place ? now : null)
  return {
    trialStartedAt: started,
    trialWaitingSince: started != null ? (prev?.trialWaitingSince ?? null) : status === 'trialing' ? (prev?.trialWaitingSince ?? now) : null,
    endedAt: ended ? (prev && ENDED_STATUSES.includes(prev.status) && prev.endedAt ? prev.endedAt : now) : null,
  }
}

/** A space whose membership isn't on a trial may not turn the server's AI key on (null: it may). */
export async function builtinAiBlocked(workspaceId: string): Promise<string | null> {
  const p = await planOf(workspaceId)
  if (!p || p.status === 'trialing') return null
  if (p.status === 'active') return OWN_KEYS
  return `This space’s membership has ${p.status === 'past_due' ? 'a payment due' : p.status === 'paused' ? 'been paused' : 'ended'}, so it can’t use the server’s AI (its own keys in Settings → AI still work). Renew at ${ctx().config.membershipUrl}.`
}

/**
 * Why `user` can't turn the server's AI key on for this space, or null when they can. Since 17 Dec 2026 (step 29) it
 * comes with a membership's free trial (up to its limit); operators can turn it on anywhere. A space with no membership
 * that had it on before keeps it (and can turn it off).
 */
export async function builtinAiRefusal(workspaceId: string, user: Parameters<typeof import('./operator').isOperator>[0]): Promise<string | null> {
  const p = await planOf(workspaceId)
  const { isOperator } = await import('./operator')
  if (isOperator(user)) return null
  if (p?.status === 'trialing') return serverAiHold(workspaceId)
  if (p) return builtinAiBlocked(workspaceId)
  return provisioningOn()
    ? `The server’s AI comes with a membership: get one for this space on its Members page (from ${ctx().config.membershipUrl}), or add your own AI key in Settings → AI.`
    : 'The server’s AI is for members. Add your own AI key in Settings → AI.'
}

/**
 * 409 when adding one more person (a member or an invite) would go past the membership's seats. `accepting`: an invite
 * being accepted already holds its seat, so only the members are counted.
 */
export async function checkSeat(workspaceId: string, o: { accepting?: boolean } = {}): Promise<void> {
  const p = await planOf(workspaceId)
  if (!p?.seats) return
  const db = ctx().db
  const [m] = await db.select({ n: sql<number>`count(*)::int` }).from(memberships).where(eq(memberships.workspaceId, workspaceId))
  if (o.accepting) {
    if (Number(m?.n ?? 0) >= p.seats) throw new HttpError(409, 'conflict', `This space’s membership has ${p.seats} seat${p.seats === 1 ? '' : 's'}, all taken. Ask its owner to add seats at ${ctx().config.membershipUrl}.`)
    return
  }
  const [i] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(invites)
    // pending: not accepted, not revoked, not expired (rows from before v7 expire 7 days after they were made)
    .where(and(eq(invites.workspaceId, workspaceId), isNull(invites.acceptedAt), isNull(invites.revokedAt), sql`coalesce(${invites.expiresAt}, ${invites.createdAt} + ${7 * 24 * 3600_000}) > ${Date.now()}`))
  if (Number(m?.n ?? 0) + Number(i?.n ?? 0) >= p.seats)
    throw new HttpError(409, 'conflict', `This space’s membership has ${p.seats} seat${p.seats === 1 ? '' : 's'}, all taken (members and invitations). Add seats at ${ctx().config.membershipUrl}, or remove someone first.`)
}

export interface ProvisionInput {
  source: string
  externalId: string
  email: string
  name: string
  plan: string
  status: MembershipStatus
  seats?: number | null
  workspaceName?: string
  claim?: string
}

export interface ProvisionResult {
  user: { id: string; email: string; created: boolean; needsPassword: boolean }
  workspace: { id: string; name: string; created: boolean }
  membership: PlanRow
}

/** Signups being made, per membership: a webhook sent twice at once makes one space, not two. One process serves the API. */
const making = new Map<string, Promise<ProvisionResult>>()

/**
 * A membership the website sold: the same space again for an externalId already seen (nothing new is made); the
 * claimed space for a claim; else a new space, for the account with this email or a new account (its personal space,
 * with no usable password until its person chooses one through a sign-in link).
 */
export async function provision(input: ProvisionInput): Promise<ProvisionResult> {
  const key = `${input.source}:${input.externalId}`
  const run = (making.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => provisionOnce(input))
  making.set(key, run)
  try {
    return await run
  } finally {
    if (making.get(key) === run) making.delete(key)
  }
}

async function provisionOnce(input: ProvisionInput): Promise<ProvisionResult> {
  const db = ctx().db
  const email = input.email.trim().toLowerCase()
  const now = Date.now()
  const by = `provision:${input.source}`
  const again = await planByExternal(input.source, input.externalId)
  if (again) {
    const u = (await db.select().from(users).where(eq(users.id, (await ownerOf(again.workspaceId)) ?? '')).limit(1))[0]
    const w = (await db.select().from(workspaces).where(eq(workspaces.id, again.workspaceId)).limit(1))[0]
    return { user: userPart(u, false), workspace: { id: again.workspaceId, name: w?.name ?? '', created: false }, membership: again }
  }
  let userId: string
  let userCreated = false
  let workspaceId: string
  let workspaceName: string
  let workspaceCreated = false
  if (input.claim) {
    const claim = readClaim(input.claim)
    const role = (await db.select({ role: memberships.role }).from(memberships).where(and(eq(memberships.workspaceId, claim.workspaceId), eq(memberships.userId, claim.userId))).limit(1))[0]?.role
    if (role !== 'owner') throw new HttpError(409, 'conflict', 'Whoever made that claim no longer owns the space')
    const held = await planOf(claim.workspaceId)
    if (held && (held.status === 'active' || held.status === 'trialing')) throw new HttpError(409, 'conflict', `That space already has a running membership (${held.source} ${held.externalId})`)
    userId = claim.userId
    workspaceId = claim.workspaceId
    workspaceName = (await db.select({ name: workspaces.name }).from(workspaces).where(eq(workspaces.id, workspaceId)).limit(1))[0]?.name ?? ''
  } else {
    const existing = (await db.select().from(users).where(eq(users.email, email)).limit(1))[0]
    if (existing) {
      if (existing.disabledAt) throw new HttpError(409, 'conflict', 'The Producer Studio account with this email is disabled')
      userId = existing.id
      const { createWorkspace } = await import('../routes/workspaces')
      const w: Workspace = await createWorkspace(userId, input.workspaceName?.trim() || `${input.name.trim().split(/\s+/)[0] || 'New'}'s space`)
      workspaceId = w.id
      workspaceName = w.name
    } else {
      const made = await createProvisionedUser(email, input.name, input.workspaceName)
      userId = made.userId
      workspaceId = made.workspaceId
      workspaceName = made.workspaceName
      userCreated = true
    }
    workspaceCreated = true
  }
  // a claimed space may have had a membership before: a new one starts its own trial and dates
  const row = await inPlaces(async () => {
    const place = input.status === 'trialing' && (await placeFor(input.externalId, now))
    const made: PlanRow = { workspaceId, source: input.source, externalId: input.externalId, plan: input.plan, status: input.status, seats: input.seats ?? null, email, ...datesFor(undefined, input.status, now, place), createdAt: now, updatedAt: now }
    await db
      .insert(workspacePlans)
      .values(made)
      .onConflictDoUpdate({ target: workspacePlans.workspaceId, set: { source: made.source, externalId: made.externalId, plan: made.plan, status: made.status, seats: made.seats, email: made.email, trialStartedAt: made.trialStartedAt, trialWaitingSince: made.trialWaitingSince, endedAt: made.endedAt, updatedAt: now } })
    return made
  })
  await applyMembership(row, by)
  const u = (await db.select().from(users).where(eq(users.id, userId)).limit(1))[0]
  return { user: userPart(u, userCreated), workspace: { id: workspaceId, name: workspaceName, created: workspaceCreated }, membership: (await planOf(workspaceId))! }
}

/** A plan, status or seats change from the website. 404 for a membership it never provisioned. */
export async function updateMembership(source: string, externalId: string, patch: { plan?: string; status?: MembershipStatus; seats?: number | null; email?: string }): Promise<PlanRow> {
  const updated = await inPlaces(async () => {
    const now = Date.now()
    const place = patch.status === 'trialing' && (await placeFor(externalId, now))
    // read after the places: one it was waiting for may just have been given to it
    const row = await planByExternal(source, externalId)
    if (!row) throw new HttpError(404, 'not_found', `No membership ${externalId} from ${source}`)
    const next = {
      ...(patch.plan ? { plan: patch.plan } : {}),
      ...(patch.status ? { status: patch.status, ...datesFor(row, patch.status, now, place) } : {}),
      ...(patch.seats !== undefined ? { seats: patch.seats } : {}),
      ...(patch.email ? { email: patch.email.trim().toLowerCase() } : {}),
      updatedAt: now,
    }
    await ctx().db.update(workspacePlans).set(next).where(eq(workspacePlans.workspaceId, row.workspaceId))
    return (await planOf(row.workspaceId))!
  })
  await applyMembership(updated, `provision:${source}`)
  // a trial paid for or ended opens its place to whoever has waited longest
  if (patch.status && patch.status !== 'trialing') await fillPlaces()
  return updated
}

/**
 * A one-time sign-in link for an account (15 minutes; `ws` opens that space), on `base`: the app's address (PUBLIC_URL,
 * else the request's own, as password-reset links are). Null when too many were made this hour.
 */
export async function signInLink(userId: string, workspaceId: string | undefined, base: string): Promise<{ url: string; expiresAt: number } | null> {
  const u = (await ctx().db.select().from(users).where(eq(users.id, userId)).limit(1))[0]
  if (!u) throw new HttpError(404, 'not_found', 'No such account')
  if (u.disabledAt) throw new HttpError(409, 'conflict', 'That account is disabled')
  const token = await issueToken(u.id, 'signin', u.email, null)
  if (!token) return null
  const { SIGNIN_TTL_MS } = await import('./account')
  return { url: `${base.replace(/\/+$/, '')}/link/${token}${workspaceId ? `?ws=${encodeURIComponent(workspaceId)}` : ''}`, expiresAt: Date.now() + SIGNIN_TTL_MS }
}

async function ownerOf(workspaceId: string): Promise<string | undefined> {
  return (await ctx().db.select({ id: memberships.userId }).from(memberships).where(and(eq(memberships.workspaceId, workspaceId), eq(memberships.role, 'owner'))).limit(1))[0]?.id
}

function userPart(u: typeof users.$inferSelect | undefined, created: boolean) {
  return { id: u?.id ?? '', email: u?.email ?? '', created, needsPassword: !!u?.passwordHash.startsWith(UNSET_PASSWORD_PREFIX) }
}

/** A new account for a member (no usable password yet) and its personal space, named as the website asked. */
async function createProvisionedUser(email: string, name: string, workspaceName?: string): Promise<{ userId: string; workspaceId: string; workspaceName: string }> {
  const { AVATAR_COLORS } = await import('../routes/auth')
  const { createWorkspace } = await import('../routes/workspaces')
  const id = newId('u')
  await ctx()
    .db.insert(users)
    .values({
      id,
      email,
      name: name.trim() || email.split('@')[0],
      passwordHash: `${UNSET_PASSWORD_PREFIX}${crypto.randomBytes(24).toString('base64url')}`,
      avatarColor: AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)],
      // the website took the address at checkout
      emailVerifiedAt: Date.now(),
      createdAt: Date.now(),
    })
  const w = await createWorkspace(id, workspaceName?.trim() || `${name.trim().split(/\s+/)[0] || 'My'}'s space`, true)
  return { userId: id, workspaceId: w.id, workspaceName: w.name }
}
