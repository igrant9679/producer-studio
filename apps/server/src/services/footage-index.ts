// Find it in your footage (roadmap step 17). Every video and picture put in a space is looked at once, behind everything
// else the server does, and what its shots show is kept as numbers (media/look.ts; table footage_index). A search
// compares itself with them, and with what is said in the clips and their names; a cutaway asks the same way for
// footage of its own (media/cutaway.ts). Nothing here calls an AI service: the model runs on this server, and the
// numbers never leave it. Not a job: nobody waits for it, a deploy may stop it, and it takes up where it was.
import { and, desc, eq, inArray, isNull, lt, ne, or, sql, type SQL } from 'drizzle-orm'
import fs from 'node:fs'
import { type FootageMoment, type FootageSearch, type FootageStatus, type ScoredRun, footageQuery, matchingRuns, searchSnippet, searchWords, windowIn } from '@producer/core'
import { ctx } from '../context'
import { assets, footageIndex } from '../db/schema'
import { assetRecord } from '../dto'
import { CancelledError, workerState } from '../jobs/worker'
import { log } from '../log'
import { LOOK_MODEL, type Packed, canLook, lookStep, lookThrough, looker, packVectors, scoresOf, stopLooker, unpackVectors } from '../media/look'
import { renderMediaKey } from '../media/process'
import { type AssetRow, localSource, tmpDir } from './assets'

/** Whose pictures are looked at: what people put in, and clips they had made or found. Not exports, nor copies of a clip with its sound or background changed. */
export const LOOKED_AT = ['upload', 'ai', 'stock']

/**
 * How alike a picture and the words must be. Measured on 1,000 photographs and 63 things to look for (14 Dec 2026): with
 * both, four in five of what is shown is right and two thirds of what is there is found; 0.08 alone gave two in three.
 */
export const LOOK_CUT = 0.078
/** Beside a strong match a weak one is noise: a moment this far below the best one found is left out. */
export const LOOK_SHARE = 0.7

const LEASE_MS = 10 * 60_000
const MAX_ATTEMPTS = 3
const RETRY_AFTER_MS = 10 * 60_000
/** A clip whose file isn't on this computer (a linked desktop, step 30a) is asked about again after this. */
const AWAY_RECHECK_MS = 24 * 3600_000

/**
 * A linked desktop (step 30a): whether a clip's file is only in the cloud, so looking at it would download it. Such a
 * clip is left ("away", checked again a day later); the cloud has looked at it, and a cloud space's search asks there.
 */
let onlyElsewhere: ((a: AssetRow, key: string) => Promise<boolean>) | undefined
export function setLookElsewhere(fn: typeof onlyElsewhere) {
  onlyElsewhere = fn
}

/** Clips whose pictures can be looked at. */
const lookable = () => and(inArray(assets.kind, ['video', 'image']), eq(assets.status, 'ready'), isNull(assets.trashedAt), inArray(assets.origin, LOOKED_AT), ne(assets.mime, 'image/svg+xml'))

/** A row's index no longer stands for it: made by another model, or from a file that has been replaced. */
const stale = () => or(ne(footageIndex.model, LOOK_MODEL), sql`${footageIndex.sourceKey} <> ${assets.sourceKey}`)!

/** Nobody has looked at it (or not at this file, or the one looking has gone, or it failed a while ago and may be tried again). */
const wanting = (now: number): SQL =>
  or(
    isNull(footageIndex.assetId),
    stale(),
    and(eq(footageIndex.status, 'working'), lt(footageIndex.lockedAt, now - LEASE_MS), lt(footageIndex.attempts, MAX_ATTEMPTS)),
    and(eq(footageIndex.status, 'error'), lt(footageIndex.attempts, MAX_ATTEMPTS), lt(footageIndex.updatedAt, now - RETRY_AFTER_MS)),
    and(eq(footageIndex.status, 'away'), lt(footageIndex.updatedAt, now - AWAY_RECHECK_MS)),
  )!

