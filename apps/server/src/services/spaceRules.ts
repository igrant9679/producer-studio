// "Memory", part 4a: the rules a space has set for its AI (migration v23, core/spaceRules.ts). Kept per space; read
// on every AI call that names an area (ai/provider.ts getProvider(scope, feature, { rules })), so one space's rules
// never reach another's prompts.
import { asc, eq, inArray } from 'drizzle-orm'
import { type RuleArea, type RuleFrom, type RuleWhere, type RulesBlock, type SpaceRule, namesLine, rulesBlock } from '@producer/core'
import { ctx } from '../context'
import { spaceRules, users } from '../db/schema'

type Row = typeof spaceRules.$inferSelect

const toRule = (r: Row, names?: Map<string, string>): SpaceRule => ({
  id: r.id,
  text: r.text,
  where: r.where as RuleWhere,
  on: r.on,
  ...(r.source ? { from: r.source as RuleFrom } : {}),
  createdBy: r.createdBy,
  ...(names?.has(r.createdBy) ? { createdByName: names.get(r.createdBy) } : {}),
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

/** The space's rules, oldest first, with who saved each (for the rules page). */
export async function listRules(workspaceId: string, opts: { names?: boolean } = {}): Promise<SpaceRule[]> {
  const rows = await ctx().db.select().from(spaceRules).where(eq(spaceRules.workspaceId, workspaceId)).orderBy(asc(spaceRules.createdAt), asc(spaceRules.id))
  if (!opts.names || !rows.length) return rows.map((r) => toRule(r))
  const ids = [...new Set(rows.map((r) => r.createdBy))]
  const people = await ctx().db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))
  const names = new Map(people.map((p) => [p.id, p.name]))
  return rows.map((r) => toRule(r, names))
}

export async function getRule(workspaceId: string, id: string): Promise<SpaceRule | undefined> {
  const row = (await ctx().db.select().from(spaceRules).where(eq(spaceRules.id, id)).limit(1))[0]
  return row && row.workspaceId === workspaceId ? toRule(row) : undefined
}

export async function insertRule(workspaceId: string, rule: SpaceRule): Promise<void> {
  await ctx().db.insert(spaceRules).values({ id: rule.id, workspaceId, text: rule.text, where: rule.where, on: rule.on, source: rule.from ?? null, createdBy: rule.createdBy, createdAt: rule.createdAt, updatedAt: rule.updatedAt })
}

export async function saveRule(rule: SpaceRule): Promise<void> {
  await ctx().db.update(spaceRules).set({ text: rule.text, where: rule.where, on: rule.on, updatedAt: rule.updatedAt }).where(eq(spaceRules.id, rule.id))
}

export async function deleteRule(id: string): Promise<void> {
  await ctx().db.delete(spaceRules).where(eq(spaceRules.id, id))
}

/**
 * The block of the space's rules for one area's AI ('all': the assistant), with the space's names after them (roadmap
 * step 22) for every area that writes words (not cutting). Empty with no space, or no rules and no names. `count` is
 * the rules alone.
 */
export async function spaceRulesBlock(workspaceId: string | undefined, area: RuleArea | 'all'): Promise<RulesBlock> {
  if (!workspaceId) return { text: '', count: 0 }
  const block = rulesBlock(await listRules(workspaceId), area)
  if (area === 'cutting') return block
  const { listNames } = await import('./spaceNames')
  const line = namesLine(await listNames(workspaceId))
  return line ? { ...block, text: block.text ? `${block.text}\n\n${line}` : line } : block
}
