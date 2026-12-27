// Abuse brakes and quotas (cloud only): request rates per user, client IP or workspace; how much slow work one
// workspace can queue; monthly AI tokens and job minutes; storage. Counted in Postgres (rate_windows, usage_daily),
// so several API replicas share one count. Every limit is an env value where 0 turns it off.
import { and, eq, inArray, sql } from 'drizzle-orm'
import type { JobKind } from '@producer/core'
import { ctx } from './context'
import { jobs, rateWindows } from './db/schema'
import { HttpError } from './http'
import { monthStart, storageOf, sumUsage } from './services/metering'
import { isHouseSpace } from './services/house'

function inWords(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000))
  if (s < 90) return `${s} seconds`
  const m = Math.ceil(s / 60)
  if (m < 90) return `${m} minutes`
  return `${Math.ceil(m / 60)} hours`
}

interface Rule {
  key: string
  /** 0 = no limit */
  limit: number
  windowMs: number
  /** First sentence of the 429 message. */
  message: string
}

class Full extends Error {
  constructor(
    readonly rule: Rule,
    readonly resetAt: number,
  ) {
    super(rule.message)
  }
}

/**
 * Count one request against every rule, or throw 429 (counting nothing) when any of them is already full. Each rule
 * is one atomic upsert that only counts while the window has room, inside one transaction: two replicas (or two
 * requests at once) can never both take the last place.
 */
export async function hit(rules: Rule[]) {
  if (ctx().config.mode !== 'cloud') return
  const live = rules.filter((r) => r.limit > 0)
  if (!live.length) return
  const now = Date.now()
  try {
    await ctx().db.transaction(async (tx) => {
      for (const r of live) {
        const fresh = sql`${rateWindows.resetAt} <= ${now}`
        const rows = await tx
          .insert(rateWindows)
          .values({ key: r.key, n: 1, resetAt: now + r.windowMs })
          .onConflictDoUpdate({
            target: rateWindows.key,
            set: { n: sql`CASE WHEN ${fresh} THEN 1 ELSE ${rateWindows.n} + 1 END`, resetAt: sql`CASE WHEN ${fresh} THEN ${now + r.windowMs} ELSE ${rateWindows.resetAt} END` },
            setWhere: sql`${fresh} OR ${rateWindows.n} < ${r.limit}`,
          })
          .returning({ n: rateWindows.n })
        if (!rows.length) {
          const [w] = await tx.select({ resetAt: rateWindows.resetAt }).from(rateWindows).where(eq(rateWindows.key, r.key)).limit(1)
          throw new Full(r, Number(w?.resetAt ?? now + r.windowMs))
        }
      }
    })
  } catch (err) {
    if (err instanceof Full) throw new HttpError(429, 'quota', `${err.rule.message} Try again in ${inWords(err.resetAt - now)}.`)
    throw err
  }
}

/** Throw the 429 when any rule is already full, counting nothing (a sign-in is checked before its password is). */
export async function assertRoom(rules: Rule[]) {
  if (ctx().config.mode !== 'cloud') return
  const live = rules.filter((r) => r.limit > 0)
  if (!live.length) return
  const now = Date.now()
  const rows = await ctx()
    .db.select()
    .from(rateWindows)
    .where(inArray(rateWindows.key, live.map((r) => r.key)))
  for (const r of live) {
    const w = rows.find((x) => x.key === r.key)
    if (w && w.resetAt > now && w.n >= r.limit) throw new HttpError(429, 'quota', `${r.message} Try again in ${inWords(w.resetAt - now)}.`)
  }
}

/** Forget a window's count (a correct password clears that person's own failures). */
export async function clearWindow(key: string) {
  if (ctx().config.mode !== 'cloud') return
  await ctx().db.delete(rateWindows).where(eq(rateWindows.key, key))
}

export type { Rule as LimitRule }

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

const nf = (n: number) => n.toLocaleString('en-US')
/** Time until the next calendar month (UTC), when the monthly quotas start again. */
function untilNextMonth(now = Date.now()) {
  const d = new Date(now)
  return Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1) - now
}

/** AI tokens this month for the space and (when known) the person, against their monthly quotas. */
export async function assertAiTokens(workspaceId: string | undefined, userId: string | undefined) {
  const l = ctx().config.limits
  if (ctx().config.mode !== 'cloud') return
  const from = monthStart()
  const metrics = ['ai.input_tokens', 'ai.output_tokens'] as const
  // Producer's own spaces have their own monthly limits in dollars (rehearsal/, demos/)
  if (workspaceId && l.aiTokensPerMonthPerWorkspace && !isHouseSpace(workspaceId)) {
    const used = await sumUsage({ workspaceId, metrics: [...metrics], fromDay: from })
    if (used >= l.aiTokensPerMonthPerWorkspace)
      throw new HttpError(429, 'quota', `This space has used this month’s ${nf(l.aiTokensPerMonthPerWorkspace)} AI tokens. It starts again in ${inWords(untilNextMonth())}, or use your own key in Settings → AI.`)
  }
  if (userId && l.aiTokensPerMonthPerUser) {
    const used = await sumUsage({ userId, metrics: [...metrics], fromDay: from })
    if (used >= l.aiTokensPerMonthPerUser) throw new HttpError(429, 'quota', `You’ve used this month’s ${nf(l.aiTokensPerMonthPerUser)} AI tokens. It starts again in ${inWords(untilNextMonth())}.`)
  }
}

