// Find it in your footage (roadmap step 17): the moments found in the Library and in the editor's media panel, what is
// said when not everything can be searched, and what opening or adding one does.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { type AssetRecord, type FootageMoment, type FootageSearch, type Workspace, addAsset, addItem, createProject, createVideoItem } from '@producer/core'
import { MemoryRouter, Route, Routes } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { momentRange, putMoment } from '../../editor/LeftPanel'
import { useEditor } from '../../editor/store'
import { FootageList, useFootageSearch } from '../../footage/FootageFind'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import LibraryPage from '../pages/LibraryPage'

vi.setConfig({ testTimeout: 30_000 })

const ws: Workspace = { id: 'ws_me', name: 'Me', role: 'owner', personal: true, memberCount: 1 }
const clip = (id: string, name: string, over: Partial<AssetRecord['asset']> = {}): AssetRecord =>
  ({ asset: { id, kind: 'video', name, src: '', duration: 60, sizeBytes: 1000, ...over }, status: 'ready', workspaceId: ws.id, origin: 'upload', createdAt: 1 }) as AssetRecord
const walk = clip('as_1', 'Walk.mov')
const talk = clip('as_2', 'Talk.mov')
const moment = (asset: AssetRecord, over: Partial<FootageMoment> = {}): FootageMoment => ({ asset, at: 12, end: 18, why: 'seen', ...over })
const answer = (over: Partial<FootageSearch> = {}): FootageSearch => ({ q: '', sees: true, looked: 2, waiting: 0, unheard: 0, unheardIds: [], moments: [], ...over })

const library = (path: string) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path="/library" element={<LibraryPage />} />
      </Routes>
    </MemoryRouter>,
  )

beforeEach(() => {
  useSession.setState({ status: 'ready', workspaces: [ws], workspaceId: ws.id })
})
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('in the Library', () => {
  it('shows the moments a search finds, and opens the clip at the one clicked', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([walk, talk])
    const find = vi.spyOn(api, 'searchFootage').mockResolvedValue(answer({ moments: [moment(walk), moment(talk, { why: 'said', at: 3, snippet: 'we drew it on the whiteboard' }), moment(walk, { why: 'named', at: 0 })] }))
    library('/library?tab=assets&q=whiteboard')
    const found = await screen.findByRole('region', { name: 'In your footage' })
    const shot = await within(found).findByRole('button', { name: 'Watch Walk.mov at 0:12' })
    expect(find).toHaveBeenCalledWith(ws.id, 'whiteboard', expect.anything())
    expect(within(found).getByText('What it shows')).toBeTruthy()
    expect(within(found).getByText('“we drew it on the whiteboard”')).toBeTruthy()
    // the grid below already finds clips by name
    expect(within(found).queryByText('By name')).toBeNull()
    expect(within(found).getByRole('status').textContent).toBe('2 moments')
    // a box saying nothing was found would be about the names only
    expect(screen.queryByText('No clip has that in its name')).toBeNull()
    fireEvent.click(shot)
    const dialog = await screen.findByRole('dialog')
    expect(dialog.textContent).toContain('Walk.mov')
    expect((dialog.querySelector('video') as HTMLVideoElement).currentTime).toBe(12)
  })

  it('looks for nothing while nothing is typed', async () => {
    vi.spyOn(api, 'assets').mockResolvedValue([walk])
    const find = vi.spyOn(api, 'searchFootage').mockResolvedValue(answer())
    library('/library?tab=assets')
    await screen.findByRole('button', { name: 'Preview Walk.mov' })
    expect(screen.queryByRole('region', { name: 'In your footage' })).toBeNull()
    expect(find).not.toHaveBeenCalled()
  })
})

function Finder({ q, canListen }: { q: string; canListen?: boolean }) {
  return <FootageList r={useFootageSearch(ws.id, q)} q={q} names canListen={canListen} onOpen={() => undefined} />
}

