// Publish through Publisher (roadmap step 12b): a space's connection to MeYouSocial Publisher, the signed one-hour
// link Publisher fetches an export's video from, and the job that sends an export there as a post that waits for
// approval (Publisher's POST /api/v1/social-posts, docs/integrations/publisher.md). The token is sealed like AI keys.
import crypto from 'node:crypto'
import { eq } from 'drizzle-orm'
import { PUBLISHER_LINK_SECONDS, publisherBody, sendProblem, type ExportPublished, type PublisherLinkView } from '@producer/core'
import { derivedKey, openKey, sealKey } from './ai/secrets'
import { ctx } from './context'
import { exportsTable, publisherLinks } from './db/schema'
import { HttpError } from './http'
import { type JobRow, enqueue } from './jobs/queue'
import { type JobContext } from './jobs/worker'
import { assertQueueRoom } from './limits'
import { checkAddress, type GuardOptions } from './media/webGuard'

export const PUBLISHER_JOB = 'publisher.send' as const

/** How long Publisher may take: it fetches the video (up to 4 minutes) before it answers. */
const SEND_MS = 6 * 60_000
const CHECK_MS = 20_000

let guard: GuardOptions = {}
/** Tests point Publisher's name at their own server. */
export function setPublisherGuard(g: GuardOptions) {
  guard = g
}

const aad = (workspaceId: string) => `publisher:${workspaceId}`

export function cloudOnly() {
  if (ctx().config.mode === 'desktop') throw new HttpError(400, 'invalid', 'Sending to Publisher works from Producer Studio on the web: Publisher fetches the video from the server, and this computer isn’t reachable from the internet.')
}

export type LinkRow = typeof publisherLinks.$inferSelect

export function linkView(r: LinkRow | undefined): PublisherLinkView | null {
  if (!r) return null
  return {
    url: r.url,
    tokenHint: r.tokenHint,
    ...(r.checkedAt ? { checkedAt: r.checkedAt } : {}),
    ...(r.checkError ? { checkError: r.checkError } : {}),
    ...(r.checkWorkspace ? { workspace: r.checkWorkspace } : {}),
    ...(r.checkAccounts != null ? { accounts: r.checkAccounts } : {}),
  }
}

export async function loadLink(workspaceId: string): Promise<LinkRow | undefined> {
  return (await ctx().db.select().from(publisherLinks).where(eq(publisherLinks.workspaceId, workspaceId)).limit(1))[0]
}

export async function saveLink(workspaceId: string, url: string, token: string, hint: string, userId: string): Promise<void> {
  const s = sealKey(token, aad(workspaceId))
  const row = { url, tokenCiphertext: s.ciphertext, tokenIv: s.iv, tokenTag: s.tag, tokenHint: hint, checkedAt: null, checkError: null, checkWorkspace: null, checkAccounts: null, resultsAt: null, resultsError: null, setBy: userId, setAt: Date.now() }
  await ctx()
    .db.insert(publisherLinks)
    .values({ workspaceId, ...row })
    .onConflictDoUpdate({ target: publisherLinks.workspaceId, set: row })
}

export async function removeLink(workspaceId: string): Promise<void> {
  await ctx().db.delete(publisherLinks).where(eq(publisherLinks.workspaceId, workspaceId))
}

function tokenOf(r: LinkRow): string {
  const t = openKey({ ciphertext: r.tokenCiphertext, iv: r.tokenIv, tag: r.tokenTag }, aad(r.workspaceId))
  if (!t) throw new HttpError(409, 'invalid', 'The Publisher token can’t be read any more (the server’s key changed). Paste it again in Settings → Publisher.')
  return t
}

// ---- the signed link -------------------------------------------------------------------------------------------

const signKey = () => derivedKey('publisher-export-link')

export function signExport(exportId: string, exp: number): string {
  return crypto.createHmac('sha256', signKey()).update(`${exportId}.${exp}`).digest('base64url')
}

