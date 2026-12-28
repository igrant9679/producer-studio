// How long the last recordings took to hear: for the time said before the next one, and for the morning report. The
// rehearsal's own are in it: on a quiet week they are what tells how the server is doing. Lengths and times only.
import { and, desc, eq, gte, isNotNull, sql } from 'drizzle-orm'
import { PACE_OF, WEEK_MS, hearingPace, type CpuUse, type HearingPace } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, workspaces } from '../db/schema'

export interface HeardJob {
  space: string
  ms: number
  seconds: number
  at: number
  cpu?: CpuUse
}

/** Recordings of half a minute and more heard in the last four weeks, oldest first; the last `limit` of them. */
export async function heardLately(now: number, limit?: number): Promise<HeardJob[]> {
  const q = ctx()
    .db.select({ space: workspaces.name, ms: jobs.runMs, seconds: sql<number>`(${assets.meta}->>'duration')::float`, at: jobs.updatedAt, cpu: sql<CpuUse | null>`${jobs.result}->'cpu'` })
    .from(jobs)
    .innerJoin(assets, eq(assets.id, sql`${jobs.input}->>'assetId'`))
    .innerJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    // `keep`: nothing was heard, its words were kept
    .where(and(eq(jobs.kind, 'ai.transcribe'), eq(jobs.status, 'done'), gte(jobs.updatedAt, now - 4 * WEEK_MS), isNotNull(jobs.runMs), sql`(${assets.meta}->>'duration')::float >= 30`, sql`${jobs.input}->>'keep' IS NULL`))
    .orderBy(desc(jobs.updatedAt))
  const rows = await (limit ? q.limit(limit) : q)
  return rows.reverse().map((h) => ({ space: h.space, ms: Number(h.ms), seconds: Number(h.seconds), at: h.at, ...(h.cpu ? { cpu: h.cpu } : {}) }))
}

export const paceLately = async (now = Date.now()): Promise<HearingPace | undefined> => hearingPace(await heardLately(now, PACE_OF))
