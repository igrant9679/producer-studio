// "Is it Christina Cook?" (roadmap step 47b): one name at a time, kept on the space's list with a yes or a new spelling,
// which is put right in what is open; nobody is asked who can't change the list. And shorts that may not give what
// their title promises (47c) are last, marked and not ticked.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { Respelling, SpaceName } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { namesApi, useSpaceNames } from '../../lib/namesApi'
import { NamesAsk } from '../names/NamesAsk'

const named = (right: string, heardAs: string[] = []): SpaceName => ({ id: right, right, heardAs, createdBy: 'u', createdAt: 1, updatedAt: 1 })
let list: SpaceName[] = []
let canEdit = true
beforeEach(() => {
  list = []
  canEdit = true
  useSpaceNames.setState({ ws: undefined, list: undefined, loading: false })
  vi.spyOn(namesApi, 'list').mockImplementation(async () => ({ names: list, canEdit }))
  vi.spyOn(namesApi, 'add').mockImplementation(async (_ws, b) => ({ name: named(b.right, b.heardAs), added: true }))
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})
const show = (names: string[] | undefined) => {
  const spelt: Respelling[] = []
  render(<NamesAsk ws="w1" names={names} where="on a graphic" onSpell={(r) => spelt.push(r)} />)
  return spelt
}

describe('A name to check', () => {
  it('yes keeps it as it is and asks the next; another spelling is kept with what it was heard as, and put right', async () => {
    const spelt = show(['Vic Glover', 'Christina Cook'])
    expect(await screen.findByText('Is it “Vic Glover”?')).toBeTruthy()
    expect(screen.getByText('1 more to check')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Yes, that’s right' }))
    expect(await screen.findByText('Is it “Christina Cook”?')).toBeTruthy()
    expect(namesApi.add).toHaveBeenLastCalledWith('w1', { right: 'Vic Glover', heardAs: [] })
    fireEvent.change(screen.getByLabelText('How it is spelled'), { target: { value: 'Christina Koch' } })
    fireEvent.click(screen.getByRole('button', { name: 'Use this spelling' }))
    await waitFor(() => expect(screen.queryByRole('form')).toBeNull())
    expect(namesApi.add).toHaveBeenLastCalledWith('w1', { right: 'Christina Koch', heardAs: ['Christina Cook'] })
    expect(spelt).toEqual([{ from: 'Christina Cook', to: 'Christina Koch' }])
  })

  it('not now asks nothing more of it and keeps nothing', async () => {
    show(['Vic Glover'])
    fireEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(screen.queryByRole('form')).toBeNull()
    expect(namesApi.add).not.toHaveBeenCalled()
  })

  it('asks nothing when the list has it, when there is nothing to ask, or of somebody who can’t change the list', async () => {
    show(undefined)
    expect(namesApi.list).not.toHaveBeenCalled()
    list = [named('Victor Glover', ['Vic Glover'])]
    show(['Vic Glover'])
    await waitFor(() => expect(useSpaceNames.getState().list).toBeTruthy())
    expect(screen.queryByRole('form')).toBeNull()
    cleanup()
    canEdit = false
    useSpaceNames.setState({ ws: undefined, list: undefined })
    show(['Christina Cook'])
    await waitFor(() => expect(useSpaceNames.getState().list?.canEdit).toBe(false))
    expect(screen.queryByRole('form')).toBeNull()
  })
})
