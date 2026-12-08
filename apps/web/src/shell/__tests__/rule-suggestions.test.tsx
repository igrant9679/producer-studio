// "Memory", part 4c: rules suggested from corrections, in the browser. Each place a person corrects the AI keeps the
// correction (the rewrite box's own words and quick choices, Voice Studio's writer, a brief's notes, a kind of graphic
// turned off in Add graphics) and shows the rule it suggests where it was made; Save as a rule… saves it (putting the
// suggestion aside), Not now puts it aside; the rules page lists what is waiting, and a viewer is offered nothing.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addAsset, addItem, createProject, createVideoItem, type Asset, type Beat, type BeatPlan, type Job, type Project, type RuleSuggestion, type ScriptScene, type SpaceRule, type Transcript, type TranscriptWord, type User, type Workspace } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { GraphicsHost, openGraphics, useGraphics } from '../../editor/GraphicsOverFootage'
import { useEditor } from '../../editor/store'
import { api } from '../../lib/api'
import { graphicsApi } from '../../lib/graphicsApi'
import { rulesApi } from '../../lib/rulesApi'
import { useSession } from '../../lib/session'
import VoiceStudio from '../pages/VoiceStudio'
import ProducerWizard from '../producer/ProducerWizard'
import { initialState, type WizardState } from '../producer/wizardLogic'
import { markDraftSaved, runGenerate, useWizard } from '../producer/wizardStore'
import { RulesSettings } from '../rules/RulesSettings'
import { useTtsDraft } from '../voicestudio/ttsDraft'

vi.mock('../voicestudio/MyVoices', () => ({ MyVoices: () => <div>My voices panel</div> }))
vi.setConfig({ testTimeout: 60_000 })

const me: User = { id: 'u_me', email: 'sam@example.com', name: 'Sam', avatarColor: '#ffc24d', createdAt: 0 }
const crew: Workspace = { id: 'ws_a', name: 'Edit crew', role: 'editor', personal: false, memberCount: 3 }
const review: Workspace = { id: 'ws_r', name: 'Client review', role: 'viewer', personal: false, memberCount: 3 }

const suggestion = (o: Partial<RuleSuggestion> = {}): RuleSuggestion => ({ id: 'c3', kind: 'note', text: 'Keep the narration short.', where: 'writing', times: 2, projects: ['Spring tour'], ids: ['c3', 'c1'], lastAt: Date.now(), ...o })
const rule = (o: Partial<SpaceRule> = {}): SpaceRule => ({ id: 'r9', text: 'Keep the narration short.', where: 'writing', on: true, createdBy: 'u_me', createdByName: 'Sam', createdAt: Date.now(), updatedAt: 0, ...o })

beforeEach(() => {
  sessionStorage.clear()
  Element.prototype.scrollTo ??= () => undefined
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  useSession.setState({ status: 'ready', user: me, workspaces: [crew, review], workspaceId: 'ws_a' })
  vi.spyOn(rulesApi, 'list').mockResolvedValue({ rules: [], canAdd: true })
})
afterEach(() => {
  act(() => useGraphics.setState({ open: false }))
  cleanup()
  vi.restoreAllMocks()
})

