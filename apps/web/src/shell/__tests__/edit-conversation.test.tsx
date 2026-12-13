// Create new → Edit a conversation (roadmap step 16): one recording with everybody in it opens the editor on
// ?conversation=, several open it on ?cameras=; a sound recording can come too, but not on its own.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { AssetRecord } from '@producer/core'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { EditConversationModal } from '../EditConversation'

const rec = (id: string, kind: 'video' | 'audio' = 'video', over: Partial<AssetRecord> = {}): AssetRecord => ({ asset: { id, kind, name: `${id}.${kind === 'video' ? 'mp4' : 'wav'}`, src: '', duration: 60, width: 1920, height: 1080 }, workspaceId: 'w1', status: 'ready', origin: 'upload', createdAt: 1, ...over }) as AssetRecord
const library = [rec('sam'), rec('ada'), rec('recorder', 'audio'), rec('voiceover', 'audio', { origin: 'generated' as never }), rec('broken', 'video', { status: 'error' })]

function Where() {
  const l = useLocation()
  return <div data-testid="where">{l.pathname + l.search}</div>
}
const show = () =>
  render(
    <MemoryRouter initialEntries={['/']}>
      <Routes>
        <Route path="/" element={<EditConversationModal onClose={() => undefined} />} />
        <Route path="/edit/:id" element={<Where />} />
      </Routes>
    </MemoryRouter>,
  )
const choose = async (...names: RegExp[]) => {
  fireEvent.click(screen.getByRole('button', { name: /From library/ }))
  for (const n of names) fireEvent.click(await screen.findByRole('checkbox', { name: n }))
  fireEvent.click(screen.getByRole('button', { name: /^Add / }))
}
const go = () => screen.getByRole('button', { name: /^Continue/ }) as HTMLButtonElement

beforeEach(() => {
  useSession.setState({ status: 'ready', workspaceId: 'w1' } as never)
  vi.spyOn(api, 'assets').mockResolvedValue(library as never)
  vi.spyOn(api, 'createProject').mockResolvedValue({ summary: { id: 'p1', name: 'x' } } as never)
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Edit a conversation', () => {
  it('one recording opens the editor on it', async () => {
    show()
    expect(go().disabled).toBe(true)
    await choose(/sam/)
    fireEvent.click(go())
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/edit/p1?conversation=sam'))
    expect(vi.mocked(api.createProject).mock.calls[0][0]).toMatchObject({ workspaceId: 'w1', name: 'sam', width: 1920, height: 1080 })
  })

  it('each camera’s recording and the sound recorder’s go together', async () => {
    show()
    await choose(/recorder/)
    expect(go().disabled).toBe(true)
    expect(screen.getByText('Add at least one video.')).toBeTruthy()
    await choose(/sam/, /ada/)
    expect(go().textContent).toBe('Continue with 3 recordings')
    fireEvent.click(go())
    await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/edit/p1?cameras=recorder,sam,ada'))
    // named after the first video, not the sound
    expect(vi.mocked(api.createProject).mock.calls[0][0]).toMatchObject({ name: 'sam' })
  })

  it('one can be left out again, and what was chosen isn’t offered twice', async () => {
    show()
    await choose(/sam/, /ada/)
    fireEvent.click(screen.getByRole('button', { name: 'Leave out ada.mp4' }))
    expect(go().textContent).toBe('Continue')
    fireEvent.click(screen.getByRole('button', { name: /From library/ }))
    await screen.findByRole('checkbox', { name: /ada/ })
    const offered = screen.getAllByRole('checkbox').map((b) => b.textContent)
    expect(offered.some((t) => /sam|broken|voiceover/.test(t!))).toBe(false)
  })
})
