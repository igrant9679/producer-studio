// Recipes (roadmap step 15): the save window keeps what is chosen, the run window prices every recording before it
// starts, and the Recipes page lists what was made, follows it live and exports it in one go.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type AssetRecord, DEFAULT_STEPS, type Recipe, type RecipeRunItem, type RecipeSteps, captionStyleFromPreset, recipePriceWords, shortExportRequest, videoExportRequest } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { recipesApi } from '../../lib/recipesApi'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { useExportAll } from '../exportAll'
import RecipesPage, { batchesOf } from '../pages/RecipesPage'
import { RunRecipeModal } from '../recipes/RunRecipe'
import { SaveRecipeHost, openSaveRecipe, useSaveRecipe } from '../recipes/SaveRecipe'
import { liveBus } from '../stores'
import { systemApi } from '../system'

const steps = (o: Partial<RecipeSteps> = {}): RecipeSteps => ({ cuts: [], zooms: 'none', voice: false, look: null, captions: null, graphics: false, cutaways: false, shorts: 0, posts: false, ...o })
const recipe = (o: Partial<Recipe> = {}): Recipe => ({ id: 'rc1', name: 'Weekly talk', steps: steps({ cuts: ['retake', 'pause'], voice: true }), createdBy: 'u1', createdByName: 'Olu', createdAt: 1, updatedAt: 1, uses: 2, ...o })
const rec = (id: string, o: Partial<AssetRecord['asset']> = {}, status = 'ready') => ({ asset: { id, kind: 'video', name: `${id}.mp4`, src: '/x', duration: 600, hasAudio: true, ...o }, workspaceId: 'w1', status, origin: 'upload', createdAt: 1 }) as AssetRecord
const run = (o: Partial<RecipeRunItem> = {}): RecipeRunItem => ({ jobId: 'j1', batch: 'b1', assetId: 'a1', assetName: 'Monday.mp4', recipeId: 'rc1', recipeName: 'Weekly talk', status: 'queued', progress: 0, createdAt: Date.now(), ...o })

function signIn(role: 'owner' | 'editor' | 'viewer' = 'owner', id = 'u1') {
  useSession.setState({ workspaceId: 'w1', user: { id, name: 'Olu', email: 'o@example.com' }, workspaces: [{ id: 'w1', name: 'Space', role, personal: false }] } as never)
}
const show = (node: React.ReactNode) =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={node} />
        <Route path="/recipes" element={<p>Recipes page open</p>} />
        <Route path="/edit/:id" element={<p>Editor open</p>} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  signIn()
  vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { script: { provider: 'anthropic-key', model: 'claude-opus-5-5' } } } as never)
  useExportAll.setState({ run: 0, running: false, check: false, posts: false, items: [] })
})
afterEach(() => {
  cleanup()
  useSaveRecipe.setState({ steps: null })
  vi.restoreAllMocks()
})

describe('saving a recipe', () => {
  it('starts from the edit’s choices and keeps what was changed, its own captions included', async () => {
    const save = vi.spyOn(recipesApi, 'save').mockImplementation(async (_ws, b) => ({ recipe: recipe(b) }))
    const captions = { from: 'style' as const, style: captionStyleFromPreset('clean', { width: 1920, height: 1080 }), canvas: { width: 1920, height: 1080 } }
    show(<SaveRecipeHost />)
    act(() => openSaveRecipe(steps({ cuts: ['retake', 'pause'], zooms: 'quick', captions })))
    const button = screen.getByRole('button', { name: 'Save the recipe' })
    expect((button as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: ' Weekly ' } })
    expect((screen.getByRole('button', { name: 'Pauses' })).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Pauses' }))
    fireEvent.click(screen.getByRole('button', { name: 'Filler words' }))
    // the project's own captions can be left and come back to
    fireEvent.change(screen.getByLabelText('Captions'), { target: { value: 'brand' } })
    fireEvent.change(screen.getByLabelText('Captions'), { target: { value: 'style' } })
    fireEvent.change(screen.getByLabelText('Look'), { target: { value: 'warm-gold' } })
    fireEvent.change(screen.getByLabelText('Shorts from each recording'), { target: { value: '3' } })
    fireEvent.click(screen.getByLabelText('Polish the voice'))
    fireEvent.click(button)
    await screen.findByText(/is ready for your next recordings/)
    expect(save).toHaveBeenCalledWith('w1', { name: 'Weekly', steps: steps({ cuts: ['retake', 'filler'], zooms: 'quick', captions, look: 'warm-gold', shorts: 3, voice: true }) })
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(screen.queryByRole('dialog')).toBeNull()
  })
  it('can’t be saved with nothing turned on', () => {
    show(<SaveRecipeHost />)
    act(() => openSaveRecipe(steps({ voice: true })))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'x' } })
    expect((screen.getByRole('button', { name: 'Save the recipe' }) as HTMLButtonElement).disabled).toBe(false)
    fireEvent.click(screen.getByLabelText('Polish the voice'))
    expect((screen.getByRole('button', { name: 'Save the recipe' }) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.getByText('Turn on at least one step.')).toBeTruthy()
  })
})

