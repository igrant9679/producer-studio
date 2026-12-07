// "Memory", part 4b: the graphics library in the browser. Add graphics marks a moment given a saved graphic ("From
// your library"), "Make a new one" takes it back, putting the graphics on keeps them (a saved one counted as a use),
// and a saved picture is used as drawn: not drawn again, rendered again only from the library's drawing. Media →
// Graphics puts one at the playhead; Library → Graphics renames and removes (an owner, or whoever kept it).
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addAsset, addItem, createProject, createVideoItem, type Asset, type Beat, type BeatPlan, type Job, type Project, type SavedGraphic, type Transcript, type TranscriptWord, type User, type Workspace } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { graphicsApi } from '../../lib/graphicsApi'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { GraphicsTab } from '../../shell/library/GraphicsTab'
import { GraphicsHost, openGraphics, useGraphics } from '../GraphicsOverFootage'
import { LibraryGraphics } from '../LibraryGraphics'
import { useEditor } from '../store'

const S = () => useEditor.getState()

function said(script: string, t0 = 0.4): TranscriptWord[] {
  let t = t0
  return script
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => {
      const out = { w, start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 }
      t += 0.35
      return out
    })
}
const words = said('Hello and welcome to the show today. Last year forty percent of customers renewed their plan with us. Now picture a paper boat sailing across a bowl of water for a while.')
const transcript: Transcript = { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: words.map((w) => w.w).join(' '), words }] }

function project(): Project {
  const asset: Asset = { id: 'a', kind: 'video', name: 'me.mp4', src: '/demo/me.mp4', duration: 40, width: 1920, height: 1080, hasAudio: true, transcript }
  return addItem(addAsset(createProject({ id: 'p1', name: 'Launch video', width: 1920, height: 1080 }), asset), createVideoItem(asset, 0, { id: 'va', duration: 40, in: 0 }))
}

const KIT = { name: 'Kit', colors: ['#fafafa', '#0055ff', '#111111'], fonts: { headline: 'Poppins', body: 'Inter' } }
const boatAsset: Asset = { id: 'a_boat', kind: 'video', name: 'A paper boat (drawn)', src: '/boat.webm', duration: 2.5, width: 540, height: 960 }
const SAVED_AT = Date.UTC(2026, 11, 3, 12)
const STAT = { kind: 'stat' as const, value: '40%', label: 'of customers renewed' }
const BOAT = { kind: 'picture' as const, description: 'A paper boat sailing across a bowl of water' }

function mockPlan(beats: (lines: Array<{ start: number; end: number; text: string }>) => Beat[]) {
  let sent: { lines: Array<{ start: number; end: number; text: string }> } | null = null
  vi.spyOn(api, 'recordingGraphicsPlan').mockImplementation(async (body) => {
    sent = body
    return { id: 'jg', status: 'queued', progress: 0, message: 'Queued' } as never
  })
  vi.spyOn(api, 'job').mockImplementation(async (id: string) => {
    if (id === 'jr') return { id: 'jr', status: 'done', progress: 1, result: { asset: { ...boatAsset, id: 'a_boat2' } } } as unknown as Job as never
    const plan: BeatPlan = { beats: beats(sent!.lines) }
    return { id: 'jg', status: 'done', progress: 1, result: { plan, sounds: [], framing: null } } as unknown as Job as never
  })
  vi.spyOn(api, 'brand').mockResolvedValue(KIT as never)
}

/** The plan as the server sends it with the library offered: the number from the library, the picture drawn and free. */
const offered = (opts: { canRender: boolean }) => (lines: Array<{ start: number; end: number; text: string }>): Beat[] => {
  const num = lines.find((l) => l.text.startsWith('Last'))!
  const pic = lines.find((l) => l.text.startsWith('Now'))!
  return [
    { id: 'b1', start: num.start, end: num.end, graphic: STAT, why: 'a number: 40%', on: true, from: 'ai', library: { id: 'g_stat', savedAt: SAVED_AT }, replaced: { kind: 'stat', value: '40%', label: 'renewed their plan' } },
    { id: 'b2', start: pic.start, end: pic.end, graphic: BOAT, why: 'a picture: a boat', on: true, from: 'ai', layout: 'panel', library: { id: 'g_boat', savedAt: SAVED_AT }, drawing: { jobId: '', still: 'data:image/webp;base64,BB', description: BOAT.description, asset: boatAsset, rendered: 2.5, ...(opts.canRender ? { saved: 'g_boat' } : {}) } },
  ]
}