/** The newest clip wanting a look, taken by this process; null when there is none. */
export async function claimClip(now = Date.now()): Promise<AssetRow | null> {
  const db = ctx().db
  const found = await db
    .select({ a: assets })
    .from(assets)
    .leftJoin(footageIndex, eq(footageIndex.assetId, assets.id))
    .where(and(lookable(), wanting(now)))
    .orderBy(desc(assets.createdAt))
    .limit(5)
  for (const { a } of found) {
    const mine = { workspaceId: a.workspaceId, model: LOOK_MODEL, sourceKey: a.sourceKey, status: 'working' as const, lockedBy: ctx().instanceId, lockedAt: now, updatedAt: now, error: null }
    // two servers may find the same clip: the one whose write goes through has it
    const took = await db
      .insert(footageIndex)
      .values({ assetId: a.id, ...mine, attempts: 1 })
      .onConflictDoUpdate({
        target: footageIndex.assetId,
        set: { ...mine, attempts: sql`CASE WHEN ${footageIndex.model} = ${LOOK_MODEL} AND ${footageIndex.sourceKey} = ${a.sourceKey} THEN ${footageIndex.attempts} + 1 ELSE 1 END` },
        setWhere: sql`${footageIndex.model} <> ${LOOK_MODEL} OR ${footageIndex.sourceKey} <> ${a.sourceKey} OR (${footageIndex.status} = 'working' AND ${footageIndex.lockedAt} < ${now - LEASE_MS}) OR (${footageIndex.status} = 'error' AND ${footageIndex.updatedAt} < ${now - RETRY_AFTER_MS}) OR (${footageIndex.status} = 'away' AND ${footageIndex.updatedAt} < ${now - AWAY_RECHECK_MS})`,
      })
      .returning({ id: footageIndex.assetId })
      .catch(() => []) // deleted between the two
    if (took.length) return a
  }
  return null
}

/** Still this process's, for this file: a clip replaced or taken over meanwhile isn't written over. */
const held = (a: AssetRow) => and(eq(footageIndex.assetId, a.id), eq(footageIndex.lockedBy, ctx().instanceId), eq(footageIndex.status, 'working'), eq(footageIndex.sourceKey, a.sourceKey))

/** The same file already looked at (uploaded twice, or a clip copied to another space): its numbers are the same. */
async function twinOf(a: AssetRow) {
  if (!a.sha256) return undefined
  const [t] = await ctx()
    .db.select({ spans: footageIndex.spans, vectors: footageIndex.vectors })
    .from(footageIndex)
    .innerJoin(assets, eq(assets.id, footageIndex.assetId))
    .where(and(eq(assets.sha256, a.sha256), ne(assets.id, a.id), eq(footageIndex.model, LOOK_MODEL), eq(footageIndex.status, 'done'), sql`${footageIndex.sourceKey} = ${assets.sourceKey}`))
    .limit(1)
  return t
}

/** Look through one claimed clip and keep what was seen. */
export async function lookAtClip(a: AssetRow, o: { signal: AbortSignal; pause?: () => Promise<void> }): Promise<'done' | 'error' | 'stopped' | 'away'> {
  const db = ctx().db
  const began = Date.now()
  const work = tmpDir('look')
  try {
    const twin = await twinOf(a)
    let spans = twin?.spans
    let vectors = twin?.vectors
    let seen: Awaited<ReturnType<typeof lookThrough>> | undefined
    if (!twin) {
      const key = renderMediaKey(a, true)
      if (onlyElsewhere && (await onlyElsewhere(a, key))) {
        // not downloaded only to be looked at: asked about again later, never counted as a try
        await db.update(footageIndex).set({ status: 'away', attempts: sql`greatest(${footageIndex.attempts} - 1, 0)`, lockedBy: null, lockedAt: null, updatedAt: Date.now() }).where(held(a))
        return 'away'
      }
      const file = await localSource(a, work, key)
      seen = await lookThrough({
        file,
        work,
        duration: a.kind === 'image' ? 0 : (a.meta?.duration ?? 0),
        image: a.kind === 'image',
        keyframes: a.kind === 'video' && key === a.proxyKey,
        signal: o.signal,
        pause: async () => {
          await o.pause?.()
          await db.update(footageIndex).set({ lockedAt: Date.now() }).where(held(a))
        },
      })
      spans = seen.spans.flatMap((s) => [s.from, s.to])
      vectors = packVectors(seen.vectors)
    }
    const took = Date.now() - began
    await db.update(footageIndex).set({ status: 'done', spans, vectors, lockedBy: null, lockedAt: null, ms: took, updatedAt: Date.now() }).where(held(a))
    log.info('footage: looked at a clip', { assetId: a.id, seconds: Math.round(a.meta?.duration ?? 0), ms: took, ...(seen ? { sampled: seen.sampled, looked: seen.looked, kept: seen.spans.length } : { twin: true }) })
    return 'done'
  } catch (err) {
    if (o.signal.aborted || err instanceof CancelledError) {
      // stopped (a deploy): taken up again after it, and not counted as a try
      await db.update(footageIndex).set({ status: 'error', attempts: sql`greatest(${footageIndex.attempts} - 1, 0)`, lockedBy: null, lockedAt: null, updatedAt: 0 }).where(held(a)).catch(() => undefined)
      return 'stopped'
    }
    log.warn('footage: a clip could not be looked at', { assetId: a.id, err })
    await db
      .update(footageIndex)
      .set({ status: 'error', error: String(err instanceof Error ? err.message : err).slice(0, 500), lockedBy: null, lockedAt: null, updatedAt: Date.now() })
      .where(held(a))
      .catch(() => undefined)
    return 'error'
  } finally {
    fs.rm(work, { recursive: true, force: true }, () => undefined)
  }
}

