// Learn from results (roadmap step 19): asks Publisher how the videos a space sent there did, keeps the answer on each
// export, and puts it together for the Results page, the shorts picker and agents. What it all means is core/results.ts;
// Publisher's side is GET /api/v1/social-posts/results (docs/integrations/publisher.md).
import { and, desc, eq, gt, isNull, lt, or, sql } from 'drizzle-orm'
import { type JudgedVideo, type PastMoment, type SpaceResults, type VideoResult, compareVideos, didWell, findPatterns, readPostResults } from '@producer/core'
import { ctx } from './context'
import { exportsTable, projects, publisherLinks } from './db/schema'
import { HttpError } from './http'
import { log } from './log'
import { call, loadLink, refusal } from './publisher'
import { getSpaceSettings, patchSpaceSettings } from './services/settings'

const ASK_MS = 30_000
/** Publisher takes 100 at once, but an address is at most 2,048 characters here (media/webGuard.ts) and an id is about 37. */
const BATCH = 40
/** Sent longer ago than this: Publisher stopped reading its numbers long before, and it isn't compared any more. */
const ASK_DAYS = 200
const MAX_ASKED = 500
/** The page asks again after this; the button can't ask more often than that. */
const STALE_MS = 3600_000
const AGAIN_MS = 30_000
/** The worker asks for every space this often, page open or not. */
const SWEEP_MS = 12 * 3600_000

const sentAt = sql<number>`(${exportsTable.published} ->> 'at')::double precision`

/** The space's videos sent to Publisher lately, newest first. */
async function sentVideos(workspaceId: string, now: number) {
  return ctx()
    .db.select({ id: exportsTable.id, name: exportsTable.name, assetId: exportsTable.assetId, seconds: exportsTable.duration, published: exportsTable.published, facts: exportsTable.facts, results: exportsTable.results, projectId: projects.id, projectName: projects.name })
    .from(exportsTable)
    .innerJoin(projects, eq(projects.id, exportsTable.projectId))
    .where(and(eq(exportsTable.workspaceId, workspaceId), isNull(projects.trashedAt), gt(sentAt, now - ASK_DAYS * 86_400_000)))
    .orderBy(desc(sentAt))
    .limit(MAX_ASKED)
}

const asking = new Map<string, Promise<void>>()

/** Ask Publisher now and keep what it says. Two asks at once are one; one just made isn't made again. Never throws for
 * Publisher's reasons: why it didn't answer is kept for the page. */
export function refreshResults(workspaceId: string, now = Date.now()): Promise<void> {
  const under = asking.get(workspaceId)
  if (under) return under
  const p = ask(workspaceId, now).finally(() => asking.delete(workspaceId))
  asking.set(workspaceId, p)
  return p
}

async function ask(workspaceId: string, now: number): Promise<void> {
  const link = await loadLink(workspaceId)
  if (!link || (link.resultsAt && now - link.resultsAt < AGAIN_MS)) return
  const sent = await sentVideos(workspaceId, now)
  let error: string | null = null
  try {
    for (let i = 0; i < sent.length; i += BATCH) {
      const batch = sent.slice(i, i + BATCH)
      const res = await call(link, 'GET', null, ASK_MS, undefined, `/results?ids=${batch.map((v) => encodeURIComponent(`producer:${v.id}`)).join(',')}`)
      if (res.status === 404) throw new HttpError(400, 'invalid', 'Publisher at this address doesn’t say how videos did yet. It needs its newest version.')
      if (!res.ok) throw new HttpError(400, 'invalid', await refusal(res))
      const said = (await res.json().catch(() => null)) as { posts?: unknown } | null
      if (!Array.isArray(said?.posts)) throw new HttpError(502, 'server', 'Publisher’s answer couldn’t be read. Try again later.')
      const byId = new Map(said.posts.map((p) => [String((p as { externalId?: unknown } | null)?.externalId), p]))
      for (const v of batch) {
        const told = byId.get(`producer:${v.id}`)
        const results = told ? readPostResults(told, now) : { ...(v.results ?? { state: 'draft' as const, accounts: [] }), at: now, missing: true }
        if (results) await ctx().db.update(exportsTable).set({ results }).where(and(eq(exportsTable.id, v.id), eq(exportsTable.workspaceId, workspaceId)))
      }
    }
  } catch (err) {
    if (!(err instanceof HttpError)) log.warn('results from Publisher could not be read', { err, workspaceId })
    error = err instanceof HttpError ? err.message : 'Publisher’s answer couldn’t be read. Try again later.'
  }
  // not over a connection made anew meanwhile
  await ctx().db.update(publisherLinks).set({ resultsAt: now, resultsError: error }).where(and(eq(publisherLinks.workspaceId, workspaceId), eq(publisherLinks.setAt, link.setAt)))
}

