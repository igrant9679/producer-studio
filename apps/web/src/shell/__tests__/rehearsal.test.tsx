// The nightly rehearsal (roadmap step 26) on the Operator page: a failed last night leads the page whichever tab is
// open, the tab shows a line per night with each step's checks, time and AI, and Run now / Stop reach the server.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { RehearsalNight, RehearsalView, User } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import OperatorPage from '../pages/OperatorPage'

const at = Date.parse('2026-12-17T08:05:00Z')
const failed: RehearsalNight = {
  id: 'rh2',
  day: '2026-12-17',
  status: 'failed',
  startedBy: 'schedule',
  startedAt: at,
  finishedAt: at + 40 * 60_000,
  usd: 0.62,
  score: { takes: { planted: 3, once: 2, twice: 1, damaged: 0 }, shortsAgree: 0.71, heard: 0.94 },
  steps: [
    { id: 'upload', status: 'passed', startedAt: at, ms: 9_000, usd: 0, checks: [{ what: 'Recording A is ready', ok: true }], jobs: [] },
    {
      id: 'shorts',
      status: 'failed',
      startedAt: at,
      ms: 80_000,
      usd: 0.11,
      checks: [{ what: 'Each short starts and ends on a whole sentence', ok: false, detail: '“Space as a kid”: starts at “and”' }],
      jobs: [{ kind: 'ai.recording.shorts', jobId: 'j1', status: 'done', ms: 40_000 }],
      tries: 2,
    },
    { id: 'graphics', status: 'skipped', startedAt: at, ms: 0, usd: 0, checks: [], jobs: [], error: 'Not run: the recording for graphics wasn’t heard' },
  ],
}
const passed: RehearsalNight = { ...failed, id: 'rh1', day: '2026-12-16', status: 'passed', usd: 0.58, score: null, steps: [{ ...failed.steps[0]! }] }
let view: RehearsalView
const calls: Array<{ method: string; path: string; body?: string }> = []

