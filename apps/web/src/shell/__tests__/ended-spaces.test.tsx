// Operator → Memberships (roadmap steps 29 and 40): free trials and their places, the website's calls, spaces still read-only, and those past their 30 days, each deleted by
// a person who types its name. Nothing is deleted without that.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { EndedMembership, MembershipsView } from '@producer/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { opsApi } from '../../lib/opsApi'
import { Memberships } from '../pages/Memberships'

const DAY = 86400_000
const row = (over: Partial<EndedMembership>): EndedMembership => ({
  workspaceId: 'ws_a',
  name: 'Maya Films',
  personal: true,
  plan: 'member',
  status: 'cancelled',
  owners: ['maya@example.com'],
  endedAt: Date.now() - 40 * DAY,
  until: Date.now() - 10 * DAY,
  bytes: 3 * 1024 * 1024,
  files: 4,
  ...over,
})

const view = (over: Partial<MembershipsView> = {}): MembershipsView => ({ toDelete: [], readOnly: [], connected: true, trials: { places: 5, taken: 0, waiting: 0, trials: [] }, calls: [], ...over })

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Operator → Memberships', () => {
  it('lists what waits and what is read-only; Delete needs the space’s name typed, then deletes that one', async () => {
    const list = vi.spyOn(opsApi, 'memberships').mockResolvedValueOnce(view({ toDelete: [row({})], readOnly: [row({ workspaceId: 'ws_b', name: 'Kim Studio', personal: false, until: Date.now() + 5 * DAY })] }))
    const del = vi.spyOn(opsApi, 'deleteEnded').mockResolvedValue({ ok: true })
    render(<Memberships />)
    const waiting = await screen.findByRole('table', { name: 'Spaces waiting to be deleted' })
    expect(within(waiting).getByText('Maya Films')).toBeTruthy()
    expect(within(waiting).getByText('maya@example.com')).toBeTruthy()
    const ro = screen.getByRole('table', { name: 'Spaces read-only now' })
    expect(within(ro).getByText('Kim Studio')).toBeTruthy()
    // a read-only one has no Delete
    expect(within(ro).queryByRole('button')).toBeNull()

    fireEvent.click(within(waiting).getByRole('button', { name: 'Delete “Maya Films”' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(dialog.textContent).toMatch(/their account stays, with a new, empty personal space/)
    const go = within(dialog).getByRole('button', { name: /Delete for good/ }) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Space name'), { target: { value: 'Maya' } })
    expect(go.disabled).toBe(true)
    fireEvent.change(within(dialog).getByLabelText('Space name'), { target: { value: 'Maya Films' } })
    expect(go.disabled).toBe(false)
    list.mockResolvedValueOnce(view())
    fireEvent.click(go)
    await waitFor(() => expect(del).toHaveBeenCalledWith('ws_a', 'Maya Films'))
    expect(await screen.findByText('Nothing waiting')).toBeTruthy()
  })

  it('shows the trial places, who waits, and starts a waiting one once it is confirmed', async () => {
    const at = Date.UTC(2026, 11, 20)
    const trials = {
      places: 1,
      taken: 1,
      waiting: 1,
      trials: [
        { workspaceId: 'ws_1', name: 'Ada Films', plan: 'member', owners: ['ada@example.com'], startedAt: at, endsAt: at + 14 * DAY, usedUsd: 2.5, limitUsd: 10 },
        { workspaceId: 'ws_2', name: 'Bo Studio', plan: 'member', owners: ['bo@example.com'], waitingSince: at + DAY, usedUsd: 0, limitUsd: 10 },
      ],
    }
    vi.spyOn(opsApi, 'memberships').mockResolvedValue(view({ trials }))
    const start = vi.spyOn(opsApi, 'startTrial').mockResolvedValue(view({ trials: { ...trials, taken: 2, waiting: 0, trials: [trials.trials[0], { ...trials.trials[1], waitingSince: undefined, startedAt: at, endsAt: at + 14 * DAY }] } }))
    render(<Memberships />)
    const table = await screen.findByRole('table', { name: 'Free trials' })
    expect(screen.getByText(/1 of 1 places taken, 1 waiting\. The next person to sign up gets their space, and their AI and 14 days wait/)).toBeTruthy()
    expect(within(table).getByText('$2.50 of $10.00')).toBeTruthy()
    expect(within(table).getByText('Waiting since Dec 21, 2026')).toBeTruthy()
    fireEvent.click(within(table).getByRole('button', { name: 'Start the trial of “Bo Studio” now' }))
    expect(start).not.toHaveBeenCalled()
    fireEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: /Start the trial/ }))
    await waitFor(() => expect(start).toHaveBeenCalledWith('ws_2'))
    await waitFor(() => expect(within(table).queryByRole('button')).toBeNull())
  })

  it('says what the website sent, why a call was refused and what to do; and when it isn’t connected', async () => {
    const now = Date.now()
    vi.spyOn(opsApi, 'memberships').mockResolvedValueOnce(
      view({
        calls: [
          { id: 'a', at: now, kind: 'signup', ok: true, status: 200, times: 1, externalId: 'mysa-12', said: 'member, trialing' },
          { id: 'b', at: now - 60_000, kind: 'test', ok: false, status: 401, times: 3, reason: 'Bad signature' },
        ],
      }),
    )
    const first = render(<Memberships />)
    expect(await screen.findByText('Signed a member up (member, trialing)')).toBeTruthy()
    expect(screen.getByText('Tested the connection: refused')).toBeTruthy()
    expect(screen.getByText(/Paste PROVISION_SECRET from Railway into the website’s connection again/)).toBeTruthy()
    expect(screen.getByText(/3 times/)).toBeTruthy()
    first.unmount()
    vi.spyOn(opsApi, 'memberships').mockResolvedValueOnce(view({ connected: false }))
    render(<Memberships />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/PROVISION_SECRET isn’t set/)
  })
})
