// Recipes (roadmap step 15): a space's saved ways of editing a recording, and their runs (server routes/recipes.ts).
import type { Recipe, RecipeList, RecipeRunItem, RecipeSteps } from '@producer/core'
import { req, reqOnce } from './api'

const base = (ws: string) => `/workspaces/${encodeURIComponent(ws)}`

export const recipesApi = {
  list: (ws: string) => req<RecipeList>('GET', `${base(ws)}/recipes`),
  save: (ws: string, b: { name: string; steps: RecipeSteps }) => reqOnce<{ recipe: Recipe }>('POST', `${base(ws)}/recipes`, b),
  update: (ws: string, id: string, b: { name?: string; steps?: RecipeSteps }) => req<{ recipe: Recipe }>('PATCH', `${base(ws)}/recipes/${encodeURIComponent(id)}`, b),
  remove: (ws: string, id: string) => req<{ ok: true }>('DELETE', `${base(ws)}/recipes/${encodeURIComponent(id)}`),
  run: (ws: string, id: string, assetIds: string[]) => reqOnce<{ batch: string; jobIds: string[] }>('POST', `${base(ws)}/recipes/${encodeURIComponent(id)}/run`, { assetIds }),
  runs: (ws: string) => req<{ runs: RecipeRunItem[] }>('GET', `${base(ws)}/recipe-runs`),
}
