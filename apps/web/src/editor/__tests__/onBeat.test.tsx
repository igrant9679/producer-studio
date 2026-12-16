// "Motion-graphics breadth", part 5c: reveals on the beat, from the editor. The music clip's panel has the switch
// (off puts every part back on its word, on lands them on the beat) and a Retime button; its menu has "Retime to the
// music", which moves only the reveals Producer placed and leaves a hand-moved one where it was put. Clips that aren't
// music, or projects with no reveals, show neither. The brief has the switch beside the music; a drawn scene says it
// keeps the timing it was drawn with; Help explains it.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { addAsset, addItem, createAudioItem, createProject, createTextItem, createTrack, createVideoItem, findItem, type Asset, type Item, type Project, type ScriptScene, type Workspace } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { brandApi } from '../../lib/brandApi'
import { useSession } from '../../lib/session'
import ProducerWizard from '../../shell/producer/ProducerWizard'
import { forgetLibraryLists } from '../../shell/producer/useLibrary'
import { initialState, type WizardState } from '../../shell/producer/wizardLogic'
import { markDraftSaved, useWizard } from '../../shell/producer/wizardStore'
import { HelpDialog } from '../Dialogs'
import { PropertiesPanel } from '../PropertiesPanel'
import { useEditor } from '../store'
import { Timeline } from '../Timeline'

vi.setConfig({ testTimeout: 120_000 })
const S = () => useEditor.getState()

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

/** A video with music (a beat every half second from 0.1 s) and three reveals Producer placed on their words. */
function project(opts: { handMoved?: boolean; trackName?: string; beats?: boolean } = {}): Project {
  let p = createProject({ id: 'p1' })
  const vid: Asset = { id: 'a', kind: 'video', name: 'a.mp4', src: '/api/media/a/source', duration: 20, width: 1920, height: 1080, hasAudio: true }
  const song: Asset = { id: 'm', kind: 'audio', name: 'Music', src: '/api/media/m/source', duration: 20, ...(opts.beats === false ? {} : { beats: { bpm: 120, times: Array.from({ length: 40 }, (_, i) => Math.round((0.1 + i * 0.5) * 1000) / 1000) } }) }
  p = addAsset(addAsset(p, vid), song)
  p = addItem(p, createVideoItem(vid, 0, { id: 'va', duration: 12 }))
  const reveal = (id: string, at: number, start = at): Item => ({ ...createTextItem(0, 'heading', { id, start, duration: 12 - start, text: id }), reveal: { at, off: 0, t: at, lo: 0.6, hi: 10.8 } })
  const texts = createTrack('text', { name: 'Text', items: [reveal('r1', 2.0), reveal('r2', 3.5, opts.handMoved ? 4.2 : 3.5), reveal('r3', 5.05)] })
  const music = createTrack('audio', { name: opts.trackName ?? 'Music', items: [createAudioItem(song, 0, { id: 'mu', duration: 12, name: 'Music' })] })
  return { ...p, tracks: [...p.tracks, texts, music], ai: { brief: { ...initialState().brief, music: 'ambient' } } as Project['ai'] }
}
const start = (id: string) => findItem(S().project, id)!.item.start
const load = (p: Project) => S().load({ project: p, version: 1, projectId: 'p1', demo: true })

describe('the music clip’s menu: Retime to the music', () => {
  it('moves the reveals Producer placed onto the beat; a hand-moved one stays where it was put', () => {
    load(project({ handMoved: true }))
    render(<Timeline />)
    act(() => useEditor.setState({ zoom: 80 }))
    fireEvent.contextMenu(document.querySelector('.tl-clip[data-item="mu"]')!, { clientX: 100, clientY: 100 })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Retime to the music' }))
    // 2.0 → 2.1 and 5.05 → 5.1 (beats 0.1 s and 0.05 s away); the moved one stays at 4.2
    expect(start('r1')).toBeCloseTo(2.1, 3)
    expect(start('r3')).toBeCloseTo(5.1, 3)
    expect(start('r2')).toBe(4.2)
    // its end kept, one undo step
    const r1 = findItem(S().project, 'r1')!.item
    expect(r1.start + r1.duration).toBeCloseTo(12, 3)
    expect(S().history.past.at(-1)?.label).toBe('Retime to the music')
  })

  it('not on a clip that isn’t music, nor in a project with no reveals', () => {
    load(project({ trackName: 'Voiceover', beats: false }))
    render(<Timeline />)
    fireEvent.contextMenu(document.querySelector('.tl-clip[data-item="mu"]')!, { clientX: 100, clientY: 100 })
    expect(screen.queryByRole('menuitem', { name: 'Retime to the music' })).toBeNull()
    cleanup()
    const none = project()
    load({ ...none, tracks: none.tracks.filter((t) => t.name !== 'Text') })
    render(<Timeline />)
    fireEvent.contextMenu(document.querySelector('.tl-clip[data-item="mu"]')!, { clientX: 100, clientY: 100 })
    expect(screen.queryByRole('menuitem', { name: 'Retime to the music' })).toBeNull()
  })
})

