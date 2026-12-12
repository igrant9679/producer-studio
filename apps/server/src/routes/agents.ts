// Settings → Agents (roadmap step 13a): the keys AI apps use to read and edit a space (agents/keys.ts). Anyone in the
// space makes their own, with no more rights than they have; owners see and can remove everyone's.
import { Hono } from 'hono'
import { and, eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import { AGENT_KEY_NAME_MAX, type AgentKeys } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { createAgentKey, listAgentKeys } from '../agents/keys'
import { sweepSignIns } from '../agents/oauth'
import { ctx } from '../context'
import { agentKeys, users } from '../db/schema'
import { HttpError, body, forbidden, notFound, requireRole, roleAtLeast } from '../http'
import { audit } from '../services/audit'
import { siteUrl } from './mcp'

export const agentRoutes = new Hono<AppEnv>()

const cloudOnly = () => {
  if (ctx().config.mode !== 'cloud') throw new HttpError(404, 'not_found', 'Agents connect to Producer Studio on the web')
}

agentRoutes.get('/spaces/:ws', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  const role = await requireRole(u.id, ws, 'viewer')
  await sweepSignIns()
  const res: AgentKeys = { keys: await listAgentKeys(ws, { id: u.id, owner: role === 'owner' }), url: `${siteUrl(c)}/api/mcp`, mayGive: roleAtLeast(role, 'editor') ? ['edit', 'read'] : ['read'] }
  return c.json(res)
})

// the key itself is in this answer and nowhere else
agentRoutes.post('/spaces/:ws/keys', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  const b = await body(c, z.object({ name: z.string().trim().min(1, 'Give the key a name').max(60), access: z.enum(['read', 'edit']) }))
  if (b.name.length > AGENT_KEY_NAME_MAX) throw new HttpError(400, 'invalid', `A key’s name is at most ${AGENT_KEY_NAME_MAX} characters`)
  const role = await requireRole(u.id, ws, 'viewer')
  if (b.access === 'edit' && !roleAtLeast(role, 'editor')) throw forbidden('You can only view this space, so your key can only read')
  const { row, secret } = await createAgentKey({ workspaceId: ws, userId: u.id, name: b.name, access: b.access })
  await audit(c, { kind: 'agent.key.created', workspaceId: ws, targetId: row.id, target: row.name, data: { access: row.access, hint: row.tokenHint } })
  c.header('Cache-Control', 'no-store')
  return c.json({ key: (await listAgentKeys(ws, { id: u.id, owner: false })).find((k) => k.id === row.id), secret })
})

agentRoutes.delete('/spaces/:ws/keys/:id', async (c) => {
  cloudOnly()
  const u = requireUser(c)
  const ws = c.req.param('ws')
  const role = await requireRole(u.id, ws, 'viewer')
  const mine = role === 'owner' ? [] : [eq(agentKeys.userId, u.id)]
  const [gone] = await ctx()
    .db.delete(agentKeys)
    .where(and(eq(agentKeys.id, c.req.param('id')), eq(agentKeys.workspaceId, ws), ...mine))
    .returning()
  if (!gone) throw notFound('That key isn’t there any more')
  const of = gone.userId === u.id ? undefined : (await ctx().db.select({ email: users.email }).from(users).where(eq(users.id, gone.userId)).limit(1))[0]?.email
  await audit(c, { kind: 'agent.key.removed', workspaceId: ws, targetId: gone.id, target: gone.name, data: { ...(gone.clientId ? { via: 'signin' } : { hint: gone.tokenHint }), ...(of ? { of } : {}) } })
  return c.json({ ok: true })
})
