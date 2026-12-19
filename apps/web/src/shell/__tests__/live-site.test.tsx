// What happens on the live site (roadmap step 25): Operator → Live site shows the weeks' counts, why jobs failed, how
// long exports took against the video, the waits and where new spaces stop; a person's page counts each space's week.
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { summariseLiveSite, type OperatorUserDetail, type User } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import OperatorPage, { weekLine } from '../pages/OperatorPage'
import { took } from '../pages/LiveSite'

const DAY = 24 * 3600 * 1000
const now = Date.now()
const ago = (d: number) => now - d * DAY
let handler: (path: string) => unknown = () => []

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => new Response(JSON.stringify(handler(url)), { headers: { 'content-type': 'application/json' } })),
  )
  useSession.setState({ status: 'ready', user: { id: 'u1', email: 'o@example.com', name: 'O', avatarColor: '#fff', createdAt: 0 } as User, workspaces: [], operator: true } as never)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

const live = summariseLiveSite({
  now,
  jobs: [
    { kind: 'export.render', status: 'done', workspaceId: 'a', createdAt: ago(1) },
    { kind: 'export.render', status: 'done', workspaceId: 'b', createdAt: ago(2) },
    { kind: 'export.render', status: 'error', workspaceId: 'b', createdAt: ago(3) },
    { kind: 'ai.recording.shorts', status: 'done', workspaceId: 'a', createdAt: ago(9) },
  ],
  failures: [{ kind: 'export.render', error: 'Couldn’t export “Board review”: a clip is missing', at: ago(3) }],
  uploads: [{ workspaceId: 'a', createdAt: ago(1), seconds: 5400 }],
  clips: [],
  agentCalls: [{ day: new Date(ago(1)).toISOString().slice(0, 10), workspaceId: 'a', amount: 12 }],
  agentsConnected: 1,
  exports: [
    { runMs: 45_000, seconds: 30 },
    { runMs: 75_000, seconds: 50 },
  ],
  waits: [
    { startedAt: ago(1), waitMs: 2_000 },
    { startedAt: ago(2), waitMs: 95_000 },
  ],
  spaces: [
    { createdAt: ago(2), steps: { uploaded: true, project: true, exported: true } },
    { createdAt: ago(5), steps: { uploaded: true } },
    { createdAt: ago(9), steps: {} },
    { createdAt: ago(12), steps: { project: true, exported: true, shared: true } },
  ],
  trials: [
    { startedAt: ago(3), firstVideoAt: ago(3) + 20 * 60_000, downloaded: true, sent: false },
    { startedAt: ago(6), firstVideoAt: ago(6) + 2 * 3600_000, downloaded: false, sent: true },
    { startedAt: ago(10), firstVideoAt: null, downloaded: false, sent: false },
  ],
  keptDays: 30,
})

async function openLive() {
  render(<MemoryRouter><OperatorPage /></MemoryRouter>)
  fireEvent.click(await screen.findByRole('tab', { name: 'Live site' }))
}

