// Crash reports (roadmap step 20b): the same fault is one row, with how often and how many people. A place in the built
// code is turned into a place in our source with the map of that build, which stays on the server (app.ts never serves
// it). A report from an older version, whose map went with the deploy, keeps the built place.
import crypto from 'node:crypto'
import fs from 'node:fs'
import { SourceMap } from 'node:module'
import path from 'node:path'
import { count, desc, eq, inArray, lt } from 'drizzle-orm'
import { CRASH_LIMITS, type CrashFrame, type CrashGroup, type CrashReport, type CrashWhere, cleanReport } from '@producer/core'
import { derivedKey } from '../ai/secrets'
import { ctx } from '../context'
import { crashGroups, crashPeople } from '../db/schema'
import { log } from '../log'

const DAY = 24 * 3600_000
type Row = typeof crashGroups.$inferSelect

export interface Place {
  /** "apps/web/src/editor/Canvas.tsx:428" */
  at: string
  /** What names the fault whatever the line number: the file and the words on that line. */
  key: string
  ours: boolean
}

/** Places already looked up (a map is megabytes to read; a fault is usually reported many times). */
const known = new Map<string, Place | null>()
let mapsOf: string | undefined

/** The main file of the version this server serves, from its index.html ("index-JHjC2UZ1.js"). */
export function liveBuild(dist = ctx().config.webDist): string | undefined {
  try {
    return fs.readFileSync(path.join(dist, 'index.html'), 'utf8').match(/<script[^>]+src="\/assets\/([\w-]+\.js)"/)?.[1]
  } catch {
    return undefined
  }
}

/** Where built places are in the source, for those whose map is still here. Each map is read once for all of them. */
export function placesOf(frames: CrashFrame[], dist = ctx().config.webDist): Array<Place | undefined> {
  if (mapsOf !== dist) {
    known.clear()
    mapsOf = dist
  }
  const id = (f: CrashFrame) => `${f.file}:${f.line}:${f.col}`
  const open = new Map<string, SourceMap | null>()
  for (const f of frames) {
    if (known.has(id(f))) continue
    // the file's name comes from outside: one plain name inside assets, or nothing
    if (!/^[\w-]+(?:\.[\w-]+)*\.js$/.test(f.file)) continue
    if (!open.has(f.file)) {
      let map: SourceMap | null = null
      try {
        map = new SourceMap(JSON.parse(fs.readFileSync(path.join(dist, 'assets', `${f.file}.map`), 'utf8')))
      } catch {
        /* an older version's file */
      }
      open.set(f.file, map)
    }
    if (known.size > 2000) known.clear()
    known.set(id(f), place(open.get(f.file) ?? undefined, f))
  }
  return frames.map((f) => known.get(id(f)) ?? undefined)
}

function place(map: SourceMap | undefined, f: CrashFrame): Place | null {
  if (!map) return null
  // a stack counts lines and columns from 1, a map from 0
  const e = map.findEntry(f.line - 1, f.col - 1) as { originalSource?: string; originalLine?: number }
  if (!e.originalSource || e.originalLine === undefined) return null
  const file = path.posix.normalize(path.posix.join('apps/web/dist/assets', e.originalSource)).replace(/^(?:\.\.\/)+/, '')
  const i = map.payload.sources.indexOf(e.originalSource)
  const words = map.payload.sourcesContent?.[i]?.split('\n')[e.originalLine]?.trim()
  return { at: `${file}:${e.originalLine + 1}`, key: `${file}|${words ?? e.originalLine}`, ours: !file.includes('node_modules/') }
}

/** One id per fault: what went wrong and the line of our code it went wrong on, however the line moves between versions. */
function identify(r: CrashReport, places: Array<Place | undefined>): { id: string; place?: string } {
  const at = places.find((p) => p?.ours) ?? places.find(Boolean)
  const built = r.frames[0] ? `${r.frames[0].file}:${r.frames[0].line}:${r.frames[0].col}` : ''
  const key = [r.name, r.message, at ? at.key : built || `${r.where} ${r.page}`].join('\n')
  return { id: `crash_${crypto.createHash('sha256').update(key).digest('hex').slice(0, 20)}`, ...(at ? { place: at.at } : {}) }
}

const person = (crashId: string, userId: string) => crypto.createHmac('sha256', derivedKey('crash-people')).update(`${crashId}\n${userId}`).digest('hex').slice(0, 24)
const withOne = (list: string[], one: string, max: number) => (list.includes(one) || list.length >= max ? list : [...list, one])