// ---------------- behind everything else ----------------

let stopLoop: (() => Promise<void>) | undefined
/** How long looking waits for a busy server before going on regardless, so a server never idle still gets there. */
const WAIT_FOR_QUIET_MS = 2 * 60_000

const sleep = (ms: number, signal: AbortSignal) =>
  new Promise<void>((done) => {
    const t = setTimeout(done, ms)
    signal.addEventListener('abort', () => (clearTimeout(t), done()), { once: true })
  })

/** Start looking through clips: one at a time, the newest first, while this process's worker has nothing else running. */
export function startLooking(o: { everyMs?: number; quietMs?: number } = {}) {
  if (stopLoop) return
  const ac = new AbortController()
  const { signal } = ac
  const quiet = async () => {
    const until = Date.now() + (o.quietMs ?? WAIT_FOR_QUIET_MS)
    while (!signal.aborted && workerState()?.running.length && Date.now() < until) await sleep(1000, signal)
  }
  const loop = (async () => {
    await sleep(o.everyMs ?? 15_000, signal)
    while (!signal.aborted) {
      let found = false
      try {
        if (canLook()) {
          await quiet()
          const a = signal.aborted ? null : await claimClip()
          if (a) {
            found = true
            await lookAtClip(a, { signal, pause: quiet })
          }
        }
      } catch (err) {
        log.warn('footage: looking for clips failed', { err })
      }
      if (!found) await sleep(o.everyMs ?? 15_000, signal)
    }
  })()
  stopLoop = async () => {
    ac.abort()
    stopLoop = undefined
    await loop
    stopLooker()
  }
}

export const stopLooking = async () => stopLoop?.()

// ---------------- searching ----------------

/** What is kept of each clip in memory between searches, newest used last; at most this many bytes. */
const CACHE_BYTES = 64 * 1024 * 1024
const cache = new Map<string, { at: number; spans: number[]; packed: Packed }>()
let cached = 0

function keep(id: string, v: { at: number; spans: number[]; packed: Packed }) {
  const had = cache.get(id)
  if (had) cached -= had.packed.bytes.length
  cache.delete(id)
  cache.set(id, v)
  cached += v.packed.bytes.length
  for (const [k, x] of cache) {
    if (cached <= CACHE_BYTES || k === id) break
    cache.delete(k)
    cached -= x.packed.bytes.length
  }
}

const asked = new Map<string, Float32Array>()
/** A search's own numbers (the last few hundred are remembered: each letter typed is a search). */
async function queryVector(q: string, signal?: AbortSignal): Promise<Float32Array> {
  const key = q.toLowerCase()
  const had = asked.get(key)
  if (had) {
    asked.delete(key)
    asked.set(key, had)
    return had
  }
  const v = await looker().text(q, signal)
  asked.set(key, v)
  if (asked.size > 300) asked.delete(asked.keys().next().value!)
  return v
}

