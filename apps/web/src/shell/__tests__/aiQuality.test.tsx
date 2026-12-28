// Operator → AI quality (roadmap step 44): the first recording on its own, the scores in a table, one question at a
// time with its rule and what was said, and what went wrong said plainly.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { ScoreRun, ScoreView } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { AiQuality } from '../pages/AiQuality'

const run = (o: Partial<ScoreRun> = {}): ScoreRun => ({
  id: 'r1', material: 'c', name: 'An astronaut talks', seconds: 125, at: Date.now() - 60_000, ms: 600_000, usd: 2.41, models: ['claude-opus-5'], shortsAgree: 0.8, failed: [],
  items: [
    { id: 'takes-0', part: 'takes', what: 'Line 1', ok: true, by: 'code', detail: 'said once and whole' },
    { id: 'graphics-0', part: 'graphics', thing: 'graphic-0', what: 'Every number on graphic 1 was said', ok: false, by: 'code', detail: 'not said: 97' },
    { id: 'graphics-fit-1', part: 'graphics', thing: 'graphic-1', what: 'Graphic 2 fits what is said', ok: null, by: 'person', made: 'A rocket', said: 'We ride a rocket', picture: true },
    { id: 'post-titles', part: 'post', what: 'The titles claim nothing that wasn’t said', ok: null, by: 'person', made: 'Free tickets', said: 'We ride a rocket', detail: 'Words nobody said: tickets' },
  ],
  ...o,
})
let view: ScoreView
const calls: Array<{ method: string; path: string; body?: unknown }> = []
beforeEach(() => {
  calls.length = 0
  view = {
    enabled: true, spaceId: 'ws_scoring', limitUsd: 25, spentUsd: 0, runs: [],
    materials: [
      { id: 'c', name: 'An astronaut talks', seconds: 125, own: false, usd: 2.81 },
      { id: 'a', name: 'Another talks', seconds: 110, own: false, usd: 2.78 },
    ],
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = new URL(url, 'http://x').pathname
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body ? JSON.parse(init.body as string) : undefined })
    if (path.endsWith('/score/run')) view = { ...view, running: { material: 'c', name: 'An astronaut talks', doing: 'Choosing which takes to keep', since: Date.now() } }
    if (method === 'PUT') view = { ...view, runs: view.runs.map((r) => ({ ...r, items: r.items.map((i) => (path.endsWith(`/${i.id}`) ? { ...i, ok: (JSON.parse(init!.body as string) as { ok: boolean }).ok } : i)) })) }
    return Response.json(view)
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})
const open = () => render(<MemoryRouter><AiQuality /></MemoryRouter>)

describe('Operator → AI quality', () => {
  it('starts with one recording, says what it costs, and shows it going', async () => {
    open()
    const first = await screen.findByRole<HTMLButtonElement>('button', { name: 'Score An astronaut talks' })
    expect(first.textContent).toContain('about $2.81')
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Score Another talks' }).disabled).toBe(true)
    expect(screen.getByText(/scored on its own, so its cost is known/)).toBeTruthy()
    expect(screen.getByText(/\$0\.00 of the \$25\.00/)).toBeTruthy()
    fireEvent.click(first)
    expect((await screen.findByRole('status')).textContent).toContain('Choosing which takes to keep')
    expect(calls.find((c) => c.path === '/api/operator/score/run')?.body).toEqual({ material: 'c' })
    expect(screen.getByRole('button', { name: 'Stop' })).toBeTruthy()
  })

  it('scores the words only on a model being tried, for a fraction of the price', async () => {
    open()
    fireEvent.change(await screen.findByLabelText('Score'), { target: { value: 'words' } })
    fireEvent.change(screen.getByLabelText('with'), { target: { value: 'trial' } })
    const b = screen.getByRole('button', { name: 'Score An astronaut talks' })
    expect(b.textContent).toContain('about $0.31')
    fireEvent.click(b)
    await waitFor(() => expect(calls.find((c) => c.path === '/api/operator/score/run')?.body).toEqual({ material: 'c', only: 'words', trial: true }))
  })

  it('shows each part against its mark, and asks one question at a time beside what was said', async () => {
    view.runs = [run()]
    open()
    const table = within(await screen.findByRole('table'))
    expect(within(table.getByRole('row', { name: /Which take to keep/ })).getByText('Good enough')).toBeTruthy()
    expect(within(table.getByRole('row', { name: /Graphics and cutaways/ })).getByText('Weak')).toBeTruthy()
    expect(within(table.getByRole('row', { name: /Drawn scenes/ })).getByText('Not scored yet')).toBeTruthy()
    expect(screen.getByText('2 questions for you')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Graphic 2 fits what is said' })).toBeTruthy()
    expect(screen.getAllByAltText('What was drawn')[0]!.getAttribute('src')).toBe('/api/operator/score/r1/graphics-fit-1/picture')
    fireEvent.change(screen.getByLabelText(/A remark/), { target: { value: 'Fine' } })
    fireEvent.click(screen.getByRole('button', { name: 'Yes' }))
    expect(await screen.findByRole('heading', { name: 'The titles claim nothing that wasn’t said' })).toBeTruthy()
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/operator/score/r1/graphics-fit-1', body: { ok: true, note: 'Fine' } })
    expect(screen.getByLabelText<HTMLInputElement>(/A remark/).value).toBe('')
    fireEvent.click(screen.getByRole('button', { name: 'No' }))
    await waitFor(() => expect(screen.queryByText(/^\d+ questions? for you$/)).toBeNull())
  })

  it('says what stopped and what couldn’t be scored, and why a server can’t do it', async () => {
    view = { ...view, enabled: false, off: 'The speech model isn’t on this server.', materials: [], runs: [run({ stopped: 'an operator stopped it', failed: [{ part: 'drawn', error: 'The browser closed' }] })] }
    open()
    expect(await screen.findByText('The speech model isn’t on this server.')).toBeTruthy()
    expect(screen.getByText(/stopped before the end: an operator stopped it/)).toBeTruthy()
    expect(screen.getByText(/Drawn scenes couldn’t be scored: The browser closed/)).toBeTruthy()
    expect(screen.queryByText('The recordings')).toBeNull()
  })
})
