// Review and approve in the shell (roadmap step 18): the share page asks for an answer, links say where they stand,
// project cards carry it, and the people whose link it is are told wherever they are.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ProjectSummary, ReviewComment, ReviewEvent, ShareLinkDetails, SharedReview, User } from '@producer/core'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import { ReviewPill } from '../components/ProjectCard'
import { ShareLinkList, ShareLinksDialog } from '../components/ShareLinks'
import { useReviewNotices } from '../reviewNotices'
import { SharePage } from '../SharePage'
import { liveBus } from '../stores'

type Call = { method: string; path: string; body?: any; headers: Record<string, string>; credentials?: RequestCredentials }
let calls: Call[] = []
let handler: (c: Call) => { status?: number; body: unknown } = () => ({ body: {} })
beforeEach(() => {
  calls = []
  sessionStorage.clear()
  localStorage.clear()
  useToasts.setState({ toasts: [] })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init: RequestInit = {}) => {
    const c: Call = { method: (init.method ?? 'GET').toUpperCase(), path: new URL(url, 'http://localhost').pathname, body: init.body ? JSON.parse(String(init.body)) : undefined, headers: (init.headers ?? {}) as Record<string, string>, credentials: init.credentials }
    calls.push(c)
    const r = handler(c)
    return new Response(JSON.stringify(r.body), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } })
  }))
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const page = (review?: SharedReview) => ({ project: { name: 'Launch', width: 1920, height: 1080, duration: 30, updatedAt: Date.now() }, videoUrl: '/api/share/tok/video', allowDownload: false, allowComments: true, video: 'm1', ...(review ? { review } : {}) })
const said = (name: string, verdict: 'approved' | 'changes') => ({ name, verdict, at: Date.now() - 120_000 })
const guest = (id: string, body: string, at?: number): ReviewComment => ({ id, projectId: '', author: { name: 'Bo', guest: true, color: '#ffc24d' }, body, at, createdAt: 1, updatedAt: 1, canEdit: false, canDelete: false })
async function openShare(first: SharedReview, answer: (c: Call) => { status?: number; body: unknown }, comments: ReviewComment[] = []) {
  handler = (c) => (c.path.endsWith('/decision') ? answer(c) : c.path.endsWith('/comments') ? (c.method === 'POST' ? { body: guest('n1', c.body.body, c.body.at) } : { body: comments }) : { body: page(first) })
  render(<MemoryRouter initialEntries={['/r/tok']}><Routes><Route path="/r/:token" element={<SharePage />} /></Routes></MemoryRouter>)
  await screen.findByRole('heading', { name: 'Is this video ready?' })
}

