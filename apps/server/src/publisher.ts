// Publish through Publisher (roadmap step 12b): a space's connection to MeYouSocial Publisher, the signed one-hour
// link Publisher fetches an export's video from, and the job that sends an export there as a post that waits for
// approval (Publisher's POST /api/v1/social-posts, docs/integrations/publisher.md). The token is sealed like AI keys.
import crypto from 'node:crypto'
import { eq } from 'drizzle-orm'
import { PICTURE_SIZE_LIST, PUBLISHER_LINK_SECONDS, publisherBody, sendProblem, slideCount, type ExportPublished, type PictureSet, type PictureSize, type PublisherLinkView, type PublisherQueue, readPublisherQueue } from '@producer/core'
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

/** A picture's signature: which export, set, size and slide, and until when. */
export function signPicture(exportId: string, setId: string, size: string, slide: number, exp: number): string {
  return crypto.createHmac('sha256', signKey()).update(`picture.${exportId}.${setId}.${size}.${slide}.${exp}`).digest('base64url')
}

export function verifyPicture(p: { exportId: string; setId: string; size: string; slide: number }, exp: string | undefined, sig: string | undefined, now = Date.now()): boolean {
  const e = Number(exp)
  if (!Number.isInteger(e) || e * 1000 < now || !sig) return false
  const want = Buffer.from(signPicture(p.exportId, p.setId, p.size, p.slide, e))
  const got = Buffer.from(sig)
  return want.length === got.length && crypto.timingSafeEqual(want, got)
}

/** The signed address Publisher fetches one picture of a set from, for an hour. */
export function pictureLink(exportId: string, setId: string, size: PictureSize, slide: number, base: string, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + PUBLISHER_LINK_SECONDS
  const q = `exp=${exp}&sig=${signPicture(exportId, setId, size, slide, exp)}`
  return `${base.replace(/\/+$/, '')}/api/publisher/exports/${encodeURIComponent(exportId)}/pictures/${encodeURIComponent(setId)}/${size}/${slide}?${q}`
}

/**
 * What Publisher is sent for a set of pictures (step 24): the words to post, and for each size it was drawn in, the
 * addresses of its pictures in order. Publisher gives each network the size made for it (docs/integrations/publisher.md).
 */
export function picturesBody(ex: { id: string; name: string }, set: PictureSet, title: string, base: string, now = Date.now()) {
  const pictures: Partial<Record<PictureSize, string[]>> = {}
  for (const size of PICTURE_SIZE_LIST) {
    const drawn = set.sizes.find((s) => s.size === size)
    if (drawn) pictures[size] = Array.from({ length: drawn.slides.length }, (_, n) => pictureLink(ex.id, set.id, size, n, base, now))
  }
  return { externalId: `producer:${ex.id}:pictures:${set.id}`, title: `${set.spec.kind === 'quote' ? 'Quote card' : 'Carousel'}: ${title}`.slice(0, 200), text: set.caption.trim() || title, kind: set.spec.kind, pictures }
}

