// Review and approve in the editor (roadmap step 18): what was answered on the share link at the top of the notes and
// in the top bar, notes that follow the cuts, the open ones put to the assistant, and the new version shown again.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { addAsset, addItem, anchorAt, createProject, createVideoItem, deleteItems, splitItem, timePieces, type Asset, type Project, type ProjectReview, type ReviewComment, type ReviewEvent, type User, type Workspace } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { loadComments, resetComments, useComments } from '../collab/comments'
import { CommentsPanel } from '../collab/CommentsPanel'
import { loadReview, onReviewEvent, resetReview, useReview } from '../collab/review'
import { ReviewChip } from '../collab/ReviewBanner'
import { useSystem } from '../../shell/system'
import { useAssistantAsk } from '../panels/assistantAsk'
import { useEditor } from '../store'
import { startViewerMode } from '../viewer'

const S = () => useEditor.getState()
const me = { id: 'u_me', email: 'me@example.com', name: 'Mia', avatarColor: '#35e0ff', createdAt: 0 } as User
const space = (role: Workspace['role']): Workspace => ({ id: 'w1', name: 'Team', role, personal: false, memberCount: 3 })
const clip: Asset = { id: 'as_a', kind: 'video', name: 'talk.mp4', src: '/api/media/as_a/source', duration: 60, width: 1920, height: 1080 }
const base = (): Project => addItem(addAsset(createProject({ id: 'p1', name: 'Launch' }), clip), createVideoItem(clip, 0, { id: 'v1', duration: 60 }))
const note = (id: string, at: number | undefined, over: Partial<ReviewComment> = {}): ReviewComment => ({ id, projectId: 'p1', author: { name: 'Bo', guest: true, color: '#ffc24d' }, body: `note ${id}`, at, ...(at === undefined ? {} : { anchor: anchorAt(timePieces(base()), at) }), createdAt: 1, updatedAt: 1, canEdit: false, canDelete: true, ...over })
const answer = (verdict: 'approved' | 'changes', name = 'Bo', more = {}) => ({ id: `rv_${name}_${verdict}`, exportId: 'ex1', verdict, name, at: Date.now() - 60_000, ...more })
const review = (over: Partial<ProjectReview> = {}): ProjectReview => ({ state: 'changes', exportId: 'ex1', exportName: 'Cut 1', people: [answer('changes')], links: [{ token: 't1', url: 'http://localhost/r/t1' }], edited: false, ...over })

let calls: Array<{ method: string; path: string }> = []
let served: ProjectReview | null = null
let after: ProjectReview | null = null
let list: ReviewComment[] = []
let stop = () => undefined as void

