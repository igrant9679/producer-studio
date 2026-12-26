// "This isn't working" (roadmap step 42): the window shows exactly what it sends, a project goes only when it is ticked,
// what was typed survives a failure, and the operator reads and answers it.
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { createProject, type Problem, type User, type Workspace } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useSession } from '../../lib/session'
import { useToasts } from '../../lib/toast'
import OperatorPage from '../pages/OperatorPage'
import { parts } from '../pages/Problems'
import { ProblemHost, TellUs } from '../problem/ReportProblem'
import { problemOfJob, problemOfRun, reportProblem, useProblem } from '../problem/problemStore'
import { useSystem } from '../system'

type Call = { method: string; path: string; body?: any }
let calls: Call[] = []
let handler: (c: Call) => unknown = () => ({})
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const sent = () => calls.filter((c) => c.path === '/api/problems').map((c) => c.body)

const me = { id: 'u1', email: 'mia@example.com', name: 'Mia', avatarColor: '#fff', createdAt: 0 } as User
const space = (role: Workspace['role']) => ({ id: 'ws1', name: 'Northwind', role }) as Workspace
const signedIn = (role: Workspace['role'] = 'editor') => useSession.setState({ status: 'ready', user: me, workspaces: [space(role)], workspaceId: 'ws1', operator: false } as never)
const system = (mode: 'cloud' | 'desktop', sync?: object) => useSystem.setState({ info: { mode, version: '0.11.0' }, sync, loaded: true } as never)

beforeEach(() => {
  calls = []
  handler = () => ({ id: 'prb_1', answerTo: me.email })
  useProblem.setState({ ask: null, draft: '' })
  useToasts.setState({ toasts: [] })
  signedIn()
  system('cloud')
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const c: Call = { method: init.method ?? 'GET', path: url, body: init.body ? JSON.parse(String(init.body)) : undefined }
      calls.push(c)
      const r = handler(c)
      return r instanceof Response ? r : answer(200, r)
    }),
  )
})
afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

const open = (path: string, ask = {}) => {
  render(<MemoryRouter initialEntries={[path]}><ProblemHost /></MemoryRouter>)
  act(() => reportProblem(ask))
  return screen.getByRole('dialog')
}
const write = (text: string) => fireEvent.change(screen.getByLabelText('What happened?'), { target: { value: text } })
const send = () => fireEvent.click(screen.getByRole('button', { name: 'Send' }))