/** Why a set can't go yet, or null. */
export function picturesSendProblem(set: PictureSet | undefined): string | null {
  if (!set) return 'Those pictures aren’t there any more. Make them again.'
  if (!set.caption.trim()) return 'Write the words to post with the pictures first.'
  if (!set.sizes.length || set.sizes.some((s) => s.slides.length !== slideCount(set.spec))) return 'Draw the pictures again first.'
  return null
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
export async function refusal(res: Response, what: 'video' | 'pictures' = 'video'): Promise<string> {
  const said = await res
    .json()
    .then((j: { error?: unknown }) => (typeof j?.error === 'string' ? j.error.slice(0, 300) : ''))
    .catch(() => '')
  if (res.status === 401 || res.status === 403) return 'Publisher refused the token. Make a write token in Publisher (Settings → API tokens) and paste it in Settings → Publisher.'
  if (res.status === 404) return 'Publisher at this address doesn’t take videos yet (no /api/v1/social-posts). Check the address.'
  if (what === 'pictures' && res.status === 400 && /videoUrl/.test(said)) return 'Publisher at this address doesn’t take pictures from Producer yet. It needs updating.'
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

export const PICTURES_JOB = 'publisher.pictures' as const

export interface SendPicturesResult {
  exportId: string
  setId: string
  sent: NonNullable<PictureSet['sent']>
}

/** Queue one set's send (Pictures to post's button). `base`: this site's public https address. */
export async function startSendPictures(ex: typeof exportsTable.$inferSelect, setId: string, userId: string, base: string | undefined): Promise<JobRow> {
  const problem = picturesSendProblem(ex.pictures?.sets.find((s) => s.id === setId))
  if (problem) throw new HttpError(400, 'invalid', problem)
  if (!(await loadLink(ex.workspaceId))) throw new HttpError(400, 'invalid', 'This space isn’t connected to Publisher. An owner connects it in Settings → Publisher.')
  await assertQueueRoom(ex.workspaceId)
  if (!base?.startsWith('https://')) throw new HttpError(503, 'server', 'This server’s PUBLIC_URL isn’t set, so Publisher has no address to fetch the pictures from.')
  return enqueue(PICTURES_JOB, { exportId: ex.id, setId, base }, { workspaceId: ex.workspaceId, userId, projectId: ex.projectId, message: 'Sending pictures to Publisher' })
}

/** publisher.pictures: one set of pictures to Publisher, as a post that waits for approval there. Input {exportId, setId}. */
export async function sendPicturesJob(jc: JobContext): Promise<SendPicturesResult> {
  cloudOnly()
  const exportId = String(jc.job.input.exportId ?? '')
  const setId = String(jc.job.input.setId ?? '')
  const ex = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, exportId)).limit(1))[0]
  if (!ex) throw new HttpError(404, 'not_found', 'That export isn’t there any more.')
  const set = ex.pictures?.sets.find((s) => s.id === setId)
  const problem = picturesSendProblem(set)
  if (problem || !set) throw new HttpError(400, 'invalid', problem ?? 'Those pictures aren’t there any more.')
  const r = await loadLink(ex.workspaceId)
  if (!r) throw new HttpError(400, 'invalid', 'This space isn’t connected to Publisher. Connect it in Settings → Publisher.')
  const base = ctx().config.publicUrl ?? (typeof jc.job.input.base === 'string' ? jc.job.input.base : undefined)
  if (!base) throw new HttpError(503, 'server', 'This server’s PUBLIC_URL isn’t set, so Publisher has no address to fetch the pictures from.')
  jc.progress(-1, 'Publisher is fetching the pictures')
  const title = ex.post?.titles?.[0]?.text?.trim() || ex.name
  const res = await call(r, 'POST', picturesBody(ex, set, title, base), SEND_MS, jc.signal)
  jc.check()
  if (!res.ok) throw new HttpError(400, 'invalid', await refusal(res, 'pictures'))
  const j = (await res.json().catch(() => ({}))) as { id?: unknown; url?: unknown; existing?: unknown; leftOut?: unknown }
  if (typeof j.id !== 'string' || !j.id) throw new HttpError(502, 'server', 'Publisher answered without saying which post it made.')
  // the networks Publisher didn't give these pictures to, and why (X takes 4 at most, YouTube only videos…)
  const leftOut = Array.isArray(j.leftOut)
    ? j.leftOut
        .map((l: { network?: unknown; why?: unknown }) => (typeof l?.network === 'string' && typeof l?.why === 'string' ? { network: l.network.slice(0, 30), why: l.why.slice(0, 160) } : null))
        .filter((l): l is { network: string; why: string } => !!l)
        .slice(0, 20)
    : []
  const sent = { postId: j.id, url: postUrl(new URL(r.url).origin, j.id, j.url), at: Date.now(), ...(j.existing === true ? { existing: true } : {}), ...(leftOut.length ? { leftOut } : {}) }
  // kept on the set as it is now (the person may have made other sets meanwhile)
  await ctx().db.transaction(async (tx) => {
    const row = (await tx.select({ pictures: exportsTable.pictures }).from(exportsTable).where(eq(exportsTable.id, ex.id)).for('update').limit(1))[0]
    if (!row?.pictures) return
    await tx.update(exportsTable).set({ pictures: { ...row.pictures, sets: row.pictures.sets.map((s) => (s.id === setId ? { ...s, sent } : s)) } }).where(eq(exportsTable.id, ex.id))
  })
  return { exportId: ex.id, setId, sent }
}

// ---- what is coming up there (step 24c) ---------------------------------------------------------------------------

const QUEUE_MS = 15_000
const QUEUE_KEEP_MS = 60_000
const queueKept = new Map<string, { at: number; q: PublisherQueue }>()

/** What is scheduled in Publisher and what waits for approval there, asked at most once a minute per space. */
export async function publisherQueue(workspaceId: string, fresh = false): Promise<PublisherQueue> {
  if (ctx().config.mode === 'desktop') return { connected: false }
  const r = await loadLink(workspaceId)
  if (!r) return { connected: false }
  const kept = queueKept.get(workspaceId)
  if (kept && !fresh && Date.now() - kept.at < QUEUE_KEEP_MS) return kept.q
  let q: PublisherQueue
  try {
    const res = await call(r, 'GET', null, QUEUE_MS, undefined, '/queue?days=14')
    if (res.status === 404) q = { connected: true, error: 'Publisher at this address doesn’t share its queue yet. It needs updating.' }
    else if (!res.ok) q = { connected: true, error: await refusal(res) }
    else {
      const read = readPublisherQueue(await res.json().catch(() => null), new URL(r.url).origin)
      q = read ? { connected: true, ...read, at: Date.now() } : { connected: true, error: 'Publisher’s answer wasn’t a queue.' }
    }
  } catch (err) {
    q = { connected: true, error: err instanceof HttpError ? err.message : 'Publisher couldn’t be reached.' }
  }
  queueKept.set(workspaceId, { at: Date.now(), q })
  return q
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