describe('the list', () => {
  it('never shows what was found for other words', async () => {
    const answers: Record<string, (r: FootageSearch) => void> = {}
    vi.spyOn(api, 'searchFootage').mockImplementation((_w, q) => new Promise((done) => void (answers[q] = done)))
    const view = render(<Finder q="dog" />)
    await waitFor(() => expect(answers.dog).toBeTruthy())
    view.rerender(<Finder q="dog outside" />)
    await act(async () => answers.dog(answer({ moments: [moment(walk)] })))
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull()
    await waitFor(() => expect(answers['dog outside']).toBeTruthy())
    await act(async () => answers['dog outside'](answer({ moments: [moment(talk)] })))
    expect(screen.getByRole('button', { name: 'Watch Talk.mov at 0:12' })).toBeTruthy()
    view.rerender(<Finder q="cat" />)
    expect(screen.queryByRole('button', { name: /Watch/ })).toBeNull()
  })

  it('says what nothing was found for, and what can’t be found yet; listening starts only when asked', async () => {
    vi.spyOn(api, 'searchFootage').mockResolvedValue(answer({ waiting: 3, unheard: 2, unheardIds: ['as_1', 'as_2'] }))
    const listen = vi.spyOn(api, 'transcribe').mockResolvedValue({} as never)
    const view = render(<Finder q="dog" canListen />)
    expect(await screen.findByText('Nothing shows or says “dog”.')).toBeTruthy()
    expect(screen.getByText(/3 clips are still being looked at\. 2 clips haven’t been listened to/)).toBeTruthy()
    expect(listen).not.toHaveBeenCalled()
    await act(async () => void fireEvent.click(screen.getByRole('button', { name: 'Listen to them' })))
    expect(listen.mock.calls.map((c) => c[0])).toEqual(['as_1', 'as_2'])
    // a viewer may not start it
    view.unmount()
    render(<Finder q="dog" />)
    await screen.findByText('Nothing shows or says “dog”.')
    expect(screen.queryByRole('button', { name: /Listen/ })).toBeNull()
  })

  it('a failed search says so', async () => {
    vi.spyOn(api, 'searchFootage').mockRejectedValue(new Error('500'))
    render(<Finder q="dog" />)
    expect(await screen.findByText('The footage search isn’t available right now.')).toBeTruthy()
  })
})

describe('a moment put on the timeline', () => {
  it('is that shot: from where it starts to where it ends, at least three seconds, never past the clip', () => {
    expect(momentRange(moment(walk))).toEqual({ in: 12, duration: 6 })
    expect(momentRange(moment(walk, { end: 12.5 }))).toEqual({ in: 12, duration: 3 })
    expect(momentRange(moment(walk, { at: 59, end: 60 }))).toEqual({ in: 57, duration: 3 })
    expect(momentRange(moment(clip('s', 'Short.mov', { duration: 2 }), { at: 1, end: 2 }))).toEqual({ in: 0, duration: 2 })
    // a clip found by its name is all of it, and a picture has no times
    expect(momentRange(moment(walk, { why: 'named', at: 0 }))).toEqual({})
    expect(momentRange(moment(clip('p', 'p.png', { kind: 'image', duration: undefined }), { at: 0, end: 0 }))).toEqual({})
  })

  it('goes where the playhead is: over a busy main track, without its sound when picked for what it shows', () => {
    const p0 = addAsset(createProject({ name: 'Talk' }), talk.asset)
    const p = addItem(p0, createVideoItem(talk.asset, 0))
    const at = (over: Partial<FootageMoment>, playhead: number) => {
      useEditor.setState({ project: p, playhead })
      const id = putMoment(moment(walk, over))
      const track = useEditor.getState().project.tracks.find((t) => t.items.some((i) => i.id === id))!
      const it = track.items.find((i) => i.id === id)!
      return { main: !!track.main, start: it.start, in: (it as { in?: number }).in, duration: it.duration, muted: !!(it as { muted?: boolean }).muted }
    }
    expect(at({}, 20)).toEqual({ main: false, start: 20, in: 12, duration: 6, muted: true })
    // a line somebody says is wanted for what is heard
    expect(at({ why: 'said' }, 20)).toEqual({ main: false, start: 20, in: 12, duration: 6, muted: false })
    // after the end there is room on the main track
    expect(at({}, 60)).toEqual({ main: true, start: 60, in: 12, duration: 6, muted: false })
  })
})
