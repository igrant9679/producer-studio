// Results (roadmap step 19): the page shows each sent video's numbers and how it compares, says "too early" rather than
// guess, asks Publisher again when its answer is old, and an editor decides whether the shorts picker is told.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { PostResults, SpaceResults, VideoResult } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import ResultsPage, { whyNot } from '../pages/ResultsPage'
import { networkName, resultFigures } from '../publisher/resultWords'
import { useSystem } from '../system'

const DAY = 86_400_000
const posted = (views: number, o: Partial<PostResults> = {}): PostResults => ({ state: 'posted', at: Date.now(), accounts: [{ network: 'tiktok', account: 'a1', name: '@us', status: 'posted', postedAt: Date.now() - 20 * DAY, link: 'https://t.example/1', latest: { at: Date.now(), views, likes: 85 } }], ...o })
const video = (id: string, o: Partial<VideoResult> = {}): VideoResult => ({ exportId: id, name: `Video ${id}`, projectId: 'p1', projectName: 'Launch', assetId: 'as1', seconds: 42, sentAt: Date.now() - 21 * DAY, url: `https://pub.example.com/${id}`, results: posted(1240), compared: { ratio: 2.14 }, ...o })
const space = (o: Partial<SpaceResults> = {}): SpaceResults => ({ connected: true, at: Date.now() - 60_000, stale: false, videos: [video('a')], patterns: { have: 6, need: 14, patterns: [] }, told: [], tell: true, ...o })

const signIn = (role = 'owner') => useSession.setState({ workspaceId: 'w1', user: { id: 'u1', name: 'Olu', email: 'o@example.com' }, workspaces: [{ id: 'w1', name: 'Space', role, personal: false }] } as never)
const show = () => render(<MemoryRouter><ResultsPage /></MemoryRouter>)
const row = async (name: string) => (await screen.findByText(name)).closest('li')!