describe('running one', () => {
  it('says one price for every recording ticked, then starts them together', async () => {
    const start = vi.spyOn(recipesApi, 'run').mockResolvedValue({ batch: 'b1', jobIds: ['j1', 'j2'] })
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe(), recipe({ id: 'rc2', name: 'Quiet one', steps: steps({ voice: true }) })], canEdit: true })
    show(<RunRecipeModal picked={[rec('a'), rec('b'), rec('pic', { kind: 'image' }), rec('mute', { hasAudio: false }), rec('busy', {}, 'processing')]} onClose={() => {}} />)
    await screen.findByRole('radio', { name: /Weekly talk/ })
    expect(screen.getByText('3 you ticked aren’t finished videos with sound, so they are left out.')).toBeTruthy()
    const go = screen.getByRole('button', { name: 'Run on 2 recordings' })
    expect((go as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('radio', { name: /Quiet one/ }))
    expect(screen.getByText('No AI is asked, so it costs nothing on your AI key.')).toBeTruthy()
    fireEvent.click(screen.getByRole('radio', { name: /Weekly talk/ }))
    expect(await screen.findByText(/^Your space’s AI: roughly \$\d+\.\d\d for these 2 recordings \(about 2 questions\)\.$/)).toBeTruthy()
    fireEvent.click(go)
    await screen.findByText('Recipes page open')
    expect(start).toHaveBeenCalledWith('w1', 'rc1', ['a', 'b'])
  })
  it('holds at twenty, and says how many to untick', async () => {
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe()], canEdit: true })
    show(<RunRecipeModal picked={Array.from({ length: 22 }, (_, i) => rec(`r${i}`))} onClose={() => {}} />)
    expect(await screen.findByText('Up to 20 recordings at once. Untick 2.')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Run on 22 recordings' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.click(screen.getByRole('checkbox', { name: /^r0\.mp4/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /^r1\.mp4/ }))
    expect((screen.getByRole('button', { name: 'Run on 20 recordings' }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('with no recipe yet, makes one there and goes on', async () => {
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [], canEdit: true })
    vi.spyOn(recipesApi, 'save').mockImplementation(async (_ws, b) => ({ recipe: recipe(b) }))
    show(<RunRecipeModal picked={[rec('a')]} onClose={() => {}} />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a recipe' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'First' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save the recipe' }))
    expect(await screen.findByRole('radio', { name: /First/, checked: true })).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Run it' }) as HTMLButtonElement).disabled).toBe(false)
  })
  it('the price is words alone when it isn’t known', () => {
    expect(recipePriceWords(recipe().steps, [600], undefined)).toBe('Your space’s AI is asked about 1 question for this recording.')
    expect(recipePriceWords(DEFAULT_STEPS, [60, 60], { provider: 'anthropic-key', model: 'claude-opus-5-5' })).toMatch(/roughly \$0\.0\d for these 2 recordings/)
  })
})

