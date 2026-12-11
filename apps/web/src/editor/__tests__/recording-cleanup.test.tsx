// Clean up this recording (Edit my recording, part 1a): the dialog asks the server for the plan of the clip's part of
// the recording, lists every cut with its reason, lets a kind or a single cut be switched off, and applies the rest as
// one undo step. A clip that changed meanwhile is left alone.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { NEUTRAL_ADJUST, PUNCH, type VideoItem, addAsset, addItem, adjustToFilter, buildCutPlan, createAudioItem, createProject, createVideoItem, itemEnd, planCutSeconds, type Asset, type AssetRecord, type CutPlan, type Job, type Project, type SmartJobResult, type Transcript, type TranscriptWord } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { RecordingCleanupHost, openRecordingCleanup, startRecordingEdit, useRecordingCleanup } from '../RecordingCleanup'
import { useEditor } from '../store'

const S = () => useEditor.getState()

function said(script: string, t0 = 0.4): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let t = t0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    const pause = /^\|(\d+(?:\.\d+)?)$/.exec(tok)
    if (pause) {
      t += Number(pause[1])
      continue
    }
    out.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
    t += 0.35
  }
  return out
}
const words = said('Our price is ninety dollars. |1 Our price is ninety nine dollars a month. |1.5 That covers um everything.')
const transcript: Transcript = { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] }
const DURATION = 14

function project(): Project {
  const asset: Asset = { id: 'a', kind: 'video', name: 'me.mp4', src: '/demo/me.mp4', duration: DURATION, width: 1920, height: 1080, hasAudio: true, transcript }
  let p = addAsset(createProject({ id: 'p1' }), asset)
  p = addItem(p, createVideoItem(asset, 0, { id: 'va', duration: 10, in: 0 }))
  return p
}
const thePlan = (): CutPlan => buildCutPlan(transcript, { itemId: 'va', assetId: 'a', range: { start: 0, end: 10 } })
const toasts = () => useToasts.getState().toasts.map((t) => t.text)
/** Where the clip's pieces end: the timeline closes up behind each cut. */
const clipEnd = () => Math.max(0, ...S().project.tracks.flatMap((t) => t.items.map((i) => itemEnd(i))))

beforeEach(() => {
  localStorage.clear()
  useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: undefined } as never)
  useToasts.setState({ toasts: [] })
  useRecordingCleanup.setState({ itemId: null })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => useRecordingCleanup.setState({ itemId: null }))
  cleanup()
  vi.restoreAllMocks()
})

function mockPlan(plan: CutPlan) {
  const call = vi.spyOn(api, 'recordingCutPlan').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
  vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'done', progress: 1, result: { plan } } as unknown as Job as never)
  return call
}

