// Usage metering (P-1): AI requests and tokens per provider and model, job run time per kind, per space and person
// per UTC day, in Postgres (usage_daily) so every replica adds to the same totals. Storage is read live from the
// clips themselves. Whether a space may use the server's own AI key lives here too (workspace_usage_settings).
// Cloud only: the desktop is one person's own machine and plan.
import { AsyncLocalStorage } from 'node:async_hooks'
import { and, eq, gte, inArray, lt, lte, sql } from 'drizzle-orm'
import type { AiFeature, AiUse } from '@producer/core'
import { ctx } from '../context'
import { assets, rateWindows, usageDaily, workspaceUsageSettings } from '../db/schema'
import { log } from '../log'
import type { AiProvider, AiScope } from '../ai/provider'

export const DAY_MS = 24 * 3600_000

/** The UTC day of a time, as stored ("2026-10-28"). */
export const utcDay = (t = Date.now()) => new Date(t).toISOString().slice(0, 10)
/** The UTC month of a time ("2026-10"). */
export const utcMonth = (t = Date.now()) => new Date(t).toISOString().slice(0, 7)

const metering = () => ctx().config.mode === 'cloud'

// ---- who is doing the work ----

interface Actor {
  userId?: string
}
const actors = new AsyncLocalStorage<Actor>()

/** Run `fn` with `userId` as the person usage inside it is charged to (a request's signed-in user, a job's starter). */
export function withActor<T>(userId: string | undefined, fn: () => T): T {
  return actors.run({ userId }, fn)
}
export const currentUserId = () => actors.getStore()?.userId

// ---- tokens reported by the providers ----

const bags = new AsyncLocalStorage<{ input: number; output: number; costUsd: number }>()

/** Called by a provider after each model response with the tokens it used (no-op outside a metered call). */
export function noteTokens(input: number | null | undefined, output: number | null | undefined) {
  const b = bags.getStore()
  if (!b) return
  b.input += Math.max(0, Number(input) || 0)
  b.output += Math.max(0, Number(output) || 0)
}

/** Called by a provider that reports what a response cost, in US dollars (OpenRouter does, on every response). */
export function noteCost(usd: number | null | undefined) {
  const b = bags.getStore()
  if (!b) return
  b.costUsd += Math.max(0, Number(usd) || 0)
}

// ---- recording ----

export interface UsageRow {
  workspaceId: string
  userId?: string
  /**
   * `clip.*`: AI video clips, the seconds of video a provider generated and how many clips, under "provider|model".
   * `ai.cost_microusd`: what the provider said the requests cost, in millionths of a dollar (OpenRouter reports it).
   * `agent.calls`: tools an AI app called through /api/mcp, under the tool's name (roadmap step 25; counted only).
   * `export.downloads`: an export saved with its Download button (step 31: "ready to post", and Live site's trials).
   */
  metric: 'ai.requests' | 'ai.input_tokens' | 'ai.output_tokens' | 'ai.cost_microusd' | 'job.ms' | 'job.runs' | 'clip.seconds' | 'clip.count' | 'agent.calls' | 'export.downloads' | 'use.count' | 'use.input' | 'use.output'
  subject?: string
  amount: number
}

/** Add to today's totals (one row per space, person, metric and subject). Never throws: metering mustn't break work. */
export async function recordUsage(rows: UsageRow[], at = Date.now()): Promise<void> {
  const live = rows.filter((r) => r.amount > 0 && r.workspaceId)
  if (!live.length || !metering()) return
  const day = utcDay(at)
  try {
    for (const r of live)
      await ctx()
        .db.insert(usageDaily)
        .values({ workspaceId: r.workspaceId, userId: r.userId ?? '', day, metric: r.metric, subject: r.subject ?? '', amount: r.amount, updatedAt: at })
        .onConflictDoUpdate({
          target: [usageDaily.workspaceId, usageDaily.day, usageDaily.metric, usageDaily.subject, usageDaily.userId],
          set: { amount: sql`${usageDaily.amount} + ${r.amount}`, updatedAt: at },
        })
  } catch (err) {
    log.warn('recording usage failed', { err })
  }
}