describe('Settings → Rules for the AI: suggested from your corrections', () => {
  it('Save as a rule… saves it where it applies and puts the suggestion aside; the card goes once the box is closed', async () => {
    const sg = suggestion({ id: 'c9', kind: 'graphic-off', graphic: 'list', where: 'graphics', text: 'Don’t put list cards over the footage.', times: 3, projects: ['A', 'B', 'C'], ids: ['c9', 'c5', 'c2'] })
    vi.spyOn(rulesApi, 'suggestions').mockResolvedValue({ suggestions: [sg] })
    const add = vi.spyOn(rulesApi, 'add').mockResolvedValue({ rule: rule({ text: sg.text, where: 'graphics' }) })
    render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    const card = await screen.findByRole('status', { name: 'A rule suggested from your corrections' })
    expect(card.textContent).toContain('You’ve turned off list cards in 3 videos: “A”, “B” and “C”.')
    expect(card.textContent).toContain('“Don’t put list cards over the footage.” (graphics)')
    fireEvent.click(within(card).getByRole('button', { name: /Save as a rule…/ }))
    const box = await screen.findByRole('dialog', { name: 'Save as a rule' })
    expect((within(box).getByLabelText('The rule') as HTMLTextAreaElement).value).toBe(sg.text)
    expect(within(box).getByRole('radio', { name: 'Graphics' }).getAttribute('aria-checked')).toBe('true')
    await act(async () => fireEvent.click(within(box).getByRole('button', { name: /Save the rule/ })))
    expect(add).toHaveBeenCalledWith('ws_a', { text: sg.text, where: 'graphics', from: { source: 'suggestion', projectName: 'A' }, corrections: ['c9', 'c5', 'c2'] })
    // the box says it is saved, the card waits behind it
    await screen.findByText(/Every AI in this space follows it from now on/)
    expect(screen.getByRole('status', { name: 'A rule suggested from your corrections' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(screen.queryByRole('status', { name: 'A rule suggested from your corrections' })).toBeNull())
    // and the new rule is on the page
    expect(screen.getByText(sg.text).closest('li')).toBeTruthy()
  })

  it('Not now puts it aside; a viewer is offered none', async () => {
    vi.spyOn(rulesApi, 'suggestions').mockResolvedValue({ suggestions: [suggestion()] })
    const dismiss = vi.spyOn(rulesApi, 'dismiss').mockResolvedValue({ ok: true })
    const { unmount } = render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    const card = await screen.findByRole('status', { name: 'A rule suggested from your corrections' })
    expect(card.textContent).toContain('You’ve asked for this twice, in “Spring tour”.')
    await act(async () => fireEvent.click(within(card).getByRole('button', { name: 'Not now' })))
    expect(dismiss).toHaveBeenCalledWith('ws_a', ['c3', 'c1'])
    expect(screen.queryByRole('status', { name: 'A rule suggested from your corrections' })).toBeNull()
    unmount()
    useSession.setState({ workspaceId: 'ws_r' })
    vi.mocked(rulesApi.list).mockResolvedValue({ rules: [], canAdd: false })
    const asked = vi.mocked(rulesApi.suggestions)
    asked.mockClear()
    render(<MemoryRouter><RulesSettings /></MemoryRouter>)
    await screen.findByText(/No rules yet/)
    expect(asked).not.toHaveBeenCalled()
    expect(screen.queryByRole('status', { name: 'A rule suggested from your corrections' })).toBeNull()
  })
})

// ---- the rewrite box and a brief's notes (Producer) ----
const scene = (id: string): ScriptScene => ({ id, title: id, headline: `Headline ${id}`, narration: `Narration for ${id}`, footage: [] })
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const job = (over: Partial<Job> = {}): Job<any> => ({ id: 'j1', kind: 'ai.produce.script', status: 'done', progress: 1, message: 'Done', workspaceId: 'ws_a', projectId: 'p1', result: {}, createdAt: 0, updatedAt: 0, ...over })
function wizard(over: Partial<WizardState> = {}): WizardState {
  const base = initialState()
  return { ...base, projectId: 'p1', workspaceId: 'ws_a', step: 'review', scenes: [scene('s01'), scene('s02')], brief: { ...base.brief, title: 'Spring tour', template: 'studio-dark' }, draft: { state: 'saved' }, ...over }
}
function wizardMocks() {
  vi.spyOn(api, 'templates').mockResolvedValue([])
  vi.spyOn(api, 'voices').mockResolvedValue([])
  vi.spyOn(api, 'brand').mockResolvedValue({ name: 'A', colors: [], fonts: { headline: 'Inter', body: 'Inter' } })
  vi.spyOn(api, 'saveProducerDraft').mockResolvedValue({ version: 9 })
  vi.spyOn(api, 'project').mockRejectedValue(new Error('not in this test'))
}

describe('Producer: the rewrite box and the brief’s notes', () => {
  it('a quick rewrite and the person’s own words are kept for the scene; the rule suggested shows under that narration', async () => {
    wizardMocks()
    vi.spyOn(api, 'write').mockImplementation(async (_b, onDelta) => {
      onDelta('Short now.')
      return {}
    })
    const correct = vi.spyOn(rulesApi, 'correct').mockResolvedValueOnce({ kept: 1 }).mockResolvedValueOnce({ kept: 1, suggestion: suggestion() })
    const s = wizard()
    markDraftSaved(s)
    useWizard.getState().replace(s)
    render(
      <MemoryRouter initialEntries={['/producer/p1']}>
        <Routes>
          <Route path="/producer/:projectId" element={<ProducerWizard />} />
        </Routes>
      </MemoryRouter>,
    )
    const [first, second] = await screen.findAllByRole('button', { name: /Rewrite with AI/ })
    fireEvent.click(first)
    await act(async () => fireEvent.click(await screen.findByRole('button', { name: 'Shorter' })))
    await waitFor(() => expect(correct).toHaveBeenCalledTimes(1))
    expect(correct).toHaveBeenLastCalledWith('ws_a', { kind: 'note', text: 'Keep the narration short.', where: 'writing', occasion: 'p1|s01', from: { source: 'rewrite', projectId: 'p1', projectName: 'Spring tour' } })
    expect(screen.queryByRole('status', { name: 'A rule suggested from your corrections' })).toBeNull()
    fireEvent.click(second)
    fireEvent.change(await screen.findByPlaceholderText('Or tell it what to change…'), { target: { value: 'make it shorter' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Rewrite$/ })))
    await waitFor(() => expect(correct).toHaveBeenCalledTimes(2))
    expect(correct.mock.calls[1][1]).toMatchObject({ kind: 'note', text: 'make it shorter', occasion: 'p1|s02' })
    const card = await screen.findByRole('status', { name: 'A rule suggested from your corrections' })
    // under the second scene's narration, where it was asked
    expect(card.closest('.ps-scene')!.querySelector('textarea')!.id).toBe('nar-s02')
  })

  it('a brief’s notes are kept when the script is written from it, and a rule suggested shows on the review step', async () => {
    wizardMocks()
    const done = job({ result: { script: { scenes: [scene('s01')] } } })
    vi.spyOn(api, 'produceScript').mockResolvedValue(done)
    vi.spyOn(api, 'job').mockResolvedValue(done)
    const correct = vi.spyOn(rulesApi, 'correct').mockResolvedValue({ kept: 1, suggestion: suggestion({ text: 'End every video by asking people to book a demo.' }) })
    const s = wizard({ step: 'brief', scenes: [], brief: { ...wizard().brief, notes: '  End every video by asking people to book a demo.  ' } })
    markDraftSaved(s)
    useWizard.getState().replace(s)
    await runGenerate('ws_a')
    expect(useWizard.getState().s.step).toBe('review')
    await waitFor(() => expect(useWizard.getState().s.notesSuggestion?.text).toBe('End every video by asking people to book a demo.'))
    expect(correct).toHaveBeenCalledWith('ws_a', { kind: 'note', text: 'End every video by asking people to book a demo.', where: 'writing', occasion: 'p1', from: { source: 'brief', projectId: 'p1', projectName: 'Spring tour' } })
    render(
      <MemoryRouter initialEntries={['/producer/p1']}>
        <Routes>
          <Route path="/producer/:projectId" element={<ProducerWizard />} />
        </Routes>
      </MemoryRouter>,
    )
    const card = await screen.findByRole('status', { name: 'A rule suggested from your corrections' })
    expect(card.textContent).toContain('“End every video by asking people to book a demo.”')
  })
})

describe('Voice Studio’s writer', () => {
  it('what the person asks for is kept for this script; the rule suggested shows below', async () => {
    useTtsDraft.getState().set({ text: '', name: '' })
    vi.spyOn(api, 'assets').mockResolvedValue([])
    vi.spyOn(api, 'voices').mockResolvedValue([])
    vi.spyOn(api, 'brand').mockResolvedValue({ name: 'Me', colors: [], fonts: { headline: 'Inter', body: 'Inter' } })
    vi.spyOn(api, 'write').mockImplementation(async (_b, onDelta) => {
      onDelta('Hello there.')
      return {}
    })
    const correct = vi.spyOn(rulesApi, 'correct').mockResolvedValue({ kept: 1, suggestion: suggestion({ text: 'a warm greeting', projects: [] }) })
    render(<MemoryRouter initialEntries={['/voice']}><VoiceStudio /></MemoryRouter>)
    const ta = screen.getByLabelText('Voiceover script') as HTMLTextAreaElement
    ta.focus()
    fireEvent.change(ta, { target: { value: '/', selectionStart: 1, selectionEnd: 1 } })
    const dlg = await screen.findByRole('dialog', { name: 'AI writer' })
    fireEvent.change(within(dlg).getByRole('textbox', { name: 'What should it say?' }), { target: { value: 'a warm greeting' } })
    await act(async () => fireEvent.click(within(dlg).getByRole('button', { name: /^Write$/ })))
    await waitFor(() => expect(correct).toHaveBeenCalledTimes(1))
    const [ws, body] = correct.mock.calls[0]
    expect(ws).toBe('ws_a')
    expect(body).toMatchObject({ kind: 'note', text: 'a warm greeting', where: 'writing', from: { source: 'voice-studio' } })
    expect((body as { occasion: string }).occasion).toMatch(/^vs-/)
    const card = await screen.findByRole('status', { name: 'A rule suggested from your corrections' })
    expect(card.textContent).toContain('You’ve asked for this twice.')
  })
})

// ---- Add graphics: a kind turned off ----
function said(script: string, t0 = 0.4): TranscriptWord[] {
  let t = t0
  return script.split(/\s+/).map((w) => {
    const word = { w, start: t, end: t + 0.3 }
    t += 0.35
    return word
  })
}
const words = said('Hello and welcome to the show today. Last year forty percent of customers renewed their plan with us. Our product is called Data 360 and it is new.')
const transcript: Transcript = { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] }
function project(): Project {
  const asset: Asset = { id: 'a', kind: 'video', name: 'me.mp4', src: '/demo/me.mp4', duration: 40, width: 1920, height: 1080, hasAudio: true, transcript }
  return addItem(addAsset(createProject({ id: 'p1', name: 'Launch video', width: 1920, height: 1080 }), asset), createVideoItem(asset, 0, { id: 'va', duration: 40, in: 0 }))
}