beforeEach(() => {
  calls = []
  list = [note('a', 30), note('b', 12), note('c', undefined)]
  useToasts.setState({ toasts: [] })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, 'http://localhost').pathname
    const method = (init.method ?? 'GET').toUpperCase()
    calls.push({ method, path })
    const body = path.endsWith('/review/again') ? { review: after } : path.endsWith('/review') ? { review: served } : path.endsWith('/comments') ? list : path.startsWith('/api/comments/') ? { ...list.find((c) => path.endsWith(c.id))!, resolved: { at: 9, by: 'Mia' } } : {}
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }))
})
afterEach(() => {
  cleanup()
  stop()
  resetComments()
  resetReview()
  S().set({ readOnly: false, readOnlyTip: undefined, exportOpen: false })
  vi.unstubAllGlobals()
})
async function open(role: Workspace['role'] = 'editor') {
  useSession.setState({ status: 'ready', user: me, workspaces: [space(role)], workspaceId: 'w1' } as never)
  S().load({ project: base(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
  stop = startViewerMode()
  await act(async () => void (await Promise.all([loadComments('p1'), loadReview('p1')])))
}
function cutOut(p0: Project, a: number, b: number): Project {
  const main = (p: Project) => p.tracks.find((t) => t.main)!.items
  const at = (p: Project, t: number) => main(p).find((i) => t > i.start && t < i.start + i.duration)!.id
  let p = splitItem(p0, at(p0, a), a).project
  p = splitItem(p, at(p, b), b).project
  return deleteItems(p, [main(p).find((i) => Math.abs(i.start - a) < 1e-6)!.id], { ripple: true })
}
const toasts = () => useToasts.getState().toasts.map((t) => (t as { message?: string; text?: string }).message ?? (t as { text?: string }).text)

describe('the review in the Comments panel (step 18)', () => {
  it('says what was asked, counts the notes, and follows them through a cut', async () => {
    served = review()
    await open()
    render(<CommentsPanel />)
    const box = screen.getByRole('region', { name: 'Review' })
    expect(box.textContent).toMatch(/Bo asked for changes on “Cut 1”/)
    expect(box.textContent).toMatch(/Make the changes below and tick them off/)
    expect(screen.getByRole('progressbar', { name: 'Notes done' }).getAttribute('aria-valuenow')).toBe('0')
    expect(screen.getByText('0 of 3 done')).toBeTruthy()
    act(() => S().set({ project: cutOut(base(), 10, 15) }))
    const rows = within(screen.getByRole('list', { name: 'Comment threads' })).getAllByRole('listitem', { name: /Bo/ })
    expect(rows.map((r) => r.getAttribute('aria-label'))).toEqual(expect.arrayContaining(['At 0:25: Bo', 'At 0:10: Bo']))
    expect(rows.find((r) => r.getAttribute('aria-label') === 'At 0:10: Bo')!.textContent).toMatch(/No longer in the video/)
    expect(rows.find((r) => r.getAttribute('aria-label') === 'At 0:25: Bo')!.textContent).not.toMatch(/No longer/)
    await act(async () => fireEvent.click(within(rows.find((r) => r.getAttribute('aria-label') === 'At 0:10: Bo')!).getByRole('button', { name: 'Mark done' })))
    expect(screen.getByText('1 of 3 done')).toBeTruthy()
  })

  it('puts the open notes in the assistant’s box, last first, without sending anything', async () => {
    served = review()
    await open()
    useAssistantAsk.setState({ text: undefined })
    render(<CommentsPanel />)
    const before = calls.length
    fireEvent.click(screen.getByRole('button', { name: /Ask the assistant/ }))
    expect(useAssistantAsk.getState().text!.split('\n').slice(1)).toEqual(['- At 0:30: “note a”', '- At 0:12: “note b”', '- The whole video: “note c”'])
    expect(S().activeLeftTab).toBe('ai')
    expect(calls).toHaveLength(before)
  })

  it('every note done: export again; with a newer export, the same link shows it and asks again', async () => {
    list = [note('a', 30, { resolved: { at: 2, by: 'Mia' } })]
    served = review()
    await open()
    const { unmount } = render(<CommentsPanel />)
    expect(screen.getByRole('region', { name: 'Review' }).textContent).toMatch(/Every note is done/)
    fireEvent.click(screen.getByRole('button', { name: 'Export again' }))
    expect(S().exportOpen).toBe(true)
    unmount()
    served = review({ newer: { exportId: 'ex2', name: 'Cut 2', at: Date.now() - 60_000 } })
    after = review({ state: 'waiting', exportId: 'ex2', exportName: 'Cut 2', people: [] })
    await act(() => loadReview('p1'))
    render(<CommentsPanel />)
    expect(screen.queryByRole('button', { name: 'Export again' })).toBeNull()
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Show the new version/ })))
    expect(calls.at(-1)).toEqual({ method: 'POST', path: '/api/projects/p1/review/again' })
    expect(screen.getByRole('region', { name: 'Review' }).textContent).toMatch(/Waiting for an answer on “Cut 2”/)
  })

  it('a viewer reads it and can copy the link, but not show a new version or ask the assistant', async () => {
    served = review({ newer: { exportId: 'ex2', name: 'Cut 2', at: Date.now() - 60_000 } })
    await open('viewer')
    render(<CommentsPanel />)
    expect(screen.getByRole('region', { name: 'Review' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Show the new version/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Ask the assistant/ })).toBeNull()
    expect(screen.getByRole('button', { name: /Copy the link/ })).toBeTruthy()
  })

  it('on the desktop app, showing the new version is left to the website, and says so', async () => {
    served = review({ newer: { exportId: 'ex2', name: 'Cut 2', at: Date.now() - 60_000 } })
    useSystem.setState({ info: { mode: 'desktop' } } as never)
    try {
      await open()
      render(<CommentsPanel />)
      expect(screen.queryByRole('button', { name: /Show the new version/ })).toBeNull()
      expect(screen.getByRole('region', { name: 'Review' }).textContent).toMatch(/Show it to them from the website/)
    } finally {
      useSystem.setState({ info: undefined })
    }
  })

  it('nobody was asked: no banner, no chip', async () => {
    served = null
    await open()
    render(<><ReviewChip /><CommentsPanel /></>)
    expect(screen.queryByRole('region', { name: 'Review' })).toBeNull()
    expect(screen.queryByText(/review|Approved/)).toBeNull()
  })
})

describe('the top bar’s chip and live answers (step 18)', () => {
  it('turns when someone answers, says so once, and an approval goes stale with the next save', async () => {
    served = review({ state: 'waiting', people: [] })
    await open()
    render(<ReviewChip />)
    expect(screen.getByRole('button').textContent).toMatch(/In review/)
    const ev: ReviewEvent = { projectId: 'p1', projectName: 'Launch', to: ['someone_else'], decision: answer('approved', 'Carla', { note: 'Ship it' }), review: review({ state: 'approved', people: [answer('approved', 'Carla', { note: 'Ship it' })] }) }
    act(() => onReviewEvent(ev))
    act(() => onReviewEvent(ev))
    // whoever has the project open hears of it, once
    expect(toasts()).toEqual(['Carla approved “Launch”'])
    expect(screen.getByRole('button').textContent).toMatch(/^ ?Approved$/)
    fireEvent.click(screen.getByRole('button'))
    expect(S().activeLeftTab).toBe('comments')
    render(<CommentsPanel />)
    expect(screen.getByText(/Carla: “Ship it”/)).toBeTruthy()
    act(() => S().set({ version: 2 }))
    expect(screen.getByRole('button', { name: /Earlier version approved/ })).toBeTruthy()
    expect(screen.getByRole('region', { name: 'Review' }).textContent).toMatch(/hasn’t been approved/)
    // another project's answer leaves this one alone, and isn't this person's to hear
    act(() => onReviewEvent({ ...ev, projectId: 'p2', decision: answer('changes', 'Di'), review: null }))
    expect(useReview.getState().review?.state).toBe('approved')
    expect(toasts()).toHaveLength(1)
  })
})
