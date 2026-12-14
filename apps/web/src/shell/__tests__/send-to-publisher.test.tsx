// Send to Publisher (roadmap step 12b): Ready to post offers it once the words exist and the space is connected; it
// says why it can't go otherwise; sending runs the job and then the button opens the post in Publisher instead.
// Make shorts' Send all sends each short with its words. Settings → Publisher connects with the address and token, checks them as they are typed, and says what the check found.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { type ExportPublished, type Job, type PostWords, type PublisherSendView, checkPostWords } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { ReadyToPost } from '../ReadyToPost'
import { PublisherSettings } from '../publisher/PublisherSettings'
import { sendBlocked } from '../publisher/SendToPublisher'
import { SendAllToPublisher, sendAllSummary, sendable } from '../publisher/SendAll'
import type { ExportAllItem } from '../exportAll'
import { useSystem } from '../system'

const lines = Array.from({ length: 30 }, (_, i) => ({ start: i * 20 + 0.4, end: i * 20 + 19, text: `Line ${i}.` }))
const WORDS: PostWords = checkPostWords(lines, { titles: [{ text: 'A title', line: 2 }], description: 'About it.', chapters: [], hashtags: ['launch'], captions: { tiktok: 'T', instagram: 'I', linkedin: 'L' } }, 600, 1000)
const PUBLISHED: ExportPublished = { postId: 'post_1', url: 'https://myspublisher.app/social/approvals?open=post_1', at: 1, by: 'u1' }

function server(send: PublisherSendView | null) {
  vi.spyOn(api, 'postWords').mockImplementation(async () => ({ post: WORDS, send }))
  const sendToPublisher = vi.spyOn(api, 'sendToPublisher').mockImplementation(async () => ({ id: 'job_send', status: 'queued', progress: 0 }) as never)
  vi.spyOn(api, 'job').mockImplementation(async () => ({ id: 'job_send', status: 'done', progress: 1, result: { exportId: 'ex_1', published: PUBLISHED } }) as unknown as Job as never)
  return { sendToPublisher }
}
const open = () => render(<ReadyToPost target={{ exportId: 'ex_1', name: 'Launch talk' }} onClose={() => undefined} />)

beforeEach(() => useSession.setState({ workspaceId: 'ws_1', workspaces: [{ id: 'ws_1', name: 'Team', role: 'owner' }] } as never))
afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
})

describe('Send to Publisher in Ready to post', () => {
  it('sends through the job, then opens the post in Publisher instead', async () => {
    const s = server({ connected: true, problem: null, published: null })
    open()
    fireEvent.click(await screen.findByRole('button', { name: /Send to Publisher/ }))
    const link = await screen.findByRole('link', { name: /Open in Publisher/ })
    expect(link.getAttribute('href')).toBe(PUBLISHED.url)
    expect(s.sendToPublisher).toHaveBeenCalledWith('ex_1')
    expect(screen.queryByRole('button', { name: /Send to Publisher/ })).toBeNull()
  })

  it('an export already sent opens its post; the desktop edition shows nothing', async () => {
    server({ connected: true, problem: null, published: PUBLISHED, results: { state: 'posted', at: 1, accounts: [{ network: 'tiktok', account: 'a', status: 'posted', latest: { at: 1, views: 1240 } }] } })
    open()
    expect(await screen.findByRole('link', { name: /Open in Publisher/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: '1,240 views' }).getAttribute('href')).toBe('/results')
    cleanup()
    server(null)
    open()
    await screen.findByLabelText('Title 1')
    expect(screen.queryByRole('button', { name: /Send to Publisher/ })).toBeNull()
  })

  it('says why it can’t go: not connected, the export, a viewer, unsaved words', async () => {
    server({ connected: false, problem: null, published: null })
    open()
    const b = await screen.findByRole('button', { name: /Send to Publisher/ })
    expect((b as HTMLButtonElement).disabled).toBe(true)
    expect(b.getAttribute('data-tip')).toContain('Settings → Publisher')
    const base = { connected: true, problem: null, published: null }
    expect(sendBlocked({ ...base, problem: 'Export as MP4' }, { dirty: false, canEdit: true })).toBe('Export as MP4')
    expect(sendBlocked(base, { dirty: false, canEdit: false })).toContain('Viewers')
    expect(sendBlocked(base, { dirty: true, canEdit: true })).toContain('Save your changes first')
    expect(sendBlocked(base, { dirty: false, canEdit: true })).toBeNull()
  })
})

