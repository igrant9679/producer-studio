// The rough cut (step 39) in the wizard: a video from an idea is watched before it is paid for, changed where it is
// wrong, and only then made. The player is a stand-in (it draws the real timeline; roughCut.test covers what is in it).
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RoughCutView, ScriptScene, Workspace } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api, HttpError } from '../../lib/api'
import { brandApi } from '../../lib/brandApi'
import { useSession } from '../../lib/session'
import ProducerWizard from '../producer/ProducerWizard'
import { useRough } from '../producer/roughStore'
import { canShowStep, defaultBrief, initialState, stepsFor, type WizardState } from '../producer/wizardLogic'
import { markDraftSaved, runRough, useWizard } from '../producer/wizardStore'

vi.setConfig({ testTimeout: 60_000 })
const player = vi.hoisted(() => ({ time: undefined as ((t: number) => void) | undefined, sought: [] as number[] }))
vi.mock('../producer/RoughPlayer', async () => {
  const { forwardRef, useImperativeHandle } = await import('react')
  return {
    RoughPlayer: forwardRef((p: { onTime: (t: number) => void }, ref) => {
      player.time = p.onTime
      useImperativeHandle(ref, () => ({ pause: () => undefined, seek: (t: number) => { player.sought.push(t); p.onTime(t) } }))
      return <div data-testid="player" />
    }),
  }
})

const team: Workspace = { id: 'ws_a', name: 'Team A', role: 'editor', personal: false, memberCount: 3 }
const scenes: ScriptScene[] = [
  { id: 's01', title: 'Hook', headline: 'Meet the bee', narration: 'A bee visits a thousand flowers.', footage: [], visual: { kind: 'motion', points: [] } },
  { id: 's02', title: 'How', headline: 'It carries pollen', narration: 'It lands and it drinks.', footage: [], visual: { kind: 'drawn', prompt: 'A bee flies' } },
  { id: 's03', title: 'Close', headline: 'Plant a flower', narration: 'Plant one this week.', footage: [], visual: { kind: 'motion', points: [] } },
]
const state = (over: Partial<WizardState> = {}): WizardState => {
  const base = initialState()
  return { ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'review', scenes, brief: { ...defaultBrief(), title: 'Bees', source: 'idea', idea: 'Why bees matter' }, ...over }
}
const viewOf = (sc = scenes, brief = state().brief): RoughCutView =>
  ({ rough: { at: 1, brief, scenes: sc, sketches: {} }, project: { id: 'p1', tracks: [] }, scenes: sc.map((s, i) => ({ id: s.id, start: i * 5, end: (i + 1) * 5, ...(s.visual?.kind === 'drawn' ? { sketch: true, picture: 'data:image/svg+xml,x' } : {}) })) }) as unknown as RoughCutView
