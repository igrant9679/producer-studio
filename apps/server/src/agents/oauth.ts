// Signing in an AI app (roadmap step 13c): OAuth 2.1 for the apps that connect by asking a person to sign in (Claude,
// ChatGPT) instead of with a key. The person says yes on a page of ours (/connect), choosing the space and whether it may
// edit; the app gets a code that works once for five minutes, and trades it, with the secret only it has (PKCE), for a
// token that lasts an hour and one that renews it. What they said yes to is an agent_keys row like any key: the same
// rights, the same list in Settings → Agents, the same Remove. Only hashes of codes and tokens are kept.
import crypto from 'node:crypto'
import { and, count, eq, isNotNull, isNull, lt, or, sql } from 'drizzle-orm'
import { type AgentAccess, AGENT_KEYS_MAX } from '@producer/core'
import { ctx } from '../context'
import { agentKeys, agentTokens, oauthClients, oauthCodes, users } from '../db/schema'
import { HttpError, memberRole, roleAtLeast } from '../http'
import { newId, randomToken, sha256 } from '../ids'
import { log } from '../log'
import { ClientRefused, type SignInClient, clientOf, dropUnusedClients, isLoopback, redirectAllowed, redirectUrl } from './clients'

export const CODE_MS = 5 * 60_000
export const ACCESS_MS = 3600_000
/** A connection nobody uses for this long signs itself out. */
export const RENEW_MS = 90 * 24 * 3600_000
/** A renewal whose answer got lost may be asked for again this soon after; later, the token has been copied. */
export const RETRY_MS = 60_000
/** Used renewal tokens are remembered this long, to notice a copy. */
const REMEMBER_MS = 7 * 24 * 3600_000

export const SCOPES = ['read', 'edit'] as const
const scopeOf = (a: AgentAccess) => (a === 'edit' ? 'read edit' : 'read')

/** What the standard calls a problem, and what to say about it. */
export class SignInError extends Error {
  constructor(
    readonly code: 'invalid_request' | 'invalid_client' | 'invalid_grant' | 'unsupported_grant_type' | 'unsupported_response_type' | 'invalid_target' | 'access_denied',
    message: string,
  ) {
    super(message)
  }
}

// ---- asking ----

export interface SignInAsk {
  client: SignInClient
  redirectUri: string
  state?: string
  challenge: string
  /** The app asked to read only. */
  readOnly: boolean
}

/** Where to send a person back to: the app's address with the answer, and who answered (RFC 9207). */
export function backTo(redirectUri: string, issuer: string, answer: Record<string, string | undefined>): string {
  const u = new URL(redirectUri)
  for (const [k, v] of Object.entries({ ...answer, iss: issuer })) if (v !== undefined) u.searchParams.set(k, v)
  return u.href
}

/** The same server, however the app wrote it (a trailing slash is the same place). */
export const sameResource = (given: string | undefined, resource: string) => given === undefined || given.replace(/\/+$/, '') === resource

/**
 * Reads what the app asked for. Throws ClientRefused when the person can't be sent back (an unknown app, an address it
 * never gave): that is only ever said on our own page. Anything else wrong comes back as `problem`, which the app is told.
 */
export async function readAsk(q: URLSearchParams, resource: string): Promise<{ ask: SignInAsk; problem?: SignInError }> {
  const get = (k: string) => q.get(k) ?? undefined
  const client = await clientOf(get('client_id'))
  const redirectUri = get('redirect_uri') ?? (client.redirectUris.length === 1 ? client.redirectUris[0] : undefined)
  if (!redirectUri || !redirectAllowed(redirectUri, client.redirectUris)) throw new ClientRefused(`${client.name} asked to send you somewhere it isn’t registered for, so Producer stopped here.`)
  const challenge = get('code_challenge') ?? ''
  const scopes = (get('scope') ?? '').split(' ').filter(Boolean)
  const known = scopes.filter((s) => (SCOPES as readonly string[]).includes(s))
  const problem =
    get('response_type') !== 'code'
      ? new SignInError('unsupported_response_type', 'Only response_type=code works here')
      : !/^[A-Za-z0-9_-]{43}$/.test(challenge) || get('code_challenge_method') !== 'S256'
        ? new SignInError('invalid_request', 'A code_challenge made with S256 is needed')
        : !sameResource(get('resource'), resource)
          ? new SignInError('invalid_target', `This server only signs apps in to ${resource}`)
          : undefined
  return { ask: { client, redirectUri, state: get('state'), challenge, readOnly: known.length > 0 && !known.includes('edit') }, ...(problem ? { problem } : {}) }
}

