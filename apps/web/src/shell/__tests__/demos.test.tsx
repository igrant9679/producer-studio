// Producer shows itself (roadmap step 38): Operator → Demo videos (make, watch, download, choose what the first screen
// shows, the recording three of them need), and "See it done" on a new space's first screen.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { DEMOS, type DemosView, type ShownDemo } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SeeItDone } from '../components/SeeItDone'
import { DemoVideos } from '../pages/DemoVideos'

const at = Date.now() - 3600_000
let view: DemosView
let shown: ShownDemo[] | 'old server'
const calls: Array<{ method: string; path: string; body?: unknown }> = []

beforeEach(() => {
  view = { enabled: true, spaceId: 'ws_demos', monthUsd: 0.07, capUsd: 10, demos: DEMOS.map(({ parts: _, ...d }) => ({ ...d, changed: false })) as DemosView['demos'] }
  shown = []
  calls.length = 0
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url, 'http://x').pathname
      calls.push({ method: init?.method ?? 'GET', path, body: init?.body ? JSON.parse(init.body as string) : undefined })
      if (path === '/api/demos') return shown === 'old server' ? new Response('{"error":"Not found"}', { status: 404 }) : Response.json({ demos: shown })
      if (path === '/api/operator/demos/make') return Response.json({ ...view, running: { id: 'brandkit', since: Date.now(), doing: 'Recording the voice', waiting: ['idea'] } })
      return Response.json(view)
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const open = () => render(<MemoryRouter><DemoVideos /></MemoryRouter>)
const card = (title: string) => screen.getByRole('heading', { name: title }).closest('li')!
const made = (id: string, more: object = {}) => {
  view.demos = view.demos.map((d) => (d.id === id ? { ...d, made: { id: d.id, at, seconds: 33.2, bytes: 6_300_000, usd: 0.02, ms: 1, code: 'c', projectId: 'p_1', checks: [{ what: 'It plays, with sound', ok: true }], stills: [{ id: 'found', name: 'found' }] }, ...more } : d)) as DemosView['demos']
}

describe('Operator → Demo videos', () => {
  it('makes the two that can be made, with their cost, and says what the other three need', async () => {
    open()
    const go = await screen.findByRole('button', { name: /Make the 2 that need it \(about \$3\.02\)/ })
    expect(within(card('Make shorts from a long recording')).getByRole<HTMLButtonElement>('button', { name: /Make it/ }).disabled).toBe(true)
    expect(within(card('Make shorts from a long recording')).getByText(/needs your recording/)).toBeTruthy()
    fireEvent.click(go)
    await waitFor(() => expect(calls.find((c) => c.path === '/api/operator/demos/make')?.body).toEqual({ ids: ['idea', 'brandkit'] }))
    expect(await screen.findByRole('status')).toHaveProperty('textContent', expect.stringContaining('Recording the voice'))
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
  })

  it('plays one, offers its files, and shows it on the first screen only when asked', async () => {
    made('brandkit')
    open()
    await screen.findByText('Demo videos')
    const c = within(card('A brand kit from your website'))
    expect(c.getByLabelText('Demo: A brand kit from your website').getAttribute('src')).toMatch(/^\/api\/operator\/demos\/brandkit\/video\?v=\d+$/)
    expect(c.getByRole('link', { name: 'Video' }).getAttribute('href')).toMatch(/download=1$/)
    expect(c.getByRole('link', { name: 'Poster' })).toBeTruthy()
    expect(c.getByRole('link', { name: 'Open the project' }).getAttribute('href')).toBe('/edit/p_1')
    fireEvent.click(c.getByLabelText('Show it on Producer’s first screen'))
    await waitFor(() => expect(calls.at(-1)).toMatchObject({ method: 'PUT', path: '/api/operator/demos/brandkit/shown', body: { shown: true } }))
  })

  it('says when its screens changed, what was not so, and where the last try stopped, with the picture', async () => {
    made('brandkit', { changed: true, failed: { at, error: '“Save changes” didn’t come up on the screen.', part: 'saved', pictured: true } })
    view.demos.find((d) => d.id === 'brandkit')!.made!.checks.push({ what: 'It is at most 75 seconds', ok: false, detail: '81 s' })
    open()
    await screen.findByText('Demo videos')
    const c = within(card('A brand kit from your website'))
    expect(c.getByText(/The screens it shows have changed/)).toBeTruthy()
    expect(c.getByText(/Not so: it is at most 75 seconds \(81 s\)/)).toBeTruthy()
    expect(c.getByRole('alert').textContent).toMatch(/stopped at “saved”.*“Save changes” didn’t come up/)
    expect(c.getByRole('link', { name: /where it stopped/ }).getAttribute('href')).toContain('/brandkit/stopped')
  })

  it('takes a recording only once its person has agreed, and shows what to say', async () => {
    open()
    const pick = await screen.findByRole<HTMLButtonElement>('button', { name: 'Choose the recording' })
    expect(pick.disabled).toBe(true)
    expect(screen.getByText('What to say')).toBeTruthy()
    fireEvent.click(screen.getByLabelText(/agrees to be shown in an advertisement/))
    expect(pick.disabled).toBe(false)
  })

  it('on a server that can’t make them, says why and offers nothing to press', async () => {
    view = { ...view, enabled: false, off: 'The server has no AI.' }
    open()
    expect((await screen.findByRole('note')).textContent).toBe('The server has no AI.')
    expect(screen.queryByText('The recording')).toBeNull()
    for (const b of screen.getAllByRole<HTMLButtonElement>('button', { name: /Make/ })) expect(b.disabled).toBe(true)
  })
})

describe('See it done, on a new space’s first screen', () => {
  it('is nothing until one is shown, nor on an older server', async () => {
    const { container, rerender } = render(<SeeItDone />)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(container.innerHTML).toBe('')
    shown = 'old server'
    rerender(<SeeItDone key="again" />)
    await waitFor(() => expect(calls).toHaveLength(2))
    expect(container.innerHTML).toBe('')
  })

  it('opens the video in a window that closes', async () => {
    shown = [{ id: 'brandkit', title: 'A brand kit from your website', line: 'Its colours, fonts and logo.', seconds: 33.2, at }]
    render(<SeeItDone />)
    fireEvent.click(await screen.findByRole('button', { name: /A brand kit from your website 33 s/ }))
    const d = await screen.findByRole('dialog')
    expect(within(d).getByLabelText('A brand kit from your website', { selector: 'video' }).getAttribute('src')).toBe(`/api/demos/brandkit/video?v=${at}`)
    fireEvent.click(within(d).getByRole('button', { name: /close/i }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
