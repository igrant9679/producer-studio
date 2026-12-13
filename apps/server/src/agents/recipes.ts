// An agent and the space's recipes (roadmap step 15b; core/recipes.ts). It sees them and their runs, and starts one that
// asks no AI. A recipe that does ask the space's AI costs the space money, and a connection is made on the promise that
// it can't spend that: so the agent gets the price and a link where the person presses Run. No tool changes a recipe.
import { inArray } from 'drizzle-orm'
import * as z from 'zod/v4'
import { RECIPE_BATCH_MAX, type RecipeRunItem, type RecipeSteps, recipePriceWords, recipeSays, recipeTokens } from '@producer/core'
import { getProvider } from '../ai/provider'
import { ToolError } from '../ai/tools'
import { ctx } from '../context'
import { assets } from '../db/schema'
import { startRecipe } from '../routes/recipes'
import { getRecipe, listRecipes, listRuns } from '../services/recipes'
import { AssetId, json, parse } from './common'
import type { Agent } from './keys'

export const RECIPE_READ = {
  list_recipes: z
    .object({})
    .describe('The space’s recipes: saved ways of editing a recording (which cuts, zooms, voice polish, look, captions, graphics, cutaways, shorts), each with what it does. Also the latest runs, with the projects each one made and anything worth a person’s look.'),
} as const

export const RECIPE_EDIT = {
  run_recipe: z
    .object({
      recipeId: z.string().min(1).max(100).describe('Recipe id, from list_recipes'),
      assetIds: z.array(AssetId).min(1).max(RECIPE_BATCH_MAX).describe('The recordings to run it on'),
    })
    .describe(
      'Run a recipe on one or more recordings: each becomes a new project, and the recording isn’t changed. One that asks no AI starts now and answers with a job for each recording. One that uses the space’s AI costs money, so it doesn’t start: the answer has the price and a link. Tell the person the price and give them the link; they press Run there, and list_recipes then shows how it is going.',
    ),
} as const

export const RECIPE_TITLES: Record<string, string> = { list_recipes: 'List recipes', run_recipe: 'Run a recipe' }

const shownRun = (r: RecipeRunItem) => ({
  jobId: r.jobId,
  recipe: r.recipeName,
  recording: r.assetName,
  assetId: r.assetId,
  status: r.status,
  ...(r.error ? { error: r.error } : {}),
  ...(r.result ? { projects: r.result.made, did: r.result.did, ...(r.result.look.length ? { worthALook: r.result.look } : {}) } : {}),
})

export async function recipeRead(a: Agent, raw: unknown): Promise<string> {
  parse('list_recipes', RECIPE_READ.list_recipes, raw)
  const recipes = await listRecipes(a.workspaceId)
  return json({
    recipes: recipes.map((r) => ({ recipeId: r.id, name: r.name, does: recipeSays(r.steps), usesAi: asksAi(r.steps), savedBy: r.createdByName, runOn: r.uses })),
    ...(recipes.length ? {} : { note: 'No recipes yet. A person saves one in Producer: Recipes → New recipe, or Save as a recipe after cleaning up a recording.' }),
    runs: (await listRuns(a.workspaceId, 20)).map(shownRun),
  })
}

const asksAi = (s: RecipeSteps) => recipeTokens(s, 60).questions > 0

export async function recipeEdit(a: Agent, raw: unknown, base?: string): Promise<string> {
  const i = parse('run_recipe', RECIPE_EDIT.run_recipe, raw)
  const recipe = await getRecipe(a.workspaceId, i.recipeId)
  if (!recipe) throw new ToolError(`No recipe ${i.recipeId} in this space. list_recipes has the ones there are.`)
  if (!asksAi(recipe.steps)) {
    const r = await startRecipe({ userId: a.user.id, workspaceId: a.workspaceId, recipe, assetIds: i.assetIds })
    return json({ ok: true, started: true, jobs: r.jobIds, next: 'get_job says how each one is going, and what it made when it is done.' })
  }
  const ids = [...new Set(i.assetIds)]
  const rows = (await ctx().db.select().from(assets).where(inArray(assets.id, ids))).filter((x) => x.workspaceId === a.workspaceId && !x.trashedAt)
  const missing = ids.find((id) => !rows.some((r) => r.id === id))
  if (missing) throw new ToolError(`No recording ${missing} in this space. list_recordings has the ones there are.`)
  const provider = await getProvider(a.workspaceId, 'script').catch(() => null)
  const model = (await provider?.status().catch(() => null))?.model
  const q = new URLSearchParams({ run: recipe.id, on: ids.join(',') })
  return json({
    ok: true,
    started: false,
    price: recipePriceWords(recipe.steps, rows.map((r) => r.meta?.duration ?? 0), provider && { provider: provider.id, model }),
    url: `${base ?? ''}/recipes?${q}`,
    next: 'Tell the person the price and give them the link: they press Run there. Nothing has started.',
  })
}
