// Operator → Ended memberships (roadmap step 29): spaces still read-only, and those past their 30 days, each deleted by
// a person who types its name. Nothing is deleted without that.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { EndedMembership } from '@producer/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { opsApi } from '../../lib/opsApi'
import { EndedSpaces } from '../pages/EndedSpaces'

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

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Operator → Ended memberships', () => {
  it('lists what waits and what is read-only; Delete needs the space’s name typed, then deletes that one', async () => {
    const list = vi.spyOn(opsApi, 'memberships').mockResolvedValueOnce({ toDelete: [row({})], readOnly: [row({ workspaceId: 'ws_b', name: 'Kim Studio', personal: false, until: Date.now() + 5 * DAY })] })
    const del = vi.spyOn(opsApi, 'deleteEnded').mockResolvedValue({ ok: true })
    render(<EndedSpaces />)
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
    list.mockResolvedValueOnce({ toDelete: [], readOnly: [] })
    fireEvent.click(go)
    await waitFor(() => expect(del).toHaveBeenCalledWith('ws_a', 'Maya Films'))
    expect(await screen.findByText('Nothing waiting')).toBeTruthy()
  })
})