describe('Clean up this recording', () => {
  it('asks for the plan of the part the clip shows, lists the cuts, and applies them as one undo step', async () => {
    const plan = thePlan()
    const call = mockPlan(plan)
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    expect(call).toHaveBeenCalledWith({ projectId: 'p1', itemId: 'va', assetId: 'a', start: 0, end: 10 })
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    const list = within(dialog).getByRole('list', { name: 'Cuts' })
    // the first take, the pauses and the "um"
    expect(within(list).getByText('Our price is ninety dollars.')).toBeTruthy()
    expect(within(list).getByText('“um”')).toBeTruthy()
    expect(within(list).getAllByRole('listitem')).toHaveLength(plan.cuts.length)
    const apply = within(dialog).getByRole('button', { name: `Apply ${plan.cuts.length} cuts` })
    const before = clipEnd()
    fireEvent.click(apply)
    // on to the second step
    await screen.findByText('Step 2 of 4: the sound')
    expect(S().history.past.at(-1)?.label).toBe('Clean up recording')
    expect(clipEnd()).toBeCloseTo(before - planCutSeconds(plan), 2)
    expect(toasts().at(-1)).toMatch(/^Cut \d+ stretches, .* in all\. Undo puts them back\.$/)
    act(() => S().undo())
    expect(clipEnd()).toBeCloseTo(before, 2)
  })

  it('zooms are off to start; a style chosen puts punch-ins on the cut pieces in the same undo step', async () => {
    const plan = thePlan()
    mockPlan(plan)
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    const zoom = within(dialog).getByRole('combobox', { name: /Zoom in at the cuts and key moments/ }) as HTMLSelectElement
    expect(zoom.value).toBe('none')
    fireEvent.change(zoom, { target: { value: 'quick' } })
    fireEvent.click(within(dialog).getByRole('button', { name: `Apply ${plan.cuts.length} cuts` }))
    await screen.findByText('Step 2 of 4: the sound')
    const pieces = S().project.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video') as VideoItem[]
    expect(pieces.length).toBeGreaterThan(1)
    // the first shot as it was, the next closer (after the jump cut, here inside the price said: the key moment's zoom)
    expect(pieces[0].transform.scale).toBe(1)
    expect([PUNCH.quick.cut, PUNCH.quick.moment]).toContain(pieces[1].transform.scale)
    expect(toasts().at(-1)).toMatch(/with quick punch-in zooms\. Undo puts them back\.$/)
    expect(S().history.past.at(-1)?.label).toBe('Clean up recording')
    act(() => S().undo())
    expect((S().project.tracks.flatMap((t) => t.items).find((i) => i.id === 'va') as VideoItem).transform.scale).toBe(1)
  })

  it('with no zoom chosen, the cut pieces keep their size', async () => {
    const plan = thePlan()
    mockPlan(plan)
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    fireEvent.click(within(dialog).getByRole('button', { name: `Apply ${plan.cuts.length} cuts` }))
    await screen.findByText('Step 2 of 4: the sound')
    const pieces = S().project.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video') as VideoItem[]
    expect(pieces.every((i) => i.transform.scale === 1 && !i.keyframes.scale)).toBe(true)
  })

  it('a kind switched off is not cut, and the total says how much will go', async () => {
    const plan = thePlan()
    mockPlan(plan)
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    const pauses = plan.cuts.filter((c) => c.kind === 'pause')
    expect(pauses.length).toBeGreaterThan(0)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /^Pauses/ }))
    const rest = new Set(plan.cuts.filter((c) => c.kind !== 'pause').map((c) => c.id))
    expect(within(dialog).getByText(/^Cuts .* of 10 s/).textContent).toContain(`${planCutSeconds(plan, rest).toFixed(1)} s`)
    const before = clipEnd()
    fireEvent.click(within(dialog).getByRole('button', { name: `Apply ${rest.size} cuts` }))
    await screen.findByText('Step 2 of 4: the sound')
    expect(clipEnd()).toBeCloseTo(before - planCutSeconds(plan, rest), 2)
  })

  it('shows the note when the AI was not used, and leaves a clip that changed meanwhile alone', async () => {
    const plan = { ...thePlan(), note: 'Your AI isn’t available (No AI key is set). So every repeated line keeps its last take: check them before applying.' }
    mockPlan(plan)
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    expect(within(dialog).getByText(/keeps its last take: check them before applying/)).toBeTruthy()
    // the clip goes meanwhile
    act(() => S().commit({ ...S().project, tracks: S().project.tracks.map((t) => ({ ...t, items: [] })) }, 'Delete'))
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply/ }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(S().history.past.at(-1)?.label).toBe('Delete')
    expect(toasts().at(-1)).toMatch(/changed or went away meanwhile, so nothing was cut/)
  })

  it('a clip with nothing to cut says so', async () => {
    mockPlan({ ...thePlan(), groups: [], cuts: [] })
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    expect(await screen.findByText(/^Nothing to cut/)).toBeTruthy()
  })
})