beforeEach(() => {
  view = { enabled: true, hourUtc: 8, capUsd: 20, monthUsd: 1.2, spaceId: 'ws_rehearsal', running: false, nights: [failed, passed] }
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://x').pathname
      calls.push({ method: init?.method ?? 'GET', path, ...(typeof init?.body === 'string' ? { body: init.body } : {}) })
      const body = path === '/api/operator/rehearsal' || path === '/api/operator/rehearsal/run' ? view : path.startsWith('/api/operator/users') ? [] : {}
      return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
    }),
  )
  useSession.setState({ status: 'ready', user: { id: 'u1', email: 'o@example.com', name: 'O', avatarColor: '#fff', createdAt: 0 } as User, workspaces: [], operator: true } as never)
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('the nightly rehearsal on the Operator page', () => {
  it('leads the page with a failed last night, and opens its steps', async () => {
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    const banner = await screen.findByRole('alert')
    expect(banner.textContent).toContain('The nightly rehearsal failed on Thursday 17 December.')
    expect(banner.textContent).toContain('Making shorts failed: Each short starts and ends on a whole sentence')
    fireEvent.click(screen.getByRole('button', { name: 'See what failed' }))
    expect(screen.getByRole('tab', { name: 'Nightly rehearsal' }).getAttribute('aria-selected')).toBe('true')
    // the failed night's steps are open: the failed check with its detail, the job's time, a skipped step's reason
    const steps = await screen.findByRole('table', { name: 'The steps on Thursday 17 December' })
    expect(steps.textContent).toContain('Failed: Each short starts and ends on a whole sentence · “Space as a kid”: starts at “and”')
    expect(steps.textContent).toContain('ai.recording.shorts 40 s')
    expect(steps.textContent).toContain('tried 2 times')
    expect(steps.textContent).toContain('Not run: the recording for graphics wasn’t heard')
    expect(screen.getByText(/2 of 3 said once and whole, 1 still twice, 0 cut into · shorts picked twice: 71% the same · 94% of the words heard/)).toBeTruthy()
    expect(screen.getByText(/AI this month:/).textContent).toBe('AI this month: $1.20 of $20.00')
    // the banner isn't repeated on the tab it points to
    expect(screen.queryByText(/The nightly rehearsal failed on/)).toBeNull()
  })

  it('says nothing at the top when the last night passed', async () => {
    view = { ...view, nights: [passed, failed] }
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    await waitFor(() => expect(calls.some((c) => c.path === '/api/operator/rehearsal')).toBe(true))
    await new Promise((r) => setTimeout(r, 20))
    expect(screen.queryByText(/The nightly rehearsal failed/)).toBeNull()
  })

  it('runs one now, and stops one that runs', async () => {
    window.history.pushState({}, '', '/operator?tab=rehearsal')
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    expect(screen.getByRole('tab', { name: 'Nightly rehearsal' }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(await screen.findByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/operator/rehearsal/run')).toBe(true))
    cleanup()
    view = { ...view, running: true, nights: [{ ...failed, id: 'rh3', status: 'running', finishedAt: undefined, steps: [failed.steps[0]!] }, passed] }
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    expect(await screen.findByText('Running: 1 of 11 steps done so far.')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Stop it' }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/operator/rehearsal/stop')).toBe(true))
    window.history.pushState({}, '', '/')
  })

  it('shows a night’s turns and its sheet of frames, and runs a chosen turn (step 32)', async () => {
    const turned: RehearsalNight = {
      ...passed,
      id: 'rh4',
      day: '2026-12-21',
      plan: { turns: ['neon', 'shorts'], steps: ['upload', 'shorts', 'neon', 'export', 'sheet'], budgetUsd: 0.97 },
      steps: [{ ...passed.steps[0]! }, { id: 'sheet', status: 'passed', startedAt: at, ms: 4000, usd: 0, checks: [{ what: 'A sheet of frames was made', ok: true }], jobs: [], sheet: { assetId: 'a9', url: '/api/media/a9/src', rows: ['The short with captions', 'The Neon video'] } }],
    }
    view = { ...view, nights: [turned, passed] }
    window.history.pushState({}, '', '/operator?tab=rehearsal')
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    expect(await screen.findByText('Tonight’s turns: Neon, on the beat and Make shorts.')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'See the steps' })[0]!)
    const img = await screen.findByRole('img', { name: 'Six frames from each video made on Monday 21 December' })
    expect(img.getAttribute('src')).toBe('/api/media/a9/src')
    expect(screen.getByText('Top to bottom: The short with captions · The Neon video')).toBeTruthy()
    fireEvent.change(screen.getByRole('combobox', { name: 'Which turn to run' }), { target: { value: 'website' } })
    fireEvent.click(screen.getByRole('button', { name: 'Run now' }))
    await waitFor(() => expect(calls.some((c) => c.path === '/api/operator/rehearsal/run' && c.body === JSON.stringify({ turns: ['website'] }))).toBe(true))
    window.history.pushState({}, '', '/')
  })

  it('shows each turn’s place in the timetable and when the month’s money runs out (step 36d)', async () => {
    const t = (id: string, title: string, o: Record<string, unknown>) => ({ id, title, usd: 0.5, estimate: false, every: 4, dueIn: 0, changed: false, overdue: 1, ...o })
    view = {
      ...view,
      runsOut: '2026-12-24',
      turns: [
        t('shorts', 'Make shorts', { lastDay: '2026-12-19', usd: 0.03, every: 8, dueIn: 5 }),
        t('rules', 'Rules and suggested rules', { lastDay: '2026-12-21', changed: true }),
        t('neon', 'Neon, on the beat', { usd: 1.5, estimate: true, every: 20 }),
      ],
    } as RehearsalView
    window.history.pushState({}, '', '/operator?tab=rehearsal')
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    expect(await screen.findByText(/at this rate it runs out on 24 December/)).toBeTruthy()
    const table = screen.getByRole('table', { name: 'The turns' })
    const rows = [...table.querySelectorAll('tbody tr')].map((r) => [...r.querySelectorAll('td')].map((c) => c.textContent))
    expect(rows).toEqual([
      ['Make shorts', '19 December', '$0.03', '8 days', 'in 5 days'],
      ['Rules and suggested rules', '21 December', '$0.50', '4 days', 'next night: its code changed'],
      ['Neon, on the beat', '–', 'about $1.50', '20 days', 'next night: not run yet'],
    ])
    window.history.pushState({}, '', '/')
  })

  it('says why it is off on a server that doesn’t rehearse', async () => {
    view = { enabled: false, off: 'It is switched off on this server (REHEARSAL=off).', hourUtc: 8, capUsd: 20, monthUsd: 0, running: false, nights: [] }
    window.history.pushState({}, '', '/operator?tab=rehearsal')
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    expect(await screen.findByText('Not running on this server: It is switched off on this server (REHEARSAL=off).')).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Run now' }) as HTMLButtonElement).disabled).toBe(true)
    window.history.pushState({}, '', '/')
  })
})