export async function recordCrash(raw: CrashReport, userId?: string, now = Date.now()): Promise<string> {
  const r = cleanReport(raw)
  const places = placesOf(r.frames)
  const { id, place: at } = identify(r, places)
  const trail = r.frames.map((f, i) => places[i]?.at ?? `${f.file}:${f.line}:${f.col}`)
  const live = liveBuild()
  const isLive = r.build === live
  await ctx().db.transaction(async (tx) => {
    const fresh = { id, kind: r.where, name: r.name, message: r.message, place: at ?? null, trail, pages: [r.page], browsers: [r.browser], build: r.build, times: 0, firstAt: now, lastAt: now, fixedAt: null }
    await tx.insert(crashGroups).values(fresh).onConflictDoNothing()
    // the row is held from here, so two reports at once are both counted
    const [g] = await tx.select().from(crashGroups).where(eq(crashGroups.id, id)).for('update')
    await tx
      .update(crashGroups)
      .set({
        times: g.times + 1,
        lastAt: now,
        pages: withOne(g.pages, r.page, CRASH_LIMITS.pages),
        browsers: withOne(g.browsers, r.browser, CRASH_LIMITS.browsers),
        // the live version's own account of it replaces an older one, and means it isn't fixed
        ...(isLive ? { build: r.build, place: at ?? g.place, trail, fixedAt: null } : {}),
      })
      .where(eq(crashGroups.id, id))
    if (userId) await tx.insert(crashPeople).values({ crashId: id, person: person(id, userId) }).onConflictDoNothing()
  })
  log.warn('a page broke in a browser', { crash: id, name: r.name, message: r.message, place: at, page: r.page, browser: r.browser, live: isLive })
  return id
}

function dto(g: Row, people: number, live: string | undefined): CrashGroup {
  return {
    id: g.id,
    name: g.name,
    message: g.message,
    ...(g.place ? { place: g.place } : {}),
    where: g.kind as CrashWhere,
    times: g.times,
    people,
    pages: g.pages,
    browsers: g.browsers,
    firstAt: g.firstAt,
    lastAt: g.lastAt,
    current: g.build === live,
    ...(g.fixedAt ? { fixedAt: g.fixedAt } : {}),
    trail: g.trail,
  }
}

async function peopleOf(ids: string[]): Promise<Map<string, number>> {
  if (!ids.length) return new Map()
  const rows = await ctx().db.select({ id: crashPeople.crashId, n: count() }).from(crashPeople).where(inArray(crashPeople.crashId, ids)).groupBy(crashPeople.crashId)
  return new Map(rows.map((r) => [r.id, Number(r.n)]))
}

/** What to look at first: not fixed before fixed, then the latest. */
export async function listCrashes(): Promise<CrashGroup[]> {
  const rows = await ctx().db.select().from(crashGroups).orderBy(desc(crashGroups.lastAt)).limit(200)
  const people = await peopleOf(rows.map((r) => r.id))
  const live = liveBuild()
  return rows.map((r) => dto(r, people.get(r.id) ?? 0, live)).sort((a, b) => Number(!!a.fixedAt) - Number(!!b.fixedAt) || b.lastAt - a.lastAt)
}

export async function markCrash(id: string, fixed: boolean): Promise<CrashGroup | undefined> {
  const [g] = await ctx().db.update(crashGroups).set({ fixedAt: fixed ? Date.now() : null }).where(eq(crashGroups.id, id)).returning()
  return g ? dto(g, (await peopleOf([id])).get(id) ?? 0, liveBuild()) : undefined
}

/** Ninety days after the last time, and never more than a thousand kinds (anyone can send a report). */
export async function pruneCrashes(now = Date.now()): Promise<number> {
  const db = ctx().db
  const old = await db.delete(crashGroups).where(lt(crashGroups.lastAt, now - CRASH_LIMITS.keptDays * DAY)).returning({ id: crashGroups.id })
  const over = await db.select({ id: crashGroups.id }).from(crashGroups).orderBy(desc(crashGroups.lastAt)).offset(CRASH_LIMITS.groups).limit(5000)
  if (over.length) await db.delete(crashGroups).where(inArray(crashGroups.id, over.map((x) => x.id)))
  return old.length + over.length
}