describe('the music clip’s panel: Time reveals to the music', () => {
  it('on by default; off puts every part back on its word (and the brief keeps it); on lands them on the beat again', () => {
    const p = project()
    // placed on the beat at assembly
    load({ ...p, tracks: p.tracks.map((t) => ({ ...t, items: t.items.map((i) => (i.id === 'r1' ? { ...i, start: 2.1, duration: 9.9, reveal: { ...i.reveal!, t: 2.1 } } : i)) })) })
    S().select(['mu'])
    render(<PropertiesPanel />)
    const sw = screen.getByRole('switch', { name: 'Time reveals to the music' }) as HTMLInputElement
    expect(sw.checked).toBe(true)
    expect(screen.getByRole('button', { name: 'Retime to the music' })).toBeTruthy()
    fireEvent.click(sw)
    expect(S().project.onBeat).toBe(false)
    expect(S().project.ai?.brief?.onBeat).toBe(false)
    expect(start('r1')).toBe(2)
    expect(screen.queryByRole('button', { name: 'Retime to the music' })).toBeNull()
    fireEvent.click(screen.getByRole('switch', { name: 'Time reveals to the music' }))
    expect(S().project.onBeat).toBeUndefined()
    expect(S().project.ai?.brief?.onBeat).toBeUndefined()
    expect(start('r1')).toBeCloseTo(2.1, 3)
  })

  it('no section for a clip that isn’t music', () => {
    load(project({ trackName: 'Voiceover', beats: false }))
    S().select(['mu'])
    render(<PropertiesPanel />)
    expect(screen.queryByRole('switch', { name: 'Time reveals to the music' })).toBeNull()
  })
})

describe('the brief and the script', () => {
  const team: Workspace = { id: 'ws_a', name: 'Team A', role: 'editor', personal: false, memberCount: 3 }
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
  const base = initialState()

  it('the brief has the switch beside the music, on by default; none without music', async () => {
    show({ ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'brief', brief: { ...base.brief, title: 'Tour', template: 'studio-dark', music: 'ambient' } })
    const sw = (await screen.findByRole('switch', { name: 'Time reveals to the music' })) as HTMLInputElement
    expect(sw.checked).toBe(true)
    fireEvent.click(sw)
    expect(useWizard.getState().s.brief.onBeat).toBe(false)
    fireEvent.click(screen.getByRole('switch', { name: 'Time reveals to the music' }))
    expect(useWizard.getState().s.brief.onBeat).toBeUndefined()
    cleanup()
    show({ ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'brief', brief: { ...base.brief, title: 'Tour', template: 'studio-dark', music: 'off' } })
    await screen.findByText('Sound effects')
    expect(screen.queryByRole('switch', { name: 'Time reveals to the music' })).toBeNull()
  })

  it('a drawn scene drawn on the beat says it keeps that timing; one without says nothing of it', async () => {
    const scene = (beat?: boolean): ScriptScene => ({ id: 's01', title: 'Lamp', headline: 'The lamp', narration: 'Here it is.', footage: [], visual: { kind: 'drawn', prompt: 'A lamp', code: 'function draw(){}', assetId: 'as_d', ...(beat ? { beat } : {}) } })
    const b = { ...base.brief, source: 'idea' as const, title: 'Lamps', template: 'studio-dark', visualKinds: ['motion' as const, 'drawn' as const] }
    show({ ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'review', scenes: [scene(true)], scriptBrief: b, brief: b, draft: { state: 'saved' } })
    expect(await screen.findByText(/Drawn on the music’s beat: it keeps that timing until it’s drawn again\./)).toBeTruthy()
    cleanup()
    show({ ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'review', scenes: [scene()], scriptBrief: b, brief: b, draft: { state: 'saved' } })
    await screen.findByText(/Drawn at the last assembly/)
    expect(screen.queryByText(/Drawn on the music’s beat/)).toBeNull()
  })

  it('Help explains it under “Shots, finish and the beat”', () => {
    S().load({ project: createProject({ id: 'p1', name: 'Film' }), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    S().set({ shortcutsOpen: true })
    render(<HelpDialog />, { wrapper: MemoryRouter })
    const dlg = screen.getByRole('dialog', { name: 'Help' })
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Shots, finish and the beat' }))
    const text = within(dlg).getByRole('tabpanel', { name: 'Shots, finish and the beat' }).textContent ?? ''
    expect(text).toContain('Time reveals to the music')
    expect(text).toContain('Retime to the music')
    expect(text).toContain('at most 0.15 s')
  })

  it('Help lists the four newer drawing styles there (part 5d)', () => {
    S().load({ project: createProject({ id: 'p1', name: 'Film' }), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    S().set({ shortcutsOpen: true })
    render(<HelpDialog />, { wrapper: MemoryRouter })
    const dlg = screen.getByRole('dialog', { name: 'Help' })
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Shots, finish and the beat' }))
    const text = within(dlg).getByRole('tabpanel', { name: 'Shots, finish and the beat' }).textContent ?? ''
    expect(text).toContain('Four newer drawing styles')
    // maths in drawings (part 6a)
    expect(text).toContain('Maths in drawings')
    expect(text).toMatch(/Blackboard maths is a style made for it/)
    expect(text).toMatch(/every drawing style except Blender/)
    // physics in drawings (part 6b)
    expect(text).toContain('Physics in drawings')
    expect(text).toMatch(/move them with real physics/)
    expect(text).toMatch(/in the 2D styles and on the 3D stage, in every drawing style except Blender/)
    for (const s of ['Pixel art:', 'Neon:', 'Papercut:', '3D chart:']) expect(text).toContain(s)
    // a website as B-roll (part 6c), under Graphics over footage
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Graphics over footage' }))
    const gfx = within(dlg).getByRole('tabpanel', { name: 'Graphics over footage' }).textContent ?? ''
    expect(gfx).toContain('Showing a website')
    expect(gfx).toMatch(/This page is mine, or one I have the right to show: nothing is recorded without it/)
    expect(gfx).toMatch(/it never gets past either/)
    expect(gfx).toMatch(/Let your AI choose where it stops to have your AI read the page and the words instead \(a few cents\)/)
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Shots, finish and the beat' }))
    expect(text).not.toContain('Whiteboard:')
    expect(text).toContain('3D clay, 3D chart and Blender glow softly')
  })
})
