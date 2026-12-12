// Settings → Agents (roadmap step 13a): making a key shows it once with how to connect, the list says what each key may
// do and when it was used, a viewer's key only reads, and Remove asks first.
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import type { AgentKeys, AgentKeyView } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { AgentSettings, keyLine, keyMark } from '../agents/AgentSettings'
import { settingsSections } from '../palette/paletteLogic'

const SECRET = `psk_${'a1B2'.repeat(10)}xyz`
const URL_ = 'https://producerstudio.app/api/mcp'
const KEY: AgentKeyView = { id: 'ak_1', name: 'Laptop', access: 'edit', hint: 'psk_a1B2a…', by: { id: 'u1', name: 'Ada' }, mine: true, createdAt: Date.now() - 3 * 86_400_000 }

function server(o: Partial<AgentKeys> = {}) {
  let keys = o.keys ?? []
  const list = vi.spyOn(api, 'agentKeys').mockImplementation(async () => ({ url: URL_, mayGive: ['edit', 'read'], ...o, keys }))
  const make = vi.spyOn(api, 'makeAgentKey').mockImplementation(async (_ws, b) => {
    const key = { ...KEY, id: 'ak_new', name: b.name, access: b.access }
    keys = [key, ...keys]
    return { key, secret: SECRET }
  })
  const remove = vi.spyOn(api, 'removeAgentKey').mockImplementation(async (_ws, id) => {
    keys = keys.filter((k) => k.id !== id)
    return { ok: true }
  })
  return { list, make, remove }
}

beforeEach(() => useSession.setState({ workspaceId: 'ws_1', workspaces: [{ id: 'ws_1', name: 'Team', role: 'owner' }] } as never))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Settings → Agents', () => {
  it('makes a key, shows it once with how to connect, then never again', async () => {
    const s = server()
    render(<AgentSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a key' }))
    const go = screen.getByRole('button', { name: /Make the key/ }) as HTMLButtonElement
    expect(go.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '  Claude at home ' } })
    expect((screen.getByRole('radio', { name: /Read and edit/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(go)
    const dialog = await screen.findByRole('dialog')
    expect(s.make).toHaveBeenCalledWith('ws_1', { name: 'Claude at home', access: 'edit' })
    expect(within(dialog).getByText(SECRET)).toBeTruthy()
    expect(within(dialog).getByText(URL_)).toBeTruthy()
    expect(within(dialog).getByText(/followed by the key/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Claude Code' }))
    expect(within(dialog).getByText(`claude mcp add --transport http producer ${URL_} --header "Authorization: Bearer ${SECRET}"`)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    expect(await screen.findByText('Claude at home')).toBeTruthy()
    expect(document.body.textContent).not.toContain(SECRET)
  })

  it('a read-only key is what was asked for', async () => {
    const s = server()
    render(<AgentSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a key' }))
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Looks' } })
    fireEvent.click(screen.getByRole('radio', { name: /Read only/ }))
    fireEvent.click(screen.getByRole('button', { name: /Make the key/ }))
    await waitFor(() => expect(s.make).toHaveBeenCalledWith('ws_1', { name: 'Looks', access: 'read' }))
  })

  it('a viewer can only make one that reads, and is told why', async () => {
    const s = server({ mayGive: ['read'] })
    render(<AgentSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'Make a key' }))
    expect(screen.queryByRole('radio', { name: /Read and edit/ })).toBeNull()
    expect(screen.getByText(/You can only view this space/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'V' } })
    fireEvent.click(screen.getByRole('button', { name: /Make the key/ }))
    await waitFor(() => expect(s.make).toHaveBeenCalledWith('ws_1', { name: 'V', access: 'read' }))
  })

  it('lists keys with what they may do, whose they are, their last use and any problem; Remove asks first', async () => {
    const theirs: AgentKeyView = { ...KEY, id: 'ak_2', name: 'Ben’s Claude', mine: false, by: { id: 'u2', name: 'Ben' }, lastUsedAt: Date.now() - 5 * 60_000, lastApp: 'Claude', problem: 'It only reads now.' }
    const s = server({ keys: [KEY, theirs] })
    render(<AgentSettings />)
    expect(await screen.findByText('It only reads now.')).toBeTruthy()
    expect(keyLine(KEY)).toMatch(/^Read and edit · made .+ · not used yet$/)
    expect(keyLine(theirs)).toMatch(/made by Ben .+ · last used .+ by Claude$/)
    fireEvent.click(screen.getByRole('button', { name: 'Remove Ben’s Claude' }))
    const ask = screen.getByRole('alertdialog')
    expect(ask.textContent).toContain('Ben’s')
    expect(s.remove).not.toHaveBeenCalled()
    fireEvent.click(within(ask).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(s.remove).toHaveBeenCalledWith('ws_1', 'ak_2'))
    await waitFor(() => expect(screen.queryByText('Ben’s Claude')).toBeNull())
  })

  it('connects an app by signing in: the address and the steps for each, with no key made', async () => {
    const s = server()
    render(<AgentSettings />)
    fireEvent.click(await screen.findByRole('button', { name: 'Connect an AI app' }))
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(URL_)).toBeTruthy()
    expect(within(dialog).getByText(/Add custom connector/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('tab', { name: 'ChatGPT' }))
    expect(within(dialog).getByText(/Add custom MCP server/)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('tab', { name: 'Claude Code' }))
    expect(within(dialog).getByText(`claude mcp add --transport http producer ${URL_}`)).toBeTruthy()
    expect(s.make).not.toHaveBeenCalled()
    // what was connected meanwhile shows when it closes
    fireEvent.click(within(dialog).getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(s.list).toHaveBeenCalledTimes(2))
    // an app that can't sign in leads to a key
    fireEvent.click(screen.getByRole('button', { name: 'Connect an AI app' }))
    fireEvent.click(screen.getByRole('tab', { name: 'Another app' }))
    fireEvent.click(screen.getByRole('button', { name: 'make a key' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(screen.getByLabelText('Name')).toBeTruthy()
  })

  it('says where an app that signed in runs, instead of a key', async () => {
    const signed: AgentKeyView = { ...KEY, id: 'ak_3', name: 'Claude', hint: '', signedInFrom: 'claude.ai' }
    server({ keys: [signed] })
    render(<AgentSettings />)
    expect(await screen.findByText('claude.ai')).toBeTruthy()
    expect(keyLine(signed)).toMatch(/^Read and edit · signed in .+ · not used yet$/)
    expect(keyMark({ ...signed, signedInFrom: 'localhost' })).toBe('on a computer')
    expect(keyMark(KEY)).toBe('psk_a1B2a…')
  })

  it('is found from the command palette on the web only', () => {
    expect(settingsSections(false).some((x) => x.id === 'agents')).toBe(true)
    expect(settingsSections(true).some((x) => x.id === 'agents')).toBe(false)
  })
})