describe('Add graphics: a kind of graphic turned off', () => {
  it('every one of a kind left off is kept as a correction for this video, and the rule suggested shows on Done', async () => {
    let sent: { lines: Array<{ start: number; end: number; text: string }> } | null = null
    vi.spyOn(api, 'recordingGraphicsPlan').mockImplementation(async (body) => {
      sent = body
      return { id: 'jg', status: 'queued', progress: 0, message: 'Queued' } as never
    })
    vi.spyOn(api, 'job').mockImplementation(async () => {
      const num = sent!.lines.find((l) => l.text.startsWith('Last'))!
      const term = sent!.lines.find((l) => l.text.startsWith('Our'))!
      const beats: Beat[] = [
        { id: 'b1', start: num.start, end: num.end, graphic: { kind: 'stat', value: '40%', label: 'renewed' }, why: 'a number', on: true, from: 'ai' },
        { id: 'b2', start: term.start, end: term.end, graphic: { kind: 'term', text: 'Data 360' }, why: 'a name', on: false, from: 'ai' },
      ]
      const plan: BeatPlan = { beats }
      return { id: 'jg', status: 'done', progress: 1, result: { plan, sounds: [], framing: null } } as unknown as Job as never
    })
    vi.spyOn(api, 'brand').mockResolvedValue({ name: 'Kit', colors: ['#fafafa', '#0055ff', '#111111'], fonts: { headline: 'Poppins', body: 'Inter' } } as never)
    // the library answers after the suggestion: the note it adds must not wipe the card
    vi.spyOn(graphicsApi, 'keep').mockImplementation(() => new Promise((r) => setTimeout(() => r({ added: 1, used: 0, full: 0 }), 60)))
    const sg = suggestion({ id: 'c7', kind: 'graphic-off', graphic: 'term', where: 'graphics', text: 'Don’t put word cards over the footage.', times: 3, projects: ['Launch video', 'B', 'C'], ids: ['c7', 'c4', 'c1'] })
    const correct = vi.spyOn(rulesApi, 'correct').mockResolvedValue({ kept: 1, suggestion: sg })
    useEditor.getState().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'ws_a' })
    render(<MemoryRouter><GraphicsHost /></MemoryRouter>)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Put the graphic on' })))
    await within(dialog).findByText(/1 graphic added/)
    await waitFor(() => expect(correct).toHaveBeenCalledTimes(1))
    expect(correct).toHaveBeenCalledWith('ws_a', { kind: 'graphic-off', graphics: ['term'], occasion: 'p1', from: { projectId: 'p1', projectName: 'Launch video' } })
    const card = await within(dialog).findByRole('status', { name: 'A rule suggested from your corrections' })
    expect(card.textContent).toContain('You’ve turned off word cards in 3 videos: “Launch video”, “B” and “C”.')
    // the library note and the suggestion both stay
    await within(dialog).findByText(/1 new in your space’s graphics library/)
    expect(within(dialog).getByRole('status', { name: 'A rule suggested from your corrections' })).toBeTruthy()
  })
})
