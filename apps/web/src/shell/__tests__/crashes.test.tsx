// Crash reports (roadmap step 20b): a page that breaks tells our server once, saying nothing private, and the operator
// sees it in Operator → Crashes.
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import type { CrashGroup, User } from '@producer/core'
import { MemoryRouter } from 'react-router-dom'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportCrash, resetCrashReports, watchForCrashes } from '../../lib/crash'
import { useSession } from '../../lib/session'
import { EditorErrorBoundary } from '../../editor/EditorPage'
import { AppErrorBoundary } from '../boot'
import { PageBoundary } from '../ShellRoutes'
import OperatorPage from '../pages/OperatorPage'

type Call = { method: string; path: string; body?: any; init: RequestInit }
let calls: Call[] = []
let handler: (c: Call) => unknown = () => ({})
const reports = () => calls.filter((c) => c.path === '/api/crashes')
const ours = (m: string, line = 1) => Object.assign(new TypeError(m), { stack: `TypeError: ${m}\n    at a (http://localhost/assets/index-a.js:${line}:2)` })

beforeEach(() => {
  calls = []
  resetCrashReports(true)
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit = {}) => {
      const c: Call = { method: init.method ?? 'GET', path: url, body: init.body ? JSON.parse(String(init.body)) : undefined, init }
      calls.push(c)
      return c.path === '/api/crashes' ? new Response(null, { status: 204 }) : new Response(JSON.stringify(handler(c)), { headers: { 'content-type': 'application/json' } })
    }),
  )
})
afterEach(() => {
  cleanup()
  resetCrashReports(false)
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.head.innerHTML = ''
  window.history.replaceState(null, '', '/')
})

describe('telling our server a page broke', () => {
  it('a crash anywhere is reported once, by the page’s kind and version, and still shows the way out', () => {
    document.head.innerHTML = '<script type="module" src="/assets/index-a.js"></script>'
    window.history.replaceState(null, '', '/edit/prj_secret')
    const e = ours('e.map is not a function')
    const Broken = () => {
      throw e
    }
    render(<MemoryRouter><AppErrorBoundary><Broken /></AppErrorBoundary></MemoryRouter>)
    expect(screen.getByRole('alert').textContent).toContain('Something went wrong')
    expect(reports()).toHaveLength(1)
    expect(reports()[0].body).toMatchObject({ where: 'app', page: '/edit/…', name: 'TypeError', message: 'e.map is not a function', frames: [{ file: 'index-a.js', line: 1, col: 2 }], build: 'index-a.js' })
    expect(JSON.stringify(reports()[0].body)).not.toContain('secret')
    // sent even when the person reloads at once, as the screen suggests
    expect(reports()[0].init).toMatchObject({ method: 'POST', keepalive: true, credentials: 'include' })
  })

  it('a page and the editor each say it was they that broke, and a fault that also reaches the window is said once', () => {
    const e = ours('p is not a function')
    const stop = watchForCrashes()
    for (const [Boundary, error] of [[PageBoundary, e], [EditorErrorBoundary, ours('q is not a function')]] as const) {
      const Broken = () => {
        throw error
      }
      // React hands it to the window first in development, so the boundaries are asked with the window quiet
      stop()
      render(<MemoryRouter><Boundary resetKey="a"><Broken /></Boundary></MemoryRouter>)
    }
    expect(reports().map((r) => [r.body.where, r.body.message])).toEqual([['page', 'p is not a function'], ['editor', 'q is not a function']])
    const again = watchForCrashes()
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: e }))
    again()
    expect(reports()).toHaveLength(2)
  })

  it('says each fault once and stops at five; a development copy says nothing', () => {
    reportCrash(ours('a is not a function'), 'page')
    reportCrash(ours('a is not a function'), 'page')
    expect(reports()).toHaveLength(1)
    for (let i = 2; i < 12; i++) reportCrash(ours('a is not a function', i), 'page')
    expect(reports()).toHaveLength(5)
    resetCrashReports(false)
    reportCrash(ours('b is not a function'), 'page')
    expect(reports()).toHaveLength(5)
  })

  it('hears what no page catches, when it went through our own files', () => {
    const stop = watchForCrashes()
    window.dispatchEvent(new ErrorEvent('error', { error: ours('b is not a function') }))
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: ours('c is not a function') }))
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: new TypeError('Failed to fetch') }))
    window.dispatchEvent(new ErrorEvent('error', { error: Object.assign(new TypeError('d is not a function'), { stack: 'at x (chrome-extension://q/assets/index-a.js:1:1)' }) }))
    window.dispatchEvent(new ErrorEvent('error', { message: 'Script error.' }))
    stop()
    window.dispatchEvent(Object.assign(new Event('unhandledrejection'), { reason: ours('e is not a function') }))
    expect(reports().map((r) => [r.body.where, r.body.message])).toEqual([['background', 'b is not a function'], ['background', 'c is not a function']])
  })

  it('a report that can’t be sent, or made, is never a second fault', () => {
    vi.stubGlobal('fetch', () => {
      throw new Error('blocked')
    })
    expect(() => reportCrash(ours('a is not a function'), 'page')).not.toThrow()
  })
})

