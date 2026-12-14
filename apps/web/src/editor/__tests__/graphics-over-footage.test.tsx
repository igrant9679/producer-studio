// Graphics over footage (roadmap step 2, part 2a): the dialog sends the recording's lines as they play, lists the
// moments the server found, lets them be switched off, edited or added, shows a still of each on the person's frame
// in the brand's colours, and puts the kept ones on as one undo step, each with its sound.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addAsset, addItem, createProject, createVideoItem, cutSourceRanges, pictureSize, websiteSize, type Asset, type AssetRecord, type Beat, type BeatPlan, type Framing, type GraphicSound, type Job, type Project, type Transcript, type TranscriptWord } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { GraphicsHost, addBeatAtPlayhead, aiClipPrice, closeGraphics, creditLine, doneSentence, forgetCutawaySources, openGraphics, useGraphics } from '../GraphicsOverFootage'
import { RecordingCleanupHost, useRecordingCleanup } from '../RecordingCleanup'
import { graphicsApi } from '../../lib/graphicsApi'
import { useSmart } from '../smartActions'
import { useEditor } from '../store'
import { systemApi } from '../../shell/system'

const S = () => useEditor.getState()

function said(script: string, t0 = 0.4): TranscriptWord[] {
  const out: TranscriptWord[] = []
  let t = t0
  for (const tok of script.split(/\s+/).filter(Boolean)) {
    out.push({ w: tok, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
    t += 0.35
  }
  return out
}
const words = said('Hello and welcome. Last year we grew forty percent. Um sorry. First we plan, then we build, and finally we ship it every single week.')
const transcript: Transcript = { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] }

function project(withTranscript = true): Project {
  const asset: Asset = { id: 'a', kind: 'video', name: 'me.mp4', src: '/demo/me.mp4', duration: 30, width: 1920, height: 1080, hasAudio: true, ...(withTranscript ? { transcript } : {}) }
  let p = addAsset(createProject({ id: 'p1', width: 1920, height: 1080 }), asset)
  p = addItem(p, createVideoItem(asset, 0, { id: 'va', duration: 30, in: 0 }))
  return p
}

const pop: Asset = { id: 'pop', kind: 'audio', name: 'Sound · pop', src: '/pop.ogg', duration: 0.28 }
const KIT = { name: 'Kit', colors: ['#fafafa', '#0055ff', '#111111'], fonts: { headline: 'Poppins', body: 'Inter' } }

const beatsOf = (lines: Array<{ start: number; end: number; text: string }>): Beat[] => {
  const grew = lines.find((l) => l.text.includes('forty'))!
  const plan = lines.find((l) => l.text.startsWith('First'))!
  return [
    { id: 'b1', start: grew.start, end: grew.end, graphic: { kind: 'stat', value: '40%', label: 'growth last year' }, why: 'a number: 40% growth', on: true, from: 'ai' },
    { id: 'b2', start: plan.start, end: plan.end, graphic: { kind: 'list', title: 'How we work', items: ['Plan', 'Build', 'Ship'] }, why: 'a list of 3', on: true, from: 'ai' },
    { id: 'b3', start: plan.start + 0.5, end: plan.end, graphic: { kind: 'term', text: 'Weekly' }, why: 'a term', on: false, from: 'ai' },
  ]
}

function mockPlan(opts: { note?: string; sounds?: GraphicSound[]; beats?: (lines: Array<{ start: number; end: number; text: string }>) => Beat[]; framing?: Framing | null } = {}) {
  let sent: { lines: Array<{ start: number; end: number; text: string }> } | null = null
  const call = vi.spyOn(api, 'recordingGraphicsPlan').mockImplementation(async (body) => {
    sent = body
    return { id: 'jg', status: 'queued', progress: 0, message: 'Queued' } as never
  })
  vi.spyOn(api, 'job').mockImplementation(async () => {
    const plan: BeatPlan = { beats: (opts.beats ?? beatsOf)(sent!.lines), ...(opts.note ? { note: opts.note } : {}) }
    return { id: 'jg', status: 'done', progress: 1, result: { plan, sounds: opts.sounds ?? [{ asset: pop, sync: 0.008, volume: 0.3 }], framing: opts.framing ?? null } } as unknown as Job as never
  })
  vi.spyOn(api, 'brand').mockResolvedValue(KIT as never)
  return call
}

beforeEach(() => {
  // the stills' renderer pauses and loads the frame's video, which jsdom doesn't play
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  localStorage.clear()
  useSession.setState({ status: 'ready', user: undefined, workspaces: [], workspaceId: undefined } as never)
  useToasts.setState({ toasts: [] })
  useGraphics.setState({ open: false })
  forgetCutawaySources()
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => useGraphics.setState({ open: false }))
  cleanup()
  vi.restoreAllMocks()
})

const trackNames = () => S().project.tracks.map((t) => t.name)

