// "Memory", part 4c: the corrections a space's people make, offered back as rules when they recur (migration v25,
// core/spaceCorrections.ts). Kept per space, the last 300; found by code, no AI.
import { and, desc, eq, inArray, lt } from 'drizzle-orm'
import { CORRECTIONS_MAX, type Correction, type CorrectionKind, type RuleFrom, type RuleSuggestion, type RuleWhere, suggestRules } from '@producer/core'
import { ctx } from '../context'
import { spaceCorrections } from '../db/schema'
import { listRules } from './spaceRules'

type Row = typeof spaceCorrections.$inferSelect

const toCorrection = (r: Row): Correction => ({
  id: r.id,
  kind: r.kind as CorrectionKind,
  text: r.text,
  where: r.where as RuleWhere,
  occasion: r.occasion,
  ...(r.source ? { from: r.source as RuleFrom } : {}),
  dismissed: r.dismissed,
  createdBy: r.createdBy,
  createdAt: r.createdAt,
})

/** The space's corrections, newest first (the last 300). */
export async function listCorrections(workspaceId: string): Promise<Correction[]> {
  const rows = await ctx().db.select().from(spaceCorrections).where(eq(spaceCorrections.workspaceId, workspaceId)).orderBy(desc(spaceCorrections.createdAt), desc(spaceCorrections.id)).limit(CORRECTIONS_MAX)
  return rows.map(toCorrection)
}

/** Keep one; the space's oldest past the last 300 are let go. */
export async function addCorrection(workspaceId: string, c: Correction): Promise<void> {
  const db = ctx().db
  await db.insert(spaceCorrections).values({ id: c.id, workspaceId, kind: c.kind, text: c.text, where: c.where, occasion: c.occasion, source: c.from ?? null, dismissed: c.dismissed, createdBy: c.createdBy, createdAt: c.createdAt })
  const keep = await db.select({ createdAt: spaceCorrections.createdAt }).from(spaceCorrections).where(eq(spaceCorrections.workspaceId, workspaceId)).orderBy(desc(spaceCorrections.createdAt)).offset(CORRECTIONS_MAX - 1).limit(1)
  if (keep[0]) await db.delete(spaceCorrections).where(and(eq(spaceCorrections.workspaceId, workspaceId), lt(spaceCorrections.createdAt, keep[0].createdAt)))
}

/** The rules worth offering the space now (core suggestRules over its corrections and its rules). */
export async function ruleSuggestions(workspaceId: string, now = Date.now()): Promise<RuleSuggestion[]> {
  const [corrections, rules] = await Promise.all([listCorrections(workspaceId), listRules(workspaceId)])
  return suggestRules(corrections, rules, now)
}

/** Put corrections aside: never suggested again ("Not now", or a rule saved from them). Another space's ids do nothing. */
export async function dismissCorrections(workspaceId: string, ids: string[]): Promise<void> {
  if (!ids.length) return
  await ctx().db.update(spaceCorrections).set({ dismissed: true }).where(and(eq(spaceCorrections.workspaceId, workspaceId), inArray(spaceCorrections.id, ids)))
}
