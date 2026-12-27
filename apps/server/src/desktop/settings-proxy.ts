// A space's settings (pronunciations, sample project) and each member's (favourite voices, Voice Studio draft,
// onboarding) on a linked desktop (phase 5 carry-over). They live in the cloud and don't sync: for a space that is in
// the cloud, the desktop reads and writes them there, so they are the same on the web and on every computer. Offline,
// or for a space that isn't in the cloud, this computer's own copy answers, as before linking (a change made offline
// stays on this computer). Since step 27 also what is coming up in Publisher (step 24c): Publisher is connected to the
// cloud space, so a linked desktop shows the cloud's answer; offline, or unlinked, there is nothing to show.
import { Hono, type Context } from 'hono'
import type { OwnKeyPlan } from '@producer/core'
import { LOCAL_SCOPE } from '../ai/provider'
import { keyMeta } from '../ai/store'
import { type AppEnv, requireUser } from '../auth'
import { log } from '../log'
import { CloudError } from './cloud'
import { kvGet } from './db'
import { cloud } from './link'

export const desktopSettingsRoutes = new Hono<AppEnv>()

/** The cloud's answer, or undefined (offline, or not something to pass on) so this computer's copy answers instead. */
async function fromCloud(c: Context<AppEnv>, path: string): Promise<Response | undefined> {
  const client = cloud()
  if (!client) return undefined
  const method = c.req.method
  const text = method === 'GET' ? undefined : await c.req.text()
  try {
    const res = await client.request(method, path, { body: text || undefined, headers: text ? { 'content-type': 'application/json' } : {}, idleTimeoutMs: 20_000 })
    if (!/^application\/json/i.test(res.headers.get('content-type') ?? '')) return undefined
    return new Response(await res.text(), { status: res.status, headers: { 'content-type': 'application/json' } })
  } catch (err) {
    if (!(err instanceof CloudError && err.offline)) log.warn('cloud settings request failed; using this computer’s', { path, err })
    return undefined
  }
}

desktopSettingsRoutes.get('/publisher/spaces/:ws/queue', async (c, next) => {
  requireUser(c)
  const ws = c.req.param('ws')
  if (!cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
  const fresh = c.req.query('fresh') === '1' ? '?fresh=1' : ''
  return (await fromCloud(c, `/api/publisher/spaces/${encodeURIComponent(ws)}/queue${fresh}`)) ?? next()
})

// Find it in your footage for a cloud space (step 30a): the website has looked at every clip, here only those whose
// files are on this computer, so while online the search and its counts are the website's; offline, this computer's
for (const sub of ['', '/search'] as const) {
  desktopSettingsRoutes.get(`/footage${sub}`, async (c, next) => {
    requireUser(c)
    const ws = c.req.query('workspaceId') ?? ''
    if (!ws || !cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
    const q = new URL(c.req.url).search
    return (await fromCloud(c, `/api/footage${sub}${q}`)) ?? next()
  })
}

// what a cloud space used, and what its work would cost on each provider (step 43), is counted on the website; the keys
// are this computer's own (AI keys never sync)
desktopSettingsRoutes.get('/ai/own-key', async (c, next) => {
  requireUser(c)
  const ws = c.req.query('workspaceId') ?? ''
  if (!ws || !cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
  const res = await fromCloud(c, `/api/ai/own-key?workspaceId=${encodeURIComponent(ws)}`)
  if (!res?.ok) return next()
  const plan = (await res.json()) as OwnKeyPlan
  const here = await keyMeta(LOCAL_SCOPE)
  return c.json({ ...plan, canEdit: true, options: plan.options.map((o) => ({ ...o, hasKey: Boolean(here[o.provider]) })) } satisfies OwnKeyPlan)
})

// a cloud space's membership is the website's (step 30b): its plan and status, and an owner's renewal, come from there
desktopSettingsRoutes.get('/workspaces/:id/membership', async (c, next) => {
  requireUser(c)
  const ws = c.req.param('id')
  if (!cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
  return (await fromCloud(c, `/api/workspaces/${encodeURIComponent(ws)}/membership`)) ?? next()
})
desktopSettingsRoutes.post('/workspaces/:id/membership/claim', async (c, next) => {
  requireUser(c)
  const ws = c.req.param('id')
  if (!cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
  return (await fromCloud(c, `/api/workspaces/${encodeURIComponent(ws)}/membership/claim`)) ?? next()
})

for (const name of ['voice-settings', 'voice-studio', 'onboarding'] as const) {
  for (const method of ['get', 'put'] as const) {
    desktopSettingsRoutes[method](`/workspaces/:id/${name}`, async (c, next) => {
      requireUser(c)
      const ws = c.req.param('id')
      if (!cloud() || !((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)) return next()
      return (await fromCloud(c, `/api/workspaces/${encodeURIComponent(ws)}/${name}`)) ?? next()
    })
  }
}