describe('the Recipes page', () => {
  const made = [
    { projectId: 'p1', name: 'Monday (Weekly talk)', kind: 'video' as const, seconds: 480 },
    { projectId: 'p2', name: 'The turn', kind: 'short' as const, seconds: 40 },
  ]
  const result = { recipeId: 'rc1', recipeName: 'Weekly talk', assetId: 'a1', made, did: ['12 cuts: 10:00 is now 8:00', 'Voice polished'], look: ['1 cut was left out because Producer wasn’t sure.'], posts: true }

  it('groups the recordings started together, in the order picked, newest run first', () => {
    const b = batchesOf([run({ jobId: 'j3', batch: 'new' }), run({ jobId: 'j2', batch: 'old' }), run({ jobId: 'j1', batch: 'old' })])
    expect(b.map((x) => x.map((r) => r.jobId))).toEqual([['j3'], ['j1', 'j2']])
  })

  it('follows a run as it goes, then shows what was made and what to look at', async () => {
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe()], canEdit: true })
    const runs = vi.spyOn(recipesApi, 'runs').mockResolvedValue({ runs: [run()] })
    show(<RecipesPage />)
    expect(await screen.findByText('Waiting its turn')).toBeTruthy()
    expect(screen.getByText('Cut repeated lines and pauses · Polish the voice')).toBeTruthy()
    expect(screen.getByText('Run on 2 recordings · saved by Olu')).toBeTruthy()
    act(() => liveBus.emitJob({ id: 'j1', kind: 'recipe.run', status: 'running', progress: 0.4, message: 'Polishing' } as never))
    expect(screen.getByText('Polishing')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull()
    // one of two done: its projects can be opened, the export waits for the other
    runs.mockResolvedValue({ runs: [run({ jobId: 'j2', assetName: 'Tuesday.mp4', status: 'running' }), run({ status: 'done', progress: 1, result })] })
    act(() => liveBus.emitJob({ id: 'j1', kind: 'recipe.run', status: 'done', progress: 1 } as never))
    await screen.findByText(/^1 of 2 recordings done/)
    expect(screen.queryByRole('button', { name: /Export/ })).toBeNull()
    runs.mockResolvedValue({ runs: [run({ status: 'done', progress: 1, result })] })
    act(() => liveBus.emitJob({ id: 'j2', kind: 'recipe.run', status: 'done', progress: 1 } as never))
    expect(await screen.findByRole('button', { name: 'Export all 2…' })).toBeTruthy()
    expect(await screen.findByText('12 cuts: 10:00 is now 8:00 · Voice polished')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Worth a look in Monday.mp4' })).getByText(/wasn’t sure/)).toBeTruthy()
    expect((screen.getByRole('link', { name: 'The turn' })).getAttribute('href')).toBe('/edit/p2')
  })

  it('exports everything made: the whole edit at its own shape, the short for Shorts, with the recipe’s posts', async () => {
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe()], canEdit: true })
    vi.spyOn(recipesApi, 'runs').mockResolvedValue({ runs: [run({ status: 'done', progress: 1, result }), run({ jobId: 'j0', status: 'error', error: 'It was deleted.', assetName: 'Gone.mp4' })] })
    vi.spyOn(api, 'exportRoom').mockResolvedValue({ waiting: 0, limit: 10, minutesUsed: 0, minutesLimit: 0 })
    vi.spyOn(api, 'job').mockImplementation(async (id) => ({ id, status: 'error', progress: 0, error: 'stop here' }) as never)
    const exported = vi.spyOn(api, 'exportProject').mockImplementation(async (id) => ({ id: `x_${id}`, status: 'queued', progress: 0 }) as never)
    show(<RecipesPage />)
    expect(await screen.findByText('Not edited: It was deleted.')).toBeTruthy()
    expect(screen.getByText(/^1 of 2 recordings done/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Export all 2…' }))
    expect(await screen.findByText('Both start now.')).toBeTruthy()
    expect((screen.getByRole('checkbox', { name: /Write the words to post/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Export all 2' }))
    await waitFor(() => expect(exported).toHaveBeenCalledTimes(2))
    expect(exported.mock.calls).toEqual([['p1', videoExportRequest('Monday (Weekly talk)')], ['p2', shortExportRequest('The turn')]])
    expect(await screen.findByText(/0 of 2 videos exported\. 2 couldn’t be\./)).toBeTruthy()
  })

  it('a link from an AI app opens the run window with its recordings ticked, and says when the recipe is elsewhere', async () => {
    vi.spyOn(recipesApi, 'runs').mockResolvedValue({ runs: [] })
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe()], canEdit: true })
    vi.spyOn(api, 'assets').mockResolvedValue([rec('a'), rec('b'), rec('c'), rec('d', { name: 'a (voice polished).mp4' })])
    const start = vi.spyOn(recipesApi, 'run').mockResolvedValue({ batch: 'b', jobIds: [] })
    const open = (q: string) =>
      render(
        <MemoryRouter initialEntries={[`/recipes?${q}`]}>
          <RecipesPage />
        </MemoryRouter>,
      )
    const { unmount } = open('run=rc1&on=a,c')
    const go = await screen.findByRole('button', { name: 'Run on 2 recordings' })
    expect(screen.getAllByRole('checkbox').map((x) => x.closest('label')?.querySelector('.name')?.textContent)).toEqual(['a.mp4', 'b.mp4', 'c.mp4'])
    fireEvent.click(go)
    await waitFor(() => expect(start).toHaveBeenCalledWith('w1', 'rc1', ['a', 'c']))
    unmount()
    open('run=gone&on=a')
    await waitFor(() => expect(useToasts.getState().toasts.map((t) => t.text).join()).toMatch(/isn’t in this space/))
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('a member changes only what they saved; a viewer runs nothing', async () => {
    signIn('editor', 'u2')
    vi.spyOn(recipesApi, 'runs').mockResolvedValue({ runs: [] })
    vi.spyOn(recipesApi, 'list').mockResolvedValue({ recipes: [recipe(), recipe({ id: 'rc2', name: 'Mine', createdBy: 'u2' })], canEdit: true })
    const remove = vi.spyOn(recipesApi, 'remove').mockResolvedValue({ ok: true })
    const { unmount } = show(<RecipesPage />)
    await screen.findByRole('button', { name: 'Change Mine' })
    expect(screen.queryByRole('button', { name: 'Change Weekly talk' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Delete Mine' }))
    fireEvent.click(screen.getByRole('button', { name: 'Delete the recipe' }))
    await waitFor(() => expect(remove).toHaveBeenCalledWith('w1', 'rc2'))
    unmount()
    signIn('viewer', 'u2')
    show(<RecipesPage />)
    expect(((await screen.findByRole('button', { name: 'Run Mine' })) as HTMLButtonElement).disabled).toBe(true)
    expect(screen.queryByRole('button', { name: 'Change Mine' })).toBeNull()
  })
})