const group = (over: Partial<CrashGroup>): CrashGroup => ({ id: 'crash_1', name: 'TypeError', message: 'e.map is not a function', place: 'apps/web/src/editor/Canvas.tsx:428', where: 'editor', times: 3, people: 2, pages: ['/edit/…'], browsers: ['Chrome 141 on Windows'], firstAt: Date.now() - 7200_000, lastAt: Date.now() - 60_000, current: true, trail: ['apps/web/src/editor/Canvas.tsx:428', 'apps/web/src/editor/store.ts:9'], ...over })

describe('Operator → Crashes', () => {
  const open = async () => {
    useSession.setState({ status: 'ready', user: { id: 'u1', email: 'o@example.com', name: 'O', avatarColor: '#fff', createdAt: 0 } as User, workspaces: [], operator: true } as never)
    render(<MemoryRouter><OperatorPage /></MemoryRouter>)
    fireEvent.click(await screen.findByRole('tab', { name: 'Crashes' }))
  }

  it('lists each fault with how often, how many people and where, and opens to the trail', async () => {
    handler = (c) => (c.path === '/api/operator/crashes' ? [group({}), group({ id: 'crash_2', message: 'message left out', name: 'Error', place: undefined, times: 1, people: 0, current: false, where: 'background' })] : [])
    await open()
    const list = await screen.findByRole('list', { name: /Crashes/ })
    const [a, b] = Array.from(list.children).map((x) => x.textContent!)
    expect(a).toContain('TypeError: e.map is not a function · 3 times · 2 people')
    expect(a).toContain('The editor broke · /edit/… · apps/web/src/editor/Canvas.tsx:428')
    expect(b).toContain('Error · once · nobody signed in · only in an older version')
    expect(b).not.toContain('message left out')
    fireEvent.click(screen.getByRole('button', { name: 'TypeError: e.map is not a function' }))
    expect(screen.getByText(/store\.ts:9/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Error' }))
    expect(screen.getByText(/could have held somebody’s text/)).toBeTruthy()
  })

  it('marks one fixed, and back', async () => {
    handler = (c) => (c.method === 'POST' ? group({ fixedAt: c.body.fixed ? Date.now() : undefined }) : c.path === '/api/operator/crashes' ? [group({})] : [])
    await open()
    fireEvent.click(await screen.findByRole('button', { name: /^TypeError/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Mark as fixed' }))
    await screen.findByRole('button', { name: 'Not fixed' })
    expect(screen.getByText(/marked fixed/)).toBeTruthy()
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ path: '/api/operator/crashes/crash_1/fixed', body: { fixed: true } })
    fireEvent.click(screen.getByRole('button', { name: 'Not fixed' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Mark as fixed' })).toBeTruthy())
  })

  it('says so when nothing has broken', async () => {
    handler = () => []
    await open()
    expect(await screen.findByText('No page has broken')).toBeTruthy()
  })
})
