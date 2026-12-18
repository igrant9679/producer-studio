// What's new (asked for on 9 Dec 2026): the banner lists what went live since the person last closed it; closing it
// (or reading the window) tells the account; the window has "Since you were last here" and "This week"; the account
// menu opens it at any time.
import { WHATS_NEW, whatsNewSince, whatsNewThisWeek, whatsNewTime } from '@producer/core'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { User, Workspace } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Layout } from '../Layout'
import { newThings, useWhatsNew, whenLive } from '../WhatsNew'

const me: User = { id: 'u_me', email: 'sam@example.com', name: 'Sam', avatarColor: '#ffc24d', createdAt: 0 }
const team: Workspace = { id: 'ws_team', name: 'Launch crew', role: 'owner', personal: false, memberCount: 3 }

// the newest changes are "new" for this person: at least two of them, and the whole of a release (entries that went
// live together share a time), so they last closed it when the release before those went live
const newest = [...WHATS_NEW].sort((a, b) => whatsNewTime(b) - whatsNewTime(a))
let fresh = 2
while (fresh < newest.length && whatsNewTime(newest[fresh]) === whatsNewTime(newest[fresh - 1])) fresh++
const seenAt = whatsNewTime(newest[fresh])
let posted: Array<{ at: number }> = []

function shell() {
  return render(
    <MemoryRouter initialEntries={['/library']}>
      <Layout>
        <p>page</p>
      </Layout>
    </MemoryRouter>,
  )
}

beforeEach(() => {
  posted = []
  useWhatsNew.setState({ seenAt: undefined, open: false, view: 'since' })
  useSession.setState({ status: 'ready', user: me, workspaces: [team], workspaceId: team.id })
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = String(input)
    if (url.endsWith('/api/account/whats-new')) return new Response(JSON.stringify({ seenAt }), { status: 200 })
    if (url.endsWith('/api/account/whats-new/seen')) {
      const b = JSON.parse(String(init?.body)) as { at: number }
      posted.push(b)
      return new Response(JSON.stringify({ seenAt: b.at }), { status: 200 })
    }
    return new Response(JSON.stringify({ error: 'not here' }), { status: 404 })
  })
  vi.spyOn(api, 'jobs').mockResolvedValue([])
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('What’s new', () => {
  it('the banner names what went live since they last closed it, and closing it tells the account and hides it', async () => {
    shell()
    const banner = await screen.findByRole('region', { name: 'What’s new' })
    expect(banner.textContent).toContain(`${fresh} new things since you were last here:`)
    expect(banner.textContent).toContain(newest.slice(0, fresh).map((e) => e.title).join(' · '))
    expect(banner.textContent).not.toContain(newest[fresh].title)
    fireEvent.click(within(banner).getByRole('button', { name: 'Close what’s new' }))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'What’s new' })).toBeNull())
    expect(posted).toHaveLength(1)
    expect(posted[0].at).toBeGreaterThanOrEqual(whatsNewTime(newest[0]))
  })

  it('no banner when nothing is new, or when it can’t be read', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) =>
      String(input).endsWith('/api/account/whats-new') ? new Response(JSON.stringify({ seenAt: Date.now() }), { status: 200 }) : new Response('{}', { status: 404 }),
    )
    shell()
    await waitFor(() => expect(useWhatsNew.getState().seenAt).toBeDefined())
    expect(screen.queryByRole('region', { name: 'What’s new' })).toBeNull()
    cleanup()
    useWhatsNew.setState({ seenAt: undefined })
    vi.mocked(globalThis.fetch).mockImplementation(async () => new Response('{}', { status: 500 }))
    shell()
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20))
    })
    expect(screen.queryByRole('region', { name: 'What’s new' })).toBeNull()
  })

  it('See what’s new opens the window on “Since you were last here”, “This week” lists the week, and Got it marks them seen', async () => {
    shell()
    const banner = await screen.findByRole('region', { name: 'What’s new' })
    fireEvent.click(within(banner).getByRole('button', { name: 'See what’s new' }))
    const dlg = screen.getByRole('dialog', { name: 'What’s new' })
    const since = within(dlg).getByRole('tab', { name: `Since you were last here (${fresh})` })
    expect(since.getAttribute('aria-selected')).toBe('true')
    const items = within(dlg).getAllByRole('listitem')
    expect(items.map((li) => li.querySelector('b')?.textContent)).toEqual(newest.slice(0, fresh).map((e) => e.title))
    // each says where to find it
    if (newest[0].where) expect(items[0].textContent).toContain(`Where: ${newest[0].where}`)

    const week = whatsNewThisWeek(Date.now())
    fireEvent.click(within(dlg).getByRole('tab', { name: `This week (${week.length})` }))
    if (week.length) expect(within(dlg).getAllByRole('listitem')).toHaveLength(week.length)
    else expect(within(dlg).getByText('Nothing new this week.')).toBeTruthy()

    fireEvent.click(within(dlg).getByRole('button', { name: 'Got it' }))
    expect(screen.queryByRole('dialog', { name: 'What’s new' })).toBeNull()
    await waitFor(() => expect(posted).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole('region', { name: 'What’s new' })).toBeNull())
  })

  it('the account menu opens it at any time; with nothing new it starts on This week and marks nothing', async () => {
    vi.mocked(globalThis.fetch).mockImplementation(async (input) => {
      const url = String(input)
      if (url.endsWith('/api/account/whats-new')) return new Response(JSON.stringify({ seenAt: Date.now() }), { status: 200 })
      if (url.endsWith('/api/account/whats-new/seen')) posted.push({ at: 0 })
      return new Response('{}', { status: 404 })
    })
    shell()
    await waitFor(() => expect(useWhatsNew.getState().seenAt).toBeDefined())
    fireEvent.click(screen.getByRole('button', { name: 'Account menu' }))
    fireEvent.click(screen.getByRole('menuitem', { name: /What’s new/ }))
    const dlg = screen.getByRole('dialog', { name: 'What’s new' })
    expect(within(dlg).getByRole('tab', { name: /^This week/ }).getAttribute('aria-selected')).toBe('true')
    fireEvent.click(within(dlg).getByRole('tab', { name: 'Since you were last here (0)' }))
    expect(within(dlg).getByText('Nothing new since you were last here.')).toBeTruthy()
    fireEvent.click(within(dlg).getByRole('button', { name: 'Got it' }))
    expect(posted).toEqual([])
  })

  it('says how many and when, in plain words', () => {
    expect(newThings(1)).toBe('1 new thing')
    expect(newThings(4)).toBe('4 new things')
    const now = new Date(2026, 11, 9, 15, 0).getTime()
    expect(whenLive(new Date(2026, 11, 9, 1, 0).toISOString(), now)).toBe('Today')
    expect(whenLive(new Date(2026, 11, 8, 23, 0).toISOString(), now)).toBe('Yesterday')
    expect(whenLive(new Date(2026, 11, 6, 11, 0).toISOString(), now)).toBe('Sun 6 Dec')
    expect(whatsNewSince(seenAt, Date.now())).toHaveLength(fresh)
  })
})
