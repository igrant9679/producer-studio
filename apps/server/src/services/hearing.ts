// How long the last recordings took to hear, for the morning report. The
// rehearsal's own are in it: on a quiet week they are what tells how the server is doing. Lengths and times only.
import { and, asc, eq, gte, isNotNull, sql } from 'drizzle-orm'
import { WEEK_MS, type CpuUse } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, workspaces } from '../db/schema'

export interface HeardJob {
  space: string
  ms: number
  seconds: number
  at: number
  cpu?: CpuUse
}

/** Recordings of half a minute and more heard in the last four weeks, oldest first. */
export async function heardLately(now: number): Promise<HeardJob[]> {
  const rows = await ctx()
    .db.select({ space: workspaces.name, ms: jobs.runMs, seconds: sql<number>`(${assets.meta}->>'duration')::float`, at: jobs.updatedAt, cpu: sql<CpuUse | null>`${jobs.result}->'cpu'` })
    .from(jobs)
    .innerJoin(assets, eq(assets.id, sql`${jobs.input}->>'assetId'`))
    .innerJoin(workspaces, eq(workspaces.id, jobs.workspaceId))
    // `keep`: nothing was heard, its words were kept
    .where(and(eq(jobs.kind, 'ai.transcribe'), eq(jobs.status, 'done'), gte(jobs.updatedAt, now - 4 * WEEK_MS), isNotNull(jobs.runMs), sql`(${assets.meta}->>'duration')::float >= 30`, sql`${jobs.input}->>'keep' IS NULL`))
    .orderBy(asc(jobs.updatedAt))
  return rows.map((h) => ({ space: h.space, ms: Number(h.ms), seconds: Number(h.seconds), at: h.at, ...(h.cpu ? { cpu: h.cpu } : {}) }))
}