describe('Settings → Publisher', () => {
  it('an owner connects with the address and token, checked as typed, and sees what the check found', async () => {
    vi.spyOn(api, 'publisherLink').mockImplementation(async () => ({ link: null }))
    const save = vi.spyOn(api, 'savePublisherLink').mockImplementation(async () => ({ link: { url: 'https://myspublisher.app', tokenHint: 'mys_abcdef…', checkedAt: Date.now(), workspace: 'LSI Media', accounts: 3 } }))
    render(<PublisherSettings />)
    const url = await screen.findByLabelText('Publisher’s address')
    fireEvent.change(url, { target: { value: 'http://myspublisher.app' } })
    expect(screen.getByText(/has to start with https/)).toBeTruthy()
    fireEvent.change(url, { target: { value: 'myspublisher.app' } })
    fireEvent.change(screen.getByLabelText('Write token'), { target: { value: 'sk-wrong-1234567890abcdef' } })
    expect(screen.getByText(/start with mys_/)).toBeTruthy()
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Write token'), { target: { value: 'mys_abcdefghijklmnopqrstuv' } })
    fireEvent.change(url, { target: { value: 'http://myspublisher.app' } })
    expect((screen.getByRole('button', { name: 'Connect' }) as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(url, { target: { value: 'myspublisher.app' } })
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
    await waitFor(() => expect(save).toHaveBeenCalledWith('ws_1', { url: 'myspublisher.app', token: 'mys_abcdefghijklmnopqrstuv' }))
    expect(await screen.findByText(/Working: posts go to “LSI Media”, 3 connected accounts/)).toBeTruthy()
    expect(screen.getByText('Token mys_abcdef…')).toBeTruthy()
  })

  it('a failed check is said; an editor only reads', async () => {
    vi.spyOn(api, 'publisherLink').mockImplementation(async () => ({ link: { url: 'https://myspublisher.app', tokenHint: 'mys_abcdef…', checkedAt: 1, checkError: 'Publisher refused the token.' } }))
    useSession.setState({ workspaces: [{ id: 'ws_1', name: 'Team', role: 'editor' }] } as never)
    render(<PublisherSettings />)
    expect(await screen.findByText('Publisher refused the token.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: /Check/ })).toBeNull()
    expect(screen.queryByRole('button', { name: /Disconnect/ })).toBeNull()
  })
})

describe('Send all to Publisher (Make shorts)', () => {
  const item = (name: string, o: Partial<ExportAllItem> = {}): ExportAllItem => ({ projectId: `p_${name}`, name, state: 'done', posted: true, result: { exportId: `ex_${name}` } as never, ...o })
  const items = [item('One'), item('Two'), item('No words', { posted: false }), item('Failed', { state: 'failed' })]

  it('sends each short with its words, one at a time, and says what couldn’t go', async () => {
    useSystem.setState({ info: { mode: 'cloud' } } as never)
    vi.spyOn(api, 'publisherLink').mockImplementation(async () => ({ link: { url: 'https://myspublisher.app', tokenHint: 'mys_abcdef…' } }))
    const sendTo = vi.spyOn(api, 'sendToPublisher').mockImplementation(async (id) => {
      if (id === 'ex_Two') throw new Error('Publisher said: That video is over 60 MB.')
      return { id: `job_${id}`, status: 'queued', progress: 0 } as never
    })
    vi.spyOn(api, 'job').mockImplementation(async () => ({ id: 'j', status: 'done', progress: 1, result: { exportId: 'ex_One', published: PUBLISHED } }) as unknown as Job as never)
    render(<SendAllToPublisher workspaceId="ws_1" items={items} />)
    fireEvent.click(await screen.findByRole('button', { name: /Send all 2 to Publisher/ }))
    expect(await screen.findByText('1 of 2 sent to Publisher. It waits there for approval. Two: Publisher said: That video is over 60 MB.')).toBeTruthy()
    expect(sendTo.mock.calls.map((c) => c[0])).toEqual(['ex_One', 'ex_Two'])
    expect(screen.getByRole('link', { name: /Open Publisher’s Approvals/ }).getAttribute('href')).toBe('https://myspublisher.app/social/approvals')
  })

  it('shows nothing when the space isn’t connected, on the desktop, or with no short that has its words', async () => {
    useSystem.setState({ info: { mode: 'cloud' } } as never)
    const linkSpy = vi.spyOn(api, 'publisherLink').mockImplementation(async () => ({ link: null }))
    const a = render(<SendAllToPublisher workspaceId="ws_1" items={items} />)
    await waitFor(() => expect(linkSpy).toHaveBeenCalled())
    expect(a.container.textContent).toBe('')
    expect(sendable(items).map((x) => x.name)).toEqual(['One', 'Two'])
    expect(sendAllSummary(2, [], 2)).toBe('All 2 sent to Publisher. They wait there for approval.')
    expect(sendAllSummary(1, [], 1)).toBe('Sent to Publisher. It waits there for approval.')
    cleanup()
    useSystem.setState({ info: { mode: 'desktop' } } as never)
    linkSpy.mockClear()
    const b = render(<SendAllToPublisher workspaceId="ws_1" items={items} />)
    expect(b.container.textContent).toBe('')
    expect(linkSpy).not.toHaveBeenCalled()
  })
})
