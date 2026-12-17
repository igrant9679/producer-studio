// Pictures to post (roadmap step 24): find the lines, make a quote card or a carousel from them (each quote the video's
// own words), see each picture with its check, keep the words to post, send to Publisher; and the Exports page's
// "Coming up in Publisher", which replaced a made-up calendar with what is really queued there.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type Job, type PictureSet, type PostPictures, type PublisherQueue as Queue } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { PicturesToPost } from '../PicturesToPost'
import { PublisherQueue, dayOf } from '../PublisherQueue'

const LINES = [
  { at: 2, text: 'Hello there and welcome back.' },
  { at: 6, text: 'Forty percent of launches stall in the first month after they ship.' },
  { at: 11, text: 'The reason is simple: nobody owns the follow up once the launch is done.' },
  { at: 16, text: 'One owner, one date and one list of what happens next.' },
]
const check = { feedWidth: 360, lines: [20, 22], contrast: 8.6, problems: [] }
const PICTURES: PostPictures = {
  lines: LINES,
  frames: [{ at: 3, why: 'You show something' }],
  quotes: [LINES[2], LINES[1]],
  plan: { cover: 'Why launches stall', points: [{ heading: 'The stall', quote: LINES[1].text, at: 6 }, { heading: 'One owner', quote: LINES[3].text, at: 16 }], end: 'Watch the whole video' },
  suggestedBy: 'ai',
  sets: [],
  madeAt: 1000,
}
const SET: PictureSet = {
  id: 'set_1',
  spec: { kind: 'quote', quote: LINES[2].text, at: 11, by: 'Sam', frameAt: null, sizes: ['portrait', 'square'] },
  sizes: [{ size: 'portrait', slides: [{ bytes: 1, check }] }, { size: 'square', slides: [{ bytes: 1, check: { ...check, problems: [{ kind: 'small', text: 'The words are too small at feed width.' }] } }] }],
  wordProblems: [],
  caption: `“${LINES[2].text}” — Sam`,
  madeAt: 2000,
}

let state: { pictures: PostPictures | null; publisher: { connected: boolean } | null }
function server() {
  vi.spyOn(api, 'pictures').mockImplementation(async () => structuredClone(state))
  const suggest = vi.spyOn(api, 'suggestPictures').mockImplementation(async () => ({ id: 'job_s', status: 'queued', progress: 0 }) as never)
  const draw = vi.spyOn(api, 'drawPictures').mockImplementation(async () => ({ id: 'job_d', status: 'queued', progress: 0 }) as never)
  const send = vi.spyOn(api, 'sendPictures').mockImplementation(async () => ({ id: 'job_p', status: 'queued', progress: 0 }) as never)
  const caption = vi.spyOn(api, 'pictureCaption').mockImplementation(async (_e, _s, c) => ({ pictures: { ...state.pictures!, sets: state.pictures!.sets.map((s) => ({ ...s, caption: c })) } }))
  vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
    if (id === 'job_s') return { id, status: 'done', progress: 1, result: { pictures: PICTURES } } as unknown as Job as never
    if (id === 'job_d') return { id, status: 'done', progress: 1, result: { pictures: { ...PICTURES, sets: [SET] } } } as unknown as Job as never
    state.pictures = { ...state.pictures!, sets: state.pictures!.sets.map((s) => ({ ...s, sent: { postId: 'post_1', url: 'https://myspublisher.app/social/approvals?open=post_1', at: 1 } })) }
    return { id, status: 'done', progress: 1, result: { sent: { postId: 'post_1', url: 'https://myspublisher.app/social/approvals?open=post_1', at: 1 } } } as unknown as Job as never
  })
  return { suggest, draw, send, caption }
}
const open = () => render(<MemoryRouter><PicturesToPost target={{ exportId: 'ex_1', name: 'Launch talk' }} onClose={() => undefined} /></MemoryRouter>)