describe('the share page asks (step 18)', () => {
  it('one name for notes and the answer; approving thanks them, and they can change it', async () => {
    await openShare({ state: 'waiting', people: [] }, (c) => ({ body: { state: c.body.verdict === 'approved' ? 'approved' : 'changes', people: [said('Carla', c.body.verdict)] } }))
    expect(screen.getAllByLabelText('Your name')).toHaveLength(1)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Approve' })))
    expect(screen.getByRole('alert').textContent).toMatch(/Add your name first/)
    expect(calls.some((c) => c.path.endsWith('/decision'))).toBe(false)
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: ' Carla ' } })
    fireEvent.change(screen.getByLabelText(/Comment at|Add a comment|the whole video\?/, { selector: 'textarea[rows="2"][maxlength]' }), { target: { value: 'Ship it' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Approve' })))
    const sent = calls.find((c) => c.path === '/api/share/tok/decision')!
    expect(sent.body).toEqual({ verdict: 'approved', name: 'Carla', note: 'Ship it', video: 'm1' })
    expect(sent.credentials).toBe('omit')
    expect(screen.getByRole('heading', { name: 'You approved this video' })).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Change my answer' }))
    expect(screen.getByRole('button', { name: 'Ask for changes' })).toBeTruthy()
  })

  it('asking for changes: the server’s reason when nothing says what; notes left are counted; what is written joins them', async () => {
    let n = 0
    await openShare({ state: 'waiting', people: [] }, () => (n++ ? { body: { state: 'changes', people: [said('Bo', 'changes')] } } : { status: 400, body: { error: 'Say what should change, or leave a note on the moment.', code: 'invalid' } }))
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Bo' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ask for changes' })))
    expect(screen.getByRole('alert').textContent).toMatch(/Say what should change/)
    const notes = screen.getByRole('region', { name: /Notes/ })
    fireEvent.change(within(notes).getAllByRole('textbox')[0], { target: { value: 'Logo bigger' } })
    await act(async () => fireEvent.click(within(notes).getByRole('button', { name: 'Add note' })))
    expect(calls.find((c) => c.method === 'POST' && c.path.endsWith('/comments'))!.body).toMatchObject({ body: 'Logo bigger', name: 'Bo', video: 'm1' })
    expect(screen.getByText('You left 1 note.')).toBeTruthy()
    const reads = calls.filter((c) => c.method === 'GET' && c.path.endsWith('/comments')).length
    fireEvent.change(screen.getByLabelText(/the whole video\?/), { target: { value: 'Too long' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Ask for changes' })))
    expect(screen.getByRole('heading', { name: 'You asked for changes' })).toBeTruthy()
    expect(calls.filter((c) => c.method === 'GET' && c.path.endsWith('/comments')).length).toBe(reads + 1)
  })

  it('a new version came while this page was open: says so and offers it; each version has its own address', async () => {
    const gone = { status: 409, body: { error: 'There is a new version of this video now. Load it, then send this again.', code: 'conflict', details: { newVersion: true } } }
    await openShare({ state: 'waiting', people: [] }, () => gone)
    expect(document.querySelector('video')!.getAttribute('src')).toBe('/api/share/tok/video?v=m1')
    fireEvent.change(screen.getByLabelText('Your name'), { target: { value: 'Bo' } })
    await act(async () => fireEvent.click(screen.getByRole('button', { name: 'Approve' })))
    expect(screen.getByRole('alert').textContent).toMatch(/There is a new version of this video now/)
    expect(screen.getByRole('button', { name: 'Load the new version' })).toBeTruthy()
    expect(screen.queryByRole('heading', { name: 'You approved this video' })).toBeNull()
  })

  it('shows what others answered, knows someone who comes back, and doesn’t ask on a link that doesn’t', async () => {
    await openShare({ state: 'changes', people: [said('Carla', 'approved'), said('Bo', 'changes')] }, () => ({ body: {} }))
    const list = screen.getByRole('list', { name: 'Answers so far' })
    expect(within(list).getAllByRole('listitem').map((li) => li.textContent)).toEqual([expect.stringMatching(/^Bo asked for changes 2/), expect.stringMatching(/^Carla approved this 2/)])
    cleanup()
    localStorage.setItem('ps.share.name', 'carla')
    handler = (c) => (c.path.endsWith('/comments') ? { body: [] } : { body: page({ state: 'approved', people: [said('Carla', 'approved')] }) })
    const at = () => render(<MemoryRouter initialEntries={['/r/tok']}><Routes><Route path="/r/:token" element={<SharePage />} /></Routes></MemoryRouter>)
    at()
    expect(await screen.findByRole('heading', { name: 'You approved this video' })).toBeTruthy()
    cleanup()
    handler = (c) => (c.path.endsWith('/comments') ? { body: [] } : { body: page() })
    at()
    await screen.findByRole('region', { name: /Comments/ })
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
    expect(screen.getByLabelText('Your name')).toBeTruthy()
  })
})

const link = (over: Partial<ShareLinkDetails> = {}): ShareLinkDetails => ({ token: 't1', url: 'http://localhost/r/t1', projectId: 'p1', projectName: 'Launch', exportName: 'Cut 1', createdBy: { id: 'u1', name: 'Ada' }, views: 0, expiresAt: null, expired: false, hasPassword: false, allowDownload: true, allowComments: false, askApproval: false, createdAt: 1, ...over }) as ShareLinkDetails