/** What the page shows about the app. */
export function askedBy(ask: SignInAsk): { name: string; host: string; local: boolean } {
  const u = redirectUrl(ask.redirectUri)!
  return { name: ask.client.name, host: u.hostname, local: isLoopback(u) }
}

/** The person said yes: a code for the app, good once and for five minutes. */
export async function approve(ask: SignInAsk, o: { userId: string; workspaceId: string; access: AgentAccess; now?: number }): Promise<string> {
  const now = o.now ?? Date.now()
  const db = ctx().db
  await sweepSignIns(now)
  const [n] = await db.select({ n: count() }).from(agentKeys).where(and(eq(agentKeys.workspaceId, o.workspaceId), eq(agentKeys.userId, o.userId)))
  if (Number(n.n) >= AGENT_KEYS_MAX) throw new HttpError(409, 'conflict', `You have ${AGENT_KEYS_MAX} connections in this space already. Remove one you don’t use in Settings → Agents first.`)
  const code = `psc_${randomToken(32)}`
  await db.insert(oauthCodes).values({
    hash: sha256(code),
    clientId: ask.client.id,
    clientName: ask.client.name,
    clientHost: redirectUrl(ask.redirectUri)!.hostname,
    redirectUri: ask.redirectUri,
    challenge: ask.challenge,
    userId: o.userId,
    workspaceId: o.workspaceId,
    access: o.access,
    expiresAt: now + CODE_MS,
  })
  await db.update(oauthClients).set({ usedAt: now }).where(eq(oauthClients.id, ask.client.id))
  return code
}

// ---- tokens ----

export interface Tokens {
  access_token: string
  token_type: 'Bearer'
  expires_in: number
  refresh_token: string
  scope: string
}

type Tx = Parameters<Parameters<ReturnType<typeof ctx>['db']['transaction']>[0]>[0]

async function issue(tx: Tx, keyId: string, access: AgentAccess, now: number): Promise<Tokens> {
  const a = `psa_${randomToken(32)}`
  const r = `psr_${randomToken(32)}`
  await tx.insert(agentTokens).values([
    { hash: sha256(a), keyId, kind: 'access', expiresAt: now + ACCESS_MS },
    { hash: sha256(r), keyId, kind: 'refresh', expiresAt: now + RENEW_MS },
  ])
  return { access_token: a, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: r, scope: scopeOf(access) }
}

/** Someone may still use a connection: their account works and they are in the space. Their access now, at most as given. */
async function standing(userId: string, workspaceId: string, given: AgentAccess): Promise<AgentAccess | null> {
  const [u] = await ctx().db.select({ off: users.disabledAt }).from(users).where(eq(users.id, userId)).limit(1)
  if (!u || u.off) return null
  const role = await memberRole(userId, workspaceId)
  if (!role) return null
  if (given !== 'edit' || !roleAtLeast(role, 'editor')) return 'read'
  // a space whose membership ended is read-only (step 29)
  const { readOnlyOf } = await import('../services/membership')
  return (await readOnlyOf(workspaceId)) ? 'read' : 'edit'
}

const verifierFits = (verifier: string, challenge: string) => {
  const a = crypto.createHash('sha256').update(verifier).digest()
  const b = Buffer.from(challenge, 'base64url')
  return a.length === b.length && crypto.timingSafeEqual(a, b)
}

const GONE = 'This sign-in has ended. Connect again.'

/** The code for tokens. A code used twice was copied on its way, so what it opened closes. */
export async function redeemCode(f: URLSearchParams, resource: string, now = Date.now()): Promise<Tokens> {
  const db = ctx().db
  const code = f.get('code')
  const verifier = f.get('code_verifier')
  const clientId = f.get('client_id')
  if (!code || !verifier || !clientId) throw new SignInError('invalid_request', 'code, code_verifier and client_id are needed')
  const hash = sha256(code)
  const [row] = await db.select().from(oauthCodes).where(eq(oauthCodes.hash, hash)).limit(1)
  if (!row || row.clientId !== clientId) throw new SignInError('invalid_grant', 'This code isn’t one of ours')
  if (row.usedAt) {
    if (row.keyId) await endConnection(row.keyId)
    throw new SignInError('invalid_grant', 'This code was used already')
  }
  if (row.expiresAt <= now) throw new SignInError('invalid_grant', 'This code has run out. Connect again.')
  const uri = f.get('redirect_uri')
  if (uri !== null && uri !== row.redirectUri) throw new SignInError('invalid_grant', 'redirect_uri isn’t the one this code was sent to')
  if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || !verifierFits(verifier, row.challenge)) throw new SignInError('invalid_grant', 'code_verifier doesn’t fit')
  if (!sameResource(f.get('resource') ?? undefined, resource)) throw new SignInError('invalid_target', `This server only signs apps in to ${resource}`)
  const access = await standing(row.userId, row.workspaceId, row.access)
  if (!access) throw new SignInError('invalid_grant', GONE)
  return db.transaction(async (tx) => {
    const keyId = newId('ak')
    // whoever marks it first has it; a second try at the same moment finds nothing to mark
    const mine = await tx.update(oauthCodes).set({ usedAt: now, keyId }).where(and(eq(oauthCodes.hash, hash), isNull(oauthCodes.usedAt))).returning({ hash: oauthCodes.hash })
    if (!mine.length) throw new SignInError('invalid_grant', 'This code was used already')
    await tx.insert(agentKeys).values({ id: keyId, workspaceId: row.workspaceId, userId: row.userId, name: row.clientName, access: row.access, tokenHint: '', clientId: row.clientId, clientHost: row.clientHost, createdAt: now })
    return issue(tx, keyId, access, now)
  })
}

