// "Save as a recipe" (roadmap step 15): the choices a recording was edited with, kept under a name to run on others.
// The window starts from what the edit shows (core recipeFromProject) or a recipe being changed; every step can be
// turned on or off before it is saved.
import { CUT_KINDS, CUT_KIND_NAMES, DEFAULT_STEPS, FILTERS, MAX_SHORTS, PUNCH_STYLES, RECIPE_NAME_MAX, type Recipe, type RecipeCaptions, type RecipeSteps, recipeIsEmpty } from '@producer/core'
import { BookmarkPlus, Check } from 'lucide-react'
import { useId, useState } from 'react'
import { Link } from 'react-router-dom'
import { create } from 'zustand'
import { recipesApi } from '../../lib/recipesApi'
import { useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { Modal, Spinner } from '../ui'
import './recipes.css'

/** Opened from the editor: the choices to start from. */
export const useSaveRecipe = create<{ steps: RecipeSteps | null }>(() => ({ steps: null }))
export const openSaveRecipe = (steps: RecipeSteps) => useSaveRecipe.setState({ steps })

export function SaveRecipeHost() {
  const steps = useSaveRecipe((s) => s.steps)
  return steps ? <SaveRecipeModal initial={steps} fromEdit onClose={() => useSaveRecipe.setState({ steps: null })} /> : null
}

const capital = (s: string) => s[0].toUpperCase() + s.slice(1)

export function SaveRecipeModal({ initial = DEFAULT_STEPS, recipe, fromEdit, onClose, onSaved }: { initial?: RecipeSteps; recipe?: Recipe; fromEdit?: boolean; onClose: () => void; onSaved?: (r: Recipe) => void }) {
  const ws = useSession((s) => s.workspaceId)
  const id = useId()
  const from = recipe?.steps ?? initial
  const [name, setName] = useState(recipe?.name ?? '')
  const [steps, setSteps] = useState<RecipeSteps>(from)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(false)
  const set = (p: Partial<RecipeSteps>) => setSteps((s) => ({ ...s, ...p }))
  const own: RecipeCaptions | null = from.captions?.from === 'style' ? from.captions : null
  const empty = recipeIsEmpty(steps)

  async function save() {
    if (!ws || !name.trim() || empty) return
    setBusy(true)
    try {
      const body = { name: name.trim(), steps }
      const r = (recipe ? await recipesApi.update(ws, recipe.id, body) : await recipesApi.save(ws, body)).recipe
      if (onSaved) {
        onSaved(r)
        onClose()
      } else setSaved(true)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  if (saved)
    return (
      <Modal title="Recipe saved" onClose={onClose} width={460} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
        <p>
          <Check size={16} /> “{name.trim()}” is ready for your next recordings.
        </p>
        <p className="muted">
          Run it from <Link to="/recipes" onClick={onClose}>Recipes</Link>, or tick recordings in your Library and press Run a recipe.
        </p>
      </Modal>
    )
  return (
    <Modal
      title={recipe ? 'Change the recipe' : fromEdit ? 'Save as a recipe' : 'New recipe'}
      subtitle={fromEdit ? 'These are the choices this edit shows. Check them, then run the recipe on your other recordings.' : 'How you like a recording edited. Each run makes a new project; your recording isn’t changed.'}
      onClose={onClose}
      width={580}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={busy || !name.trim() || empty} onClick={() => void save()}>
            {busy ? <Spinner size={13} /> : <BookmarkPlus size={14} />} {recipe ? 'Save the changes' : 'Save the recipe'}
          </button>
        </>
      }
    >
      <div className="ps-rc-field">
        <label className="label" htmlFor={`${id}-name`}>Name</label>
        <input id={`${id}-name`} className="input" value={name} maxLength={RECIPE_NAME_MAX} placeholder="Weekly talk" onChange={(e) => setName(e.target.value)} />
      </div>
      <div className="ps-rc-field" role="group" aria-labelledby={`${id}-cuts`}>
        <span className="label" id={`${id}-cuts`}>Cut</span>
        <div className="ps-rc-chips">
          {CUT_KINDS.map((k) => {
            const on = steps.cuts.includes(k)
            return (
              <button key={k} type="button" className={on ? 'chip active' : 'chip'} aria-pressed={on} onClick={() => set({ cuts: CUT_KINDS.filter((x) => (x === k ? !on : steps.cuts.includes(x))) })}>
                {capital(CUT_KIND_NAMES[k])}
              </button>
            )
          })}
        </div>
      </div>
      <div className="ps-rc-two">
        <div className="ps-rc-field">
          <label className="label" htmlFor={`${id}-zooms`}>Punch-in zooms</label>
          <select id={`${id}-zooms`} className="input" value={steps.zooms} onChange={(e) => set({ zooms: e.target.value as RecipeSteps['zooms'] })}>
            {PUNCH_STYLES.map((z) => <option key={z.style} value={z.style}>{z.label}</option>)}
          </select>
        </div>
        <div className="ps-rc-field">
          <label className="label" htmlFor={`${id}-look`}>Look</label>
          <select id={`${id}-look`} className="input" value={steps.look ?? ''} onChange={(e) => set({ look: e.target.value || null })}>
            <option value="">None</option>
            {FILTERS.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
          </select>
        </div>
        <div className="ps-rc-field">
          <label className="label" htmlFor={`${id}-captions`}>Captions</label>
          <select id={`${id}-captions`} className="input" value={steps.captions?.from ?? ''} onChange={(e) => set({ captions: e.target.value === 'style' ? own : e.target.value ? { from: 'brand' } : null })}>
            <option value="">None</option>
            <option value="brand">Your brand’s look</option>
            {own && <option value="style">{fromEdit ? 'As in this project' : 'The look saved with it'}</option>}
          </select>
        </div>
        <div className="ps-rc-field">
          <label className="label" htmlFor={`${id}-shorts`}>Shorts from each recording</label>
          <select id={`${id}-shorts`} className="input" value={steps.shorts} onChange={(e) => set({ shorts: Number(e.target.value) })}>
            <option value={0}>None</option>
            {Array.from({ length: MAX_SHORTS }, (_, i) => <option key={i} value={i + 1}>{i ? `Up to ${i + 1}` : '1'}</option>)}
          </select>
        </div>
      </div>
      <div className="ps-rc-checks">
        <label><input type="checkbox" checked={steps.voice} onChange={(e) => set({ voice: e.target.checked })} /> Polish the voice</label>
        <label><input type="checkbox" checked={steps.graphics} onChange={(e) => set({ graphics: e.target.checked })} /> Graphics your AI suggests (drawn pictures stay a choice you make in the editor)</label>
        <label><input type="checkbox" checked={steps.cutaways} onChange={(e) => set({ cutaways: e.target.checked })} /> Cutaways, from your own footage first, then free stock</label>
        <label><input type="checkbox" checked={steps.posts} onChange={(e) => set({ posts: e.target.checked })} /> When you export them: words to post and a thumbnail for each</label>
      </div>
      {empty && <p className="muted" role="status">Turn on at least one step.</p>}
    </Modal>
  )
}
