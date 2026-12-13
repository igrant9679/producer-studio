// Recipes (roadmap step 15; core/recipes.ts), mounted at /api/workspaces.
//   GET    /:id/recipes                  the space's recipes (any member)
//   POST   /:id/recipes                  save one (an editor or owner)
//   PATCH  /:id/recipes/:recipeId        its name or steps (an owner, or whoever saved it)
//   DELETE /:id/recipes/:recipeId        (an owner, or whoever saved it)
//   POST   /:id/recipes/:recipeId/run    {assetIds}: a 'recipe.run' job for each recording (an editor or owner)
//   GET    /:id/recipe-runs              the newest runs, read from their jobs (any member)
// Up to 20 recipes a space and 20 recordings at once.
import { inArray } from 'drizzle-orm'
import { Hono } from 'hono'
import * as z from 'zod/v4'
import { RECIPE_BATCH_MAX, RECIPE_MAX, RECIPE_NAME_MAX, type Recipe, type RecipeList, type RecipeRunItem, cleanSteps, recipeIsEmpty } from '@producer/core'
import { whisperAvailable } from '../ai/whisper'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { HttpError, body, forbidden, notFound, requireRole, roleAtLeast } from '../http'
import { newId } from '../ids'
import { enqueue } from '../jobs/queue'
import { assertQueueRoom, limitAi } from '../limits'
import { countUses, deleteRecipe, getRecipe, insertRecipe, listRecipes, listRuns, recipeRunsGoing, saveRecipe } from '../services/recipes'

export const recipeRoutes = new Hono<AppEnv>()

const Name = z.string().trim().min(1).max(RECIPE_NAME_MAX)
const Steps = z.record(z.string(), z.unknown())

function stepsFrom(raw: unknown) {
  const steps = cleanSteps(raw)
  if (recipeIsEmpty(steps)) throw new HttpError(400, 'invalid', 'A recipe needs at least one step.')
  if (JSON.stringify(steps).length > 20_000) throw new HttpError(400, 'invalid', 'This caption style is too large to keep.')
  return steps
}

/** Two recipes of one name couldn't be told apart when one is picked. */
function nameFree(recipes: Recipe[], name: string, except?: string) {
  if (recipes.some((r) => r.id !== except && r.name.toLowerCase() === name.toLowerCase())) throw new HttpError(409, 'conflict', `This space already has a recipe called “${name}”.`)
}

recipeRoutes.get('/:id/recipes', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const role = await requireRole(u.id, id, 'viewer')
  return c.json({ recipes: await listRecipes(id), canEdit: roleAtLeast(role, 'editor') } satisfies RecipeList)
})

recipeRoutes.post('/:id/recipes', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const b = await body(c, z.object({ name: Name, steps: Steps }))
  const recipes = await listRecipes(id)
  if (recipes.length >= RECIPE_MAX) throw new HttpError(409, 'conflict', `A space keeps up to ${RECIPE_MAX} recipes. Delete one you don’t use first.`)
  nameFree(recipes, b.name)
  const now = Date.now()
  const recipe: Recipe = { id: newId('rc'), name: b.name, steps: stepsFrom(b.steps), createdBy: u.id, createdAt: now, updatedAt: now, uses: 0 }
  await insertRecipe(id, recipe)
  return c.json({ recipe: { ...recipe, createdByName: u.name } })
})

async function ownRecipe(userId: string, workspaceId: string, recipeId: string): Promise<Recipe> {
  const role = await requireRole(userId, workspaceId, 'editor')
  const r = await getRecipe(workspaceId, recipeId)
  if (!r) throw notFound('That recipe is gone')
  if (role !== 'owner' && r.createdBy !== userId) throw forbidden('Only an owner of the space, or whoever saved the recipe, can change it')
  return r
}