describe('the sound', () => {
  const copy: Asset = { id: 'a2', kind: 'video', name: 'me (voice polished).mp4', src: '/demo/me2.mp4', duration: DURATION, width: 1920, height: 1080, hasAudio: true }
  const result: SmartJobResult = {
    tool: 'voice',
    asset: { asset: copy, workspaceId: 'w1', status: 'ready', origin: 'smart', createdAt: 1 } as AssetRecord,
    offset: 0,
    sourceAssetId: 'a',
    voice: { noiseDb: -54.2, cleaned: true, beforeLufs: -26.3, afterLufs: -16, preview: { from: 0, to: 6 } },
  }
  function mockBoth(plan: CutPlan) {
    vi.spyOn(api, 'recordingCutPlan').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
    const polish = vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'j2', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) => ({ id, status: 'done', progress: 1, result: id === 'j1' ? { plan } : result }) as unknown as Job as never)
    return polish
  }
  const assetsOnTimeline = () => S().project.tracks.flatMap((t) => t.items).map((i) => ('assetId' in i ? i.assetId : null))

  it('after the cut, polishes the voice of the recording, says what it did, and puts it in every piece', async () => {
    const polish = mockBoth(thePlan())
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply \d+ cuts$/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Polish the voice' }))
    await screen.findByText('Background noise at -54.2 dB in the pauses: removed.')
    expect(polish).toHaveBeenCalledWith('a', 'voice')
    expect(screen.getByText('Level -26.3 LUFS → -16 LUFS, the online standard.')).toBeTruthy()
    expect(screen.getByRole('group', { name: 'Before and after' })).toBeTruthy()
    const pieces = assetsOnTimeline().length
    expect(pieces).toBeGreaterThan(1)
    fireEvent.click(screen.getByRole('button', { name: 'Use the polished voice' }))
    // on to the look
    await screen.findByText('Step 3 of 4: the look')
    expect(S().history.past.at(-1)?.label).toBe('Polish the voice')
    expect(assetsOnTimeline()).toEqual(Array(pieces).fill('a2'))
    expect(toasts().at(-1)).toBe(`Voice polished on ${pieces} clips. Undo puts the original sound back.`)
    act(() => S().undo())
    expect(assetsOnTimeline()).toEqual(Array(pieces).fill('a'))
  })

  it('the cut can be skipped, and the original sound kept', async () => {
    mockBoth(thePlan())
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Skip to the sound' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Polish the voice' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Keep the original' }))
    await screen.findByText('Step 3 of 4: the look')
    expect(S().history.past).toHaveLength(0)
    expect(assetsOnTimeline()).toEqual(['a'])
  })

  it('a quiet room says there was no noise to remove', async () => {
    mockBoth({ ...thePlan(), groups: [], cuts: [] })
    result.voice = { noiseDb: -91, cleaned: false, beforeLufs: -20, afterLufs: -16, preview: { from: 0, to: 6 } }
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    fireEvent.click(await screen.findByRole('button', { name: 'Next: the sound' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Polish the voice' }))
    expect(await screen.findByText('A quiet room (silent in the pauses): no noise to remove.')).toBeTruthy()
  })
})

describe('the look, captions and the note of what was done', () => {
  const copy: Asset = { id: 'a2', kind: 'video', name: 'me (voice polished).mp4', src: '/demo/me2.mp4', duration: DURATION, width: 1920, height: 1080, hasAudio: true }
  const result: SmartJobResult = {
    tool: 'voice',
    asset: { asset: copy, workspaceId: 'w1', status: 'ready', origin: 'smart', createdAt: 1 } as AssetRecord,
    offset: 0,
    sourceAssetId: 'a',
    voice: { noiseDb: -50, cleaned: true, beforeLufs: -22, afterLufs: -16, preview: { from: 0, to: 6 } },
  }
  function mockAll(plan: CutPlan, last: string | null = null) {
    vi.spyOn(api, 'recordingCutPlan').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'j2', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) => ({ id, status: 'done', progress: 1, result: id === 'j1' ? { plan } : result }) as unknown as Job as never)
    vi.spyOn(api, 'recordingLook').mockResolvedValue({ look: last })
    const save = vi.spyOn(api, 'setRecordingLook').mockResolvedValue({ look: null })
    vi.spyOn(api, 'brand').mockResolvedValue({ name: 'Acme', colors: [], fonts: { headline: 'Montserrat', body: 'Poppins' }, captionPreset: 'boxed' })
    // the server's record of the polished copy: no words on it yet
    vi.spyOn(api, 'asset').mockImplementation(async (id: string) => ({ asset: id === 'a2' ? copy : project().assets.a, workspaceId: 'w1', status: 'ready', origin: 'upload', createdAt: 1 }) as AssetRecord as never)
    return save
  }
  const items = () => S().project.tracks.flatMap((t) => t.items)

  it('offers three looks with the space’s last one first, adds the one picked over the recording, and remembers it', async () => {
    const save = mockAll({ ...thePlan(), groups: [], cuts: [] }, 'noir')
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    fireEvent.click(await screen.findByRole('button', { name: 'Next: the sound' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skip to the look' }))
    const looks = await screen.findByRole('radiogroup', { name: 'Look' })
    await waitFor(() => expect(within(looks).getByRole('radio', { name: /Noir · your last look/ }).getAttribute('aria-checked')).toBe('true'))
    expect(within(looks).getAllByRole('radio').map((r) => r.textContent)).toEqual(['No look', 'Noir · your last look', 'Clean Pop', 'Soft Skin'])
    // each still is the recording's own frame through the look's filter, as the preview draws it
    const stills = [...looks.querySelectorAll('img')]
    expect(stills.map((i) => i.getAttribute('src'))).toEqual(Array(4).fill('/api/media/a/thumb'))
    expect(stills[0].style.filter).toBe('')
    expect(stills[1].style.filter).toBe(adjustToFilter(NEUTRAL_ADJUST, 'noir', 80).filter)
    fireEvent.click(within(looks).getByRole('radio', { name: 'Clean Pop' }))
    fireEvent.click(screen.getByRole('button', { name: 'Use Clean Pop' }))
    await screen.findByText('Step 4 of 4: captions')
    expect(S().history.past.at(-1)?.label).toBe('Look: Clean Pop')
    const layer = items().find((i) => i.type === 'adjustment')
    expect(layer && 'filter' in layer && layer.filter).toEqual({ id: 'clean-pop', intensity: 80 })
    expect(save).toHaveBeenCalledWith('w1', 'clean-pop')
  })

  it('adds captions in the brand kit’s look to the polished recording, then says what was done', async () => {
    mockAll(thePlan())
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('va'))
    const dialog = await screen.findByRole('dialog', { name: 'Clean up this recording' })
    fireEvent.click(within(dialog).getByRole('button', { name: /^Apply \d+ cuts$/ }))
    fireEvent.click(await screen.findByRole('button', { name: 'Polish the voice' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Use the polished voice' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skip to captions' }))
    expect(await screen.findByText(/in your brand kit’s caption look: Boxed, in Poppins/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Add captions' }))
    const done = await screen.findByRole('list', { name: 'What was done' })
    expect(S().history.past.at(-1)?.label).toBe('Captions')
    const track = S().project.tracks.find((t) => t.kind === 'caption')!
    expect(track.captionStyle?.preset).toBe('boxed')
    expect(track.captionStyle?.style.fontFamily).toBe('Poppins')
    // the polished copy had no words on the server: the recording's, which line up exactly, were used
    expect(S().project.assets.a2.transcript).toEqual(transcript)
    const n = track.items.length
    expect(n).toBeGreaterThan(0)
    const lines = within(done).getAllByRole('listitem').map((li) => li.textContent)
    expect(lines[0]).toMatch(/^The cut: \d+ stretches cut/)
    expect(lines.slice(1)).toEqual([
      'The sound: voice polished, background noise removed, level set to -16 LUFS.',
      'The look: none.',
      `Captions: ${n} lines in your brand’s Boxed look.`,
    ])
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('a sound recording has no look: the sound goes straight on to captions', async () => {
    mockAll({ ...thePlan(), groups: [], cuts: [] })
    const voice: Asset = { id: 'v1', kind: 'audio', name: 'voice.wav', src: '/v.wav', duration: 10, transcript }
    const p = addItem(addAsset(createProject({ id: 'p1' }), voice), createAudioItem(voice, 0, { id: 'au', duration: 10 }))
    act(() => S().load({ project: p, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' }))
    render(<RecordingCleanupHost />)
    await act(() => openRecordingCleanup('au'))
    fireEvent.click(await screen.findByRole('button', { name: 'Next: the sound' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Skip to the look' }))
    expect(await screen.findByText('Step 4 of 4: captions')).toBeTruthy()
  })

  it('New video → Edit my recording puts the recording on the empty timeline and starts the steps on it', async () => {
    mockAll(thePlan())
    const call = vi.mocked(api.recordingCutPlan)
    act(() => S().load({ project: { ...project(), tracks: project().tracks.map((t) => ({ ...t, items: [] })) }, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' }))
    render(<RecordingCleanupHost />)
    await act(() => startRecordingEdit('a'))
    expect(await screen.findByText('Step 1 of 4: the cut')).toBeTruthy()
    const clip = items().find((i) => 'assetId' in i && i.assetId === 'a')!
    expect(clip.start).toBe(0)
    expect(call).toHaveBeenCalledWith(expect.objectContaining({ itemId: clip.id, assetId: 'a' }))
  })
})