/** A job ran for `ms` (whatever its outcome: the machine time was spent). */
export function recordJobRun(job: { workspaceId: string; userId: string; kind: string }, ms: number) {
  return recordUsage([
    { workspaceId: job.workspaceId, userId: job.userId, metric: 'job.ms', subject: job.kind, amount: Math.round(ms) },
    { workspaceId: job.workspaceId, userId: job.userId, metric: 'job.runs', subject: job.kind, amount: 1 },
  ])
}

/**
 * An AI video clip was generated on the space's own key (Gemini or fal.ai): one clip and its seconds, as measured from
 * the file the provider returned, for the space and the person. Providers bill clips by the second, so this is what an
 * owner checks against their bill; no price is kept here.
 */
export function recordClip(workspaceId: string, clip: { provider: string; model: string; seconds: number }) {
  const subject = `${clip.provider}|${clip.model}`
  const userId = currentUserId()
  const seconds = Number.isFinite(clip.seconds) && clip.seconds > 0 ? Math.round(clip.seconds * 100) / 100 : 0
  return recordUsage([
    { workspaceId, userId, metric: 'clip.seconds', subject, amount: seconds },
    { workspaceId, userId, metric: 'clip.count', subject, amount: 1 },
  ])
}

/**
 * What the space's AI was used for (step 43): the feature or the media, so the move to an own key can say what the
 * member needs and what it would cost. Subject: a core AiUse. Never a feature's words, only that it was used.
 */
export async function recordUse(workspaceId: string, use: AiUse): Promise<void> {
  if (metering()) await recordUsage([{ workspaceId, userId: currentUserId(), metric: 'use.count', subject: use, amount: 1 }])
}

// ---- totals ----

/** Sum of a metric for a space (or a person across spaces) from `fromDay` (inclusive). */
export async function sumUsage(opts: { workspaceId?: string; userId?: string; metrics: UsageRow['metric'][]; fromDay: string; toDay?: string }): Promise<number> {
  const conds = [inArray(usageDaily.metric, opts.metrics), gte(usageDaily.day, opts.fromDay)]
  if (opts.toDay) conds.push(lte(usageDaily.day, opts.toDay))
  if (opts.workspaceId) conds.push(eq(usageDaily.workspaceId, opts.workspaceId))
  if (opts.userId) conds.push(eq(usageDaily.userId, opts.userId))
  const [row] = await ctx()
    .db.select({ n: sql<number>`coalesce(sum(${usageDaily.amount}), 0)` })
    .from(usageDaily)
    .where(and(...conds))
  return Number(row?.n ?? 0)
}

export const monthStart = (t = Date.now()) => `${utcMonth(t)}-01`

/** Usage rows of a space in a day range, for the Usage page. */
export async function usageRows(workspaceId: string, fromDay: string, toDay: string) {
  return ctx()
    .db.select({ userId: usageDaily.userId, metric: usageDaily.metric, subject: usageDaily.subject, amount: sql<number>`sum(${usageDaily.amount})` })
    .from(usageDaily)
    .where(and(eq(usageDaily.workspaceId, workspaceId), gte(usageDaily.day, fromDay), lte(usageDaily.day, toDay)))
    .groupBy(usageDaily.userId, usageDaily.metric, usageDaily.subject)
}

/** Bytes and files a space stores (the clips and exports in its library, trashed ones included until deleted). */
export async function storageOf(workspaceIds: string[]): Promise<Map<string, { bytes: number; files: number; byKind: Map<string, { bytes: number; files: number }> }>> {
  const out = new Map<string, { bytes: number; files: number; byKind: Map<string, { bytes: number; files: number }> }>()
  if (!workspaceIds.length) return out
  const rows = await ctx()
    .db.select({ ws: assets.workspaceId, kind: assets.kind, bytes: sql<number>`coalesce(sum(${assets.size}), 0)`, files: sql<number>`count(*)::int` })
    .from(assets)
    .where(inArray(assets.workspaceId, workspaceIds))
    .groupBy(assets.workspaceId, assets.kind)
  for (const r of rows) {
    const e = out.get(r.ws) ?? { bytes: 0, files: 0, byKind: new Map() }
    e.bytes += Number(r.bytes)
    e.files += Number(r.files)
    e.byKind.set(r.kind, { bytes: Number(r.bytes), files: Number(r.files) })
    out.set(r.ws, e)
  }
  return out
}

