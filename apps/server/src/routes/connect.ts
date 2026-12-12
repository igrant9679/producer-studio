// /connect (roadmap step 13c), the person's side of signing in an AI app: the page asks here what the app wants, and
// tells it here that they said yes. The app's request is read again from its own words on the yes, never from the page.
import { Hono } from 'hono'
import { eq } from 'drizzle-orm'
import * as z from 'zod/v4'
import type { AgentConnectAsk } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ClientRefused } from '../agents/clients'
import { approve, askedBy, backTo, readAsk } from '../agents/oauth'
import { ctx } from '../context'
import { memberships, workspaces } from '../db/schema'
import { HttpError, body, forbidden, requireRole, roleAtLeast } from '../http'
import { hit } from '../limits'
import { audit } from '../services/audit'
import { mcpResource } from './oauth'
import { siteUrl } from './mcp'

export const connectRoutes = new Hono<AppEnv>()

async function ask(c: Parameters<typeof mcpResource>[0], userId: string, query: string) {
  if (ctx().config.mode !== 'cloud') throw new HttpError(404, 'not_found', 'Agents connect to Producer Studio on the web')
  if (query.length > 8000) throw new HttpError(400, 'invalid', 'This request is too long')
  // reading an app's own document is a request this server makes for a person: not endlessly
  await hit([{ key: `oauth:ask:${userId}`, limit: 60, windowMs: 60_000, message: 'Too many tries in a row.' }])
  try {
    return await readAsk(new URLSearchParams(query), mcpResource(c))
  } catch (err) {
    if (err instanceof ClientRefused) throw new HttpError(400, 'invalid', err.message)
    throw err
  }
}

connectRoutes.post('/ask', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ query: z.string() }))
  const { ask: a, problem } = await ask(c, u.id, b.query)
  const rows = await ctx()
    .db.select({ id: workspaces.id, name: workspaces.name, role: memberships.role })
    .from(memberships)
    .innerJoin(workspaces, eq(workspaces.id, memberships.workspaceId))
    .where(eq(memberships.userId, u.id))
    .orderBy(workspaces.createdAt)
  const site = siteUrl(c)
  const res: AgentConnectAsk = {
    app: askedBy(a),
    spaces: rows.map((r) => ({ id: r.id, name: r.name, mayGive: !a.readOnly && roleAtLeast(r.role as 'owner', 'editor') ? ['edit', 'read'] : ['read'] })),
    readOnly: a.readOnly,
    no: backTo(a.redirectUri, site, { error: problem?.code ?? 'access_denied', error_description: problem?.message ?? 'The person said no', state: a.state }),
    ...(problem ? { problem: problem.message } : {}),
  }
  return c.json(res)
})

connectRoutes.post('/yes', async (c) => {
  const u = requireUser(c)
  const b = await body(c, z.object({ query: z.string(), workspaceId: z.string(), access: z.enum(['read', 'edit']) }))
  const { ask: a, problem } = await ask(c, u.id, b.query)
  if (problem) throw new HttpError(400, 'invalid', problem.message)
  const role = await requireRole(u.id, b.workspaceId, 'viewer')
  if (b.access === 'edit' && (a.readOnly || !roleAtLeast(role, 'editor'))) throw forbidden(a.readOnly ? 'This app only asked to read' : 'You can only view this space, so the app can only read')
  const code = await approve(a, { userId: u.id, workspaceId: b.workspaceId, access: b.access })
  const by = askedBy(a)
  await audit(c, { kind: 'agent.connected', workspaceId: b.workspaceId, target: by.name, data: { access: b.access, host: by.host } })
  c.header('Cache-Control', 'no-store')
  return c.json({ to: backTo(a.redirectUri, siteUrl(c), { code, state: a.state }) })
})