export interface SeenIn {
  asset: AssetRow
  runs: ScoredRun[]
}

/** The clips of a space whose pictures match, each with its matching moments, the best clip first. */
export async function seenInFootage(o: { workspaceId: string; q: string; origins?: string[]; cut?: number; signal?: AbortSignal }): Promise<SeenIn[]> {
  const q = footageQuery(o.q)
  if (!q || !canLook()) return []
  const vector = await queryVector(q, o.signal)
  const db = ctx().db
  const here = and(eq(assets.workspaceId, o.workspaceId), eq(footageIndex.status, 'done'), eq(footageIndex.model, LOOK_MODEL), sql`${footageIndex.sourceKey} = ${assets.sourceKey}`, isNull(assets.trashedAt), eq(assets.status, 'ready'), ...(o.origins ? [inArray(assets.origin, o.origins)] : []))
  const list = await db.select({ id: footageIndex.assetId, at: footageIndex.updatedAt }).from(footageIndex).innerJoin(assets, eq(assets.id, footageIndex.assetId)).where(here)
  const missing = list.filter((x) => cache.get(x.id)?.at !== x.at).map((x) => x.id)
  const cut = o.cut ?? LOOK_CUT
  const hits: Array<{ id: string; runs: ScoredRun[] }> = []
  const score = (id: string, v: { spans: number[]; packed: Packed }) => {
    const runs = matchingRuns(
      scoresOf(vector, v.packed).map((s, k) => ({ from: v.spans[2 * k] ?? 0, to: v.spans[2 * k + 1] ?? 0, score: s })),
      cut,
    )
    if (runs.length) hits.push({ id, runs })
  }
  const toRead = new Set(missing)
  for (const x of list) if (!toRead.has(x.id)) score(x.id, cache.get(x.id)!)
  for (let i = 0; i < missing.length; i += 50) {
    const rows = await db.select({ id: footageIndex.assetId, at: footageIndex.updatedAt, spans: footageIndex.spans, vectors: footageIndex.vectors }).from(footageIndex).where(inArray(footageIndex.assetId, missing.slice(i, i + 50)))
    for (const r of rows) {
      const v = { at: r.at, spans: r.spans, packed: unpackVectors(r.vectors) }
      keep(r.id, v)
      score(r.id, v)
    }
  }
  hits.sort((a, b) => b.runs[0].score - a.runs[0].score)
  const least = (hits[0]?.runs[0].score ?? 0) * LOOK_SHARE
  const best = hits.slice(0, 60).flatMap((h) => {
    const runs = h.runs.filter((r) => r.score >= least)
    return runs.length ? [{ id: h.id, runs }] : []
  })
  if (!best.length) return []
  const rows = new Map((await db.select().from(assets).where(inArray(assets.id, best.map((h) => h.id)))).map((a) => [a.id, a]))
  return best.flatMap((h) => (rows.has(h.id) ? [{ asset: rows.get(h.id)!, runs: h.runs }] : []))
}

const like = (w: string) => `%${w.replace(/[\\%_]/g, (m) => `\\${m}`)}%`
const allWords = (expr: SQL, words: string[]): SQL => and(...words.map((w) => sql`${expr} ILIKE ${like(w)}`))!

/** Moments of one clip shown for one search. */
const PER_CLIP = 3