recipeRoutes.patch('/:id/recipes/:recipeId', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  const r = await ownRecipe(u.id, id, c.req.param('recipeId'))
  const b = await body(c, z.object({ name: Name.optional(), steps: Steps.optional() }))
  if (b.name) nameFree(await listRecipes(id), b.name, r.id)
  const next = { ...r, name: b.name ?? r.name, steps: b.steps ? stepsFrom(b.steps) : r.steps, updatedAt: Date.now() }
  await saveRecipe(next)
  return c.json({ recipe: next })
})

recipeRoutes.delete('/:id/recipes/:recipeId', async (c) => {
  const u = requireUser(c)
  const r = await ownRecipe(u.id, c.req.param('id'), c.req.param('recipeId'))
  await deleteRecipe(r.id)
  return c.json({ ok: true })
})

/** Starts a recipe on recordings (the route, and an agent's run_recipe). Nothing starts unless every one of them can. */
export async function startRecipe(o: { userId: string; workspaceId: string; recipe: Recipe; assetIds: string[] }): Promise<{ batch: string; jobIds: string[] }> {
  const ids = [...new Set(o.assetIds)]
  const rows = (await ctx().db.select().from(assets).where(inArray(assets.id, ids))).filter((a) => a.workspaceId === o.workspaceId && !a.trashedAt)
  const list = ids.map((id) => {
    const a = rows.find((r) => r.id === id)
    if (!a) throw notFound('One of these recordings isn’t in this space any more')
    if (a.kind !== 'video') throw new HttpError(400, 'invalid', `“${a.name}” isn’t a video`)
    if (a.status !== 'ready') throw new HttpError(409, 'conflict', a.status === 'error' ? `“${a.name}” couldn’t be processed, so it can’t be edited` : `“${a.name}” is still being processed`)
    if (a.meta?.hasAudio === false) throw new HttpError(400, 'invalid', `“${a.name}” has no sound, so there is nothing said to edit by`)
    if (!a.meta?.transcript && !whisperAvailable()) throw new HttpError(503, 'server', 'Transcription is not configured on this server')
    return a
  })
  const going = await recipeRunsGoing(o.workspaceId)
  const same = list.find((a) => going.some((j) => j.input.assetId === a.id && j.input.recipeId === o.recipe.id))
  if (same) throw new HttpError(409, 'conflict', `“${o.recipe.name}” is already working on “${same.name}”.`)
  if (going.length + list.length > RECIPE_BATCH_MAX)
    throw new HttpError(409, 'conflict', `A space can have ${RECIPE_BATCH_MAX} recordings in recipes at once, and ${going.length} ${going.length === 1 ? 'is' : 'are'} waiting or being made now.`)
  await assertQueueRoom(o.workspaceId)
  await limitAi(o.userId, o.workspaceId)
  const batch = newId('rr')
  const jobIds: string[] = []
  for (const a of list) {
    const input = { workspaceId: o.workspaceId, assetId: a.id, assetName: a.name, recipeId: o.recipe.id, recipeName: o.recipe.name, steps: o.recipe.steps, batch }
    jobIds.push((await enqueue('recipe.run', input, { workspaceId: o.workspaceId, userId: o.userId, message: `Waiting to edit ${a.name}` })).id)
  }
  await countUses(o.recipe.id, list.length)
  return { batch, jobIds }
}

recipeRoutes.post('/:id/recipes/:recipeId/run', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'editor')
  const recipe = await getRecipe(id, c.req.param('recipeId'))
  if (!recipe) throw notFound('That recipe is gone')
  const b = await body(c, z.object({ assetIds: z.array(z.string().min(1).max(100)).min(1).max(RECIPE_BATCH_MAX) }))
  return c.json(await startRecipe({ userId: u.id, workspaceId: id, recipe, assetIds: b.assetIds }))
})

recipeRoutes.get('/:id/recipe-runs', async (c) => {
  const u = requireUser(c)
  const id = c.req.param('id')
  await requireRole(u.id, id, 'viewer')
  return c.json({ runs: await listRuns(id) } satisfies { runs: RecipeRunItem[] })
})