const me: User = { id: 'u_me', email: 'sam@example.com', name: 'Sam', avatarColor: '#ffc24d', createdAt: 0 }
const crew: Workspace = { id: 'w1', name: 'Edit crew', role: 'editor', personal: false, memberCount: 3 }

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => undefined)
  vi.spyOn(HTMLMediaElement.prototype, 'load').mockImplementation(() => undefined)
  Element.prototype.scrollTo ??= () => undefined
  useSession.setState({ status: 'ready', user: me, workspaces: [crew], workspaceId: 'w1' })
  useToasts.setState({ toasts: [] })
  useGraphics.setState({ open: false })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => useGraphics.setState({ open: false }))
  cleanup()
  vi.restoreAllMocks()
})

describe('Add graphics with the library', { timeout: 20_000 }, () => {
  it('marks what came from the library, takes one back on "Make a new one", and keeps what is put on', async () => {
    mockPlan(offered({ canRender: false }))
    const keep = vi.spyOn(graphicsApi, 'keep').mockResolvedValue({ added: 1, used: 1, full: 0 })
    const draw = vi.spyOn(api, 'recordingGraphicsPicture')
    const renderJob = vi.spyOn(api, 'recordingGraphicsPictureRender')
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    const list = within(dialog).getByRole('list', { name: 'The moments' })
    const [num, pic] = within(list).getAllByRole('listitem')
    within(num).getByText('From your library: saved 3 Dec, in your brand’s colours')
    within(pic).getByText('From your library: saved 3 Dec, drawn already (free)')
    // the number back to its own graphic, not from the library
    fireEvent.click(within(num).getByRole('button', { name: 'Make a new one' }))
    expect(useGraphics.getState().beats[0]).toMatchObject({ graphic: { kind: 'stat', label: 'renewed their plan' } })
    expect(useGraphics.getState().beats[0].library).toBeUndefined()
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    // the picture is drawn already: no Draw button, no price, nothing to wait for
    const stills = within(dialog).getByRole('list', { name: 'The stills' })
    within(stills).getByText(/From your library, drawn already: it costs nothing/)
    expect(within(stills).queryByRole('button', { name: /Draw it/ })).toBeNull()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' }))
    within(dialog).getByText(/2 graphics added/)
    // not drawn again, and (no drawing kept in the library) not rendered again: used as it is
    expect(draw).not.toHaveBeenCalled()
    expect(renderJob).not.toHaveBeenCalled()
    expect(S().project.assets[boatAsset.id]).toBeTruthy()
    expect(keep).toHaveBeenCalledTimes(1)
    const [ws, body] = keep.mock.calls[0]
    expect(ws).toBe('w1')
    expect(body.projectId).toBe('p1')
    expect(body.projectName).toBe('Launch video')
    expect(body.graphics).toEqual([
      { graphic: { kind: 'stat', value: '40%', label: 'renewed their plan' }, layout: 'panel' },
      { graphic: BOAT, layout: 'panel', library: 'g_boat', picture: { assetId: boatAsset.id, still: 'data:image/webp;base64,BB', rendered: 2.5 } },
    ])
    await within(dialog).findByText(/1 new in your space’s graphics library; 1 already there, counted as used again/)
  })

  it('a saved picture at another length is rendered again from the library’s drawing, not drawn', async () => {
    mockPlan(offered({ canRender: true }))
    vi.spyOn(graphicsApi, 'keep').mockResolvedValue({ added: 0, used: 2, full: 0 })
    const renderJob = vi.spyOn(api, 'recordingGraphicsPictureRender').mockResolvedValue({ id: 'jr', status: 'queued', progress: 0, message: 'Queued' } as never)
    render(<GraphicsHost />)
    await act(() => openGraphics({ itemId: 'va' }))
    const dialog = await screen.findByRole('dialog', { name: 'Graphics over footage' })
    fireEvent.click(within(dialog).getByRole('button', { name: 'See the stills' }))
    await act(async () => fireEvent.click(within(dialog).getByRole('button', { name: 'Put 2 graphics on' })))
    await within(dialog).findByText(/2 graphics added/)
    expect(renderJob).toHaveBeenCalledTimes(1)
    expect(renderJob.mock.calls[0][0]).toMatchObject({ projectId: 'p1', savedId: 'g_boat' })
    expect(renderJob.mock.calls[0][0].stillJobId).toBeUndefined()
    expect(S().project.assets.a_boat2).toBeTruthy()
  })
})