describe('share links that ask (step 18)', () => {
  it('a new link can ask; its settings turn asking on, which brings comments', async () => {
    handler = (c) => (c.method === 'GET' ? { body: [] } : { body: link({ askApproval: true, review: { state: 'waiting', by: [] } }) })
    render(<ShareLinksDialog projectId="p1" gate={{ canEdit: true }} onClose={() => undefined} onExportFirst={() => undefined} />)
    await screen.findByText('No share links yet.')
    fireEvent.click(screen.getByLabelText(/Ask for approval with this link/))
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /Create a link/ })))
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ new: false, askApproval: true })
    expect(screen.getByRole('listitem', { name: 'Cut 1 link' }).textContent).toMatch(/Waiting for an answer.*Comments on/)
    cleanup()
    render(<ShareLinkList links={[link()]} gate={{ canEdit: true }} onChange={() => undefined} />)
    fireEvent.click(screen.getByRole('button', { name: /^Settings for/ }))
    const form = screen.getByRole('form', { name: 'Link settings' })
    fireEvent.click(within(form).getByLabelText(/Ask for approval/))
    const notes = within(form).getByLabelText(/Allow comments/) as HTMLInputElement
    expect([notes.checked, notes.disabled]).toEqual([true, true])
    await act(async () => fireEvent.click(within(form).getByRole('button', { name: 'Save' })))
    expect(calls.find((c) => c.method === 'PATCH')!.body).toEqual({ askApproval: true })
  })

  it('says who answered, and points at a newer export on request', async () => {
    const newer = link({ askApproval: true, review: { state: 'changes', by: ['Bo'] }, newer: { exportId: 'ex2', name: 'Cut 2', at: Date.now() - 60_000 } })
    const onChange = vi.fn()
    handler = () => ({ body: link({ exportName: 'Cut 2' }) })
    render(<ShareLinkList links={[newer]} gate={{ canEdit: true }} onChange={onChange} />)
    expect(screen.getByRole('listitem').textContent).toMatch(/Changes asked for by Bo/)
    await act(async () => fireEvent.click(screen.getByRole('button', { name: /^Show the newest export/ })))
    expect(calls[0]).toMatchObject({ method: 'PATCH', path: '/api/share/t1', body: { exportId: 'ex2' } })
    expect(onChange).toHaveBeenCalled()
    cleanup()
    render(<ShareLinkList links={[newer]} gate={{ canEdit: false, tip: 'Only editors' }} onChange={onChange} />)
    expect(screen.queryByRole('button', { name: /^Show the newest export/ })).toBeNull()
  })
})

describe('cards and notices (step 18)', () => {
  it('a card says where its review stands', () => {
    const pill = (review: ProjectSummary['review']) => {
      cleanup()
      const { container } = render(<ReviewPill review={review} />)
      return container.textContent
    }
    expect(pill(undefined)).toBe('')
    expect(pill({ state: 'waiting', by: [], stale: false })).toBe('In review')
    expect(pill({ state: 'approved', by: ['Carla'], stale: true })).toBe('Earlier version approved')
    expect(screen.getByText('Earlier version approved').title).toBe('Earlier version approved: Carla')
  })

  it('tells the people whose link it is, once, with a way to the notes; not everyone in the space', () => {
    useSession.setState({ status: 'ready', user: { id: 'u_me', name: 'Mia' } as User } as never)
    let where = ''
    const At = () => {
      useReviewNotices()
      const l = useLocation()
      where = l.pathname + l.search
      return null
    }
    render(<MemoryRouter><At /></MemoryRouter>)
    const ev = (id: string, to: string[]): ReviewEvent => ({ projectId: 'p1', projectName: 'Launch', review: null, to, decision: { id, exportId: 'e', verdict: 'changes', name: 'Bo', at: 1 } })
    act(() => liveBus.emitReview(ev('d1', ['u_other'])))
    expect(useToasts.getState().toasts).toHaveLength(0)
    act(() => liveBus.emitReview(ev('d2', ['u_me'])))
    act(() => liveBus.emitReview(ev('d2', ['u_me'])))
    act(() => liveBus.emitReview({ projectId: 'p1', projectName: 'Launch', review: null }))
    const list = useToasts.getState().toasts as unknown as Array<{ message?: string; text?: string; action?: { label: string; run: () => void } }>
    expect(list).toHaveLength(1)
    expect(list[0].message ?? list[0].text).toBe('Bo asked for changes on “Launch”')
    act(() => list[0].action!.run())
    expect(where).toBe('/edit/p1?tab=comments')
  })
})
