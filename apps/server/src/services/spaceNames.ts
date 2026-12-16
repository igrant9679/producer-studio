// Names spelled right (roadmap step 22, migration v37, core/names.ts): a space's names, products and words of its own,
// with what each tends to be heard as. One row per right spelling (compared by its letters).
import { asc, eq, inArray } from 'drizzle-orm'
import { type SpaceName, nameLetters } from '@producer/core'
import { ctx } from '../context'
import { spaceNames, users } from '../db/schema'

type Row = typeof spaceNames.$inferSelect

const toName = (r: Row, people?: Map<string, string>): SpaceName => ({
  id: r.id,
  right: r.right,
  heardAs: r.heardAs ?? [],
  createdBy: r.createdBy,
  ...(people?.has(r.createdBy) ? { createdByName: people.get(r.createdBy) } : {}),
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
})

/** The space's names, in alphabetical order, with who added each when asked. */
export async function listNames(workspaceId: string, opts: { people?: boolean } = {}): Promise<SpaceName[]> {
  const rows = await ctx().db.select().from(spaceNames).where(eq(spaceNames.workspaceId, workspaceId)).orderBy(asc(spaceNames.createdAt), asc(spaceNames.id))
  rows.sort((a, b) => a.right.localeCompare(b.right, 'en', { sensitivity: 'base' }))
  if (!opts.people || !rows.length) return rows.map((r) => toName(r))
  const ids = [...new Set(rows.map((r) => r.createdBy))]
  const found = await ctx().db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids))
  const people = new Map(found.map((p) => [p.id, p.name]))
  return rows.map((r) => toName(r, people))
}

export async function getName(workspaceId: string, id: string): Promise<SpaceName | undefined> {
  const row = (await ctx().db.select().from(spaceNames).where(eq(spaceNames.id, id)).limit(1))[0]
  return row && row.workspaceId === workspaceId ? toName(row) : undefined
}

/** The space's name with these letters, if it has one ("ChatGPT" and "chat gpt" are the same name). */
export async function nameBySpelling(workspaceId: string, right: string): Promise<SpaceName | undefined> {
  const letters = nameLetters(right)
  return (await listNames(workspaceId)).find((n) => nameLetters(n.right) === letters)
}

export async function insertName(workspaceId: string, n: SpaceName): Promise<void> {
  await ctx().db.insert(spaceNames).values({ id: n.id, workspaceId, right: n.right, heardAs: n.heardAs, createdBy: n.createdBy, createdAt: n.createdAt, updatedAt: n.updatedAt })
}

export async function saveName(n: SpaceName): Promise<void> {
  await ctx().db.update(spaceNames).set({ right: n.right, heardAs: n.heardAs, updatedAt: n.updatedAt }).where(eq(spaceNames.id, n.id))
}

export async function deleteName(id: string): Promise<void> {
  await ctx().db.delete(spaceNames).where(eq(spaceNames.id, id))
}