/** Whether a link's signature is this server's and it hasn't run out. */
export function verifyExport(exportId: string, exp: string | undefined, sig: string | undefined, now = Date.now()): boolean {
  const e = Number(exp)
  if (!Number.isInteger(e) || e * 1000 < now || !sig) return false
  const want = Buffer.from(signExport(exportId, e))
  const got = Buffer.from(sig)
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

/** This server's address for Publisher: PUBLIC_URL, else the https address the Send was asked on. */
export function publicBase(host: string | undefined): string | undefined {
  if (ctx().config.publicUrl) return ctx().config.publicUrl
  const h = (host ?? '').split(',')[0].trim().toLowerCase()
  return /^[a-z0-9.-]+\.[a-z]{2,}(:\d+)?$/.test(h) ? `https://${h}` : undefined
}

export function exportLink(exportId: string, now = Date.now(), base = ctx().config.publicUrl): string {
  if (!base) throw new HttpError(503, 'server', 'This server’s PUBLIC_URL isn’t set, so Publisher has no address to fetch the video from.')
  const exp = Math.floor(now / 1000) + PUBLISHER_LINK_SECONDS
  return `${base.replace(/\/+$/, '')}/api/publisher/exports/${encodeURIComponent(exportId)}/file?exp=${exp}&sig=${signExport(exportId, exp)}`
}

// ---- talking to Publisher --------------------------------------------------------------------------------------

export async function call(r: LinkRow, method: 'GET' | 'POST', body: unknown, ms: number, signal?: AbortSignal, path = ''): Promise<Response> {
  // the address a person typed: a public name, every address public, before anything is sent to it
  const { url } = await checkAddress(`${r.url}/api/v1/social-posts${path}`, guard).catch((err: Error) => {
    throw new HttpError(400, 'invalid', `Publisher’s address was refused: ${err.message}`)
  })
  const timeout = AbortSignal.timeout(ms)
  try {
    return await fetch(url, {
      method,
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      headers: { authorization: `Bearer ${tokenOf(r)}`, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      ...(body ? { body: JSON.stringify(body) } : {}),
    })
  } catch (err) {
    if (signal?.aborted) throw err
    const name = (err as Error).name
    throw new HttpError(502, 'server', name === 'TimeoutError' ? 'Publisher didn’t answer in time. Try again in a minute.' : `Publisher couldn’t be reached at ${r.url}. Check the address in Settings → Publisher.`)
  }
}

/** Publisher's refusal, in words a person can act on. */
export async function refusal(res: Response): Promise<string> {
  const said = await res
    .json()
    .then((j: { error?: unknown }) => (typeof j?.error === 'string' ? j.error.slice(0, 300) : ''))
    .catch(() => '')
  if (res.status === 401 || res.status === 403) return 'Publisher refused the token. Make a write token in Publisher (Settings → API tokens) and paste it in Settings → Publisher.'
  if (res.status === 404) return 'Publisher at this address doesn’t take videos yet (no /api/v1/social-posts). Check the address.'
  if (res.status === 429) return 'Publisher is busy (too many requests). Try again in a minute.'
  if (res.status >= 500) return `Publisher couldn’t take it right now (${res.status}). Try again in a minute.`
  return said ? `Publisher said: ${said}` : `Publisher refused it (${res.status}).`
}

/** Settings → Publisher's Check: the token writes there; which workspace, how many accounts. Kept on the link. */
export async function checkLink(workspaceId: string): Promise<PublisherLinkView> {
  const r = await loadLink(workspaceId)
  if (!r) throw new HttpError(404, 'not_found', 'This space isn’t connected to Publisher.')
  let set: Partial<LinkRow>
  try {
    const res = await call(r, 'GET', null, CHECK_MS)
    if (!res.ok) throw new HttpError(400, 'invalid', await refusal(res))
    const j = (await res.json().catch(() => ({}))) as { workspace?: unknown; accounts?: unknown }
    set = { checkedAt: Date.now(), checkError: null, checkWorkspace: typeof j.workspace === 'string' ? j.workspace.slice(0, 200) : null, checkAccounts: Number.isInteger(j.accounts) ? (j.accounts as number) : null }
  } catch (err) {
    set = { checkedAt: Date.now(), checkError: err instanceof HttpError ? err.message : 'The check failed.', checkWorkspace: null, checkAccounts: null }
  }
  await ctx().db.update(publisherLinks).set(set).where(eq(publisherLinks.workspaceId, workspaceId))
  return linkView({ ...r, ...set })!
}

/** The post's address on Publisher: Publisher's own answer when it is on Publisher's address, else built from the id. */
export function postUrl(origin: string, id: string, said: unknown): string {
  if (typeof said === 'string') {
    try {
      if (new URL(said).origin === origin) return said
    } catch {
      /* built below */
    }
  }
  return `${origin}/social/approvals?open=${encodeURIComponent(id)}`
}

export interface SendResult {
  exportId: string
  published: ExportPublished
}

/** Queue one export's send (Ready to post's button, and an agent's). `base`: this site's public https address. */
export async function startSend(ex: typeof exportsTable.$inferSelect, userId: string, base: string | undefined): Promise<JobRow> {
  const problem = sendProblem(ex)
  if (problem) throw new HttpError(400, 'invalid', problem)
  if (!(await loadLink(ex.workspaceId))) throw new HttpError(400, 'invalid', 'This space isn’t connected to Publisher. An owner connects it in Settings → Publisher.')
  await assertQueueRoom(ex.workspaceId)
  if (!base?.startsWith('https://')) throw new HttpError(503, 'server', 'This server’s PUBLIC_URL isn’t set, so Publisher has no address to fetch the video from.')
  return enqueue(PUBLISHER_JOB, { exportId: ex.id, base }, { workspaceId: ex.workspaceId, userId, projectId: ex.projectId, message: 'Sending to Publisher' })
}

/** publisher.send: one export to Publisher. Input {exportId}. */
export async function sendJob(jc: JobContext): Promise<SendResult> {
  cloudOnly()
  const exportId = String(jc.job.input.exportId ?? '')
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId)).limit(1))[0]
  if (!ex) throw new HttpError(404, 'not_found', 'That export isn’t there any more.')
  const problem = sendProblem(ex)
  if (problem) throw new HttpError(400, 'invalid', problem)
  const r = await loadLink(ex.workspaceId)
  if (!r) throw new HttpError(400, 'invalid', 'This space isn’t connected to Publisher. Connect it in Settings → Publisher.')
  jc.progress(-1, 'Publisher is fetching the video')
  const res = await call(r, 'POST', publisherBody(ex, ex.post, exportLink(ex.id, Date.now(), ctx().config.publicUrl ?? (typeof jc.job.input.base === 'string' ? jc.job.input.base : undefined))), SEND_MS, jc.signal)
  jc.check()
  if (!res.ok) throw new HttpError(400, 'invalid', await refusal(res))
  const j = (await res.json().catch(() => ({}))) as { id?: unknown; url?: unknown; existing?: unknown }
  if (typeof j.id !== 'string' || !j.id) throw new HttpError(502, 'server', 'Publisher answered without saying which post it made.')
  const published: ExportPublished = { postId: j.id, url: postUrl(new URL(r.url).origin, j.id, j.url), at: Date.now(), by: jc.job.userId, ...(j.existing === true ? { existing: true } : {}) }
  await ctx().db.update(exportsTable).set({ published }).where(eq(exportsTable.id, ex.id))
  return { exportId: ex.id, published }
}