// ---- the server's own AI key, per space ----

/** May this space use the server's own AI key? Spaces from before v15 may; new ones once an owner turns it on. */
export async function builtinAiEnabled(workspaceId: string | undefined): Promise<boolean> {
  if (!workspaceId) return false
  const [row] = await ctx().db.select({ on: workspaceUsageSettings.builtinAi }).from(workspaceUsageSettings).where(eq(workspaceUsageSettings.workspaceId, workspaceId)).limit(1)
  return Boolean(row?.on)
}

export async function setBuiltinAi(workspaceId: string, enabled: boolean, by: string): Promise<void> {
  const now = Date.now()
  await ctx()
    .db.insert(workspaceUsageSettings)
    .values({ workspaceId, builtinAi: enabled, updatedBy: by, updatedAt: now })
    .onConflictDoUpdate({ target: workspaceUsageSettings.workspaceId, set: { builtinAi: enabled, updatedBy: by, updatedAt: now } })
}

// ---- metered AI providers ----

/**
 * The provider for a space, counting every call: one request and the tokens it reported, under the provider and
 * model, for the space and the person (the request's user, or the job's). A space or person over its monthly token
 * quota is refused before the call (429).
 */
export function meterAi(p: AiProvider, scope: AiScope, feature?: AiFeature): AiProvider {
  if (!metering() || !scope || scope === 'local') return p
  const workspaceId = scope
  const run = async <T>(call: () => Promise<T>): Promise<T> => {
    const userId = currentUserId()
    const { assertAiTokens } = await import('../limits')
    await assertAiTokens(workspaceId, userId)
    const bag = { input: 0, output: 0, costUsd: 0 }
    try {
      return await bags.run(bag, call)
    } finally {
      const model = (p as { model?: string }).model ?? ''
      const subject = `${p.id}|${model}`
      // awaited: the next request's quota check sees this one
      await recordUsage([
        { workspaceId, userId, metric: 'ai.requests', subject, amount: 1 },
        { workspaceId, userId, metric: 'ai.input_tokens', subject, amount: bag.input },
        { workspaceId, userId, metric: 'ai.output_tokens', subject, amount: bag.output },
        { workspaceId, userId, metric: 'ai.cost_microusd', subject, amount: Math.round(bag.costUsd * 1_000_000) },
        // what it was for (step 43): the drawings run on a dearer model than the rest, so tokens are kept by use too
        ...(feature
          ? [
              { workspaceId, userId, metric: 'use.count' as const, subject: feature, amount: 1 },
              { workspaceId, userId, metric: 'use.input' as const, subject: feature, amount: bag.input },
              { workspaceId, userId, metric: 'use.output' as const, subject: feature, amount: bag.output },
            ]
          : []),
      ])
      log.info('ai usage', { workspaceId, feature, provider: p.id, input: bag.input, output: bag.output, ...(bag.costUsd ? { costUsd: bag.costUsd } : {}) })
    }
  }
  return {
    get id() {
      return p.id
    },
    status: () => p.status(),
    write: (req, onDelta, signal) => run(() => p.write(req, onDelta, signal)),
    structured: (req) => run(() => p.structured(req)),
    runAgent: (req) => run(() => p.runAgent(req)),
  }
}

// ---- housekeeping ----

/** Expired rate windows go; daily usage is kept 400 days (a year of history on the Usage page and then some). */
export async function pruneUsage(now = Date.now()): Promise<void> {
  const db = ctx().db
  await db.delete(rateWindows).where(lt(rateWindows.resetAt, now))
  await db.delete(usageDaily).where(lt(usageDaily.day, utcDay(now - 400 * DAY_MS)))
}