/** AI writing on the server's or the workspace's key: the writer, the assistant, Producer AI's script. */
export async function limitAi(userId: string, workspaceId?: string) {
  const l = ctx().config.limits
  await assertAiTokens(workspaceId, userId)
  await hit([
    { key: `ai:day:${userId}`, limit: l.aiPerDay, windowMs: DAY, message: `You've used today's ${l.aiPerDay} AI requests.` },
    { key: `ai:min:${userId}`, limit: l.aiPerMinute, windowMs: MINUTE, message: 'Too many AI requests in a row.' },
    ...(workspaceId ? [{ key: `ai:ws-day:${workspaceId}`, limit: l.aiPerDayPerWorkspace, windowMs: DAY, message: `This space has used today's ${l.aiPerDayPerWorkspace} AI requests.` }] : []),
  ])
}

export async function limitSignup(ip: string) {
  const l = ctx().config.limits
  await hit([
    { key: `signup:ip:${ip}`, limit: l.signupsPerHourPerIp, windowMs: HOUR, message: 'Too many accounts were created from this network.' },
    { key: 'signup:all', limit: l.signupsPerHour, windowMs: HOUR, message: 'Sign-ups are paused for a moment.' },
  ])
}

/** Crash reports (step 20b): a page that breaks over and over, or somebody making them up, can't fill the table. */
export async function limitCrashes(who: string) {
  await hit([
    { key: `crash:${who}`, limit: 20, windowMs: HOUR, message: 'Enough reports for now.' },
    { key: 'crash:all', limit: 600, windowMs: HOUR, message: 'Enough reports for now.' },
  ])
}

/** Problem reports (step 42): each one is an email to a person. */
export async function limitProblems(userId: string) {
  await hit([
    { key: `problem:${userId}`, limit: 10, windowMs: HOUR, message: 'That’s a lot of reports in an hour.' },
    { key: 'problem:all', limit: 60, windowMs: HOUR, message: 'A lot of reports are coming in.' },
  ])
}

/** Trying a new AI key on each kind of work (step 43): real requests, on the member's own account. */
export async function limitKeyChecks(userId: string) {
  await hit([{ key: `key-check:${userId}`, limit: 60, windowMs: HOUR, message: 'That’s a lot of key checks in an hour.' }])
}

export async function limitDevices(userId: string) {
  const l = ctx().config.limits
  await hit([{ key: `devices:${userId}`, limit: l.devicesPerHour, windowMs: HOUR, message: 'Too many apps were linked to this account.' }])
}

/** Slow work a person starts by hand. Upload processing isn't counted: a folder of clips must always go through. */
export const QUEUED_KINDS: JobKind[] = ['export.render', 'ai.tts', 'ai.transcribe', 'ai.produce.script', 'ai.produce.rough', 'ai.produce.assemble', 'voice.relay', 'media.import', 'brand.site']

/**
 * Refuse a new export / voiceover / transcription / Producer AI run when the workspace already has its share waiting,
 * or has used this month's job minutes.
 */
export async function assertQueueRoom(workspaceId: string) {
  if (ctx().config.mode !== 'cloud') return
  const { queuedJobsPerWorkspace: limit, jobMinutesPerMonthPerWorkspace: minutes } = ctx().config.limits
  if (minutes && !isHouseSpace(workspaceId)) {
    const used = (await sumUsage({ workspaceId, metrics: ['job.ms'], fromDay: monthStart() })) / MINUTE
    if (used >= minutes) throw new HttpError(429, 'quota', `This space has used this month’s ${nf(minutes)} minutes of processing. It starts again in ${inWords(untilNextMonth())}.`)
  }
  if (!limit) return
  const [row] = await ctx()
    .db.select({ n: sql<number>`count(*)::int` })
    .from(jobs)
    .where(and(eq(jobs.workspaceId, workspaceId), inArray(jobs.status, ['queued', 'running']), inArray(jobs.kind, QUEUED_KINDS)))
  if (Number(row?.n ?? 0) >= limit)
    throw new HttpError(429, 'quota', `This space already has ${limit} exports, voiceovers or AI runs waiting. Let one finish, or cancel one from the jobs list.`)
}

const gb = (b: number) => `${(b / 1024 ** 3).toFixed(b < 10 * 1024 ** 3 ? 1 : 0)} GB`

/** Refuse an upload that would take the space past its storage limit. */
export async function assertStorageRoom(workspaceId: string, addBytes: number) {
  const limit = ctx().config.limits.storageBytesPerWorkspace
  if (ctx().config.mode !== 'cloud' || !limit || isHouseSpace(workspaceId)) return
  const used = (await storageOf([workspaceId])).get(workspaceId)?.bytes ?? 0
  if (used + Math.max(0, addBytes) > limit)
    throw new HttpError(413, 'quota', `This space is using ${gb(used)} of its ${gb(limit)} storage, so this file doesn’t fit. Delete clips or exports you no longer need.`)
}

/** Tests: start from empty counters. */
export async function resetLimits() {
  await ctx().db.delete(rateWindows)
}
