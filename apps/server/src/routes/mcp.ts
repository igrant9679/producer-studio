// /api/mcp (roadmap step 13a): the address an AI app connects to, speaking MCP (agents/protocol.ts). Cloud only, and
// mounted before the session middleware: these calls carry an agent key, never a session or a device token.
import { type Context, Hono } from 'hono'
import type { AppEnv } from '../auth'
import { agentOf, appName, touchAgentKey } from '../agents/keys'
import { E, answer, rpcError } from '../agents/protocol'
import { AGENT_INSTRUCTIONS, agentTools, callAgentTool } from '../agents/tools'
import { ctx } from '../context'
import { HttpError } from '../http'
import { hit } from '../limits'
import { recordUsage, withActor } from '../services/metering'

export const mcpRoutes = new Hono<AppEnv>()

/** This site's address as the person sees it. */
export function siteUrl(c: Context): string {
  return (ctx().config.publicUrl ?? new URL(c.req.url).origin).replace(/\/+$/, '')
}

/** Web pages that may call (an app's own servers send no Origin at all). */
const ORIGINS = new Set(['https://claude.ai', 'https://claude.com', 'https://chatgpt.com'])

function originOk(c: Context): boolean {
  const o = c.req.header('origin')
  return o === undefined || ORIGINS.has(o) || o === new URL(siteUrl(c)).origin
}

const refuse = (c: Context, status: 401 | 403 | 404 | 405 | 429, message: string) => c.json(rpcError(null, E.request, message), status)

/** The key, from the headers apps let people fill in (with or without "Bearer"). Never from the address. */
function keyFrom(c: Context): string | undefined {
  return c.req.header('authorization')?.match(/^(?:Bearer\s+)?(\S+)$/i)?.[1] ?? (c.req.header('x-api-key')?.trim() || undefined)
}

mcpRoutes.post('/', async (c) => {
  if (ctx().config.mode !== 'cloud') return refuse(c, 404, 'Agents connect to Producer Studio on the web')
  if (!originOk(c)) return refuse(c, 403, 'This page may not call Producer')
  const key = keyFrom(c)
  const agent = key ? await agentOf(key) : null
  if (!agent) {
    // an app that can ask a person to sign in reads where here (roadmap step 13c)
    c.header('WWW-Authenticate', `Bearer realm="Producer Studio"${key ? ', error="invalid_token"' : ''}, resource_metadata="${siteUrl(c)}/.well-known/oauth-protected-resource/api/mcp", scope="read edit"`)
    return refuse(c, 401, key ? 'This key doesn’t work any more, or isn’t one of Producer’s. Make a new one in Producer: Settings → Agents.' : 'Sign in to Producer Studio, or send an agent key made in Producer (Settings → Agents) as “Authorization: Bearer …”.')
  }
  const per = ctx().config.limits.agentPerMinute
  try {
    await hit([{ key: `agent:min:${agent.key.id}`, limit: per, windowMs: 60_000, message: `This key can make ${per} calls a minute.` }])
  } catch (err) {
    if (err instanceof HttpError && err.status === 429) {
      c.header('Retry-After', '30')
      return refuse(c, 429, err.message)
    }
    throw err
  }
  const base = siteUrl(c)
  const raw = await c.req.text()
  const r = await withActor(agent.user.id, () =>
    answer(raw, (n) => c.req.header(n), {
      info: { name: 'producer-studio', title: 'Producer Studio', version: ctx().config.version },
      instructions: AGENT_INSTRUCTIONS,
      tools: () => agentTools(agent.access),
      callTool: (name, args) => {
        // counted for the Operator page's Live site tab (roadmap step 25): the tool's name, never what it was asked
        void recordUsage([{ workspaceId: agent.key.workspaceId, userId: agent.user.id, metric: 'agent.calls', subject: name, amount: 1 }])
        return callAgentTool(agent, name, args, base)
      },
    }),
  )
  await touchAgentKey(agent.key, appName(r.app))
  c.header('Cache-Control', 'no-store')
  return r.body ? c.json(r.body, r.status as 200) : c.body(null, 202)
})

// no streams and no sessions: nothing to GET, nothing to DELETE
mcpRoutes.all('/', (c) => {
  c.header('Allow', 'POST')
  return refuse(c, 405, 'Send MCP messages with POST')
})