const job = (kind: string, result: unknown) => ({ id: `job_${kind}`, kind, status: 'done', progress: 1, result, createdAt: 0, updatedAt: 1 })
const st = () => useWizard.getState().s
const show = (s: WizardState) => {
  markDraftSaved(s)
  useWizard.getState().replace(s)
  return render(
    <MemoryRouter initialEntries={[`/producer/p1?step=${s.step}`]}>
      <Routes>
        <Route path="/producer/new" element={<ProducerWizard />} />
        <Route path="/producer/:projectId" element={<ProducerWizard />} />
      </Routes>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  sessionStorage.clear()
  player.sought.length = 0
  useRough.getState().clear()
  useSession.setState({ status: 'ready', workspaces: [team], workspaceId: 'ws_a' })
  vi.spyOn(api, 'templates').mockResolvedValue([])
  vi.spyOn(api, 'voices').mockResolvedValue([])
  vi.spyOn(api, 'saveProducerDraft').mockResolvedValue({ version: 9 })
  vi.spyOn(api, 'project').mockRejectedValue(new Error('not in this test'))
  vi.spyOn(api, 'musicLibrary').mockResolvedValue([])
  vi.spyOn(api, 'clipLibrary').mockResolvedValue([])
  vi.spyOn(api, 'produceCapabilities').mockResolvedValue({ stock: false, kinds: ['motion', 'diagram', 'drawn'], maxAiClips: 3 })
  vi.spyOn(brandApi, 'kits').mockResolvedValue({ items: [] } as never)
  vi.spyOn(api, 'roughCut').mockResolvedValue(viewOf())
  vi.spyOn(api, 'produceRough').mockResolvedValue(job('rough', { scenes }) as never)
  vi.spyOn(api, 'job').mockImplementation(async (id) => job(id.slice(4), { scenes }) as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('the step', () => {
  it('is for a video from an idea only, and needs a script', () => {
    expect(stepsFor(state()).map((x) => x.id)).toContain('rough')
    expect(stepsFor(state({ brief: { ...defaultBrief(), title: 'T' } })).map((x) => x.id)).not.toContain('rough')
    expect(canShowStep(state(), 'rough')).toBe(true)
    expect(canShowStep(state({ scenes: [] }), 'rough')).toBe(false)
  })

  it('Review offers it first; assembling straight away is still there', async () => {
    show(state())
    const see = await screen.findByRole('button', { name: /See a rough cut/ })
    expect(see.className).toContain('primary')
    expect(screen.getByRole('button', { name: 'Assemble video' }).className).not.toContain('primary')
    fireEvent.click(see)
    await screen.findByText('Watch the rough cut')
    expect(api.produceRough).toHaveBeenCalledTimes(1)
    expect(st().step).toBe('rough')
  })
})

describe('watching it', () => {
  it('changes the scene on screen as the comment asks, with Undo', async () => {
    const revise = vi.spyOn(api, 'produceRevise').mockResolvedValue({ scene: { ...scenes[1], narration: 'It drinks.' }, changed: 'The line is shorter.' })
    show(state({ step: 'rough' }))
    await screen.findByText('Watch the rough cut')
    fireEvent.click(screen.getByRole('button', { name: /Go to scene 2/ }))
    expect(player.sought).toEqual([6.5])
    const box = screen.getByLabelText(/What should change at .* in scene 2\?/)
    fireEvent.change(box, { target: { value: 'Shorter' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change the scene' }))
    await screen.findByText('The line is shorter.')
    expect(revise.mock.calls[0]![0]).toMatchObject({ projectId: 'p1', sceneId: 's02', comment: 'Shorter', at: 1.5 })
    expect(st().scenes[1]!.narration).toBe('It drinks.')
    expect(screen.getByText('1 scene changed since this rough cut.')).toBeTruthy()
    expect(screen.getByText('Changed')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }))
    expect(st().scenes[1]!.narration).toBe('It lands and it drinks.')
    expect(screen.queryByText(/since this rough cut/)).toBeNull()
  })

  it('a comment that fails is kept, with why', async () => {
    vi.spyOn(api, 'produceRevise').mockRejectedValue(new Error('The AI is busy'))
    show(state({ step: 'rough' }))
    await screen.findByText('Watch the rough cut')
    const box = screen.getByLabelText(/What should change/) as HTMLTextAreaElement
    fireEvent.change(box, { target: { value: 'Shorter' } })
    fireEvent.click(screen.getByRole('button', { name: 'Change the scene' }))
    expect((await screen.findByRole('alert')).textContent).toContain('The AI is busy')
    expect(box.value).toBe('Shorter')
    expect(st().scenes).toEqual(scenes)
  })

  it('drops a scene, says so, and updates the rough cut with what is left', async () => {
    show(state({ step: 'rough' }))
    await screen.findByText('Watch the rough cut')
    fireEvent.click(screen.getByRole('button', { name: 'Drop scene 2' }))
    expect(screen.getByText('1 scene dropped since this rough cut.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Update the rough cut/ }))
    await waitFor(() => expect(api.produceRough).toHaveBeenCalledTimes(1))
    expect(vi.mocked(api.produceRough).mock.calls[0]![0].scenes.map((s) => s.id)).toEqual(['s01', 's03'])
  })

  it('Make it assembles the script as it is now', async () => {
    const assemble = vi.spyOn(api, 'produceAssemble').mockResolvedValue(job('assemble', { version: 4 }) as never)
    show(state({ step: 'rough' }))
    await screen.findByText('Watch the rough cut')
    fireEvent.click(screen.getByRole('button', { name: /Make it/ }))
    await waitFor(() => expect(assemble).toHaveBeenCalledTimes(1))
    expect(assemble.mock.calls[0]![0].scenes.map((s) => s.id)).toEqual(['s01', 's02', 's03'])
  })
})

describe('making it', () => {
  it('says why it wasn’t made, and offers to try again', async () => {
    vi.mocked(api.produceRough).mockRejectedValueOnce(new Error('Your space is out of room'))
    show(state({ step: 'rough' }))
    await runRough()
    expect((await screen.findByRole('alert')).textContent).toBe('Your space is out of room')
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await screen.findByText('Watch the rough cut')
  })

  it('follows the one already being made in another tab', async () => {
    vi.mocked(api.produceRough).mockRejectedValueOnce(new HttpError(409, { error: 'A rough cut is being made', details: { reason: 'rough', jobId: 'job_rough' } } as never))
    useWizard.getState().replace(state())
    await runRough()
    expect(st().run).toMatchObject({ status: 'done', phase: 'rough' })
    expect(api.produceRough).toHaveBeenCalledTimes(1)
  })
})