beforeEach(() => {
  signIn()
  useSystem.setState({ info: { mode: 'cloud' } } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  useSystem.setState({ info: undefined } as never)
})

describe('the Results page', () => {
  it('shows the numbers per account, the comparison, and links to the post and Publisher', async () => {
    vi.spyOn(api, 'spaceResults').mockResolvedValue(space())
    const refresh = vi.spyOn(api, 'refreshSpaceResults')
    show()
    const r = within(await row('Video a'))
    expect(r.getByText('1,240 views · 85 likes')).toBeTruthy()
    expect(r.getByText('2.1× your usual')).toBeTruthy()
    expect(r.getByRole('link', { name: 'Open the post on TikTok' }).getAttribute('href')).toBe('https://t.example/1')
    expect(r.getByRole('link', { name: 'Open Video a in Publisher' }).getAttribute('href')).toBe('https://pub.example.com/a')
    expect(refresh).not.toHaveBeenCalled()
  })

  it('says why a video isn’t compared, and where one that isn’t out yet stands', async () => {
    vi.spyOn(api, 'spaceResults').mockResolvedValue(
      space({ videos: [video('new', { compared: { not: 'early' } }), video('few', { compared: { not: 'few' } }), video('wait', { results: { state: 'waiting', at: 1, accounts: [{ network: 'tiktok', account: 'a1', status: 'pending' }] }, compared: { not: 'not-posted' } }), video('sent', { results: undefined, compared: undefined }), video('gone', { results: posted(9, { missing: true }) })] }),
    )
    show()
    expect(within(await row('Video new')).getByText('Compared once it has been out a week')).toBeTruthy()
    expect(within(await row('Video few')).getByText(/5 other videos on the same account/)).toBeTruthy()
    expect(within(await row('Video wait')).getByText('Waiting for approval in Publisher')).toBeTruthy()
    expect(within(await row('Video sent')).getByText('Sent to Publisher')).toBeTruthy()
    expect(within(await row('Video gone')).getByText(/these are its last numbers/)).toBeTruthy()
    expect(whyNot('not-posted')).toBeNull()
  })

  it('too few videos: says so and how many it needs; enough and nothing: claims nothing; a pattern: with its counts and its limits', async () => {
    const get = vi.spyOn(api, 'spaceResults').mockResolvedValue(space())
    show()
    expect(await screen.findByText(/Too early to say: 6 of the 14 videos/)).toBeTruthy()
    cleanup()
    get.mockResolvedValue(space({ patterns: { have: 20, need: 14, patterns: [] } }))
    show()
    expect(await screen.findByText(/Nothing stands out among 20 videos/)).toBeTruthy()
    cleanup()
    get.mockResolvedValue(space({ patterns: { have: 40, need: 14, patterns: [{ id: 'question', who: 'Videos that open with a question', times: 2.3, count: 18, others: 22, ids: [] }] } }))
    show()
    const li = (await screen.findByText('Videos that open with a question')).closest('li')!
    expect(li.textContent).toBe('Videos that open with a question get 2.3× what the others do (18 against 22)')
    expect(screen.getByText(/It says what goes together, not why/)).toBeTruthy()
  })

  it('an old answer is shown at once and asked for again, once', async () => {
    vi.spyOn(api, 'spaceResults').mockResolvedValue(space({ stale: true }))
    const refresh = vi.spyOn(api, 'refreshSpaceResults').mockResolvedValue(space({ stale: true, videos: [video('a', { results: posted(5000) })] }))
    show()
    expect(await screen.findByText('5,000 views · 85 likes')).toBeTruthy()
    expect(refresh).toHaveBeenCalledTimes(1)
    fireEvent.click(screen.getByRole('button', { name: 'Check now' }))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(2))
  })

  it('puts the best first when asked, those not compared last', async () => {
    vi.spyOn(api, 'spaceResults').mockResolvedValue(space({ videos: [video('x', { compared: { not: 'few' } }), video('low', { compared: { ratio: 0.5 } }), video('top', { compared: { ratio: 4 } })] }))
    show()
    await screen.findByText('Video x')
    const names = () => within(screen.getByRole('list', { name: 'Videos sent to Publisher' })).getAllByText(/^Video /).map((e) => e.textContent)
    expect(names()).toEqual(['Video x', 'Video low', 'Video top'])
    fireEvent.change(screen.getByLabelText('Order'), { target: { value: 'best' } })
    expect(names()).toEqual(['Video top', 'Video low', 'Video x'])
  })

  it('what the shorts picker is told can be read, and turned off by an editor but not a viewer', async () => {
    vi.spyOn(api, 'spaceResults').mockResolvedValue(space({ told: [{ ratio: 3, seconds: 30, hook: 'Stop doing this' }] }))
    const tell = vi.spyOn(api, 'tellResults').mockResolvedValue(space({ tell: false }))
    show()
    expect(await screen.findByText(/“Stop doing this”/)).toBeTruthy()
    fireEvent.click(screen.getByRole('checkbox', { name: /Tell the AI that picks shorts/ }))
    expect(await screen.findByText('It picks from what is said in the recording alone.')).toBeTruthy()
    expect(tell).toHaveBeenCalledWith('w1', false)
    cleanup()
    signIn('viewer')
    show()
    expect(((await screen.findByRole('checkbox')) as HTMLInputElement).disabled).toBe(true)
  })

  it('not connected, nothing sent, Publisher’s refusal, and the Windows app each say what to do', async () => {
    const get = vi.spyOn(api, 'spaceResults').mockResolvedValue(space({ connected: false, videos: [] }))
    show()
    expect((await screen.findByRole('link', { name: 'Settings → Publisher' })).getAttribute('href')).toBe('/settings#publisher')
    cleanup()
    get.mockResolvedValue(space({ videos: [] }))
    show()
    expect(await screen.findByText('Nothing sent to Publisher yet')).toBeTruthy()
    cleanup()
    get.mockResolvedValue(space({ error: 'Publisher refused the token.' }))
    show()
    expect(await screen.findByText(/Publisher didn’t answer last time: Publisher refused the token/)).toBeTruthy()
    cleanup()
    get.mockClear()
    useSystem.setState({ info: { mode: 'desktop' } } as never)
    show()
    expect(await screen.findByText('Results are on the website')).toBeTruthy()
    expect(get).not.toHaveBeenCalled()
  })
})

it('a result in a few words', () => {
  expect(resultFigures(posted(1))).toBe('1 view · 85 reactions')
  expect(resultFigures({ state: 'scheduled', scheduledAt: Date.now() + DAY, at: 1, accounts: [] })).toBe('Scheduled')
  expect([networkName('youtube'), networkName('mastodon')]).toEqual(['YouTube', 'Mastodon'])
})
