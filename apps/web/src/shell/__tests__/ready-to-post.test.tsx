// Ready to post (roadmap step 8, part 8a): the window says what it will do before anything is asked, writes through the
// job, shows each title with the line it is built on, flags a number the video never says and a caption over its
// platform's limit as it is typed, copies each platform's text with the right hashtags, saves the edits with one Save,
// keeps the words there were when writing again fails, and keeps "write them again" with a note as a correction.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type Job, type PostWords, checkPostWords } from '@producer/core'
import { StrictMode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { rulesApi } from '../../lib/rulesApi'
import { useSession } from '../../lib/session'
import { ReadyToPost, ReadyToPostHost, openReadyToPost, parseClock, useReadyToPost } from '../ReadyToPost'

const lines = Array.from({ length: 30 }, (_, i) => ({ start: i * 20 + 0.4, end: i * 20 + 19, text: i === 2 ? 'Forty percent of launches stall.' : `Line ${i}.` }))
const WORDS: PostWords = checkPostWords(
  lines,
  {
    titles: [{ text: 'Why 40% of launches stall', line: 2 }, { text: 'The launch question', line: 5 }, { text: 'What I would do again', line: 9 }],
    description: 'What I learned launching.',
    chapters: [{ line: 0, title: 'Intro' }, { line: 10, title: 'The stall' }, { line: 20, title: 'What worked' }],
    hashtags: ['launch', 'startups', 'product', 'saas', 'growth', 'founders'],
    captions: { tiktok: 'The stall.', instagram: 'Why launches stall.', linkedin: 'What I learned.' },
  },
  600,
  1000,
)

function server(o: { post?: PostWords | null; written?: PostWords } = {}) {
  let kept: PostWords | null = o.post === undefined ? null : o.post
  const postWords = vi.spyOn(api, 'postWords').mockImplementation(async () => ({ post: kept }))
  const writePost = vi.spyOn(api, 'writePost').mockImplementation(async () => ({ id: 'job_post', status: 'queued', progress: 0 }) as never)
  vi.spyOn(api, 'job').mockImplementation(async () => {
    const w = o.written ?? WORDS
    if (w.decidedBy === 'ai') kept = w
    return { id: 'job_post', status: 'done', progress: 1, result: { post: w } } as unknown as Job as never
  })
  const savePost = vi.spyOn(api, 'savePost').mockImplementation(async (_id, e) => {
    kept = { ...(kept as PostWords), ...e, captions: { ...(kept as PostWords).captions, ...(e.captions ?? {}) } } as PostWords
    return { post: kept }
  })
  const correct = vi.spyOn(rulesApi, 'correct').mockImplementation(async () => ({ kept: 1 }))
  return { postWords, writePost, savePost, correct }
}

const target = { exportId: 'ex_1', name: 'Launch talk', projectId: 'p1', projectName: 'Launch' }
const open = () => render(<ReadyToPost target={target} onClose={() => undefined} />)

beforeEach(() => {
  useSession.setState({ workspaceId: 'ws_1' } as never)
  Object.assign(navigator, { clipboard: { writeText: vi.fn(async () => undefined) } })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useReadyToPost.setState({ target: null })
})

describe('Ready to post (part 8a)', () => {
  it('says what it will do and what it costs before anything is asked, then writes through the job', async () => {
    const s = server()
    open()
    expect(await screen.findByText(/two questions to your space’s AI about the transcript/)).toBeTruthy()
    expect(s.writePost).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Write them' }))
    expect(await screen.findByLabelText('Title 1')).toBeTruthy()
    expect(s.writePost).toHaveBeenCalledWith('ex_1', undefined)
    expect((screen.getByLabelText('Title 1') as HTMLInputElement).value).toBe('Why 40% of launches stall')
    expect(screen.getByText('From what you say: “Forty percent of launches stall.”')).toBeTruthy()
  })

  it('says when the second reading put something right', async () => {
    server({ post: { ...WORDS, checked: { fixed: [{ part: 'title0', wrong: 'nobody' }] } } })
    open()
    expect(await screen.findByText(/checked them against the video and put right one that said more than you do/)).toBeTruthy()
  })

  it('shows the words kept on the export without asking again', async () => {
    const s = server({ post: WORDS })
    open()
    expect(await screen.findByLabelText('Title 3')).toBeTruthy()
    expect(s.writePost).not.toHaveBeenCalled()
    // the chapters, each a time and a name
    expect((screen.getByLabelText('Chapter 2 starts at') as HTMLInputElement).value).toBe('3:20')
    expect((screen.getByLabelText('Chapter 2 name') as HTMLInputElement).value).toBe('The stall')
    // nothing to check
    expect(screen.queryByText(/isn’t said in the video/)).toBeNull()
  })

  it('flags a number the video never says, and a caption over its limit, as they are typed', async () => {
    server({ post: WORDS })
    open()
    fireEvent.change(await screen.findByLabelText('Title 2'), { target: { value: 'The 70 launch questions' } })
    expect(screen.getByText(/70 isn’t said in the video/)).toBeTruthy()
    fireEvent.click(screen.getByRole('tab', { name: /LinkedIn/ }))
    fireEvent.change(screen.getByLabelText('LinkedIn caption'), { target: { value: 'y'.repeat(3001) } })
    expect(screen.getByText(/LinkedIn takes 3,000/)).toBeTruthy()
  })

  it('copies each platform’s text with its own number of hashtags', async () => {
    server({ post: WORDS })
    open()
    await screen.findByLabelText('Title 1')
    fireEvent.click(screen.getByRole('button', { name: 'Copy for YouTube' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenCalledWith('What I learned launching.\n\n0:00 Intro\n3:20 The stall\n6:40 What worked\n\n#launch #startups #product'))
    fireEvent.click(screen.getByRole('tab', { name: /Instagram Reels/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Copy for Instagram Reels' }))
    await waitFor(() => expect(navigator.clipboard.writeText).toHaveBeenLastCalledWith('Why launches stall.\n\n#launch #startups #product #saas #growth'))
  })

  it('saves the edits with the one Save, hashtags cleaned and a chapter time typed as YouTube writes it', async () => {
    const s = server({ post: WORDS })
    open()
    const save = await screen.findByRole('button', { name: 'Save' })
    expect((save as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Title 1'), { target: { value: 'Launches stall: here is why' } })
    fireEvent.change(screen.getByRole('textbox', { name: 'Hashtags' }), { target: { value: '#launch, #Launch #new tag' } })
    fireEvent.change(screen.getByLabelText('Chapter 2 starts at'), { target: { value: '4:05' } })
    expect((save as HTMLButtonElement).disabled).toBe(false)
    await act(async () => fireEvent.click(save))
    const e = s.savePost.mock.calls[0][1]
    expect(e.titles?.[0]).toEqual({ ...WORDS.titles[0], text: 'Launches stall: here is why' })
    expect(e.hashtags).toEqual(['launch', 'new', 'tag'])
    expect(e.chapters?.[1]).toEqual({ at: 245, title: 'The stall' })
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true))
  })

  it('asks before closing with changes not saved', async () => {
    server({ post: WORDS })
    const onClose = vi.fn()
    render(<ReadyToPost target={target} onClose={onClose} />)
    fireEvent.change(await screen.findByLabelText('Title 1'), { target: { value: 'Changed' } })
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).at(-1)!)
    expect(onClose).not.toHaveBeenCalled()
    expect(screen.getByText('Your changes aren’t saved.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Discard them' }))
    expect(onClose).toHaveBeenCalled()
  })

  it('writing again with a note sends the note and keeps it as a correction for posts', async () => {
    const s = server({ post: WORDS })
    open()
    await screen.findByLabelText('Title 1')
    fireEvent.click(screen.getByRole('button', { name: /Write them again…/ }))
    const box = screen.getByRole('region', { name: 'Write them again' })
    fireEvent.change(within(box).getByLabelText(/What should change/), { target: { value: 'No questions in the titles' } })
    await act(async () => fireEvent.click(within(box).getByRole('button', { name: 'Write them again' })))
    expect(s.writePost).toHaveBeenCalledWith('ex_1', 'No questions in the titles')
    await waitFor(() => expect(s.correct).toHaveBeenCalledWith('ws_1', { kind: 'note', text: 'No questions in the titles', where: 'posts', occasion: 'ex_1', from: { source: 'ready-to-post', projectId: 'p1', projectName: 'Launch' } }))
  })

  it('a failed rewrite keeps the words there were and says why', async () => {
    server({ post: WORDS, written: { ...WORDS, decidedBy: 'none', titles: [], note: 'Your AI couldn’t write these (overloaded). Try again in a moment.' } })
    open()
    await screen.findByLabelText('Title 1')
    fireEvent.click(screen.getByRole('button', { name: /Write them again…/ }))
    await act(async () => fireEvent.click(within(screen.getByRole('region', { name: 'Write them again' })).getByRole('button', { name: 'Write them again' })))
    expect(await screen.findByText(/couldn’t write these \(overloaded\)/)).toBeTruthy()
    expect((screen.getByLabelText('Title 1') as HTMLInputElement).value).toBe('Why 40% of launches stall')
  })

  it('without an AI says why and offers to try again', async () => {
    server({ post: { ...WORDS, decidedBy: 'none', titles: [], note: 'Writing these needs your AI, and it isn’t available. Settings → AI.' } })
    open()
    expect(await screen.findByText(/needs your AI/)).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy()
  })

  it('works under React’s development double mount (the app runs in StrictMode)', async () => {
    server({ post: WORDS })
    render(<StrictMode><ReadyToPost target={target} onClose={() => undefined} /></StrictMode>)
    expect(await screen.findByLabelText('Title 1')).toBeTruthy()
  })

  it('opens from anywhere through the host', async () => {
    server({ post: WORDS })
    render(<ReadyToPostHost />)
    act(() => openReadyToPost(target))
    expect(await screen.findByLabelText('Title 1')).toBeTruthy()
  })

  it('reads chapter times as YouTube writes them', () => {
    expect(parseClock('0:00')).toBe(0)
    expect(parseClock('4:05')).toBe(245)
    expect(parseClock('1:02:09')).toBe(3729)
    expect(parseClock('4:65')).toBeUndefined()
    expect(parseClock('soon')).toBeUndefined()
  })
})
