// The membership website's calls, kept for Operator → Memberships (roadmap step 40c): each test, sign-up, change and
// sign-in link it asked for, and every call that was refused with the reason, so a connection that isn't working says
// why. Recorded around routes/provision.ts, whatever the answer. The same call again within the hour adds to the last
// one's count (a retry, or somebody knocking without the secret), so the list can't be flooded. Kept 30 days.
// Nothing here holds an email address or a link: only the website's own id for the membership and what it sent of the
// plan and status, and those only from a call whose signature was right.
import { and, desc, eq, gt, lt, sql } from 'drizzle-orm'
import type { Context } from 'hono'
import type { WebsiteCall, WebsiteCallKind } from '@producer/core'
import { ctx } from '../context'
import { websiteCalls } from '../db/schema'
import { HttpError } from '../http'
import { newId } from '../ids'
import { log } from '../log'
import { REHEARSAL_TRIAL_ID } from '../rehearsal/ids'

const HOUR = 3600_000
const KEEP_MS = 30 * 24 * HOUR
export const CALLS_SHOWN = 30

/** What a call was, from its method and path under /api/provision. */
export function callKind(method: string, path: string): WebsiteCallKind {
  const p = path.replace(/^.*\/api\/provision/, '').replace(/\/+$/, '')
  if (method === 'POST' && p === '/ping') return 'test'
  if (method === 'POST' && p === '/signup') return 'signup'
  if (method === 'POST' && p === '/sign-in-links') return 'link'
  if (method === 'POST' && /^\/memberships\/[^/]+\/read$/.test(p)) return 'read'
  if (method === 'PUT' && /^\/memberships\/[^/]+$/.test(p)) return 'change'
  return 'other'
}

function readBody(raw: string): Record<string, unknown> {
  try {
    const x: unknown = JSON.parse(raw || '{}')
    return x && typeof x === 'object' && !Array.isArray(x) ? (x as Record<string, unknown>) : {}
  } catch {
    return {}
  }
}

/** Record one answered call. Never throws: a list for the operator must not cost a member their sign-up. */
export async function recordCall(c: Context, o: { error: unknown; signed: boolean }): Promise<void> {
  try {
    const kind = callKind(c.req.method, c.req.path)
    const status = c.res.status
    const ok = status < 400
    let sent: Record<string, unknown> = {}
    let externalId: string | undefined
    // a call that wasn't signed right says nothing about anybody
    if (o.signed) {
      sent = readBody(await c.req.text())
      const id = typeof sent.externalId === 'string' ? sent.externalId : /\/memberships\/([^/]+)/.exec(c.req.path)?.[1]
      externalId = id ? decodeURIComponent(id).slice(0, 120) : undefined
    }
    if (externalId === REHEARSAL_TRIAL_ID) return
    const said = [sent.plan, sent.status].filter((x): x is string => typeof x === 'string' && /^[a-z0-9_-]{1,40}$/.test(x)).join(', ')
    const reason = ok ? null : o.error instanceof HttpError ? o.error.message.slice(0, 300) : status === 404 ? 'There’s no such address on this server' : 'Something went wrong on Producer’s side'
    const now = Date.now()
    const db = ctx().db
    const [last] = await db
      .select()
      .from(websiteCalls)
      .where(and(eq(websiteCalls.kind, kind), eq(websiteCalls.status, status), gt(websiteCalls.at, now - HOUR), sql`${websiteCalls.externalId} IS NOT DISTINCT FROM ${externalId ?? null}`, sql`${websiteCalls.reason} IS NOT DISTINCT FROM ${reason}`, sql`${websiteCalls.said} IS NOT DISTINCT FROM ${said || null}`))
      .orderBy(desc(websiteCalls.at))
      .limit(1)
    if (last) await db.update(websiteCalls).set({ at: now, times: sql`${websiteCalls.times} + 1` }).where(eq(websiteCalls.id, last.id))
    else await db.insert(websiteCalls).values({ id: newId('wc'), at: now, kind, status, reason, externalId: externalId ?? null, said: said || null, times: 1 })
  } catch (err) {
    log.warn('a website call wasn’t recorded', { err })
  }
}

/** The latest calls, newest first. */
export async function latestCalls(): Promise<WebsiteCall[]> {
  const rows = await ctx().db.select().from(websiteCalls).orderBy(desc(websiteCalls.at)).limit(CALLS_SHOWN)
  return rows.map((r) => ({
    id: r.id,
    at: r.at,
    kind: r.kind as WebsiteCallKind,
    ok: r.status < 400,
    status: r.status,
    times: r.times,
    ...(r.reason ? { reason: r.reason } : {}),
    ...(r.externalId ? { externalId: r.externalId } : {}),
    ...(r.said ? { said: r.said } : {}),
  }))
}

export async function forgetOldCalls(now = Date.now()): Promise<void> {
  await ctx().db.delete(websiteCalls).where(lt(websiteCalls.at, now - KEEP_MS))
}
