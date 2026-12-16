// "Motion-graphics breadth", part 5a: named shots. A drawn scene in Producer's script has a Shot choice beside "On
// screen" (the writer's pick, or Producer's), offering only the shots the video's drawing style can use; changing it
// drops the drawing so the scene is drawn again; the scene says its shot; the editor's Help explains them.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { SHOTS, createProject, type ScriptScene, type Workspace } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HelpDialog } from '../../editor/Dialogs'
import { useEditor } from '../../editor/store'
import { api } from '../../lib/api'
import { brandApi } from '../../lib/brandApi'
import { useSession } from '../../lib/session'
import ProducerWizard from '../producer/ProducerWizard'
import { VISUAL_KIND_INFO, withPrompt, withShot } from '../producer/sceneVisuals'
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
const review = (scenes: ScriptScene[], drawingStyle = 'clean'): WizardState => {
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

describe('a drawn scene’s shot', () => {
  it('a new shot drops the drawing so it is drawn again; a new note keeps the shot', () => {
    const made = { kind: 'drawn' as const, prompt: 'A lamp', code: 'x', assetId: 'as_1', style: 'clean', shot: 'orbit' }
    expect(withShot(made, 'orbit')).toBe(made)
    expect(withShot(made, 'push-in')).toEqual({ kind: 'drawn', prompt: 'A lamp', shot: 'push-in' })
    expect(withShot(made, '')).toEqual({ kind: 'drawn', prompt: 'A lamp' })
    expect(withPrompt(made, 'A lamp')).toBe(made)
    expect(withPrompt(made, 'A desk lamp')).toEqual({ kind: 'drawn', prompt: 'A desk lamp', shot: 'orbit' })
    expect(withPrompt({ kind: 'drawn', prompt: 'A lamp' }, 'A desk lamp')).toEqual({ kind: 'drawn', prompt: 'A desk lamp' })
  })

  it('shows the writer’s pick, what it does, and the scene says its shot; another pick or Producer’s choice is kept', async () => {
    show(review([drawnScene({ kind: 'drawn', prompt: 'A lamp turns on', code: 'x', assetId: 'as_1', shot: 'orbit' })]))
    const pick = (await screen.findByLabelText('Shot')) as HTMLSelectElement
    expect(pick.value).toBe('orbit')
    expect([...pick.options].map((o) => o.textContent)).toEqual(['Let Producer choose', ...SHOTS.map((s) => s.label)])
    expect(screen.getByText('The camera circles the object to show it from around.')).toBeTruthy()
    expect(screen.getByText('Shot: Orbit')).toBeTruthy()
    expect(screen.getByText(/kept while this description and shot stay the same/)).toBeTruthy()
    fireEvent.change(pick, { target: { value: 'push-in' } })
    await waitFor(() => expect(st().scenes[0].visual).toEqual({ kind: 'drawn', prompt: 'A lamp turns on', shot: 'push-in' }))
    expect(screen.getByText('Shot: Push in')).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Shot'), { target: { value: '' } })
    await waitFor(() => expect(st().scenes[0].visual).toEqual({ kind: 'drawn', prompt: 'A lamp turns on' }))
    expect(screen.queryByText(/^Shot: /)).toBeNull()
    // the note can change and the shot stays
    fireEvent.change(screen.getByLabelText('Shot'), { target: { value: 'hero' } })
    fireEvent.change(screen.getByLabelText('What the animation shows'), { target: { value: 'A lamp lights the room' } })
    await waitFor(() => expect(st().scenes[0].visual).toEqual({ kind: 'drawn', prompt: 'A lamp lights the room', shot: 'hero' }))
  })

  it('offers only the shots the video’s drawing style can use; one it can’t is Producer’s choice', async () => {
    show(review([drawnScene({ kind: 'drawn', prompt: 'Sales grow', shot: 'orbit' })], 'lottie'))
    const pick = (await screen.findByLabelText('Shot')) as HTMLSelectElement
    expect([...pick.options].map((o) => o.textContent)).toEqual(['Let Producer choose', 'Build up', 'Count up', 'Side by side', 'Follow the path', 'Hero'])
    expect(pick.value).toBe('')
    expect(screen.queryByText(/^Shot: /)).toBeNull()
    // and says nothing of the orbit: the scene is described as any drawn scene is
    expect(screen.queryByText('The camera circles the object to show it from around.')).toBeNull()
    expect(screen.getByText(VISUAL_KIND_INFO.drawn.hint)).toBeTruthy()
  })

  it('no Shot choice for a scene that isn’t drawn', async () => {
    show(review([{ ...drawnScene({ kind: 'drawn', prompt: 'p' }), visual: { kind: 'motion', points: ['One'] } }]))
    await screen.findByLabelText('On screen')
    expect(screen.queryByLabelText('Shot')).toBeNull()
  })
})

describe('Help on shots', () => {
  it('lists every shot and says how to change one', () => {
    useEditor.getState().load({ project: createProject({ id: 'p1', name: 'Film' }), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    useEditor.getState().set({ shortcutsOpen: true })
    render(<HelpDialog />, { wrapper: MemoryRouter })
    const dlg = screen.getByRole('dialog', { name: 'Help' })
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Shots, finish and the beat' }))
    const panel = within(dlg).getByRole('tabpanel', { name: 'Shots, finish and the beat' })
    const text = panel.textContent ?? ''
    for (const s of SHOTS) expect(text).toContain(`${s.label}:`)
    expect(text).toMatch(/never the same shot twice in a row/)
    expect(text).toMatch(/Let Producer choose/)
    expect(text).toMatch(/Push in, Pull back and Orbit aren’t offered/)
  })
})