describe('Operator → Live site', () => {
  it('shows each job by week, with done, failed and spaces, and why it failed with nothing quoted', async () => {
    handler = (p) => (p === '/api/operator/live' ? live : [])
    await openLive()
    const table = await screen.findByRole('table', { name: 'What people did, by week' })
    const row = (name: string) => within(table).getByRole('rowheader', { name: new RegExp(name) }).closest('tr')!
    const cells = (name: string) => Array.from(row(name).querySelectorAll('td')).map((td) => td.textContent)
    expect(cells('Rendering export')).toEqual(['3 · 2 spaces2 done · 1 failed', '–', '–', '–'])
    expect(cells('Picking moments for shorts')).toEqual(['–', '1 · 1 space1 done', '–', '–'])
    expect(cells('Uploads and recordings')[0]).toBe('1 · 1 space1.5 h of video')
    expect(cells('Agent calls')[0]).toBe('12 · 1 space')
    expect(row('Agent calls').textContent).toContain('1 space with an AI app connected · counted since 16 December 2026')
    fireEvent.click(within(table).getByRole('button', { name: 'Why it failed' }))
    const why = screen.getByRole('list', { name: 'Why Rendering export failed' })
    expect(why.textContent).toContain('Couldn’t export “…”: a clip is missing · once')
    expect(why.textContent).not.toContain('Board review')
  })

  it('says how long exports took against the video, the waits, and where new spaces stop', async () => {
    handler = (p) => (p === '/api/operator/live' ? live : [])
    await openLive()
    const times = await screen.findByRole('table', { name: 'How long exports took' })
    const short = within(times).getByText('Under 1 minute').closest('tr')!
    expect(Array.from(short.querySelectorAll('td')).map((td) => td.textContent)).toEqual(['Under 1 minute', '2', '45 s', '75 s', '1.5 × the video’s length'])
    const waits = screen.getByRole('table', { name: 'How long jobs waited to start' })
    expect(within(waits).getByText('Waited over a minute').closest('tr')!.textContent).toContain('1 of 2')
    const funnel = screen.getByRole('list', { name: 'Where new spaces stop' })
    expect(Array.from(funnel.children).map((li) => li.textContent)).toEqual([
      'Uploaded or recorded something2 of 4 (50%)',
      'Started a video2 of 4 (50%)',
      'Exported a video2 of 4 (50%)',
      'Shared it or sent it to Publisher1 of 4 (25%)',
    ])
    // free trials apart (step 31d): what they reached, and the time to the first video
    const trials = screen.getByRole('list', { name: 'Free trials' })
    expect(Array.from(trials.children).map((li) => li.textContent)).toEqual([
      'Made a first video2 of 3 (67%)',
      'Downloaded a video1 of 3 (33%)',
      'Shared or sent one1 of 3 (33%)',
      expect.stringMatching(/^Time to the first video(20\.0 min|1\.2 h|2\.0 h)$/),
    ])
    expect(screen.getByText(/Finished jobs are kept 30 days/)).toBeTruthy()
  })

  it('says when no free trial has begun', async () => {
    handler = (p) => (p === '/api/operator/live' ? { ...live, trials: { started: 0, firstVideo: 0, downloaded: 0, sent: 0, medianToVideoMs: null } } : [])
    await openLive()
    expect(await screen.findByText('No free trial began in the last four weeks.')).toBeTruthy()
  })

  it('says when nothing has happened yet', async () => {
    handler = (p) => (p === '/api/operator/live' ? summariseLiveSite({ now, jobs: [], failures: [], uploads: [], clips: [], agentCalls: [], agentsConnected: 0, exports: [], waits: [], spaces: [], keptDays: 30 }) : [])
    await openLive()
    expect(await screen.findByText('Nothing has happened yet')).toBeTruthy()
  })

  it('says why when it can’t be added up', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { code: 'server', message: 'The database is busy' } }), { status: 500, headers: { 'content-type': 'application/json' } })))
    await openLive()
    expect((await screen.findByRole('alert')).textContent).toMatch(/Couldn’t add up the live site/)
  })
})

describe('a person’s spaces', () => {
  it('counts each space’s last 7 days', async () => {
    const detail: OperatorUserDetail = {
      id: 'u2', email: 'ada@example.com', name: 'Ada', createdAt: ago(30), emailVerified: true, sessions: 1, devices: 0, spaces: 2,
      memberships: [
        { workspaceId: 'w1', name: 'Ada’s space', role: 'owner', personal: true, week: { jobs: 3, failed: 1, exports: 2 } },
        { workspaceId: 'w2', name: 'Team', role: 'editor', personal: false, week: { jobs: 0, failed: 0, exports: 0 } },
      ],
      deviceList: [],
      recent: [],
    } as unknown as OperatorUserDetail
    handler = (p) => (p.startsWith('/api/operator/users/u2') ? detail : p.startsWith('/api/operator/users') ? [{ ...detail, memberships: undefined }] : [])
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('button', { name: /ada@example\.com/ }))
    const spaces = await screen.findByRole('list', { name: 'Spaces' })
    expect(Array.from(spaces.children).map((li) => li.textContent)).toEqual([
      'Ada’s space · owner · personal · last 7 days: 3 jobs, 1 failed, 2 exports',
      'Team · editor · last 7 days: nothing',
    ])
  })
  it('words a week and a time plainly', () => {
    expect(weekLine({ jobs: 1, failed: 0, exports: 1 })).toBe('1 job, 1 export')
    expect(took(null)).toBe('–')
    expect(took(0)).toBe('none')
    expect(took(4_200)).toBe('4.2 s')
    expect(took(200_000)).toBe('3.3 min')
    expect(took(7_200_000)).toBe('2.0 h')
  })
})