describe('Graphics over footage', () => {
  it('sends the lines as they play, lists the moments, shows the stills and puts the kept ones on as one undo step', async () => {
    const call = mockPlan()
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const sent = call.mock.calls[0][0]
    expect(sent.projectId).toBe('p1')
    expect(sent.from).toBe(0)
    expect(sent.sound).toBe(true)
    expect(sent.lines.map((l) => l.text)).toEqual(['Hello and welcome.', 'Last year we grew forty percent.', 'Um sorry.', 'First we plan, then we build, and finally we ship it every single week.'])
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    within(dialog).getByText('Step 1 of 3: the moments')
    const list = within(dialog).getByRole('list', { name: 'The moments' })
    expect(within(list).getAllByRole('listitem')).toHaveLength(3)
    within(list).getByText('40% growth last year')
    within(list).getByText('How we work: Plan · Build · Ship')
    expect(within(dialog).getByText(/^in 0:/).closest('p')!.textContent).toMatch(/^2 graphics in 0:\d\d/)
    // the sound is on when there is one
    expect((within(dialog).getByRole('checkbox', { name: 'A soft sound as each one appears' }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    within(dialog).getByText('Step 2 of 3: the stills')
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    expect(within(stills).getAllByRole('listitem')).toHaveLength(2)
    expect(within(stills).getAllByRole('img').map((i) => i.getAttribute('aria-label'))).toEqual([expect.stringMatching(/^Still at 0:0\d: 40% growth last year$/), expect.stringMatching(/^Still at 0:\d\d: How we work: Plan · Build · Ship$/)])
    // the second goes on the left
    const second = within(stills).getAllByRole('listitem')[1]
    fireEvent.click(within(within(second).getByRole('group', { name: 'Side' })).getByRole('button', { name: 'Left' }))
    await waitFor(() => expect(useGraphics.getState().beats.find((b) => b.id === 'b2')?.side).toBe('left'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    within(dialog).getByText(/2 graphics added on their own tracks/)
    expect(S().history.past.at(-1)?.label).toBe('Graphics')
    expect(trackNames()).toEqual(expect.arrayContaining(['Graphics 1', 'Graphic text 1', 'Graphic sounds 1']))
    // in the brand's colours, the list's card on the left
    const items = S().project.tracks.flatMap((t) => t.items)
    const cards = items.filter((i) => i.name?.startsWith('Graphic · '))
    expect(cards.map((c) => (c as { fill: string }).fill)).toEqual(['#fafafa', '#fafafa'])
    expect((cards[1] as { transform: { x: number } }).transform.x).toBeLessThan(0)
    expect(items.some((i) => i.type === 'text' && i.text === '40%')).toBe(true)
    expect(S().project.tracks.find((t) => t.name === 'Graphic sounds 1')!.items).toHaveLength(2)
    act(() => S().undo())
    expect(trackNames().some((n) => /^Graphic/.test(n ?? ''))).toBe(false)
  })

  it('part 2b: says where the person is, warns when a still covers the face, and a graphic can take the whole screen', async () => {
    // the person on the right; the server put the list on the free (left) side, the number on the right by hand
    const call = mockPlan({
      framing: { person: { left: 0.55, right: 0.9, top: 0.1, bottom: 1 }, free: 'left', from: 'ai' },
      beats: (lines) => beatsOf(lines).map((b) => (b.id === 'b1' ? { ...b, side: 'right' } : { ...b, side: 'left' })),
    })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    expect(call.mock.calls[0][0].look).toEqual({ assetId: 'a' })
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    within(dialog).getByText('Your AI looked at the recording: you are on the right of the frame, so side panels go on the left.')
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    const [first, second] = within(stills).getAllByRole('listitem')
    // the number on the right covers the face; the list on the left does not
    within(first).getByRole('note')
    expect(within(second).queryByRole('note')).toBeNull()
    fireEvent.click(within(within(first).getByRole('group', { name: 'Side' })).getByRole('button', { name: 'Left' }))
    await waitFor(() => expect(within(first).queryByRole('note')).toBeNull())
    // the list takes the whole screen: no side to choose, and on the timeline its card covers the frame
    fireEvent.click(within(within(second).getByRole('group', { name: 'Where' })).getByRole('button', { name: 'Whole screen' }))
    await waitFor(() => expect(within(second).queryByRole('group', { name: 'Side' })).toBeNull())
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    const cards = S().project.tracks.flatMap((t) => t.items).filter((i) => i.name?.startsWith('Graphic · '))
    expect(cards.map((c) => [(c as { width: number }).width, (c as { opacity: number }).opacity])).toEqual([
      [expect.any(Number), 0.92],
      [1920, 1],
    ])
    // a moment added at the playhead starts on the free side
    act(() => addBeatAtPlayhead())
    expect(useGraphics.getState().beats.find((b) => b.from === 'person')?.side).toBe('left')
  })

  it('part 6d: whole-screen graphics can go behind the person, cut out once they are on', async () => {
    mockPlan()
    useSmart.setState({ tools: { stabilise: null, denoise: { audio: [], video: [] }, removeBackground: { available: true }, sketch: { available: false }, voice: { available: false }, why: {} } })
    vi.spyOn(api, 'smartTools').mockResolvedValue(useSmart.getState().tools!)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    // offered only once a graphic takes the whole screen
    expect(within(dialog).queryByRole('checkbox', { name: /The person in front/ })).toBeNull()
    act(() => useGraphics.setState((st) => ({ beats: st.beats.map((b) => (b.id === 'b2' ? { ...b, layout: 'screen' as const } : b)) })))
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'The person in front of the whole-screen graphic (cut out on your server, a few minutes)' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const cut = vi.spyOn(api, 'smartTool').mockResolvedValue({ id: 'jc', status: 'queued', progress: 0, message: 'Queued' } as never)
    const graphicsAt = () => S().project.tracks.flatMap((t) => t.items).filter((i) => i.name?.startsWith('Graphic · ') && (i as { width?: number }).width === 1920)
    vi.spyOn(api, 'job').mockImplementation(async () => {
      const list = graphicsAt()[0]
      return { id: 'jc', status: 'done', progress: 1, result: { tool: 'removeBackground', asset: { asset: { id: 'cut', kind: 'video', name: 'cut.webm', src: '/cut.webm', duration: 60, width: 1920, height: 1080 }, status: 'ready', workspaceId: 'w1', origin: 'smart', createdAt: 0 }, offset: list.start, sourceAssetId: 'a' } } as unknown as Job as never
    })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    await waitFor(() => expect(S().history.past.at(-1)?.label).toBe('Person in front'))
    // only the whole-screen list's time is cut out, and the person goes above every graphic track
    const list = graphicsAt()[0]
    expect(cut).toHaveBeenCalledTimes(1)
    expect(cut.mock.calls[0][0]).toBe('a')
    expect(cut.mock.calls[0][2]).toEqual({ from: list.start, to: list.start + list.duration })
    const names = trackNames()
    const person = names.indexOf('Person 1')
    expect(person).toBeGreaterThan(Math.max(...names.map((n, i) => (/^Graphic(s| text) /.test(n ?? '') ? i : -1))))
  })

  it('part 2c: a picture is offered off with its price, drawn as a still on a press, and its animation rendered when the graphics go on', async () => {
    vi.spyOn(systemApi, 'aiSettings').mockResolvedValue({ effective: { animation: { provider: 'anthropic-api', model: 'claude-opus-5-5' } } } as never)
    mockPlan({
      beats: (lines) => {
        const plan = lines.find((l) => l.text.startsWith('First'))!
        return [beatsOf(lines)[0], { id: 'pic', start: plan.start, end: plan.end, graphic: { kind: 'picture', description: 'A conveyor belt carrying a box from plan to ship' }, why: 'a picture: the weekly line', on: false, from: 'ai' }]
      },
    })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    // offered switched off, with what drawing one costs
    await within(dialog).findByText(/A picture is drawn by your AI, after you have seen its still: roughly \$1\.2 each/)
    const list = within(dialog).getByRole('list', { name: 'The moments' })
    const row = within(list).getAllByRole('listitem')[1]
    within(row).getByText('A picture (AI-drawn):')
    fireEvent.click(within(row).getByRole('checkbox'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    const pic = within(stills).getAllByRole('listitem')[1]
    within(pic).getByText('Not drawn yet')
    // no band for a picture
    expect(within(within(pic).getByRole('group', { name: 'Where' })).queryByRole('button', { name: 'Lower band' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Put 2 graphics on' })).toHaveProperty('disabled', true)
    within(dialog).getByText('Draw the picture’s still first, or drop it.')
    // the still: drawn by the server, the picture's words timed from when it appears
    const still = 'data:image/webp;base64,UklGRg=='
    const drawnAsset: Asset = { id: 'drawn', kind: 'video', name: 'belt (drawn)', src: '/d.webm', duration: 6, width: 690, height: 842 }
    const draw = vi.spyOn(api, 'recordingGraphicsPicture').mockResolvedValue({ id: 'jp', status: 'queued', progress: 0, message: 'Queued' } as never)
    const renderCall = vi.spyOn(api, 'recordingGraphicsPictureRender').mockResolvedValue({ id: 'jr', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
      (id === 'jp' ? { id, status: 'done', progress: 1, result: { still, plan: 'a belt', description: 'A conveyor belt carrying a box from plan to ship' } } : { id, status: 'done', progress: 1, result: { asset: drawnAsset } }) as never,
    )
    fireEvent.click(await within(pic).findByRole('button', { name: 'Draw it (roughly $1.2)' }))
    await waitFor(() => expect(pic.querySelector('.ed-gfx-drawn img')?.getAttribute('src')).toBe(still))
    const sent = draw.mock.calls[0][0]
    expect(sent.description).toBe('A conveyor belt carrying a box from plan to ship')
    expect(sent.size).toEqual(pictureSize(S().project, 'panel'))
    expect(sent.words[0].start).toBeGreaterThanOrEqual(0)
    expect(sent.words[0].start).toBeLessThan(0.5)
    within(pic).getByRole('button', { name: 'Draw it again (roughly $1.2)' })
    // put on: the animation rendered from that still's drawing at the graphic's length, then everything at once
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    await within(dialog).findByText(/the picture is a drawn video/)
    const r = renderCall.mock.calls[0][0]
    expect(r.stillJobId).toBe('jp')
    expect(r.duration).toBeGreaterThan(3)
    const video = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === 'drawn')
    expect(video).toBeTruthy()
    expect(S().project.assets.drawn).toBeTruthy()
    expect(S().history.past.at(-1)?.label).toBe('Graphics')
  })

  it('a moment switched off is left out, a kind and its words can be changed, and one can be added at the playhead', async () => {
    mockPlan()
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    const list = within(dialog).getByRole('list', { name: 'The moments' })
    const [first] = within(list).getAllByRole('listitem')
    fireEvent.click(within(first).getByRole('checkbox'))
    // the list becomes a timeline
    const row = within(list).getAllByRole('listitem')[1]
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(within(row).getByRole('combobox', { name: 'What it shows' }), { target: { value: 'timeline' } })
    expect(useGraphics.getState().beats.find((b) => b.id === 'b2')!.graphic).toEqual({ kind: 'timeline', title: 'How we work', items: [{ label: 'Plan' }, { label: 'Build' }, { label: 'Ship' }] })
    fireEvent.change(within(row).getByRole('textbox', { name: 'Heading (or none)' }), { target: { value: 'Our week' } })
    expect((useGraphics.getState().beats.find((b) => b.id === 'b2')!.graphic as { title?: string }).title).toBe('Our week')
    // the playhead on "Um sorry."
    act(() => S().setPlayhead(3.8))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add one at the playhead' }))
    const added = useGraphics.getState().beats.find((b) => b.from === 'person')!
    expect(added.graphic).toEqual({ kind: 'term', text: 'Um sorry' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    // "Um sorry." is said just before the list starts: no room for it, and the stills say so
    within(dialog).getByText(/1 graphic is left out: it would be on screen for less than a second and a half/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put the graphic on' }))
    const texts = S()
      .project.tracks.flatMap((t) => t.items)
      .filter((i) => i.type === 'text')
      .map((i) => (i as { text: string }).text)
    expect(texts).toContain('Our week')
    expect(texts).not.toContain('Um sorry')
    expect(texts).not.toContain('40%')
    expect(S().history.past.at(-1)?.label).toBe('Graphic')
  })

  it('part 6c: a moment can show a website once it has an address and the person’s word, recorded when the graphics go on, and never kept in the library', async () => {
    mockPlan()
    const keep = vi.spyOn(graphicsApi, 'keep').mockResolvedValue({ added: 1, used: 0, full: 0 } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    const list = within(dialog).getByRole('list', { name: 'The moments' })
    const row = within(list).getAllByRole('listitem')[1]
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(within(row).getByRole('combobox', { name: 'What it shows' }), { target: { value: 'website' } })
    expect(useGraphics.getState().beats.find((b) => b.id === 'b2')!.graphic).toEqual({ kind: 'website', url: '', confirmed: false })
    within(row).getByText(/needs a web address and your word that it’s yours to show/)
    fireEvent.change(within(row).getByRole('textbox', { name: 'The page to show' }), { target: { value: 'acme.example/pricing' } })
    within(row).getByText(/needs a web address/)
    fireEvent.click(within(row).getByRole('checkbox', { name: 'This page is mine, or one I have the right to show in a video.' }))
    expect(within(row).queryByText(/needs a web address/)).toBeNull()
    fireEvent.click(within(row).getByRole('checkbox', { name: 'Let your AI choose where it stops (a few cents)' }))
    expect(useGraphics.getState().beats.find((b) => b.id === 'b2')!.graphic).toEqual({ kind: 'website', url: 'acme.example/pricing', confirmed: true, ai: true })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    // no band for a website
    const site = within(stills).getAllByRole('listitem')[1]
    expect(within(within(site).getByRole('group', { name: 'Where' })).queryByRole('button', { name: 'Lower band' })).toBeNull()
    const rec: Asset = { id: 'web', kind: 'video', name: 'Acme (website)', src: '/w.mp4', duration: 9, width: 690, height: 842 }
    const record = vi.spyOn(api, 'recordWebsite').mockResolvedValue({ id: 'jw', status: 'queued', progress: 0, message: 'Queued' } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'jw', status: 'done', progress: 1, result: { asset: rec, title: 'Acme', url: 'https://acme.example/pricing' } } as never)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    await waitFor(() => expect(S().project.assets.web).toBeTruthy())
    const sent = record.mock.calls[0][0]
    expect(sent).toMatchObject({ projectId: 'p1', url: 'acme.example/pricing', confirmed: true, ai: true, ...websiteSize(S().project, 'panel') })
    expect(sent.duration).toBeGreaterThan(2)
    expect(sent.words?.[0].start).toBeGreaterThanOrEqual(0)
    const video = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === 'web')
    expect(video?.name).toBe('Website · acme.example/pricing')
    // the number goes to the library; the website doesn't
    await waitFor(() => expect(keep).toHaveBeenCalled())
    expect(keep.mock.calls[0][1].graphics.map((g) => g.graphic.kind)).toEqual(['stat'])
  })

  it('step 9: a moment can be a cutaway: footage found on the stills (with what was passed over), Another, and laid silent over the whole screen', async () => {
    mockPlan()
    const keep = vi.spyOn(graphicsApi, 'keep').mockResolvedValue({ added: 1, used: 0, full: 0 } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    const row = within(within(dialog).getByRole('list', { name: 'The moments' })).getAllByRole('listitem')[1]
    fireEvent.click(within(row).getByRole('button', { name: 'Edit' }))
    fireEvent.change(within(row).getByRole('combobox', { name: 'What it shows' }), { target: { value: 'cutaway' } })
    fireEvent.change(within(row).getByRole('textbox', { name: /What the footage shows/ }), { target: { value: 'team planning at a whiteboard' } })
    expect(useGraphics.getState().beats.find((b) => b.id === 'b2')!.graphic).toEqual({ kind: 'cutaway', search: 'team planning at a whiteboard' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    const still = within(stills).getAllByRole('listitem')[1]
    // the whole screen only
    expect(within(within(still).getByRole('group', { name: 'Where' })).getAllByRole('button').map((b) => b.textContent)).toEqual(['Whole screen'])
    const clip1: Asset = { id: 'stock1', kind: 'video', name: 'Cutaway', src: '/s1.mp4', duration: 10, width: 1280, height: 720 }
    const clip2: Asset = { ...clip1, id: 'stock2', src: '/s2.mp4' }
    const found = vi.spyOn(api, 'findCutaway').mockImplementation(async (b) => ({ id: b.avoid?.length ? 'jc2' : 'jc1', status: 'queued', progress: 0 }) as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
      (id === 'jc1'
        ? { id, status: 'done', progress: 1, result: { asset: clip1, credit: { author: 'Ana', source: 'Wikimedia Commons', licence: 'CC BY 4.0' }, passedOver: ['a car park'], url: 'https://x/1' } }
        : { id, status: 'done', progress: 1, result: { asset: clip2, credit: { author: 'Bo', source: 'Pexels' }, passedOver: [], url: 'https://x/2' } }) as unknown as Job as never,
    )
    fireEvent.click(within(still).getByRole('button', { name: 'Find it now' }))
    await within(still).findByText(/Stock footage: Ana on Wikimedia Commons \(CC BY 4.0\)/)
    within(still).getByText('Your AI passed over one: a car park.')
    expect(found.mock.calls[0][0]).toMatchObject({ projectId: 'p1', search: 'team planning at a whiteboard' })
    expect(found.mock.calls[0][0].said).toMatch(/First we plan/)
    expect(found.mock.calls[0][0].seconds).toBeLessThanOrEqual(6)
    expect(found.mock.calls[0][0].avoid).toBeUndefined()
    // Another skips the one already used, and the clip it replaces goes to the trash
    const trash = vi.spyOn(api, 'deleteAsset').mockResolvedValue({} as never)
    fireEvent.click(within(still).getByRole('button', { name: 'Another' }))
    await within(still).findByText(/Stock footage: Bo on Pexels/)
    expect(found.mock.calls[1][0].avoid).toEqual(['https://x/1'])
    expect(trash).toHaveBeenCalledWith('stock1')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    await waitFor(() => expect(S().project.assets.stock2).toBeTruthy())
    // not looked for again: it was found on the stills
    expect(found).toHaveBeenCalledTimes(2)
    const video = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === 'stock2')
    expect(video).toMatchObject({ name: 'Cutaway · team planning at a whiteboard', volume: 0, fit: 'cover' })
    await within(dialog).findByText('1 graphic added on their own tracks above the footage. It is ordinary shapes and text: change a word, move one or change its timing by hand. A cutaway added over the footage, silent, so your voice goes on underneath. Move it or change its timing by hand.')
    // footage isn't a graphic: the library keeps only the number
    await waitFor(() => expect(keep).toHaveBeenCalled())
    expect(keep.mock.calls[0][1].graphics.map((g) => g.graphic.kind)).toEqual(['stat'])
  })

  it('step 9: a stock credit without the web address beside the name; what went on, said for graphics and cutaways', () => {
    expect(creditLine({ author: 'Jan Kranendonk ( https://www.jankranendonk.nl )', source: 'Wikimedia Commons' })).toBe('Jan Kranendonk on Wikimedia Commons')
    expect(creditLine({ author: 'Ana http://a.example/x', source: 'Pexels' })).toBe('Ana on Pexels')
    expect(creditLine({ source: 'Pexels' })).toBe('Pexels')
    expect(creditLine(undefined)).toBe('')
    expect(doneSentence({ count: 2, cutaways: 2 })).toBe('2 cutaways added over the footage, silent, so your voice goes on underneath. Move one or change its timing by hand.')
    expect(doneSentence({ count: 3, pictures: 1 })).toMatch(/^3 graphics added .* They are ordinary shapes and text \(the picture is a drawn video\)/)
  })

  it('step 9b: the footage can come from the media library or an AI clip, its price said first; footage from elsewhere is not used', async () => {
    mockPlan({ beats: (lines) => [{ id: 'c1', start: lines[2].start, end: lines[2].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place: the workshop', on: true, from: 'ai' }] })
    const sources = vi.spyOn(api, 'cutawaysAvailable').mockResolvedValue({ available: true, sources: { stock: true, library: 4, ai: { provider: 'fal', model: 'wan-2.2', maxSeconds: 8, pricePerSecond: 0.08 } } } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const still = within(within(dialog).getByRole('list', { name: 'The stills' })).getAllByRole('listitem')[0]
    const where = await within(still).findByRole('group', { name: 'Where the footage comes from' })
    expect(sources).toHaveBeenCalledWith('w1')
    expect(within(where).getAllByRole('button').map((b) => b.textContent)).toEqual(['Stock (free)', 'Your media library', 'An AI clip'])
    expect(within(where).getByRole('button', { name: 'Stock (free)' }).getAttribute('aria-pressed')).toBe('true')
    // an AI clip: the price before anything is made
    fireEvent.click(within(where).getByRole('button', { name: 'An AI clip' }))
    expect(useGraphics.getState().beats[0].graphic).toEqual({ kind: 'cutaway', search: 'a busy workshop', source: 'ai' })
    const make = within(still).getByRole('button', { name: /^Make it now \(about \$0\.\d\d for \d s\)$/ })
    within(still).getByText(/made from the search words by your space’s video model: about \$/)
    const clip: Asset = { id: 'aiclip', kind: 'video', name: 'Cutaway', src: '/ai.mp4', duration: 5, width: 1280, height: 720 }
    const lib: Asset = { id: 'libclip', kind: 'video', name: 'Typing at Work', src: '/lib.mp4', duration: 8, width: 1280, height: 720 }
    const found = vi.spyOn(api, 'findCutaway').mockImplementation(async (b) => ({ id: b.source === 'ai' ? 'ja' : 'jl', status: 'queued', progress: 0 }) as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
      (id === 'ja'
        ? { id, status: 'done', progress: 1, result: { asset: clip, passedOver: [], url: 'ai:ja', source: 'ai' } }
        : { id, status: 'done', progress: 1, result: { asset: lib, passedOver: [], url: 'library:laptop-typing', source: 'library', clipId: 'laptop-typing', title: 'Typing at Work' } }) as unknown as Job as never,
    )
    fireEvent.click(make)
    await within(still).findByText('An AI clip made from your words. Silent: your voice goes on underneath.')
    expect(found.mock.calls[0][0]).toMatchObject({ search: 'a busy workshop', source: 'ai' })
    within(still).getByRole('button', { name: /^Make another \(about \$/ })
    // the library instead: the AI clip no longer counts, and the library clip is found
    // (the choice is hidden while a clip is made: found again)
    const where2 = () => within(still).getByRole('group', { name: 'Where the footage comes from' })
    fireEvent.click(within(where2()).getByRole('button', { name: 'Your media library' }))
    within(still).getByText(/Not found yet/)
    // back to stock: no source kept on the graphic; then the library again
    fireEvent.click(within(where2()).getByRole('button', { name: 'Stock (free)' }))
    expect(useGraphics.getState().beats[0].graphic).toEqual({ kind: 'cutaway', search: 'a busy workshop' })
    fireEvent.click(within(where2()).getByRole('button', { name: 'Your media library' }))
    // put on without looking: the library clip is found then (the AI clip made for it no longer counts)
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put the graphic on' }))
    await waitFor(() => expect(S().project.assets.libclip).toBeTruthy())
    expect(found.mock.calls[1][0]).toMatchObject({ source: 'library' })
    expect(found.mock.calls[1][0].avoid).toBeUndefined()
    expect(useGraphics.getState().beats[0].footage).toMatchObject({ source: 'library', clipId: 'laptop-typing', tried: ['library:laptop-typing'], credit: { author: 'Typing at Work' } })
    const video = S().project.tracks.flatMap((t) => t.items).find((it) => it.type === 'video' && it.assetId === 'libclip')
    expect(video).toMatchObject({ volume: 0, fit: 'cover' })
    expect(S().project.tracks.flatMap((t) => t.items).some((it) => it.type === 'video' && it.assetId === 'aiclip')).toBe(false)
  })

  it('step 17: their own footage first: the moment it starts from, never the same one twice, and never put in the trash', async () => {
    mockPlan({
      beats: (lines) => [
        { id: 'c1', start: lines[1].start, end: lines[1].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place', on: true, from: 'ai' },
        { id: 'c2', start: lines[3].start, end: lines[3].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place', on: true, from: 'ai' },
      ],
    })
    vi.spyOn(api, 'cutawaysAvailable').mockResolvedValue({ available: true, sources: { stock: true, own: 3, library: 0 } } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    const stills = within(within(dialog).getByRole('list', { name: 'The stills' })).getAllByRole('listitem')
    expect(stills).toHaveLength(2)
    const where = await within(stills[0]).findByRole('group', { name: 'Where the footage comes from' })
    expect(within(where).getAllByRole('button').map((b) => b.textContent)).toEqual(['Yours, then stock', 'Your footage', 'Stock (free)'])
    const mine: Asset = { id: 'tour', kind: 'video', name: 'Workshop tour.mov', src: '/t.mp4', duration: 90, width: 1280, height: 720 }
    const stock: Asset = { id: 'st', kind: 'video', name: 'Cutaway', src: '/s.mp4', duration: 9, width: 1280, height: 720 }
    let n = 0
    const found = vi.spyOn(api, 'findCutaway').mockImplementation(async () => ({ id: `j${++n}`, status: 'queued', progress: 0 }) as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) =>
      ({
        id,
        status: 'done',
        progress: 1,
        result: id === 'j3' ? { asset: stock, passedOver: [], url: 'https://x/1', source: 'stock', credit: { author: 'Ana', source: 'Pexels' } } : { asset: mine, passedOver: [], url: id === 'j1' ? 'own:tour@31.5' : 'own:tour@70', at: id === 'j1' ? 31.5 : 70, source: 'own', title: mine.name },
      }) as unknown as Job as never,
    )
    const trash = vi.spyOn(api, 'deleteAsset').mockResolvedValue({} as never)
    fireEvent.click(within(stills[0]).getByRole('button', { name: 'Find it now' }))
    await within(stills[0]).findByText(/From your own footage: “Workshop tour\.mov”, from 0:31/)
    expect(found.mock.calls[0][0].source).toBe('auto')
    // the other cutaway isn't offered the moment this one has
    fireEvent.click(within(stills[1]).getByRole('button', { name: 'Find it now' }))
    await within(stills[1]).findByText(/from 1:10/)
    expect(found.mock.calls[1][0].avoid).toEqual(['own:tour@31.5'])
    // Another: stock this time. Their clip stays where it was
    fireEvent.click(within(stills[0]).getByRole('button', { name: 'Another' }))
    await within(stills[0]).findByText(/Stock footage: Ana on Pexels/)
    expect(found.mock.calls[2][0].avoid).toEqual(['own:tour@31.5', 'own:tour@70'])
    expect(trash).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: /^Put 2 graphics on$/ }))
    await waitFor(() => expect(S().project.assets.tour).toBeTruthy())
    const on = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'video' && i.assetId === 'tour')
    expect(on).toMatchObject({ in: 70, volume: 0, fit: 'cover' })
  })

  it('step 9b: an AI clip’s price in words', () => {
    expect(aiClipPrice({ provider: 'fal', model: 'wan', maxSeconds: 8, pricePerSecond: 0.08 }, 4.3)).toBe('about $0.40 for 5 s')
    expect(aiClipPrice({ provider: 'gemini', model: 'veo', maxSeconds: 8 }, 3)).toBe('3 s, billed to your space’s Google key')
    expect(aiClipPrice({ provider: 'openai', model: 'sora', maxSeconds: 8 }, 3)).toBe('3 s, billed to your space’s key')
    expect(aiClipPrice(undefined, 3)).toBe('')
  })

  it('step 9b: a space with only stock is offered no choice', async () => {
    mockPlan({ beats: (lines) => [{ id: 'c1', start: lines[2].start, end: lines[2].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place', on: true, from: 'ai' }] })
    vi.spyOn(api, 'cutawaysAvailable').mockResolvedValue({ available: true, sources: { stock: true, library: 0 } } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    await act(() => Promise.resolve())
    within(dialog).getByRole('button', { name: 'Find it now' })
    expect(within(dialog).queryByRole('group', { name: 'Where the footage comes from' })).toBeNull()
  })

  it('step 9: a cutaway not looked at on the stills is found when the graphics go on; one nothing shows stops and says why', async () => {
    mockPlan({ beats: (lines) => [{ id: 'c1', start: lines[2].start, end: lines[2].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place: the workshop', on: true, from: 'ai' }] })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    within(dialog).getByText(/a place: the workshop/)
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    within(dialog).getByText(/Not found yet/)
    vi.spyOn(api, 'findCutaway').mockResolvedValue({ id: 'jc', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'job').mockRejectedValue(new Error('none of the 6 stock clips found showed “a busy workshop” (a kitchen)'))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put the graphic on' }))
    await within(dialog).findByText(/Couldn’t find the footage: none of the 6 stock clips found showed “a busy workshop” \(a kitchen\)\. Change its search words, or drop it\./)
    expect(S().project.tracks.flatMap((t) => t.items).some((i) => i.name?.startsWith('Cutaway'))).toBe(false)
  })

  it('with the sound switched off no sound goes on; the server’s note is shown', async () => {
    mockPlan({ note: 'Your AI isn’t available (No AI key is set). So only the numbers and spoken lists a program could find are offered: your AI would pick better.' })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    within(dialog).getByText(/So only the numbers and spoken lists/)
    fireEvent.click(within(dialog).getByRole('checkbox', { name: 'A soft sound as each one appears' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    expect(trackNames()).not.toContain('Graphic sounds 1')
  })

  it('a recording with no transcript yet is transcribed first', async () => {
    act(() => S().load({ project: project(false), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' }))
    const call = mockPlan()
    vi.spyOn(api, 'asset').mockResolvedValue({ asset: { id: 'a', kind: 'video', name: 'me.mp4' }, status: 'ready' } as unknown as AssetRecord)
    const tr = vi.spyOn(api, 'transcribe').mockResolvedValue({ id: 'jt', status: 'queued', progress: 0 } as never)
    vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
      if (id === 'jt') return { id: 'jt', status: 'done', progress: 1, result: { assetId: 'a', transcript } } as never
      const sent = call.mock.calls[0][0]
      return { id: 'jg', status: 'done', progress: 1, result: { plan: { beats: beatsOf(sent.lines) }, sounds: [] } } as never
    })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    expect(tr).toHaveBeenCalledWith('a')
    expect(S().project.assets.a.transcript).toEqual(transcript)
    expect(call.mock.calls[0][0].lines).toHaveLength(4)
    await screen.findByText('Step 1 of 3: the moments')
    // no sound came back: the switch is off and can't be turned on
    expect((screen.getByRole('checkbox', { name: 'A soft sound as each one appears' }) as HTMLInputElement).disabled).toBe(true)
  })

  it('after a cut, from the end of Edit my recording: the words cut are not sent, and graphics stay on the recording', async () => {
    // cut "Um sorry." out of the recording
    const um = words.find((w) => w.w === 'Um')!
    const sorry = words.find((w) => w.w === 'sorry.')!
    act(() => S().commit(cutSourceRanges(S().project, 'va', [{ start: um.start - 0.02, end: sorry.end + 0.02 }]), 'Cut'))
    const call = mockPlan()
    render(<GraphicsHost />)
    await act(() => openGraphics({ assetIds: ['a'] }))
    expect(call.mock.calls[0][0].lines.map((l) => l.text)).toEqual(['Hello and welcome.', 'Last year we grew forty percent.', 'First we plan, then we build, and finally we ship it every single week.'])
  })

  it('“Add graphics next” at the end of Edit my recording closes it and starts here on the recording’s files', async () => {
    const call = mockPlan()
    act(() => useRecordingCleanup.setState({ itemId: 'va', assetId: 'a', assetIds: ['a'], notes: ['The cut: nothing to cut.'], phase: { step: 'done' } }))
    render(
      <>
        <RecordingCleanupHost />
        <GraphicsHost />
      </>,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Add graphics next' }))
    await screen.findByText('Step 1 of 3: the moments')
    expect(useRecordingCleanup.getState().itemId).toBeNull()
    expect(call.mock.calls[0][0].lines).toHaveLength(4)
  })

  it('step 9c: from Edit my recording, the AI’s cutaways are listed off unless “With cutaways” is ticked', async () => {
    const withCut = (lines: Array<{ start: number; end: number; text: string }>): Beat[] => [...beatsOf(lines), { id: 'c1', start: lines[2].start, end: lines[2].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place', on: true, from: 'ai' }]
    mockPlan({ beats: withCut })
    const done = () => act(() => useRecordingCleanup.setState({ itemId: 'va', assetId: 'a', assetIds: ['a'], notes: ['The cut: nothing to cut.'], phase: { step: 'done' } }))
    done()
    render(
      <>
        <RecordingCleanupHost />
        <GraphicsHost />
      </>,
    )
    const box = screen.getByRole('checkbox', { name: /With cutaways/ }) as HTMLInputElement
    expect(box.checked).toBe(false)
    screen.getByText(/Unticked, its cutaways are listed switched off/)
    fireEvent.click(screen.getByRole('button', { name: 'Add graphics next' }))
    await screen.findByText('Step 1 of 3: the moments')
    const st = useGraphics.getState().beats
    expect(st.find((b) => b.id === 'c1')!.on).toBe(false)
    // the graphics are as the AI said
    expect(st.find((b) => b.id === 'b1')!.on).toBe(true)
    act(() => closeGraphics())
    // ticked: on as the AI said
    done()
    fireEvent.click(await screen.findByRole('checkbox', { name: /With cutaways/ }))
    expect(screen.queryByText(/Unticked, its cutaways/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Add graphics next' }))
    await waitFor(() => expect(useGraphics.getState().beats.find((b) => b.id === 'c1')?.on).toBe(true))
  })

  it('step 9c: from a clip’s menu, the AI’s cutaways are on as it said', async () => {
    mockPlan({ beats: (lines) => [{ id: 'c1', start: lines[2].start, end: lines[2].end, graphic: { kind: 'cutaway', search: 'a busy workshop' }, why: 'a place', on: true, from: 'ai' }] })
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    await screen.findByText('Step 1 of 3: the moments')
    expect(useGraphics.getState().beats[0].on).toBe(true)
  })

  it('a clip that is not a recording, or nothing on the timeline, is refused', async () => {
    mockPlan()
    await act(() => openGraphics({ assetIds: ['nope'] }))
    expect(useGraphics.getState().open).toBe(false)
    expect(useToasts.getState().toasts.at(-1)?.text).toBe('The recording isn’t on the timeline')
  })
})
