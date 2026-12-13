// "Run a recipe" (roadmap step 15): which recipe, on which recordings, and one price for all of them before anything
// starts. Opened from the library with recordings ticked, or from the Recipes page with a recipe picked.
import { type AssetRecord, RECIPE_BATCH_MAX, type Recipe, isPolishedCopy, recipePriceWords, recipeSays } from '@producer/core'
import { Play } from 'lucide-react'
import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { recipesApi } from '../../lib/recipesApi'
import { useSession } from '../../lib/session'
import { toast, toastError } from '../../lib/toast'
import { systemApi, useIsDesktop } from '../system'
import { EmptyState, Modal, Spinner, useAsync } from '../ui'
import { formatDuration } from '../util'
import { SaveRecipeModal } from './SaveRecipe'
import './recipes.css'

/** A recording a recipe can be run on. */
export const canRunOn = (a: AssetRecord) => a.asset.kind === 'video' && a.status === 'ready' && a.asset.hasAudio !== false

type Ai = { provider: string; model?: string }

/** The space's AI that a recipe asks, for its price (absent: not known). */
function useRecipeAi(ws: string | undefined): Ai | undefined {
  const desktop = useIsDesktop()
  const [ai, setAi] = useState<Ai>()
  useEffect(() => {
    if (!desktop && !ws) return
    let alive = true
    systemApi.aiSettings(desktop ? undefined : ws).then(
      (x) => alive && setAi(x.effective.script),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [desktop, ws])
  return ai
}

export function RunRecipeModal({ recipe, picked, ticked, onClose, onStarted }: { recipe?: Recipe; picked?: AssetRecord[]; /** Ids ticked to start with, of the whole library (a link from an agent). */ ticked?: string[]; onClose: () => void; onStarted?: () => void }) {
  const ws = useSession((s) => s.workspaceId)
  const navigate = useNavigate()
  const ai = useRecipeAi(ws)
  const recipes = useAsync(() => (ws && !recipe ? recipesApi.list(ws).then((r) => r.recipes) : Promise.resolve(recipe ? [recipe] : [])), [ws, recipe?.id])
  const library = useAsync(() => (ws && !picked ? api.assets(ws, 'video') : Promise.resolve(picked ?? [])), [ws, picked])
  const [recipeId, setRecipeId] = useState(recipe?.id)
  const [making, setMaking] = useState(false)
  const [sel, setSel] = useState<Set<string>>(() => new Set(picked ? picked.filter(canRunOn).map((a) => a.asset.id) : ticked))
  const [busy, setBusy] = useState(false)
  // from the whole library, a recording is listed once: not its polished copies, which a recipe finds by itself
  const list = (library.data ?? []).filter((a) => canRunOn(a) && (picked || ticked?.includes(a.asset.id) || !isPolishedCopy(a.asset.name)))
  const skipped = (picked ?? []).length - (picked ?? []).filter(canRunOn).length
  const chosen = recipes.data?.find((r) => r.id === recipeId) ?? (recipes.data?.length === 1 ? recipes.data[0] : undefined)
  const on = list.filter((a) => sel.has(a.asset.id))
  const over = on.length - RECIPE_BATCH_MAX
  const toggle = (id: string) =>
    setSel((s) => {
      const n = new Set(s)
      if (n.has(id)) n.delete(id)
      else n.add(id)
      return n
    })

  async function start() {
    if (!ws || !chosen || !on.length) return
    setBusy(true)
    try {
      await recipesApi.run(ws, chosen.id, on.map((a) => a.asset.id))
      toast(`“${chosen.name}” is working on ${on.length === 1 ? 'your recording' : `${on.length} recordings`}`)
      onClose()
      if (onStarted) onStarted()
      else navigate('/recipes')
    } catch (e) {
      toastError(e)
      setBusy(false)
    }
  }

  if (making)
    return (
      <SaveRecipeModal
        onClose={() => setMaking(false)}
        onSaved={(r) => {
          recipes.setData((d) => [...(d ?? []), r])
          setRecipeId(r.id)
        }}
      />
    )
  return (
    <Modal
      title={recipe ? `Run “${recipe.name}”` : 'Run a recipe'}
      subtitle="Each recording becomes a new project, edited your way. Your recordings aren’t changed."
      onClose={onClose}
      width={600}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !chosen || !on.length || over > 0} onClick={() => void start()}>
            {busy ? <Spinner size={13} /> : <Play size={14} />} {on.length > 1 ? `Run on ${on.length} recordings` : 'Run it'}
          </button>
        </>
      }
    >
      {recipes.error || library.error ? (
        <div className="ps-alert" role="alert">
          Couldn’t load {recipes.error ? 'the recipes' : 'your recordings'}. <button className="btn sm" onClick={() => (recipes.reload(), library.reload())}>Retry</button>
        </div>
      ) : !recipes.data || !library.data ? (
        <p className="muted" role="status"><Spinner /> Loading…</p>
      ) : !recipes.data.length ? (
        <EmptyState
          icon={<Play size={22} />}
          title="No recipes yet"
          body="A recipe is how you like a recording edited. Make one here, or save one from an edit you’re happy with."
          action={<button className="btn primary" onClick={() => setMaking(true)}>Make a recipe</button>}
        />
      ) : (
        <>
          {!recipe && (
            <div className="ps-rc-field">
              <span className="label" id="rc-which">Recipe</span>
              <div className="ps-rc-pick" role="radiogroup" aria-labelledby="rc-which">
                {recipes.data.map((r) => (
                  <button key={r.id} type="button" role="radio" aria-checked={chosen?.id === r.id} onClick={() => setRecipeId(r.id)}>
                    <strong>{r.name}</strong>
                    <span>{recipeSays(r.steps).join(' · ')}</span>
                  </button>
                ))}
              </div>
            </div>
          )}
          <span className="label">Recordings</span>
          {!list.length ? (
            <p className="muted">{picked ? 'A recipe needs a video with sound that has finished processing.' : 'No videos with sound in this space yet. Upload one in the Library first.'}</p>
          ) : (
            <ul className="ps-rc-recordings" aria-label="Recordings">
              {list.map((a) => (
                <li key={a.asset.id}>
                  <label>
                    <input type="checkbox" checked={sel.has(a.asset.id)} onChange={() => toggle(a.asset.id)} />
                    <span className="name">{a.asset.name}</span>
                    {a.asset.duration ? <span className="muted">{formatDuration(a.asset.duration)}</span> : null}
                  </label>
                </li>
              ))}
            </ul>
          )}
          {skipped > 0 && list.length > 0 && <p className="muted">{skipped === 1 ? 'One you ticked isn’t a finished video with sound, so it is left out.' : `${skipped} you ticked aren’t finished videos with sound, so they are left out.`}</p>}
          {over > 0 && <p className="ps-rc-bad" role="alert">Up to {RECIPE_BATCH_MAX} recordings at once. Untick {over}.</p>}
          {chosen && on.length > 0 && over <= 0 && (
            <div className="ps-rc-price" role="note" aria-label="What it costs">
              <p>{recipePriceWords(chosen.steps, on.map((a) => a.asset.duration ?? 0), ai)}</p>
              <p className="muted">Producer does the rest, which uses your plan’s processing minutes. You can close this and carry on.</p>
              {chosen.steps.posts && <p className="muted">Words to post and thumbnails are made, and charged, when you export.</p>}
            </div>
          )}
        </>
      )}
    </Modal>
  )
}
