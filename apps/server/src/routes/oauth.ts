// Signing in an AI app (roadmap step 13c), the app's side: where it finds out how (/.well-known), registers, trades a
// code for tokens, renews them and signs itself out (/api/oauth). No session here: these calls come from the app's own
// servers. The person's side, the page that asks them, is /connect with routes/connect.ts. Cloud only.
import { type Context, Hono } from 'hono'
import { type AppEnv, clientIp } from '../auth'
import { ClientRefused, registerClient } from '../agents/clients'
import { type Ended, SCOPES, SignInError, redeemCode, renew, revoke, sweepSignIns } from '../agents/oauth'
import { ctx } from '../context'
import { users } from '../db/schema'
import { eq } from 'drizzle-orm'
import { HttpError } from '../http'
import { hit } from '../limits'
import { log } from '../log'
import { audit } from '../services/audit'
import { siteUrl } from './mcp'

const cloud = () => ctx().config.mode === 'cloud'
export const mcpResource = (c: Context) => `${siteUrl(c)}/api/mcp`

// ---- what an app reads first ----

export const wellKnownRoutes = new Hono<AppEnv>()

const read = (make: (c: Context) => unknown) => (c: Context) => {
  if (!cloud()) return c.json({ error: 'not_found' }, 404)
  c.header('Access-Control-Allow-Origin', '*')
  c.header('Cache-Control', 'public, max-age=300')
  return c.json(make(c) as object)
}

const resource = read((c) => ({
  resource: mcpResource(c),
  resource_name: 'Producer Studio',
  authorization_servers: [siteUrl(c)],
  scopes_supported: SCOPES,
  bearer_methods_supported: ['header'],
}))
// ChatGPT's directory reads its token here before it lists the app (roadmap step 33): exactly that, as plain text
wellKnownRoutes.get('/openai-apps-challenge', (c) => {
  const token = ctx().config.openaiAppsChallenge
  return cloud() && token ? c.text(token) : c.json({ error: 'not_found' }, 404)
})
wellKnownRoutes.get('/oauth-protected-resource', resource)
wellKnownRoutes.get('/oauth-protected-resource/api/mcp', resource)
wellKnownRoutes.get(
  '/oauth-authorization-server',
  read((c) => {
    const site = siteUrl(c)
    return {
      issuer: site,
      authorization_endpoint: `${site}/connect`,
      token_endpoint: `${site}/api/oauth/token`,
      registration_endpoint: `${site}/api/oauth/register`,
      revocation_endpoint: `${site}/api/oauth/revoke`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: ['authorization_code', 'refresh_token'],
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: ['none'],
      revocation_endpoint_auth_methods_supported: ['none'],
      client_id_metadata_document_supported: true,
      authorization_response_iss_parameter_supported: true,
      scopes_supported: [...SCOPES, 'offline_access'],
    }
  }),
)
// anything else an app looks for isn't here; without this it would get the website's own page
wellKnownRoutes.all('*', (c) => c.json({ error: 'not_found' }, 404))

// ---- what it does then ----

export const oauthRoutes = new Hono<AppEnv>()

const no = (c: Context, status: 400 | 404 | 429 | 500, error: string, description: string) => c.json({ error, error_description: description }, status)

oauthRoutes.use('*', async (c, next) => {
  if (!cloud()) return no(c, 404, 'not_found', 'Agents connect to Producer Studio on the web')
  c.header('Cache-Control', 'no-store')
  await next()
})
// the standard's own words for what went wrong, so the app knows whether to ask the person again
oauthRoutes.onError((err, c) => {
  c.header('Cache-Control', 'no-store')
  if (err instanceof SignInError) return no(c, 400, err.code, err.message)
  if (err instanceof ClientRefused) return no(c, 400, 'invalid_redirect_uri', err.message)
  if (err instanceof HttpError && err.status === 429) {
    c.header('Retry-After', '60')
    return no(c, 429, 'temporarily_unavailable', err.message)
  }
  log.error('signing an app in failed', { path: c.req.path, err })
  return no(c, 500, 'server_error', 'Something went wrong in Producer. Try again.')
})

const limit = (c: Context, what: string, n: number, windowMs: number) => hit([{ key: `oauth:${what}:${clientIp(c)}`, limit: n, windowMs, message: 'Too many sign-ins from this address.' }])

oauthRoutes.post('/register', async (c) => {
  await limit(c, 'register', 60, 3600_000)
  let doc: Record<string, unknown>
  try {
    doc = JSON.parse(await c.req.text()) as Record<string, unknown>
  } catch {
    return no(c, 400, 'invalid_client_metadata', 'Send JSON')
  }
  if (!doc || typeof doc !== 'object') return no(c, 400, 'invalid_client_metadata', 'Send a JSON object')
  await sweepSignIns()
  const r = await registerClient(doc)
  return c.json(
    {
      client_id: r.id,
      client_id_issued_at: Math.floor(r.createdAt / 1000),
      client_name: r.name,
      redirect_uris: r.redirectUris,
      grant_types: ['authorization_code', 'refresh_token'],
      response_types: ['code'],
      token_endpoint_auth_method: 'none',
    },
    201,
  )
})

const form = async (c: Context) => new URLSearchParams(await c.req.text())

async function saidGoodbye(c: Context<AppEnv>, gone: Ended, why: 'copied' | 'app') {
  const [u] = await ctx().db.select({ id: users.id, email: users.email }).from(users).where(eq(users.id, gone.userId)).limit(1)
  await audit(c, { kind: 'agent.signedout', actor: null, workspaceId: gone.workspaceId, targetId: gone.id, target: gone.name, data: { why, ...(u ? { of: u.email } : {}) } })
}

oauthRoutes.post('/token', async (c) => {
  await limit(c, 'token', 600, 60_000)
  const f = await form(c)
  const grant = f.get('grant_type')
  if (grant === 'authorization_code') return c.json(await redeemCode(f, mcpResource(c)))
  if (grant !== 'refresh_token') throw new SignInError('unsupported_grant_type', 'grant_type is authorization_code or refresh_token')
  const r = await renew(f, mcpResource(c))
  if ('tokens' in r) return c.json(r.tokens)
  await saidGoodbye(c, r.ended, 'copied')
  throw new SignInError('invalid_grant', 'This sign-in was used from two places, so Producer ended it. Connect again.')
})

// the answer is the same whether or not there was anything to end (RFC 7009)
oauthRoutes.post('/revoke', async (c) => {
  await limit(c, 'token', 600, 60_000)
  const f = await form(c)
  const token = f.get('token')
  if (!token) throw new SignInError('invalid_request', 'token is needed')
  const gone = await revoke(token, f.get('client_id'))
  if (gone) await saidGoodbye(c, gone, 'app')
  return c.json({})
})

oauthRoutes.all('*', (c) => no(c, 404, 'not_found', 'Not here'))
