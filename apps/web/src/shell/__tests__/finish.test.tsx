// "Motion-graphics breadth", part 5b: a 3D scene's finish. A drawn scene in a 3D (or Blender) video has a Finish
// choice beside its shot (the style's own, or Clean, Soft glow, Cinematic); changing it keeps the drawing, which is
// only rendered again; the scene says a chosen finish; the editor's Help explains them.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { FINISHES, createProject, type ScriptScene, type Workspace } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HelpDialog } from '../../editor/Dialogs'
import { useEditor } from '../../editor/store'
import { api } from '../../lib/api'
import { brandApi } from '../../lib/brandApi'
import { useSession } from '../../lib/session'
import ProducerWizard from '../producer/ProducerWizard'
import { withFinish, withPrompt, withShot } from '../producer/sceneVisuals'
import { forgetLibraryLists } from '../producer/useLibrary'
import { initialState, type WizardState } from '../producer/wizardLogic'
import { markDraftSaved, useWizard } from '../producer/wizardStore'

vi.setConfig({ testTimeout: 120_000 })

const team: Workspace = { id: 'ws_a', name: 'Team A', role: 'editor', personal: false, memberCount: 3 }
const st = () => useWizard.getState().s
const show = (s: WizardState) => {
  markDraftSaved(s)
  useWizard.getState().replace(s)
  return render(
    <MemoryRouter initialEntries={['/producer/p1']}>
      <Routes>
        <Route path="/producer/:projectId" element={<ProducerWizard />} />
      </Routes>
    </MemoryRouter>,
  )
}
const drawnScene = (visual: Extract<ScriptScene['visual'], { kind: 'drawn' }>): ScriptScene => ({ id: 's01', title: 'Lamp', headline: 'The lamp', narration: 'Here it is.', footage: [], visual })
const review = (scenes: ScriptScene[], drawingStyle: string): WizardState => {
  const base = initialState()
  const b = { ...base.brief, source: 'idea' as const, title: 'Lamps', template: 'studio-dark', drawingStyle, visualKinds: ['motion' as const, 'drawn' as const] }
  return { ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'review', scenes, scriptBrief: b, brief: b, draft: { state: 'saved' } }
}

