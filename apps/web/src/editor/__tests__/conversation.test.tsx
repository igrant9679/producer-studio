// Frame the conversation… (roadmap step 16): the questions, the naming, the framing as one undo step, one shot changed in
// Properties, and several cameras laid out from Create new → Edit a conversation.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type Asset, type Conversation, type Project, type VideoItem, addAsset, addItem, createProject, createVideoItem, namePeople } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as apiModule from '../../lib/api'
import { useToasts } from '../../lib/toast'
import { ConversationHost, ShotButtons, openConversation, startCameras, useConversation } from '../Conversation'
import { useEditor } from '../store'

const { api } = apiModule
const S = () => useEditor.getState()
const face = (x: number) => ({ x, y: 0.4, w: 0.1, h: 0.2 })
const talk = (over: Partial<Conversation> = {}): Conversation => ({
  version: 1,
  people: [
    { id: 'p1', name: 'Speaker 1', seconds: 18, sample: { start: 1, end: 5 }, seat: 's1', match: 'sure' },
    { id: 'p2', name: 'Speaker 2', seconds: 12, sample: { start: 11, end: 15 }, seat: 's2', match: 'guess' },
  ],
  turns: [
    { start: 0, end: 10, who: 0 },
    { start: 10, end: 22, who: 1 },
    { start: 22, end: 30, who: 0 },
  ],
  seats: [
    { id: 's1', box: face(0.25), share: 1, at: 2 },
    { id: 's2', box: face(0.75), share: 1, at: 12 },
  ],
  ...over,
})
const asset = (id: string, over: Partial<Asset> = {}): Asset => ({ id, kind: 'video', name: `${id}.mp4`, src: `/x/${id}.mp4`, duration: 30, width: 3840, height: 2160, hasAudio: true, ...over })
function project(): Project {
  const p = addAsset(createProject({ id: 'p1', width: 1920, height: 1080 }), asset('a'))
  return addItem(p, createVideoItem(asset('a'), 0, { id: 'va', duration: 30, in: 0 }))
}
const clips = () => S().project.tracks.flatMap((t) => t.items).filter((i): i is VideoItem => i.type === 'video')
const main = () => S().project.tracks.find((t) => t.main)!.items as VideoItem[]
const toasts = () => useToasts.getState().toasts.map((t) => t.text)
const names = (c: Conversation) => vi.spyOn(api, 'nameSpeakers').mockImplementation(async (_id, people) => ({ conversation: namePeople(c, undefined, people).conversation, asset: { asset: asset('a'), status: 'ready' } }) as never)

beforeEach(() => {
  useToasts.setState({ toasts: [] })
  useConversation.setState({ open: false, known: {}, cameras: undefined })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => useConversation.setState({ open: false }))
  cleanup()
  vi.restoreAllMocks()
})

