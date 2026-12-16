// Names spelled right (roadmap step 22): Settings → Names. Each name with what it is heard as and who added it; an
// editor adds one (what it is heard as split on commas), forgets one way it is heard, edits and deletes; a viewer reads.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { SpaceName, User, Workspace } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { namesApi, useSpaceNames } from '../../lib/namesApi'
import { useSession } from '../../lib/session'
import { NamesSettings, heardWords } from '../names/NamesSettings'

const me: User = { id: 'u_me', email: 'sam@example.com', name: 'Sam', avatarColor: '#ffc24d', createdAt: 0 }
const crew: Workspace = { id: 'ws_crew', name: 'Edit crew', role: 'editor', personal: false, memberCount: 3 }
const name = (o: Partial<SpaceName>): SpaceName => ({ id: 'n1', right: 'ChatGPT', heardAs: ['tragedy'], createdBy: 'u_me', createdByName: 'Sam', createdAt: Date.now() - 60_000, updatedAt: 0, ...o })

beforeEach(() => {
  useSpaceNames.setState({ ws: undefined, list: undefined, loading: false, error: undefined })
  useSession.setState({ status: 'ready', user: me, workspaces: [crew], workspaceId: crew.id })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Settings → Names', { timeout: 20_000 }, () => {
  it('an editor adds a name heard as two things, forgets one, and deletes another', async () => {
    vi.spyOn(namesApi, 'list').mockResolvedValue({ names: [name({ id: 'n2', right: 'Leepson', heardAs: [], createdByName: 'Alex' })], canEdit: true })
    const add = vi.spyOn(namesApi, 'add').mockResolvedValue({ name: name({ heardAs: ['tragedy', 'chat GTP'] }), added: true })
    const update = vi.spyOn(namesApi, 'update').mockResolvedValue({ name: name({ heardAs: ['chat GTP'] }) })
    const remove = vi.spyOn(namesApi, 'remove').mockResolvedValue({ ok: true })
    render(<NamesSettings />)
    const leepson = (await screen.findByText('Leepson')).closest('li')!
    expect(within(leepson).getByText(/found by its spelling and its sound/)).toBeTruthy()
    expect(within(leepson).getByText(/added by Alex/)).toBeTruthy()

    fireEvent.change(screen.getByLabelText('A name, product or word'), { target: { value: ' ChatGPT ' } })
    fireEvent.change(screen.getByLabelText(/Heard as/), { target: { value: 'tragedy,  chat GTP ,' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Add$/ })))
    expect(add).toHaveBeenCalledWith('ws_crew', { right: 'ChatGPT', heardAs: ['tragedy', 'chat GTP'] })
    // listed in alphabetical order
    expect(screen.getAllByRole('listitem').map((li) => li.querySelector('.ps-name-right')?.textContent).filter(Boolean)).toEqual(['ChatGPT', 'Leepson'])

    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Forget “tragedy” for ChatGPT' })))
    expect(update).toHaveBeenCalledWith('ws_crew', 'n1', { heardAs: ['chat GTP'] })

    fireEvent.click(screen.getByRole('button', { name: 'Delete: Leepson' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Delete' })))
    expect(remove).toHaveBeenCalledWith('ws_crew', 'n2')
    expect(screen.queryByText('Leepson')).toBeNull()
  })

  it('says why a name can’t be added, and a viewer only reads', async () => {
    vi.spyOn(namesApi, 'list').mockResolvedValue({ names: [], canEdit: true })
    const { unmount } = render(<NamesSettings />)
    fireEvent.change(await screen.findByLabelText('A name, product or word'), { target: { value: 'ChatGPT' } })
    fireEvent.change(screen.getByLabelText(/Heard as/), { target: { value: 'chat gpt' } })
    expect(screen.getByText(/is the name itself, spelled another way/)).toBeTruthy()
    expect((screen.getByRole('button', { name: /Add$/ }) as HTMLButtonElement).disabled).toBe(true)
    unmount()

    useSpaceNames.setState({ ws: undefined, list: undefined })
    vi.spyOn(namesApi, 'list').mockResolvedValue({ names: [name({})], canEdit: false })
    render(<NamesSettings />)
    expect(await screen.findByText('ChatGPT')).toBeTruthy()
    expect(screen.queryByLabelText('A name, product or word')).toBeNull()
    expect(screen.queryByRole('button', { name: /Delete/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Forget/ })).toBeNull()
  })

  it('splits what it is heard as on commas', () => {
    expect(heardWords(' tragedy, chat  GTP ;; strategy\n')).toEqual(['tragedy', 'chat GTP', 'strategy'])
  })
})