/** What happened to a connection that ended without a person ending it, for the audit log. */
export type Ended = typeof agentKeys.$inferSelect

/** New tokens for a renewal token, which then stops working. One used again later has been copied: the connection ends. */
export async function renew(f: URLSearchParams, resource: string, now = Date.now()): Promise<{ tokens: Tokens } | { ended: Ended }> {
  const db = ctx().db
  const token = f.get('refresh_token')
  if (!token) throw new SignInError('invalid_request', 'refresh_token is needed')
  const hash = sha256(token)
  const [row] = await db
    .select({ t: agentTokens, k: agentKeys })
    .from(agentTokens)
    .innerJoin(agentKeys, eq(agentKeys.id, agentTokens.keyId))
    .where(and(eq(agentTokens.hash, hash), eq(agentTokens.kind, 'refresh')))
    .limit(1)
  if (!row || row.t.expiresAt <= now || row.k.clientId !== f.get('client_id')) throw new SignInError('invalid_grant', GONE)
  if (!sameResource(f.get('resource') ?? undefined, resource)) throw new SignInError('invalid_target', `This server only signs apps in to ${resource}`)
  if (row.t.usedAt && now - row.t.usedAt > RETRY_MS) {
    const ended = await endConnection(row.k.id)
    if (ended) return { ended }
    throw new SignInError('invalid_grant', GONE)
  }
  const access = await standing(row.k.userId, row.k.workspaceId, row.k.access)
  if (!access) throw new SignInError('invalid_grant', GONE)
  const tokens = await db.transaction(async (tx) => {
    await tx.update(agentTokens).set({ usedAt: now }).where(and(eq(agentTokens.hash, hash), isNull(agentTokens.usedAt)))
    await tx.delete(agentTokens).where(and(eq(agentTokens.keyId, row.k.id), or(lt(agentTokens.expiresAt, now), lt(agentTokens.usedAt, now - REMEMBER_MS))))
    return issue(tx, row.k.id, access, now)
  })
  return { tokens }
}

/** Ends a connection and its tokens with it. The row as it was, or undefined when it had ended already. */
export async function endConnection(keyId: string): Promise<Ended | undefined> {
  const [gone] = await ctx().db.delete(agentKeys).where(eq(agentKeys.id, keyId)).returning()
  return gone
}

/** The app signs itself out with either of its tokens (RFC 7009). */
export async function revoke(token: string, clientId: string | null): Promise<Ended | undefined> {
  const [row] = await ctx().db.select({ k: agentKeys }).from(agentTokens).innerJoin(agentKeys, eq(agentKeys.id, agentTokens.keyId)).where(eq(agentTokens.hash, sha256(token))).limit(1)
  return row && (clientId === null || row.k.clientId === clientId) ? endConnection(row.k.id) : undefined
}

const SWEEP_EVERY_MS = 10 * 60_000
let swept = 0

/** Clears what has run out: old codes, apps nobody said yes to, and connections unused so long they can't renew. */
export async function sweepSignIns(now = Date.now(), force = false): Promise<void> {
  if (!force && now - swept < SWEEP_EVERY_MS) return
  swept = now
  const db = ctx().db
  try {
    await db.delete(oauthCodes).where(lt(oauthCodes.expiresAt, now - 24 * 3600_000))
    await dropUnusedClients(now)
    await db
      .delete(agentKeys)
      .where(and(isNotNull(agentKeys.clientId), sql`NOT EXISTS (SELECT 1 FROM agent_tokens t WHERE t.key_id = ${agentKeys.id} AND t.kind = 'refresh' AND t.expires_at > ${now})`))
  } catch (err) {
    log.warn('clearing old sign-ins failed', { err })
  }
}