describe('Frame the conversation…', () => {
  it('asks how many speak, listens, then names each person and frames whoever is talking as one undo step', async () => {
    const c = talk()
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: null })
    const find = vi.spyOn(api, 'findSpeakers').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Waiting' } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j1', status: 'done', progress: 1, result: { assetId: 'a', conversation: c } } as never)
    const patch = names(c)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    fireEvent.change(screen.getByLabelText('How many people speak?'), { target: { value: '2' } })
    fireEvent.click(screen.getByRole('button', { name: 'Work out who speaks' }))
    const first = await screen.findByLabelText('Name of speaker 1')
    expect(find).toHaveBeenCalledWith('a', 2)
    const dialog = screen.getByRole('dialog', { name: 'Frame the conversation' })
    expect(dialog.textContent).toContain('2 people speak')
    // the place that was a guess is marked, and only that one
    expect(within(dialog).getAllByText(/best guess/).length).toBe(2)
    fireEvent.change(first, { target: { value: 'Sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Frame it' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(patch).toHaveBeenCalledWith('a', [{ id: 'p1', name: 'Sam', seat: 's1' }, { id: 'p2', name: 'Speaker 2', seat: 's2' }])
    expect(main().map((i) => i.shot?.label)).toEqual(['Sam', 'Speaker 2', 'Sam'])
    expect(S().history.past.at(-1)?.label).toBe('Frame the conversation')
    expect(toasts().at(-1)).toContain('Framed: 3 shots.')
    act(() => S().undo())
    expect(clips()).toHaveLength(1)
    expect(clips()[0].shot).toBeUndefined()
  })

  it('a place holds one person: giving it to somebody else leaves the first off camera', async () => {
    const c = talk()
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: c })
    const patch = names(c)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    const two = screen.getByRole('group', { name: 'Where Speaker 2 is' })
    fireEvent.click(within(two).getByRole('button', { name: 'Face 1 from the left' }))
    const one = screen.getByRole('group', { name: 'Where Speaker 1 is' })
    expect(within(one).getByRole('button', { name: 'Off camera' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Only the names' }))
    await waitFor(() => expect(patch).toHaveBeenCalledWith('a', [{ id: 'p1', name: 'Speaker 1', seat: null }, { id: 'p2', name: 'Speaker 2', seat: 's1' }]))
    // only the names: the timeline is as it was
    expect(clips()).toHaveLength(1)
  })

  it('takes the framing off again', async () => {
    const c = talk({ named: true })
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: c })
    names(c)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    expect(screen.queryByRole('button', { name: 'Take the framing off' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Frame it' }))
    await waitFor(() => expect(main()).toHaveLength(3))
    await act(() => openConversation(main()[1].id))
    expect((screen.getByLabelText('Name of speaker 1') as HTMLInputElement).value).toBe('Speaker 1')
    fireEvent.click(screen.getByRole('button', { name: 'Take the framing off' }))
    expect(clips()).toHaveLength(1)
  })

  it('only the names: the timeline stays as it is', async () => {
    const c = talk()
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: c })
    const patch = names(c)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    const before = S().project
    fireEvent.change(screen.getByLabelText('Name of speaker 2'), { target: { value: 'Ada' } })
    fireEvent.click(screen.getByRole('button', { name: 'Only the names' }))
    await waitFor(() => expect(toasts().at(-1)).toBe('The names are on the transcript'))
    expect(patch.mock.calls[0][1][1]).toMatchObject({ id: 'p2', name: 'Ada' })
    expect(S().project.tracks).toEqual(before.tracks)
  })

  it('a video that already cuts between people only gets its names', async () => {
    const c = talk({ edited: true })
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: c })
    names(c)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    expect(screen.getByRole('dialog').textContent).toContain('already cuts from one person to another')
    expect(screen.queryByRole('button', { name: 'Frame it' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Keep the names' }))
    await waitFor(() => expect(toasts().at(-1)).toBe('The names are on the transcript'))
    expect(clips()).toHaveLength(1)
  })

  it('says why when this server can’t, and offers nothing to start', async () => {
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: null, missing: 'The voice model isn’t on this server' })
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    expect(screen.getByRole('alert').textContent).toContain('voice model')
    expect(screen.queryByRole('button', { name: 'Work out who speaks' })).toBeNull()
  })

  it('closing while it listens stops the job, and its answer is dropped', async () => {
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: null })
    vi.spyOn(api, 'findSpeakers').mockResolvedValue({ id: 'j1', status: 'queued', progress: 0, message: 'Waiting' } as never)
    let finish!: (v: unknown) => void
    vi.spyOn(api, 'job').mockReturnValue(new Promise((r) => (finish = r)) as never)
    const cancel = vi.spyOn(api, 'cancelJob').mockResolvedValue(undefined as never)
    render(<ConversationHost />)
    await act(() => openConversation('va'))
    fireEvent.click(screen.getByRole('button', { name: 'Work out who speaks' }))
    await waitFor(() => expect(useConversation.getState().phase).toMatchObject({ step: 'working', jobId: 'j1' }))
    fireEvent.click(screen.getByRole('button', { name: 'Stop' }))
    expect(cancel).toHaveBeenCalledWith('j1')
    expect(screen.queryByRole('dialog')).toBeNull()
    // opened again meanwhile: the old answer doesn't take the place of the new questions
    await act(() => openConversation('va'))
    await act(async () => finish({ id: 'j1', status: 'done', progress: 1, result: { assetId: 'a', conversation: talk() } }))
    expect(useConversation.getState().phase.step).toBe('ask')
    expect(screen.getByRole('button', { name: 'Work out who speaks' })).toBeTruthy()
  })
})

