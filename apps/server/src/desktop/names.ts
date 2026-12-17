// A space's names list (roadmap step 22) on a linked desktop (step 27): one list for the website and every computer.
// For a space that is in the cloud, the desktop reads and changes the list there, and keeps a copy here, which the
// transcript's Names panel and the AI that writes read when offline, and which the sync cycle keeps current. A name
// added, changed or deleted here while offline goes up the next time the list is read online (the cloud merges an added
// name into one with the same letters, as for "Add to the space's names"); what the cloud then says is the list.
import { Hono, type Context } from 'hono'
import { eq } from 'drizzle-orm'
import type { SpaceName, SpaceNamesList } from '@producer/core'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { spaceNames } from '../db/schema'
import { log } from '../log'
import { type CloudClient, CloudError } from './cloud'
import { kvGet, kvSet } from './db'
import { cloud } from './link'

export const desktopNameRoutes = new Hono<AppEnv>()

/** What was changed here while the cloud couldn't be reached, per space: names to send, names to delete there. */
interface Pending {
  changed: string[]
  deleted: string[]
}
const pendingKey = (ws: string) => `namesPending:${ws}`
const mirroredKey = (ws: string) => `namesMirroredAt:${ws}`

async function pending(ws: string): Promise<Pending> {
  return (await kvGet<Pending>(pendingKey(ws))) ?? { changed: [], deleted: [] }
}

async function inCloud(ws: string): Promise<boolean> {
  return ((await kvGet<string[]>('cloudWorkspaces')) ?? []).includes(ws)
}

const base = (ws: string) => `/api/workspaces/${encodeURIComponent(ws)}/names`
const JSON_HEADERS = { 'content-type': 'application/json' }

/** This computer's copy becomes the cloud's list. */
async function mirror(ws: string, names: SpaceName[]): Promise<void> {
  await ctx().db.transaction(async (tx) => {
    await tx.delete(spaceNames).where(eq(spaceNames.workspaceId, ws))
    if (names.length)
      await tx.insert(spaceNames).values(names.map((n) => ({ id: n.id, workspaceId: ws, right: n.right, heardAs: n.heardAs, createdBy: n.createdBy, createdAt: n.createdAt, updatedAt: n.updatedAt })))
  })
}

async function drain(res: Response) {
  await res.body?.cancel().catch(() => undefined)
}

/**
 * Send what was changed here while offline, then take the cloud's list as this computer's copy. The cloud's answer,
 * or undefined when it couldn't be reached (this computer's copy then answers). A change the cloud refuses (the list
 * is full, a spelling another name has) is dropped: the cloud's list is the one list.
 */
export async function syncNames(ws: string, client: CloudClient | undefined = cloud()): Promise<SpaceNamesList | undefined> {
  if (!client) return undefined
  try {
    const p = await pending(ws)
    for (const id of p.deleted) await drain(await client.request('DELETE', `${base(ws)}/${encodeURIComponent(id)}`, { idleTimeoutMs: 20_000 }))
    const here = new Map((await ctx().db.select().from(spaceNames).where(eq(spaceNames.workspaceId, ws))).map((r) => [r.id, r]))
    for (const id of p.changed) {
      const n = here.get(id)
      if (!n) continue
      const body = JSON.stringify({ right: n.right, heardAs: n.heardAs ?? [] })
      // one the cloud has is changed there; one made here is added (merged into one with the same letters)
      const res = await client.request('PATCH', `${base(ws)}/${encodeURIComponent(id)}`, { body, headers: JSON_HEADERS, idleTimeoutMs: 20_000 })
      await drain(res)
      if (res.status === 404) await drain(await client.request('POST', base(ws), { body, headers: JSON_HEADERS, idleTimeoutMs: 20_000 }))
    }
    if (p.changed.length || p.deleted.length) await kvSet(pendingKey(ws), { changed: [], deleted: [] })
    const res = await client.request('GET', base(ws), { idleTimeoutMs: 20_000 })
    if (!res.ok) {
      await drain(res)
      return undefined
    }
    const list = (await res.json()) as SpaceNamesList
    await mirror(ws, list.names)
    await kvSet(mirroredKey(ws), Date.now())
    return list
  } catch (err) {
    if (!(err instanceof CloudError && err.offline)) log.warn('the space’s names couldn’t be read from the cloud; using this computer’s', { ws, err })
    return undefined
  }
}

/** The sync cycle keeps each cloud space's copy current, at most every few minutes (the list changes rarely). */
export async function refreshNames(client: CloudClient, spaces: Iterable<string>, everyMs = 5 * 60_000): Promise<void> {
  for (const ws of spaces) {
    if (Date.now() - ((await kvGet<number>(mirroredKey(ws))) ?? 0) < everyMs) continue
    await syncNames(ws, client)
  }
}

/** A change made here while offline, to send when the cloud answers again. */
async function remember(ws: string, kind: 'changed' | 'deleted', id: string) {
  const p = await pending(ws)
  const changed = p.changed.filter((x) => x !== id)
  const deleted = p.deleted.filter((x) => x !== id)
  if (kind === 'changed') changed.push(id)
  // (one made here and never sent isn't in the cloud: its delete there is answered "gone", which is fine)
  else deleted.push(id)
  await kvSet(pendingKey(ws), { changed, deleted })
}

/** The cloud's answer to a change, kept here too; undefined when the cloud couldn't be reached. */
async function forward(c: Context<AppEnv>, ws: string, path: string): Promise<Response | undefined> {
  const client = cloud()
  if (!client) return undefined
  const method = c.req.method
  const text = method === 'DELETE' ? undefined : await c.req.text()
  let res: Response
  try {
    res = await client.request(method, path, { body: text || undefined, headers: text ? JSON_HEADERS : {}, idleTimeoutMs: 20_000 })
  } catch (err) {
    if (!(err instanceof CloudError && err.offline)) log.warn('a change to the space’s names couldn’t reach the cloud; made on this computer', { ws, err })
    return undefined
  }
  if (!/^application\/json/i.test(res.headers.get('content-type') ?? '')) {
    await drain(res)
    return undefined
  }
  const body = await res.text()
  if (res.ok) await syncNames(ws, client)
  return new Response(body, { status: res.status, headers: { 'content-type': 'application/json' } })
}

desktopNameRoutes.get('/workspaces/:id/names', async (c, next) => {
  requireUser(c)
  const ws = c.req.param('id')
  if (!cloud() || !(await inCloud(ws))) return next()
  const list = await syncNames(ws)
  return list ? c.json(list) : next()
})

desktopNameRoutes.post('/workspaces/:id/names', async (c, next) => {
  requireUser(c)
  const ws = c.req.param('id')
  if (!(await inCloud(ws))) return next()
  const res = await forward(c, ws, base(ws))
  if (res) return res
  await next()
  if (c.res.ok) {
    const made = (await c.res.clone().json()) as { name?: SpaceName }
    if (made.name) await remember(ws, 'changed', made.name.id)
  }
})

for (const method of ['patch', 'delete'] as const) {
  desktopNameRoutes[method]('/workspaces/:id/names/:nameId', async (c, next) => {
    requireUser(c)
    const ws = c.req.param('id')
    const id = c.req.param('nameId')
    if (!(await inCloud(ws))) return next()
    const res = await forward(c, ws, `${base(ws)}/${encodeURIComponent(id)}`)
    if (res) return res
    await next()
    if (c.res.ok) await remember(ws, method === 'patch' ? 'changed' : 'deleted', id)
  })
}
