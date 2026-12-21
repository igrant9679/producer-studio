// Backups (roadmap step 37) on Operator → Storage: where copies go, the copies and the restore checks, Back up now; and
// the warning at the top of the Operator page when a copy or a check failed.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { BackupsView } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { BackupBanner, Backups } from '../pages/Backups'

const at = Date.now() - 3600_000
let view: BackupsView
const calls: Array<{ method: string; path: string; body?: string }> = []

beforeEach(() => {
  view = {
    enabled: true,
    where: 'same',
    hourUtc: 7,
    keepDays: 30,
    runs: [{ day: '2026-12-22', at, ms: 41_000, ok: true, where: 'same', key: 'backups/db/2026-12-22.jsonl.gz', bytes: 12_400_000, tables: 38, rows: 51_203, files: 497, by: 'schedule' }],
    drills: [
      {
        at,
        ms: 60_000,
        ok: true,
        day: '2026-12-22',
        by: 'schedule',
        checks: [
          { what: 'Every table has the rows the backup holds', ok: true, detail: '38 tables, 51,203 rows' },
          { what: 'Every project opens', ok: true, detail: '212 projects' },
        ],
      },
    ],
  }
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://x').pathname
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body as string | undefined })
      if (path === '/api/operator/backups/run') return new Response(JSON.stringify({ ...view, running: 'backup' }), { status: 200, headers: { 'content-type': 'application/json' } })
      return new Response(JSON.stringify(view), { status: 200, headers: { 'content-type': 'application/json' } })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

describe('backups on Operator → Storage (step 37)', () => {
  it('says where copies go, lists them and the restore checks, and starts one', async () => {
    render(<Backups />)
    expect(await screen.findByText(/until a second place is set up/)).toBeTruthy()
    expect(screen.getByText(/22 December: 12.4 MB, 38 tables, 51,203 rows and 497 files, in 41 s\./)).toBeTruthy()
    expect(screen.getByText('Restored and checked')).toBeTruthy()
    expect(screen.getByText(/Every project opens · 212 projects/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /Back up now/ }))
    await waitFor(() => expect(calls.some((c) => c.method === 'POST' && c.path === '/api/operator/backups/run' && c.body === JSON.stringify({ kind: 'backup' }))).toBe(true))
    expect(await screen.findByText('Making a copy…')).toBeTruthy()
  })

  it('says copies are kept apart once a second place is set up', async () => {
    view = { ...view, where: 'second' }
    render(<Backups />)
    expect(await screen.findByText(/apart from the files they back up/)).toBeTruthy()
  })

  it('puts a failed restore check at the top of the Operator page', async () => {
    view = { ...view, drills: [{ ...view.drills[0]!, ok: false, checks: [{ what: 'Every file the database names is in storage', ok: false, detail: '1 of 497 missing' }] }] }
    const open = vi.fn()
    render(<BackupBanner onOpen={open} />)
    expect(await screen.findByText(/The last restore check failed: Every file the database names is in storage/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See the backups' }))
    expect(open).toHaveBeenCalled()
  })

  it('shows nothing at the top when all is well', async () => {
    render(<BackupBanner onOpen={() => undefined} />)
    await waitFor(() => expect(calls.length).toBeGreaterThan(0))
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