describe('the Shot buttons', () => {
  it('show who is in the clip and change it, the split view included', async () => {
    const c = talk({ named: true })
    vi.spyOn(api, 'conversation').mockResolvedValue({ conversation: c })
    names(c)
    const host = render(<ConversationHost />)
    await act(() => openConversation('va'))
    fireEvent.click(screen.getByRole('button', { name: 'Frame it' }))
    await waitFor(() => expect(main()).toHaveLength(3))
    host.unmount()
    const Shown = () => {
      const p = useEditor((s) => s.project)
      return <ShotButtons item={p.tracks.find((t) => t.main)!.items[1] as VideoItem} />
    }
    render(<Shown />)
    expect(screen.getByRole('button', { name: 'Speaker 2' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Speaker 1 + Speaker 2' }))
    expect(main()[1].shot).toMatchObject({ kind: 'split', who: ['p1', 'p2'], label: 'Speaker 1 and Speaker 2' })
    expect(clips().filter((i) => i.shot?.half)).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Speaker 1 + Speaker 2' }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: 'Everyone' }))
    expect(main()[1].shot?.kind).toBe('wide')
    expect(clips().some((i) => i.shot?.half)).toBe(false)
  })
})

describe('several cameras', () => {
  it('are lined up, then laid out with the sound on a track of its own, and framed camera by camera', async () => {
    const c = talk({
      seats: [
        { id: 's1', box: face(0.5), share: 1, at: 2, camera: 'a' },
        { id: 's2', box: face(0.5), share: 1, at: 12, camera: 'b' },
      ],
      cameras: [
        { assetId: 'a', name: 'Sam', offset: 0 },
        { assetId: 'b', name: 'Ada', offset: -2 },
      ],
    })
    const line = vi.spyOn(api, 'lineUp').mockResolvedValue({ id: 'j2', status: 'queued', progress: 0, message: 'Waiting' } as never)
    vi.spyOn(api, 'job').mockResolvedValue({ id: 'j2', status: 'done', progress: 1, result: { assetId: 'snd', conversation: c } } as never)
    vi.spyOn(api, 'asset').mockImplementation(async (id) => ({ status: 'ready', asset: id === 'snd' ? asset('snd', { kind: 'audio', width: undefined, height: undefined }) : asset(id) }) as never)
    names(c)
    S().load({ project: createProject({ id: 'p2', width: 1920, height: 1080 }), version: 1, projectId: 'p2', demo: false, workspaceId: 'w1' })
    render(<ConversationHost />)
    act(() => startCameras(['a', 'b']))
    fireEvent.change(screen.getByLabelText('Which sound?'), { target: { value: 'all' } })
    fireEvent.click(screen.getByRole('button', { name: 'Work out who speaks' }))
    await screen.findByLabelText('Name of speaker 1')
    expect(line).toHaveBeenCalledWith({ assetIds: ['a', 'b'], count: undefined, sound: 'all', projectId: 'p2' })
    expect(S().project.tracks.flatMap((t) => t.items).filter((i) => i.type === 'audio')).toHaveLength(1)
    expect(main()).toHaveLength(1)
    expect(main()[0].muted).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Frame it' }))
    await waitFor(() => expect(main()).toHaveLength(3))
    expect(main().map((i) => i.assetId)).toEqual(['a', 'b', 'a'])
    // the same moment of the second camera's file, which started two seconds earlier
    expect(main()[1].in - main()[1].start).toBeCloseTo(2, 2)
  })
})