beforeEach(() => useSession.setState({ workspaceId: 'ws_1', workspaces: [{ id: 'ws_1', name: 'Team', role: 'owner' }] } as never))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Pictures to post', () => {
  it('finds the lines, then makes a quote card from a picked line, shortened, in the sizes ticked', async () => {
    state = { pictures: null, publisher: { connected: true } }
    const s = server()
    open()
    fireEvent.click(await screen.findByRole('button', { name: 'Find the lines' }))
    // the AI's picks, the first chosen; another can be picked or searched for
    const picks = await screen.findByRole('radiogroup', { name: 'Lines your AI picked' })
    expect(within(picks).getAllByRole('radio')).toHaveLength(2)
    expect(s.suggest).toHaveBeenCalledWith('ex_1')
    fireEvent.change(screen.getByLabelText('Or any line you say'), { target: { value: 'one owner' } })
    fireEvent.click(await screen.findByRole('button', { name: /One owner, one date/ }))
    expect((screen.getByLabelText(/The quote/) as HTMLTextAreaElement).value).toBe(LINES[3].text)
    // a word not said is flagged before anything is drawn
    fireEvent.change(screen.getByLabelText(/The quote/), { target: { value: 'One owner and one magic date' } })
    expect(await screen.findByText(/This word isn’t said in the video: magic/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText(/The quote/), { target: { value: 'One owner, one date' } })
    fireEvent.click(screen.getByRole('checkbox', { name: /Story 9:16/ }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Wide 16:9/ }))
    fireEvent.change(screen.getByLabelText(/Under the quote/), { target: { value: 'Sam' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make the quote card' }))
    await waitFor(() => expect(s.draw).toHaveBeenCalled())
    expect(s.draw.mock.calls[0]).toEqual(['ex_1', { kind: 'quote', quote: 'One owner, one date', at: 16, by: 'Sam', frameAt: null, sizes: ['portrait', 'square'] }, undefined])
    expect(await screen.findByRole('article', { name: 'Quote card 1' })).toBeTruthy()
  })

  it('a set shows each size and what its check found; its words are saved; it is sent, then opens in Publisher', async () => {
    state = { pictures: { ...PICTURES, sets: [SET] }, publisher: { connected: true } }
    const s = server()
    open()
    const card = await screen.findByRole('article', { name: 'Quote card 1' })
    expect(within(card).getByRole('img', { name: /Portrait 4:5/ })).toBeTruthy()
    expect(within(card).getByText(/Square: The words are too small/)).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: 'Square' }))
    expect(within(card).getByRole('img', { name: /Square/ }).getAttribute('src')).toContain('/pictures/set_1/square/0')
    fireEvent.change(within(card).getByLabelText('Words to post with it'), { target: { value: 'New words' } })
    fireEvent.click(within(card).getByRole('button', { name: /Send to Publisher/ }))
    // the changed words are saved first, then sent
    await waitFor(() => expect(s.send).toHaveBeenCalledWith('ex_1', 'set_1'))
    expect(s.caption).toHaveBeenCalledWith('ex_1', 'set_1', 'New words')
    expect((await within(card).findByRole('link', { name: /Open in Publisher/ })).getAttribute('href')).toContain('post_1')
  })

  it('the space’s AI looks at a set when asked, its price said first; what it saw is shown (step 27)', async () => {
    state = { pictures: { ...PICTURES, sets: [SET] }, publisher: null, ai: { provider: 'anthropic-key', model: 'claude-sonnet-4-5' } } as never
    server()
    const look = vi.spyOn(api, 'lookAtPictures').mockImplementation(async () => ({ id: 'job_l', status: 'queued', progress: 0 }) as never)
    const seen = { at: 3, size: 'portrait' as const, seen: [{ picture: 1, what: 'The last word is cut off at the right edge', sure: true }] }
    vi.spyOn(api, 'job').mockImplementation(async (id: string) => ({ id, status: 'done', progress: 1, result: { pictures: { ...PICTURES, sets: [{ ...SET, look: seen }] } } }) as never)
    open()
    const card = await screen.findByRole('article', { name: 'Quote card 1' })
    expect(within(card).getByText(/Roughly \$0\.0\d\. It looks for a word misspelt/)).toBeTruthy()
    fireEvent.click(within(card).getByRole('button', { name: /Have the AI look at them/ }))
    await waitFor(() => expect(look).toHaveBeenCalledWith('ex_1', 'set_1'))
    const list = await within(card).findByRole('list', { name: 'What the AI saw on Quote card 1' })
    expect(list.textContent).toContain('The last word is cut off at the right edge')
    expect(within(card).queryByRole('button', { name: /Have the AI look/ })).toBeNull()
  })

  it('no AI that can see pictures: no look offered; nothing seen is said plainly', async () => {
    state = { pictures: { ...PICTURES, sets: [SET, { ...SET, id: 'set_2', look: { at: 1, size: 'portrait', seen: [] } }] }, publisher: null, ai: null } as never
    server()
    open()
    await screen.findByRole('article', { name: 'Quote card 1' })
    expect(screen.queryByRole('button', { name: /Have the AI look/ })).toBeNull()
    expect(screen.getByText(/The AI looked at the portrait 4:5 picture and saw nothing wrong/)).toBeTruthy()
  })

  it('says why a set can’t be sent: not connected; the desktop edition shows no Send at all', async () => {
    state = { pictures: { ...PICTURES, sets: [SET] }, publisher: { connected: false } }
    server()
    open()
    const b = await screen.findByRole('button', { name: /Send to Publisher/ })
    expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(b.getAttribute('data-tip')).toContain('Settings → Publisher')
    cleanup()
    state = { pictures: { ...PICTURES, sets: [SET] }, publisher: null }
    open()
    await screen.findByRole('article', { name: 'Quote card 1' })
    expect(screen.queryByRole('button', { name: /Send to Publisher/ })).toBeNull()
  })

  it('a carousel needs a cover and two points, each a heading and a line', async () => {
    state = { pictures: { ...PICTURES, plan: null }, publisher: null }
    const s = server()
    open()
    fireEvent.click(await screen.findByRole('tab', { name: 'Carousel' }))
    expect((screen.getByRole('button', { name: 'Make the carousel' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('The cover'), { target: { value: 'Why launches stall' } })
    fireEvent.click(screen.getByRole('button', { name: /Add a point/ }))
    fireEvent.click(screen.getByRole('button', { name: /Add a point/ }))
    fireEvent.change(screen.getByLabelText('Point 1: heading'), { target: { value: 'The stall' } })
    fireEvent.change(screen.getByLabelText('Point 2: heading'), { target: { value: 'The fix' } })
    fireEvent.click(screen.getByRole('button', { name: 'Make the carousel' }))
    await waitFor(() => expect(s.draw).toHaveBeenCalled())
    const spec = s.draw.mock.calls[0][1] as Extract<PictureSet['spec'], { kind: 'carousel' }>
    expect(spec.plan.points.map((p) => p.heading)).toEqual(['The stall', 'The fix'])
    expect(spec.plan.points.every((p) => LINES.some((l) => l.text === p.quote))).toBe(true)
    expect(spec.sizes).toEqual(['portrait', 'square'])
  })
})

describe('Coming up in Publisher', () => {
  const now = Date.now()
  const Q: Queue = {
    connected: true, days: 14, timeZone: 'UTC', calendar: 'https://myspublisher.app/social/calendar', at: now,
    scheduled: [
      { id: 'p1', at: now + 3600_000, words: 'Ship it', networks: ['instagram', 'linkedin'], state: 'scheduled', exportId: 'ex_1', url: 'https://myspublisher.app/social/p1/edit' },
      { id: 'p2', at: now + 5 * 86_400_000, words: 'Later', networks: ['twitter'], state: 'scheduled', exportId: null, url: 'https://myspublisher.app/social/p2/edit' },
    ],
    waiting: [{ id: 'w1', at: null, words: 'Held', networks: ['threads'], state: 'waiting', exportId: null, url: 'https://myspublisher.app/social/approvals?open=w1' }],
  }
  const show = () => render(<MemoryRouter><PublisherQueue workspaceId="ws_1" exportNames={{ ex_1: 'Launch talk' }} /></MemoryRouter>)

  it('lists what is scheduled by day in Publisher’s time zone, and what waits for approval, each opening in Publisher', async () => {
    const get = vi.spyOn(api, 'publisherQueue').mockImplementation(async () => Q)
    show()
    expect(await screen.findByRole('heading', { name: dayOf(Q.scheduled[0].at!, 'UTC') })).toBeTruthy()
    expect(screen.getByText('From Producer: Launch talk')).toBeTruthy()
    expect(screen.getByText('Instagram')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Waiting for approval in Publisher (1)' })).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Open in Publisher: Held' }).getAttribute('href')).toBe(Q.waiting[0].url)
    expect(screen.getByRole('link', { name: /Publisher’s calendar/ }).getAttribute('href')).toBe(Q.calendar)
    fireEvent.click(screen.getByRole('button', { name: 'Ask Publisher again' }))
    await waitFor(() => expect(get).toHaveBeenLastCalledWith('ws_1', true))
    // nothing made up: no calendar of empty days, no "Soon"
    expect(screen.queryByText(/Soon/)).toBeNull()
  })

  it('not connected points to Settings; Publisher’s refusal is said', async () => {
    vi.spyOn(api, 'publisherQueue').mockImplementation(async () => ({ connected: false }))
    show()
    expect((await screen.findByRole('link', { name: 'Settings → Publisher' })).getAttribute('href')).toBe('/settings#publisher')
    cleanup()
    vi.spyOn(api, 'publisherQueue').mockImplementation(async () => ({ connected: true, error: 'Publisher refused the token.' }))
    show()
    expect((await screen.findByRole('alert')).textContent).toContain('refused the token')
  })

  it('a day is Today, Tomorrow, else its name', () => {
    const t = Date.UTC(2026, 11, 16, 10)
    expect(dayOf(t + 3600_000, 'UTC', t)).toBe('Today')
    expect(dayOf(t + 86_400_000, 'UTC', t)).toBe('Tomorrow')
    expect(dayOf(t + 3 * 86_400_000, 'UTC', t)).toMatch(/Saturday/)
  })
})