beforeEach(() => {
  sessionStorage.clear()
  forgetLibraryLists()
  useSession.setState({ status: 'ready', workspaces: [team], workspaceId: 'ws_a' })
  vi.spyOn(api, 'templates').mockResolvedValue([])
  vi.spyOn(api, 'voices').mockResolvedValue([])
  vi.spyOn(api, 'brand').mockResolvedValue({ name: 'Northwind', colors: [], fonts: { headline: 'Inter', body: 'Inter' } })
  vi.spyOn(api, 'saveProducerDraft').mockResolvedValue({ version: 9 })
  vi.spyOn(api, 'project').mockRejectedValue(new Error('not in this test'))
  vi.spyOn(api, 'musicLibrary').mockResolvedValue([])
  vi.spyOn(api, 'clipLibrary').mockResolvedValue([])
  vi.spyOn(api, 'produceCapabilities').mockResolvedValue({ stock: false, kinds: ['motion', 'diagram', 'drawn'], maxAiClips: 3 })
  vi.spyOn(brandApi, 'kits').mockResolvedValue({ items: [] } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('a 3D scene’s finish', () => {
  it('a new finish keeps the drawing (it is only rendered again); a new shot or note keeps the finish', () => {
    const made = { kind: 'drawn' as const, prompt: 'A lamp', code: 'x', assetId: 'as_1', style: 'studio3d', shot: 'orbit' }
    expect(withFinish(made, '')).toBe(made)
    expect(withFinish(made, 'clean')).toEqual({ ...made, finish: 'clean' })
    expect(withFinish({ ...made, finish: 'clean' }, 'clean')).toEqual({ ...made, finish: 'clean' })
    expect(withFinish({ ...made, finish: 'clean' }, '')).toEqual(made)
    expect(withShot({ ...made, finish: 'soft' }, 'hero')).toEqual({ kind: 'drawn', prompt: 'A lamp', shot: 'hero', finish: 'soft' })
    expect(withPrompt({ ...made, finish: 'soft' }, 'A desk lamp')).toEqual({ kind: 'drawn', prompt: 'A desk lamp', shot: 'orbit', finish: 'soft' })
    expect(withPrompt({ kind: 'drawn', prompt: 'A lamp' }, 'A desk lamp')).toEqual({ kind: 'drawn', prompt: 'A desk lamp' })
  })

  it('a 3D scene offers the style’s own finish and the three; a chosen one is kept with the drawing and shown on the scene', async () => {
    show(review([drawnScene({ kind: 'drawn', prompt: 'A lamp turns on', code: 'x', assetId: 'as_1', style: 'studio3d', shot: 'orbit' })], 'studio3d'))
    const pick = (await screen.findByLabelText('Finish')) as HTMLSelectElement
    expect(pick.value).toBe('')
    expect([...pick.options].map((o) => o.textContent)).toEqual(['The style’s own (Cinematic)', ...FINISHES.map((f) => f.label)])
    expect(pick.title).toMatch(/^How the 3D picture is finished: a soft glow, and the subject in focus/)
    expect(screen.queryByText(/^Finish: /)).toBeNull()
    expect(screen.getByText(/Another finish renders it again from the same drawing, with no AI\./)).toBeTruthy()
    fireEvent.change(pick, { target: { value: 'clean' } })
    await waitFor(() => expect(st().scenes[0].visual).toEqual({ kind: 'drawn', prompt: 'A lamp turns on', code: 'x', assetId: 'as_1', style: 'studio3d', shot: 'orbit', finish: 'clean' }))
    expect(screen.getByText('Finish: Clean')).toBeTruthy()
    expect((screen.getByLabelText('Finish') as HTMLSelectElement).title).toMatch(/^How the 3D picture is finished: sharp all over/)
    fireEvent.change(screen.getByLabelText('Finish'), { target: { value: '' } })
    await waitFor(() => expect(st().scenes[0].visual).toEqual({ kind: 'drawn', prompt: 'A lamp turns on', code: 'x', assetId: 'as_1', style: 'studio3d', shot: 'orbit' }))
    expect(screen.queryByText(/^Finish: /)).toBeNull()
  })

  it('each 3D style names its own; Blender has one too', async () => {
    show(review([drawnScene({ kind: 'drawn', prompt: 'A clay fox' })], 'clay3d'))
    expect([...((await screen.findByLabelText('Finish')) as HTMLSelectElement).options][0].textContent).toBe('The style’s own (Soft glow)')
    cleanup()
    show(review([drawnScene({ kind: 'drawn', prompt: 'A city' })], 'isometric3d'))
    expect([...((await screen.findByLabelText('Finish')) as HTMLSelectElement).options][0].textContent).toBe('The style’s own (Clean)')
    cleanup()
    show(review([drawnScene({ kind: 'drawn', prompt: 'A bottle' })], 'blender'))
    expect([...((await screen.findByLabelText('Finish')) as HTMLSelectElement).options][0].textContent).toBe('The style’s own (Soft glow)')
  })

  it('no Finish for a 2D drawing or motion graphics, and a finish kept from a 3D video isn’t shown there', async () => {
    show(review([drawnScene({ kind: 'drawn', prompt: 'A lamp', code: 'x', assetId: 'as_1', finish: 'clean' })], 'clean'))
    await screen.findByLabelText('Shot')
    expect(screen.queryByLabelText('Finish')).toBeNull()
    expect(screen.queryByText(/^Finish: /)).toBeNull()
    expect(screen.queryByText(/Another finish renders it again/)).toBeNull()
    cleanup()
    show(review([drawnScene({ kind: 'drawn', prompt: 'Sales grow' })], 'lottie'))
    await screen.findByLabelText('Shot')
    expect(screen.queryByLabelText('Finish')).toBeNull()
  })
})

describe('Help on the finish', () => {
  it('lists every finish and says what changing one costs', () => {
    useEditor.getState().load({ project: createProject({ id: 'p1', name: 'Film' }), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    useEditor.getState().set({ shortcutsOpen: true })
    render(<HelpDialog />, { wrapper: MemoryRouter })
    const dlg = screen.getByRole('dialog', { name: 'Help' })
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Shots, finish and the beat' }))
    const text = within(dlg).getByRole('tabpanel', { name: 'Shots, finish and the beat' }).textContent ?? ''
    for (const f of FINISHES) expect(text).toContain(`${f.label}:`)
    expect(text).toMatch(/3D studio is Cinematic, 3D clay, 3D chart and Blender glow softly, 3D isometric stays Clean/)
    expect(text).toMatch(/renders that scene again from the same drawing at the next assembly: no AI and no cost/)
  })
})
