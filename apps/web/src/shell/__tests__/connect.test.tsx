// /connect (roadmap step 13c): a person is told which app asks and where they go back to, picks the space and what it may
// do, and only Allow lets it in.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AgentConnectAsk } from '@producer/core'
import { StrictMode } from 'react'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { HttpError, api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { ConnectPage, leave } from '../agents/ConnectPage'

const Q = 'response_type=code&client_id=https%3A%2F%2Fclaude.ai%2Fx&state=a%26b'
const NO = 'https://claude.ai/api/mcp/auth_callback?error=access_denied'
const ASK: AgentConnectAsk = {
  app: { name: 'Claude', host: 'claude.ai', local: false },
  spaces: [
    { id: 'ws_1', name: 'Team', mayGive: ['edit', 'read'] },
    { id: 'ws_2', name: 'Client work', mayGive: ['read'] },
  ],
  readOnly: false,
  no: NO,
}

function show(o: Partial<AgentConnectAsk> = {}) {
  const ask = vi.spyOn(api, 'agentAsk').mockResolvedValue({ ...ASK, ...o })
  const allow = vi.spyOn(api, 'agentAllow').mockResolvedValue({ to: 'https://claude.ai/back?code=1' })
  const to = vi.spyOn(leave, 'to').mockImplementation(() => undefined)
  render(
    <StrictMode>
      <MemoryRouter initialEntries={[`/connect?${Q}`]}>
        <ConnectPage />
      </MemoryRouter>
    </StrictMode>,
  )
  return { ask, allow, to }
}

beforeEach(() => useSession.setState({ user: { id: 'u1', name: 'Ada', email: 'ada@x.com' }, workspaceId: 'ws_1', workspaces: [] } as never))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('/connect', () => {
  it('says which app, as whom, and where it goes back to; Allow sends the app’s own words and goes back', async () => {
    const s = show()
    expect(await screen.findByRole('heading', { name: 'Let Claude into Producer Studio?' })).toBeTruthy()
    expect(s.ask).toHaveBeenCalledWith(Q)
    expect(screen.getByText('ada@x.com')).toBeTruthy()
    expect(screen.getByText('claude.ai')).toBeTruthy()
    expect(document.body.textContent).not.toContain('on this computer')
    expect(s.to).not.toHaveBeenCalled()
    expect(s.allow).not.toHaveBeenCalled()
    expect((screen.getByRole('radio', { name: /Read and edit/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(s.to).toHaveBeenCalledWith('https://claude.ai/back?code=1'))
    expect(s.allow).toHaveBeenCalledWith({ query: Q, workspaceId: 'ws_1', access: 'edit' })
    expect((screen.getByRole('button', { name: /Allow/ }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('Don’t allow goes back with the no and gives nothing', async () => {
    const s = show()
    fireEvent.click(await screen.findByRole('button', { name: 'Don’t allow' }))
    expect(s.to).toHaveBeenCalledWith(NO)
    expect(s.allow).not.toHaveBeenCalled()
  })

  it('a space the person only views can only be read, even if edit was picked before', async () => {
    const s = show()
    fireEvent.click(await screen.findByRole('radio', { name: /Read and edit/ }))
    fireEvent.change(screen.getByLabelText('Space'), { target: { value: 'ws_2' } })
    expect(screen.queryByRole('radio', { name: /Read and edit/ })).toBeNull()
    expect(screen.getByText(/You can only view this space/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(s.allow).toHaveBeenCalledWith({ query: Q, workspaceId: 'ws_2', access: 'read' }))
  })

  it('starts on the space the person has open', async () => {
    useSession.setState({ workspaceId: 'ws_2' } as never)
    show()
    expect(((await screen.findByLabelText('Space')) as HTMLSelectElement).value).toBe('ws_2')
  })

  it('an app on the person’s own computer is said to be one, with a warning', async () => {
    show({ app: { name: 'Claude Code', host: 'localhost', local: true } })
    expect(await screen.findByText(/Only allow it if you started this just now/)).toBeTruthy()
    expect(screen.queryByText('localhost')).toBeNull()
  })

  it('a refusal is said and can be tried again', async () => {
    const s = show()
    s.allow.mockRejectedValueOnce(new HttpError(409, { error: 'You have 20 connections in this space already.' } as never))
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }))
    expect(await screen.findByText(/You have 20 connections/)).toBeTruthy()
    expect(s.to).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Allow' }))
    await waitFor(() => expect(s.to).toHaveBeenCalled())
  })

  it('a request Producer can’t accept has no Allow, only the way back', async () => {
    const s = show({ problem: 'A code_challenge made with S256 is needed' })
    expect(await screen.findByRole('heading', { name: 'Claude can’t be connected' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Back to claude.ai' }))
    expect(s.to).toHaveBeenCalledWith(NO)
  })

  it('an app Producer can’t check is said so, and nothing leads to it', async () => {
    const to = vi.spyOn(leave, 'to').mockImplementation(() => undefined)
    vi.spyOn(api, 'agentAsk').mockRejectedValue(new HttpError(400, { error: 'Producer doesn’t know this app.' } as never))
    render(
      <MemoryRouter initialEntries={[`/connect?${Q}`]}>
        <ConnectPage />
      </MemoryRouter>,
    )
    expect(await screen.findByText('Producer doesn’t know this app.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Allow|Back to/ })).toBeNull()
    expect(to).not.toHaveBeenCalled()
  })

  it('asking only to read is said, and is all there is to give', async () => {
    show({ readOnly: true, spaces: [{ id: 'ws_1', name: 'Team', mayGive: ['read'] }] })
    expect(await screen.findByText('Claude only asked to read.')).toBeTruthy()
    expect(document.body.textContent).not.toContain('Export, make links to share')
  })
})