/** How much of a space's footage can be searched. */
export async function footageStatus(workspaceId: string): Promise<FootageStatus> {
  const db = ctx().db
  const sees = canLook()
  const [n] = await db
    .select({
      looked: sql<number>`count(*) FILTER (WHERE ${footageIndex.status} = 'done' AND ${footageIndex.model} = ${LOOK_MODEL} AND ${footageIndex.sourceKey} = ${assets.sourceKey})`,
      gaveUp: sql<number>`count(*) FILTER (WHERE ${footageIndex.status} = 'error' AND ${footageIndex.attempts} >= ${MAX_ATTEMPTS} AND ${footageIndex.model} = ${LOOK_MODEL} AND ${footageIndex.sourceKey} = ${assets.sourceKey})`,
      // a linked desktop's clips whose files are only in the cloud: not waiting here (step 30a)
      away: sql<number>`count(*) FILTER (WHERE ${footageIndex.status} = 'away')`,
      all: sql<number>`count(*)`,
    })
    .from(assets)
    .leftJoin(footageIndex, eq(footageIndex.assetId, assets.id))
    .where(and(eq(assets.workspaceId, workspaceId), lookable()))
  // sound nobody has written down: uploads only (a stock or AI clip has nothing said in it worth finding)
  const quiet = and(eq(assets.workspaceId, workspaceId), eq(assets.status, 'ready'), isNull(assets.trashedAt), eq(assets.origin, 'upload'), inArray(assets.kind, ['video', 'audio']), sql`(${assets.meta} -> 'transcript') IS NULL`, sql`coalesce((${assets.meta} ->> 'hasAudio')::boolean, ${assets.kind} = 'audio')`)
  const unheard = await db.select({ id: assets.id }).from(assets).where(quiet).orderBy(desc(assets.createdAt)).limit(200)
  const looked = Number(n.looked)
  return { sees, looked, waiting: sees ? Math.max(0, Number(n.all) - looked - Number(n.gaveUp) - Number(n.away)) : 0, unheard: unheard.length, unheardIds: unheard.slice(0, 20).map((x) => x.id) }
}

/** Search a space's footage: what its pictures show, what is said in it, and its clips' names. */
export async function searchFootage(o: { workspaceId: string; q: string; limit?: number; signal?: AbortSignal }): Promise<FootageSearch> {
  const limit = o.limit ?? 24
  const status = await footageStatus(o.workspaceId)
  const words = searchWords(o.q).filter((w) => w.length <= 100)
  if (!words.length) return { q: o.q, moments: [], ...status }
  const db = ctx().db
  let sees = status.sees
  const seen: FootageMoment[] = []
  try {
    const found = await seenInFootage({ workspaceId: o.workspaceId, q: o.q, signal: o.signal })
    const flat = found.flatMap((f) => f.runs.slice(0, PER_CLIP).map((r) => ({ r, asset: f.asset }))).sort((a, b) => b.r.score - a.r.score)
    const records = new Map(found.map((f) => [f.asset.id, assetRecord(f.asset, { light: true })]))
    for (const { r, asset } of flat.slice(0, limit)) seen.push({ asset: records.get(asset.id)!, at: r.best.from, end: Math.min(asset.meta?.duration ?? r.to, r.to + (asset.kind === 'image' ? 0 : lookStep(asset.meta?.duration ?? 0))), why: 'seen' })
  } catch (err) {
    if (o.signal?.aborted) throw err
    // the words are still searched: an answer without pictures beats none
    log.warn('footage: the pictures could not be searched', { err })
    sees = false
  }
  // what is said: each line with every word in it, the newest clips first
  const segments = sql`jsonb_array_elements(CASE WHEN jsonb_typeof(${assets.meta} -> 'transcript' -> 'segments') = 'array' THEN ${assets.meta} -> 'transcript' -> 'segments' ELSE '[]'::jsonb END)`
  const lines = sql<Array<{ t: string; at: number; end: number }> | null>`(SELECT jsonb_agg(x.j) FROM (SELECT jsonb_build_object('t', s ->> 'text', 'at', s -> 'start', 'end', s -> 'end') AS j FROM ${segments} s WHERE ${allWords(sql`(s ->> 'text')`, words)} LIMIT ${sql.raw(String(PER_CLIP))}) x)`
  const here = and(eq(assets.workspaceId, o.workspaceId), isNull(assets.trashedAt), eq(assets.status, 'ready'), inArray(assets.kind, ['video', 'audio', 'image']), ne(assets.origin, 'render'))
  const heard = await db
    .select({ a: assets, lines })
    .from(assets)
    .where(and(here, sql`${lines} IS NOT NULL`))
    .orderBy(desc(assets.createdAt))
    .limit(limit)
  const said: FootageMoment[] = heard.flatMap(({ a, lines }) => {
    const asset = assetRecord(a, { light: true })
    return (lines ?? []).map((l) => ({ asset, at: Number(l.at) || 0, end: Number(l.end) || 0, why: 'said' as const, snippet: searchSnippet(l.t, words) }))
  })
  const named = await db.select().from(assets).where(and(here, allWords(sql`${assets.name}`, words))).orderBy(desc(assets.createdAt)).limit(Math.min(limit, 12))
  return {
    q: o.q,
    ...status,
    sees,
    moments: [...seen, ...said.slice(0, limit), ...named.map((a): FootageMoment => ({ asset: assetRecord(a, { light: true }), at: 0, end: a.meta?.duration ?? 0, why: 'named' }))],
  }
}

