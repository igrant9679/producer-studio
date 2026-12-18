// Agent keys (roadmap step 13a): a key lets an AI app read (and edit) one space as the person who made it. Only its
// hash is kept, it is shown once, and what it may do is checked on every call against what its maker may do now: it
// stops when they leave the space or their account is disabled, and only reads once their role only reads.
import { and, count, desc, eq, gt } from 'drizzle-orm'
import { type AgentAccess, type AgentKeyView, AGENT_KEYS_MAX, AGENT_KEY_PREFIX, agentKeyHint, isAgentAccessToken, isAgentKey } from '@producer/core'
import type { UserRow } from '../auth'
import { ctx } from '../context'
import { agentKeys, agentTokens, users, workspaces } from '../db/schema'
import { HttpError, memberRole, roleAtLeast } from '../http'
import { newId, randomToken, sha256 } from '../ids'

export type AgentKeyRow = typeof agentKeys.$inferSelect

/** Who is calling /api/mcp: the key, the person whose rights it has, the space, and what it may do now. */
export interface Agent {
  key: AgentKeyRow
  user: UserRow
  workspaceId: string
  workspaceName: string
  access: AgentAccess
}

const ROLE_PROBLEM = 'Whoever made this key can only view this space now, so the key only reads.'

export async function createAgentKey(o: { workspaceId: string; userId: string; name: string; access: AgentAccess }): Promise<{ row: AgentKeyRow; secret: string }> {
  const db = ctx().db
  const [n] = await db.select({ n: count() }).from(agentKeys).where(and(eq(agentKeys.workspaceId, o.workspaceId), eq(agentKeys.userId, o.userId)))
  if (Number(n.n) >= AGENT_KEYS_MAX) throw new HttpError(409, 'conflict', `You have ${AGENT_KEYS_MAX} keys in this space already. Remove one you don’t use first.`)
  const secret = `${AGENT_KEY_PREFIX}${randomToken(32)}`
  const [row] = await db
    .insert(agentKeys)
    .values({ id: newId('ak'), workspaceId: o.workspaceId, userId: o.userId, name: o.name, access: o.access, tokenHash: sha256(secret), tokenHint: agentKeyHint(secret), createdAt: Date.now() })
    .returning()
  return { row, secret }
}

/** The space's keys, newest first: all of them for an owner, their own for anyone else. */
export async function listAgentKeys(workspaceId: string, viewer: { id: string; owner: boolean }): Promise<AgentKeyView[]> {
  const rows = await ctx()
    .db.select({ k: agentKeys, name: users.name })
    .from(agentKeys)
    .innerJoin(users, eq(users.id, agentKeys.userId))
    .where(viewer.owner ? eq(agentKeys.workspaceId, workspaceId) : and(eq(agentKeys.workspaceId, workspaceId), eq(agentKeys.userId, viewer.id)))
    .orderBy(desc(agentKeys.createdAt))
  const roles = new Map<string, Awaited<ReturnType<typeof memberRole>>>()
  for (const r of rows) if (!roles.has(r.k.userId)) roles.set(r.k.userId, await memberRole(r.k.userId, workspaceId))
  return rows.map(({ k, name }) => {
    const role = roles.get(k.userId)
    const problem = k.access === 'edit' && role && !roleAtLeast(role, 'editor') ? ROLE_PROBLEM : undefined
    return {
      id: k.id,
      name: k.name,
      access: k.access,
      hint: k.tokenHint,
      ...(k.clientId ? { signedInFrom: k.clientHost ?? '' } : {}),
      by: { id: k.userId, name },
      mine: k.userId === viewer.id,
      createdAt: k.createdAt,
      ...(k.lastUsedAt ? { lastUsedAt: k.lastUsedAt } : {}),
      ...(k.lastApp ? { lastApp: k.lastApp } : {}),
      ...(problem ? { problem } : {}),
    }
  })
}

/** Which connection a key, or the token of an app that signed in, opens. */
async function connectionOf(secret: string, now: number) {
  if (isAgentKey(secret)) return eq(agentKeys.tokenHash, sha256(secret))
  if (!isAgentAccessToken(secret)) return null
  const [t] = await ctx()
    .db.select({ keyId: agentTokens.keyId })
    .from(agentTokens)
    .where(and(eq(agentTokens.hash, sha256(secret)), eq(agentTokens.kind, 'access'), gt(agentTokens.expiresAt, now)))
    .limit(1)
  return t ? eq(agentKeys.id, t.keyId) : null
}

/** The agent a key belongs to, or null: a key nobody made or that was removed, a disabled account, someone who left. */
export async function agentOf(secret: string, now = Date.now()): Promise<Agent | null> {
  const which = await connectionOf(secret, now)
  if (!which) return null
  const row = (
    await ctx()
      .db.select({ k: agentKeys, u: users, ws: workspaces.name })
      .from(agentKeys)
      .innerJoin(users, eq(users.id, agentKeys.userId))
      .innerJoin(workspaces, eq(workspaces.id, agentKeys.workspaceId))
      .where(which)
      .limit(1)
  )[0]
  if (!row || row.u.disabledAt) return null
  const role = await memberRole(row.u.id, row.k.workspaceId)
  if (!role) return null
  // a space whose membership ended is read-only (step 29): its keys only read
  const { readOnlyOf } = await import('../services/membership')
  const mayEdit = row.k.access === 'edit' && roleAtLeast(role, 'editor') && !(await readOnlyOf(row.k.workspaceId))
  return { key: row.k, user: row.u, workspaceId: row.k.workspaceId, workspaceName: row.ws, access: mayEdit ? 'edit' : 'read' }
}

/** A name an app gives itself, as the list shows it. */
export const appName = (v: unknown) =>
  typeof v === 'string'
    ? v
        .replace(/[^\p{L}\p{N} ._/()-]/gu, '')
        .trim()
        .slice(0, 60) || undefined
    : undefined

/** When the key was last used (kept to the minute) and by which app. */
export async function touchAgentKey(k: AgentKeyRow, app: string | undefined, now = Date.now()): Promise<void> {
  const newApp = app && app !== k.lastApp
  if (k.lastUsedAt && now - k.lastUsedAt < 60_000 && !newApp) return
  await ctx()
    .db.update(agentKeys)
    .set({ lastUsedAt: now, ...(newApp ? { lastApp: app } : {}) })
    .where(eq(agentKeys.id, k.id))
}