describe('reporting a problem', () => {
  it('shows everything it sends, and sends nothing else', async () => {
    const d = open('/edit/prj_1', problemOfJob({ id: 'job_1', kind: 'export.render', error: 'It ran out of time.', projectId: 'prj_1' }))
    expect(screen.getByRole('button', { name: 'Send' })).toHaveProperty('disabled', true)
    write('  It stops at 40%.  ')
    const shown = Array.from(d.querySelectorAll('dl > div')).map((x) => [x.querySelector('dt')!.textContent, x.querySelector('dd')!.textContent])
    send()
    await waitFor(() => expect(sent()).toHaveLength(1))
    const b = sent()[0]
    expect(b).toEqual({ text: 'It stops at 40%.', page: '/edit/…', version: expect.stringContaining('0.11.0'), app: 'web', browser: expect.any(String), workspaceId: 'ws1', space: 'Northwind', job: { id: 'job_1', what: expect.any(String), error: 'It ran out of time.' } })
    expect(shown).toEqual([['What failed', b.job.what], ['The reason given', b.job.error], ['Space', 'Northwind'], ['Page', '/edit/…'], ['Producer', `${b.version}, the website`], ['Browser', b.browser], ['From', 'Mia, mia@example.com']])
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(useToasts.getState().toasts.at(-1)?.text).toContain('mia@example.com')
    expect(useProblem.getState().draft).toBe('')
  })

  it('lets them open the project only when it is ticked, and never offers it to a viewer or with no project', async () => {
    const d = open('/edit/prj_1')
    const box = screen.getByRole('checkbox', { name: /Let the Producer team open this project/ })
    expect(box).toHaveProperty('checked', false)
    fireEvent.click(box)
    expect(d.textContent).toContain('And this project, to watch.')
    write('Look')
    send()
    await waitFor(() => expect(sent()[0]?.openProjectId).toBe('prj_1'))
    cleanup()
    signedIn('viewer')
    open('/edit/prj_1')
    expect(screen.queryByRole('checkbox')).toBeNull()
    cleanup()
    signedIn()
    open('/library')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('keeps what was typed when it can’t be sent, and offers a copy', async () => {
    handler = () => answer(503, { error: 'Producer couldn’t reach producerstudio.app.' })
    const writeText = vi.fn(async () => undefined)
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true })
    open('/jobs')
    write('It broke')
    send()
    expect((await screen.findByRole('alert')).textContent).toContain('couldn’t reach')
    fireEvent.click(screen.getByRole('button', { name: 'Copy the report' }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(expect.stringMatching(/^It broke\n\nSpace: Northwind\nPage: \/jobs/)))
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    act(() => reportProblem())
    expect(screen.getByLabelText('What happened?')).toHaveProperty('value', 'It broke')
  })

  it('on a desktop, answers go to the linked account, and a project is offered only when there is one', () => {
    system('desktop', { linked: true, account: 'mia@work.example' })
    expect(open('/edit/prj_1').textContent).toContain('Mia, mia@work.example')
    expect(screen.getByRole('checkbox')).toBeTruthy()
    expect(screen.getByRole('dialog').textContent).toContain('the Windows app')
    cleanup()
    system('desktop')
    open('/edit/prj_1')
    expect(screen.queryByRole('checkbox')).toBeNull()
  })

  it('sends ideas to the queue', () => {
    open('/')
    expect(screen.getByRole('link', { name: 'Post it in the queue' }).getAttribute('href')).toBe('https://www.meyousocial.com/queue/')
  })
})

describe('Tell us', () => {
  it('asks about what failed, and isn’t there for somebody not signed in', () => {
    const ask = problemOfRun({ projectId: 'prj_1', run: { error: 'No speech found' } }, 'ai.produce.script')
    render(<TellUs ask={ask} what="the script" />)
    fireEvent.click(screen.getByRole('button', { name: 'Tell us about the script' }))
    expect(useProblem.getState().ask).toEqual({ projectId: 'prj_1', job: { what: expect.any(String), error: 'No speech found' } })
    cleanup()
    useSession.setState({ user: undefined } as never)
    render(<MemoryRouter><TellUs ask={ask} /><ProblemHost /></MemoryRouter>)
    expect(screen.queryByRole('button')).toBeNull()
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

const problem = (over: Partial<Problem> = {}): Problem => ({ id: 'prb_1', at: Date.now() - 60_000, from: { id: 'u2', name: 'Sam', email: 'sam+x@example.com', confirmed: true }, text: 'It stops & never ends', page: '/jobs', version: '0.11.0', app: 'web', browser: 'Chrome 141 on Windows', space: 'Acme', job: { id: 'job_1', what: 'Rendering export', error: 'Ran out of time' }, openUntil: Date.now() + 1e9, emailed: true, ...over })

describe('Operator → Problems', () => {
  const openTab = async () => {
    useSession.setState({ status: 'ready', user: me, workspaces: [], operator: true } as never)
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Problems' }))
    return screen.findByRole('list', { name: /Problems/ })
  }

  it('shows their words and what came with them, and answers by email', async () => {
    handler = (c) => (c.path === '/api/operator/problems' ? [problem(), problem({ id: 'prb_2', text: 'Older', openUntil: undefined, answeredAt: Date.now() })] : [])
    const [a, b] = Array.from((await openTab()).children) as HTMLElement[]
    for (const x of ['Sam', 'It stops & never ends', 'What failed: Rendering export', 'The reason given: Ran out of time', 'Space: Acme', 'job_1']) expect(a.textContent).toContain(x)
    expect(within(a).getByRole('link', { name: 'Answer by email' }).getAttribute('href')).toBe('mailto:sam%2Bx@example.com?subject=Producer%20Studio%3A%20It%20stops%20%26%20never%20ends')
    expect(within(a).getByRole('button', { name: 'Open the project' })).toBeTruthy()
    expect(within(b).queryByRole('button', { name: 'Open the project' })).toBeNull()
  })

  it('marks one answered, which takes the project away', async () => {
    handler = (c) => (c.method === 'POST' ? problem({ answeredAt: Date.now(), openUntil: undefined }) : c.path === '/api/operator/problems' ? [problem()] : [])
    await openTab()
    fireEvent.click(screen.getByRole('button', { name: 'Mark as answered' }))
    await screen.findByRole('button', { name: 'Not answered' })
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/operator/problems/prb_1/answered', body: { answered: true } })
    expect(screen.queryByRole('button', { name: 'Open the project' })).toBeNull()
  })

  it('says what is in a shared project', () => {
    expect(parts({ name: 'x', project: { ...createProject({ width: 1920, height: 1080, fps: 30 }), tracks: [{ name: 'Video', items: [1, 2] }, { name: 'Text', items: [] }, { name: 'Captions', items: [1] }] } as never })).toBe('1920×1080 at 30 fps. Video: 2 items; Captions: 1 item.')
  })
})
