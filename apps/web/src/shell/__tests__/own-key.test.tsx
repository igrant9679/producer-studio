// Your own AI key (step 43): what the videos cost, one recommended company with the others a click away, the steps on
// its site, then each thing the member uses tried on the pasted key: what works, what would stop, when it takes over.
import type { AiSettings, KeyUseCheck, OwnKeyPlan, User, Workspace } from '@producer/core'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import { TrialLine } from '../components/TrialLine'
import OwnKeyPage from '../pages/OwnKeyPage'

type Call = { method: string; path: string; body?: any }
let calls: Call[] = []
let plan: OwnKeyPlan
let effective: string
let answer: (use: string) => Partial<KeyUseCheck> = () => ({})
let keyResult: { ok: boolean; detail: string }

const settings = () => ({ defaultProvider: null, perFeature: {}, providers: {}, canEdit: true, effective: Object.fromEntries(['writer', 'script', 'assistant', 'animation'].map((f) => [f, { provider: effective }])) }) as unknown as AiSettings

beforeEach(() => {
  calls = []
  answer = () => ({})
  effective = 'anthropic-api'
  keyResult = { ok: true, detail: '✓ valid' }
  const day = 86_400_000
  plan = {
    workspaceId: 'w1',
    since: Date.now() - 11 * day,
    trial: { startedAt: Date.now() - 11 * day, endsAt: Date.now() + 3 * day, usedUsd: 4.1, limitUsd: 10 },
    used: ['script', 'animation'],
    videos: 3,
    usedUsd: 4.1,
    ranOn: 'anthropic-api',
    options: [
      { provider: 'anthropic', hasKey: false, usd: 5.4 },
      { provider: 'gemini', hasKey: false, usd: 1.8 },
      { provider: 'openai', hasKey: false, usd: 6 },
      { provider: 'openrouter', hasKey: false, usd: 3 },
    ],
    canEdit: true,
  }
  useSession.setState({ status: 'ready', user: { id: 'u1', name: 'Ada' } as User, workspaces: [{ id: 'w1', name: 'Team', role: 'owner', personal: false, memberCount: 1 } as Workspace], workspaceId: 'w1' } as never)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const u = new URL(url, 'http://localhost')
      const c: Call = { method: (init.method ?? 'GET').toUpperCase(), path: u.pathname, body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(c)
      let out: unknown = {}
      if (c.path === '/api/ai/own-key') out = plan
      else if (c.path === '/api/ai/settings') out = settings()
      else if (c.path.endsWith('/check')) out = { use: c.body.use, ok: true, tried: true, detail: 'Did it.', ...answer(c.body.use) }
      else if (c.path.startsWith('/api/ai/keys/')) out = { ...keyResult, models: [], settings: settings() }
      return new Response(JSON.stringify(out), { status: 200, headers: { 'content-type': 'application/json' } })
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = async () => {
  render(<MemoryRouter><OwnKeyPage /></MemoryRouter>)
  await screen.findByRole('heading', { name: 'What you’ve used' })
}
const paste = (v: string) => {
  fireEvent.change(screen.getByLabelText(/^Your .* key$/), { target: { value: v } })
  fireEvent.click(screen.getByRole('button', { name: /Save and check/ }))
}
const checked = () => calls.filter((c) => c.path.endsWith('/check')).map((c) => [c.path.split('/')[4], c.body.use])

describe('your own AI key', () => {
  it('says what the videos cost and recommends the AI they were made with; the others are a click away', async () => {
    await open()
    expect(screen.getByText('Your three videos used about $4.10 of AI, about $1.37 each.')).toBeTruthy()
    expect(screen.getByText('For video scripts and drawn scenes.')).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'We’d choose Claude' })).toBeTruthy()
    expect(screen.getByText('About $1.80 a video like yours')).toBeTruthy()
    expect(screen.queryByRole('radiogroup')).toBeNull()

    fireEvent.click(screen.getByRole('button', { name: 'See the other choices' }))
    const radios = within(screen.getByRole('radiogroup', { name: 'AI company' })).getAllByRole('radio')
    expect(radios).toHaveLength(4)
    fireEvent.click(screen.getByRole('radio', { name: /OpenRouter/ }))
    expect(screen.getByRole('heading', { name: 'You chose OpenRouter' })).toBeTruthy()
    expect(screen.getAllByRole('link', { name: 'Open their page' })[1]!.getAttribute('href')).toBe('https://openrouter.ai/settings/credits')
  })

  it('wanting clips moves the recommendation to Gemini, and says what another would lose', async () => {
    await open()
    fireEvent.click(screen.getByRole('checkbox', { name: /AI video clips/ }))
    expect(screen.getByRole('heading', { name: 'We’d choose Google Gemini' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'See the other choices' }))
    fireEvent.click(screen.getByRole('radio', { name: /^Claude/ }))
    expect(screen.getByText('AI video clips wouldn’t work: Claude doesn’t make that in Producer.')).toBeTruthy()
  })

  it('five steps, each of the first four with its page and a drawing', async () => {
    await open()
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['1 Make an account', '2 Add credit', '3 Set a spending limit', '4 Copy your key', '5 Paste it here'])
    expect(screen.getByRole('img', { name: /Drawing of platform\.claude\.com\/spending\/billing.*Press Buy credits/ })).toBeTruthy()
    expect(screen.getByText(/\$10 makes about five videos like yours/)).toBeTruthy()
  })

  it('saves the key, tries only what the member uses, and says the trial’s AI goes first', async () => {
    await open()
    paste('  sk-ant-abc  ')
    expect(await screen.findByRole('heading', { name: 'Your key works' })).toBeTruthy()
    expect(calls.find((c) => c.method === 'PUT')).toMatchObject({ path: '/api/ai/keys/anthropic', body: { workspaceId: 'w1', key: 'sk-ant-abc' } })
    expect(checked()).toEqual([['anthropic', 'script'], ['anthropic', 'animation']])
    expect(screen.getByRole('status').textContent).toMatch(/Your trial’s AI is used first/)
    // the key isn't left in the page
    expect((screen.getByLabelText(/^Your .* key$/) as HTMLInputElement).value).toBe('')
  })

  it('says it is used now when it is', async () => {
    effective = 'anthropic-key'
    delete plan.trial
    await open()
    paste('sk-ant-abc')
    await screen.findByText('Producer uses this key from now on.')
  })

  it('says what would stop, and offers a Gemini key beside it when that’s the way', async () => {
    plan.used = ['script', 'clips']
    answer = (use) => (use === 'clips' ? { ok: false, tried: false, detail: 'Claude doesn’t do this in Producer.' } : {})
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'See the other choices' }))
    fireEvent.click(screen.getByRole('radio', { name: /^Claude/ }))
    paste('sk-ant-abc')
    await screen.findByText('AI video clips wouldn’t work with this Claude key.')
    fireEvent.click(screen.getByRole('button', { name: /Add a Google Gemini key as well/ }))
    expect(screen.getByRole('heading', { name: 'We’d choose Google Gemini' })).toBeTruthy()
  })

  it('a key that is refused says so and tries nothing', async () => {
    keyResult = { ok: false, detail: 'The key was refused.' }
    await open()
    paste('sk-ant-nope')
    expect((await screen.findByRole('alert')).textContent).toBe('The key was refused.')
    expect(checked()).toEqual([])
  })

  it('a key already saved can be checked again; someone who isn’t an owner is told who can add one', async () => {
    plan.options[0]!.hasKey = true
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Check the saved key' }))
    await screen.findByRole('heading', { name: 'Your key works' })
    expect(calls.some((c) => c.method === 'PUT')).toBe(false)
    cleanup()
    plan.canEdit = false
    await open()
    expect(screen.getByText(/Only an owner of this space can add its AI key/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Save and check/ })).toBeNull()
  })

  it('the trial’s line leads here near its end', async () => {
    render(<MemoryRouter><TrialLine trial={plan.trial} /></MemoryRouter>)
    await waitFor(() => expect(screen.getByRole('link', { name: 'Set up your AI key' }).getAttribute('href')).toBe('/ai-key'))
  })
})