/** The space's switch: the shorts picker is told what did well unless somebody turned it off. */
async function telling(workspaceId: string): Promise<boolean> {
  return (await getSpaceSettings(workspaceId)).tellResults !== false
}
export async function setTelling(workspaceId: string, tell: boolean): Promise<void> {
  await patchSpaceSettings(workspaceId, { tellResults: tell })
}

type Sent = Awaited<ReturnType<typeof sentVideos>>

function judged(sent: Sent, now: number) {
  const compared = compareVideos(sent.map((v) => ({ id: v.id, accounts: v.results?.accounts ?? [] })), now)
  const videos: JudgedVideo[] = []
  for (const v of sent) {
    const c = compared.get(v.id)
    if (v.facts && c && typeof c === 'object') videos.push({ id: v.id, ratio: c.ratio, facts: v.facts })
  }
  return { compared, videos }
}

export async function spaceResults(workspaceId: string, now = Date.now()): Promise<SpaceResults> {
  const [link, sent, tell] = await Promise.all([loadLink(workspaceId), sentVideos(workspaceId, now), telling(workspaceId)])
  const { compared, videos } = judged(sent, now)
  return {
    connected: !!link,
    ...(link?.resultsAt ? { at: link.resultsAt } : {}),
    ...(link?.resultsError ? { error: link.resultsError } : {}),
    stale: !!link && sent.length > 0 && (!link.resultsAt || now - link.resultsAt > STALE_MS || sent.some((v) => !v.results && v.published!.at > link.resultsAt!)),
    videos: sent.map((v): VideoResult => {
      const c = compared.get(v.id)
      return {
        exportId: v.id,
        name: v.name,
        projectId: v.projectId,
        projectName: v.projectName,
        assetId: v.assetId,
        seconds: v.seconds,
        sentAt: v.published!.at,
        url: v.published!.url,
        ...(v.results ? { results: v.results } : {}),
        ...(v.results && c ? { compared: typeof c === 'object' ? { ratio: c.ratio } : { not: c } } : {}),
      }
    }),
    patterns: findPatterns(videos),
    told: didWell(videos),
    tell,
  }
}

/** What the shorts picker is told: the space's own past short videos that did well, unless it is switched off. */
export async function pastMoments(workspaceId: string, now = Date.now()): Promise<PastMoment[]> {
  if (ctx().config.mode === 'desktop' || !(await telling(workspaceId))) return []
  return didWell(judged(await sentVideos(workspaceId, now), now).videos)
}

/** Every connected space whose answer is half a day old and that sent something, one after another. */
export async function sweepResults(now = Date.now()): Promise<number> {
  if (ctx().config.mode === 'desktop') return 0
  const due = await ctx()
    .db.select({ workspaceId: publisherLinks.workspaceId })
    .from(publisherLinks)
    .where(
      and(
        or(isNull(publisherLinks.resultsAt), lt(publisherLinks.resultsAt, now - SWEEP_MS)),
        sql`EXISTS (SELECT 1 FROM exports e WHERE e.workspace_id = ${publisherLinks.workspaceId} AND (e.published ->> 'at')::double precision > ${now - ASK_DAYS * 86_400_000})`,
      ),
    )
  for (const d of due) await refreshResults(d.workspaceId, now)
  return due.length
}