const saved = (o: Partial<SavedGraphic>): SavedGraphic => ({ id: 'g_stat', name: '40% of customers renewed', graphic: STAT, uses: 3, lastUsedAt: Date.now() - 60_000, createdBy: 'u_me', createdByName: 'Sam', createdAt: SAVED_AT, from: { projectName: 'Launch video' }, ...o })

describe('Media → Graphics in the editor', { timeout: 20_000 }, () => {
  it('lists the space’s graphics, most used first, and puts one at the playhead as one undo step, counted as used', async () => {
    vi.spyOn(api, 'brand').mockResolvedValue(KIT as never)
    vi.spyOn(graphicsApi, 'list').mockResolvedValue({ canAdd: true, graphics: [saved({ id: 'g_term', name: 'Data 360', graphic: { kind: 'term', text: 'Data 360' }, uses: 1 }), saved({}), saved({ id: 'g_gone', name: 'A boat', graphic: BOAT, picture: { assetId: 'x', still: 's', rendered: 2 } })] })
    const keep = vi.spyOn(graphicsApi, 'keep').mockResolvedValue({ added: 0, used: 1, full: 0 })
    act(() => S().setPlayhead(12))
    render(<LibraryGraphics />)
    const list = await screen.findByRole('list', { name: 'The space’s graphics' })
    // the picture whose animation is gone isn't offered
    expect(within(list).getAllByRole('listitem').map((li) => li.querySelector('.ps-gfx-name')!.textContent)).toEqual(['40% of customers renewed', 'Data 360'])
    fireEvent.change(screen.getByLabelText('Find a graphic'), { target: { value: 'data' } })
    expect(within(list).getAllByRole('listitem')).toHaveLength(1)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Put on at the playhead: Data 360' })))
    expect(S().history.past.at(-1)?.label).toBe('Graphic from the library')
    const text = S().project.tracks.flatMap((t) => t.items).find((i) => i.type === 'text' && i.text === 'Data 360')!
    expect(text.start).toBeGreaterThanOrEqual(12)
    expect(text.start).toBeLessThan(13)
    expect(keep.mock.calls[0][1].graphics).toEqual([expect.objectContaining({ library: 'g_term', graphic: { kind: 'term', text: 'Data 360' } })])
  })
})

describe('Library → Graphics', { timeout: 20_000 }, () => {
  it('renames and removes what I kept; someone else’s I can’t change', async () => {
    vi.spyOn(graphicsApi, 'list').mockResolvedValue({ canAdd: true, graphics: [saved({}), saved({ id: 'g_alex', name: 'Data 360', graphic: { kind: 'term', text: 'Data 360' }, createdBy: 'u_alex', createdByName: 'Alex', uses: 1 })] })
    const rename = vi.spyOn(graphicsApi, 'rename').mockResolvedValue({ ok: true, name: 'Renewals' })
    const remove = vi.spyOn(graphicsApi, 'remove').mockResolvedValue({ ok: true })
    render(<MemoryRouter><GraphicsTab q="" /></MemoryRouter>)
    const mine = (await screen.findByText('40% of customers renewed')).closest('li')!
    expect(mine.textContent).toContain('from Launch video')
    expect(mine.textContent).toContain('kept by Sam')
    expect(mine.textContent).toContain('used 3 times')
    const theirs = screen.getAllByText('Data 360').find((e) => e.classList.contains('ps-gfx-name'))!.closest('li')!
    expect(within(theirs).queryByRole('button', { name: /Rename:/ })).toBeNull()
    fireEvent.click(within(mine).getByRole('button', { name: 'Rename: 40% of customers renewed' }))
    fireEvent.change(screen.getByLabelText('The graphic’s name'), { target: { value: 'Renewals' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Save' })))
    expect(rename).toHaveBeenCalledWith('w1', 'g_stat', 'Renewals')
    const row = (await screen.findByText('Renewals')).closest('li')!
    fireEvent.click(within(row).getByRole('button', { name: 'Remove: Renewals' }))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Remove' })))
    expect(remove).toHaveBeenCalledWith('w1', 'g_stat')
    await waitFor(() => expect(screen.queryByText('Renewals')).toBeNull())
  })
})
