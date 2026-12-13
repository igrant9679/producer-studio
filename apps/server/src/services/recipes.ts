// Recipes (roadmap step 15; core/recipes.ts): a space's saved ways of editing a recording (migration v32), and its runs.
// A run is one 'recipe.run' job per recording with the recipe's steps copied into it, so changing or deleting a recipe
// never changes a run that has started; the runs list is read from those jobs.
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm'
import { type Recipe, type RecipeResult, type RecipeRunItem, type RecipeSteps, cleanSteps } from '@producer/core'
import { ctx } from '../context'
import { assets, jobs, spaceRecipes, users } from '../db/schema'
import { jobDto } from '../dto'
import type { JobRow } from '../jobs/queue'

type Row = typeof spaceRecipes.$inferSelect

const toRecipe = (r: Row, names?: Map<string, string>): Recipe => ({
  id: r.id,
  name: r.name,
  steps: cleanSteps(r.steps),
  createdBy: r.createdBy,
  ...(names?.has(r.createdBy) ? { createdByName: names.get(r.createdBy) } : {}),
  createdAt: r.createdAt,
  updatedAt: r.updatedAt,
  uses: r.uses,
})

/** The space's recipes, oldest first, with who saved each. */
export async function listRecipes(workspaceId: string): Promise<Recipe[]> {
  const rows = await ctx().db.select().from(spaceRecipes).where(eq(spaceRecipes.workspaceId, workspaceId)).orderBy(asc(spaceRecipes.createdAt), asc(spaceRecipes.id))
  const ids = [...new Set(rows.map((r) => r.createdBy))]
  const people = ids.length ? await ctx().db.select({ id: users.id, name: users.name }).from(users).where(inArray(users.id, ids)) : []
  const names = new Map(people.map((p) => [p.id, p.name]))
  return rows.map((r) => toRecipe(r, names))
}

export async function getRecipe(workspaceId: string, id: string): Promise<Recipe | undefined> {
  const [row] = await ctx().db.select().from(spaceRecipes).where(and(eq(spaceRecipes.id, id), eq(spaceRecipes.workspaceId, workspaceId))).limit(1)
  return row ? toRecipe(row) : undefined
}

export async function insertRecipe(workspaceId: string, r: Recipe): Promise<void> {
  await ctx().db.insert(spaceRecipes).values({ id: r.id, workspaceId, name: r.name, steps: r.steps, uses: r.uses, createdBy: r.createdBy, createdAt: r.createdAt, updatedAt: r.updatedAt })
}

export async function saveRecipe(r: { id: string; name: string; steps: RecipeSteps; updatedAt: number }): Promise<void> {
  await ctx().db.update(spaceRecipes).set({ name: r.name, steps: r.steps, updatedAt: r.updatedAt }).where(eq(spaceRecipes.id, r.id))
}

export async function deleteRecipe(id: string): Promise<void> {
  await ctx().db.delete(spaceRecipes).where(eq(spaceRecipes.id, id))
}

export async function countUses(id: string, n: number): Promise<void> {
  await ctx().db.update(spaceRecipes).set({ uses: sql`${spaceRecipes.uses} + ${n}` }).where(eq(spaceRecipes.id, id))
}

/** Recordings of this space a recipe is working on or has waiting. */
export async function recipeRunsGoing(workspaceId: string): Promise<JobRow[]> {
  return ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'recipe.run'), inArray(jobs.status, ['queued', 'running'])))
}

/** The space's newest runs, newest first. */
export async function listRuns(workspaceId: string, limit = 100): Promise<RecipeRunItem[]> {
  const rows = await ctx().db.select().from(jobs).where(and(eq(jobs.workspaceId, workspaceId), eq(jobs.kind, 'recipe.run'))).orderBy(desc(jobs.createdAt), desc(jobs.id)).limit(limit)
  const ids = [...new Set(rows.map((j) => String(j.input.assetId)))]
  const named = ids.length ? await ctx().db.select({ id: assets.id, name: assets.name }).from(assets).where(and(inArray(assets.id, ids), eq(assets.workspaceId, workspaceId))) : []
  const names = new Map(named.map((a) => [a.id, a.name]))
  return rows.map((j) => {
    const d = jobDto(j)
    const i = j.input as { assetId: string; batch: string; recipeId: string; recipeName: string; assetName?: string }
    return {
      jobId: j.id,
      batch: i.batch,
      assetId: i.assetId,
      assetName: names.get(i.assetId) ?? i.assetName ?? 'A deleted recording',
      recipeId: i.recipeId,
      recipeName: i.recipeName,
      status: d.status as RecipeRunItem['status'],
      progress: d.progress,
      ...(d.message && d.status !== 'done' ? { message: d.message } : {}),
      ...(d.error ? { error: d.error } : {}),
      ...(d.status === 'done' ? { result: d.result as RecipeResult } : {}),
      createdAt: j.createdAt,
    }
  })
}