/** The space's own clips a cutaway could be found in (0 where this server can't look). */
export async function usableForCutaways(workspaceId: string): Promise<number> {
  if (!canLook()) return 0
  const [n] = await ctx()
    .db.select({ n: sql<number>`count(*)` })
    .from(footageIndex)
    .innerJoin(assets, eq(assets.id, footageIndex.assetId))
    .where(and(eq(assets.workspaceId, workspaceId), lookable(), eq(assets.origin, 'upload'), eq(footageIndex.status, 'done'), eq(footageIndex.model, LOOK_MODEL)))
  return Number(n.n)
}

/**
 * What a project shows (core footageInUse), with the clips its own are copies of: the recording a polished or stabilised
 * copy was made from is the same recording, and so is the same file uploaded twice.
 */
export async function footageToUse<T extends { skip: string[] }>(workspaceId: string, inUse: T): Promise<T> {
  if (!inUse.skip.length) return inUse
  const db = ctx().db
  const skip = new Set(inUse.skip)
  // a copy of a copy leads back to the first in a few steps
  for (let next = inUse.skip; next.length; ) {
    const rows = await db.select({ from: sql<string | null>`${assets.meta} -> 'derivedFrom' ->> 'assetId'` }).from(assets).where(and(eq(assets.workspaceId, workspaceId), inArray(assets.id, next)))
    next = rows.flatMap((r) => (r.from && !skip.has(r.from) ? [r.from] : []))
    next.forEach((id) => skip.add(id))
  }
  const same = await db
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.workspaceId, workspaceId), inArray(assets.sha256, db.select({ s: assets.sha256 }).from(assets).where(and(inArray(assets.id, [...skip]), sql`${assets.sha256} IS NOT NULL`)))))
  same.forEach((r) => skip.add(r.id))
  return { ...inUse, skip: [...skip] }
}

/** A clip of the person's own that shows what a cutaway is about, and where in it. */
export interface OwnFootage {
  asset: AssetRow
  at: number
  end: number
  score: number
}

/**
 * Moments of the space's own uploads that show what a cutaway is about, long enough to fill it, best first. `skip`:
 * clips not to use at all (the recording being edited); `used`: moments already used, not shown twice.
 */
export async function ownFootageFor(o: { workspaceId: string; q: string; seconds: number; skip: string[]; used: Array<{ assetId: string; from: number; to: number }>; signal?: AbortSignal }): Promise<OwnFootage[]> {
  const found = await seenInFootage({ workspaceId: o.workspaceId, q: o.q, origins: ['upload'], signal: o.signal })
  const out: OwnFootage[] = []
  for (const { asset, runs } of found) {
    if (o.skip.includes(asset.id)) continue
    if (asset.kind === 'image') {
      if (!o.used.some((u) => u.assetId === asset.id)) out.push({ asset, at: 0, end: 0, score: runs[0].score })
      continue
    }
    const length = asset.meta?.duration ?? 0
    const taken = o.used.filter((u) => u.assetId === asset.id)
    for (const r of runs)
      // a long moment holds several shots of the same thing, and each can be a cutaway of its own
      for (const shot of r.shots) {
        const w = windowIn({ ...r, best: shot }, o.seconds, length, lookStep(length) / 2)
        if (!w || taken.some((u) => u.from < w.end - 0.1 && u.to > w.at + 0.1)) continue
        taken.push({ assetId: asset.id, from: w.at, to: w.end })
        out.push({ asset, at: w.at, end: w.end, score: shot.score })
      }
  }
  return out.sort((a, b) => b.score - a.score)
}
