// Crash reports (roadmap step 20b): anyone can say a page broke, the same fault is one row wherever its line moves to,
// and only an operator reads them. Run with TEST_DATABASE_URL too (two reports at once).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { CrashGroup, CrashReport } from '@producer/core'
import { ctx } from '../context'
import { crashGroups, crashPeople, rateWindows } from '../db/schema'
import { liveBuild, placesOf, pruneCrashes } from '../services/crashes'
import { Client, setup, signup, type TestEnv } from './helpers'

let t: TestEnv
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-crash-'))

// a map's numbers are base64 VLQ; each [column, source, line, column] is told as the change since the last
const B = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'
const vlq = (n: number) => {
  let v = n < 0 ? (-n << 1) | 1 : n << 1
  let s = ''
  do {
    const d = v & 31
    v >>>= 5
    s += B[v ? d | 32 : d]
  } while (v)
  return s
}
/** A one-line built file whose column 10 is `line` (from 0) of our source and column 50 is React's. */
function builtFile(name: string, source: string, line: number) {
  const react = '../../../../node_modules/react-dom/index.js'
  const mappings = [[10, 0, line, 2], [40, 1, 0 - line, -2]].map((seg) => seg.map(vlq).join('')).join(',')
  fs.writeFileSync(path.join(dir, 'assets', name), '//')
  fs.writeFileSync(path.join(dir, 'assets', `${name}.map`), JSON.stringify({ version: 3, sources: ['../../src/editor/Canvas.tsx', react], sourcesContent: [source, 'react'], names: [], mappings }))
}
const serve = (entry: string) => fs.writeFileSync(path.join(dir, 'index.html'), `<html><link rel="modulepreload" href="/assets/vendor-1.js"><script type="module" crossorigin src="/assets/${entry}"></script>`)

beforeAll(async () => {
  t = await setup()
  fs.mkdirSync(path.join(dir, 'assets'))
  builtFile('index-old.js', 'one\n  item.draw()\n', 1)
  builtFile('index-new.js', 'one\ntwo\nthree\nitem.draw()\n', 3)
  ctx().config.webDist = dir
})
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
beforeEach(async () => {
  serve('index-old.js')
  ctx().config.operatorEmails = []
  ctx().config.mode = 'cloud'
  await ctx().db.delete(crashGroups)
  await ctx().db.delete(rateWindows)
})

const report = (over: Partial<CrashReport> = {}): CrashReport => ({ where: 'editor', page: '/edit/…', name: 'TypeError', message: 'e.draw is not a function', frames: [{ file: 'index-old.js', line: 1, col: 55 }, { file: 'index-old.js', line: 1, col: 13 }], build: 'index-old.js', browser: 'Chrome 141 on Windows', ...over })
const send = (c: Client, r: unknown, headers: Record<string, string> = {}) => c.req('POST', '/api/crashes', JSON.stringify(r), { 'content-type': 'application/json', ...headers })
const rows = () => ctx().db.select().from(crashGroups)
async function operator() {
  const O = await signup(t.app, 'Olive Operator')
  ctx().config.operatorEmails = [O.email]
  return O.client
}
const list = async (c: Client) => (await c.json('GET', '/api/operator/crashes')).body as CrashGroup[]

describe('crash reports', () => {
  it('finds the line of our own code a built place came from', () => {
    expect(liveBuild()).toBe('index-old.js')
    expect(placesOf(report().frames).map((p) => [p?.at, p?.ours])).toEqual([['node_modules/react-dom/index.js:1', false], ['apps/web/src/editor/Canvas.tsx:2', true]])
    // a real map outside the folder of built files is not opened
    builtFile('../outside.js', 'one\n  item.draw()\n', 1)
    expect(placesOf([{ file: 'gone-1.js', line: 1, col: 13 }, { file: '../outside.js', line: 1, col: 13 }, { file: 'index-old.js', line: 1, col: 1 }])).toEqual([undefined, undefined, undefined])
  })

  it('takes one from anybody, and counts the same fault once however often and from whomever it comes', async () => {
    const A = await signup(t.app, 'Ann')
    const Bo = await signup(t.app, 'Bo')
    expect((await send(A.client, report())).status).toBe(204)
    await send(A.client, report({ page: '/library', browser: 'Safari 18 on iOS' }))
    await send(Bo.client, report())
    expect((await send(new Client(t.app), report())).status).toBe(204)
    const O = await operator()
    const l = await list(O)
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ name: 'TypeError', message: 'e.draw is not a function', place: 'apps/web/src/editor/Canvas.tsx:2', where: 'editor', times: 4, people: 2, pages: ['/edit/…', '/library'], browsers: ['Chrome 141 on Windows', 'Safari 18 on iOS'], current: true })
    expect(l[0].trail).toEqual(['node_modules/react-dom/index.js:1', 'apps/web/src/editor/Canvas.tsx:2'])
    // who met it is kept only as something to count
    const kept = JSON.stringify([await rows(), await ctx().db.select().from(crashPeople)])
    for (const x of [A.email, Bo.email, 'Ann', (await A.client.json('GET', '/api/auth/me')).body.user.id]) expect(kept).not.toContain(x)
  })

  it('keeps two faults apart, by line, message or page', async () => {
    const A = (await signup(t.app, 'Ann')).client
    await send(A, report())
    await send(A, report({ message: 'n is not iterable' }))
    await send(A, report({ frames: [{ file: 'index-old.js', line: 1, col: 55 }] }))
    await send(A, report({ frames: [] }))
    await send(A, report({ frames: [], page: '/library' }))
    expect(await rows()).toHaveLength(5)
  })

  it('knows the fault again in the next version, where its line has moved', async () => {
    const A = (await signup(t.app, 'Ann')).client
    await send(A, report())
    serve('index-new.js')
    const O = await operator()
    expect((await list(O))[0].current).toBe(false)
    await send(A, report({ build: 'index-new.js', frames: [{ file: 'index-new.js', line: 1, col: 13 }] }))
    const l = await list(O)
    expect(l).toHaveLength(1)
    expect(l[0]).toMatchObject({ times: 2, current: true, place: 'apps/web/src/editor/Canvas.tsx:4' })
    // an old tab reporting afterwards is counted, and doesn't take the place back
    await send(A, report())
    expect((await list(O))[0]).toMatchObject({ times: 3, current: true, place: 'apps/web/src/editor/Canvas.tsx:4' })
  })

  it('marked fixed, it stays so while only old tabs report it, and comes back when the live version does', async () => {
    const A = (await signup(t.app, 'Ann')).client
    await send(A, report())
    await send(A, report({ message: 'n is not iterable' }))
    const O = await operator()
    const id = (await list(O)).find((g) => g.message.startsWith('e.draw'))!.id
    serve('index-new.js')
    const r = await O.json('POST', `/api/operator/crashes/${id}/fixed`, { fixed: true })
    expect(r.body).toMatchObject({ id, people: 1 })
    expect(r.body.fixedAt).toBeGreaterThan(0)
    await send(A, report())
    let l = await list(O)
    expect(l.map((g) => !!g.fixedAt)).toEqual([false, true])
    await send(A, report({ build: 'index-new.js', frames: [{ file: 'index-new.js', line: 1, col: 13 }] }))
    l = await list(O)
    expect(l.find((g) => g.id === id)!.fixedAt).toBeUndefined()
    await O.json('POST', `/api/operator/crashes/${id}/fixed`, { fixed: true })
    expect((await O.json('POST', `/api/operator/crashes/${id}/fixed`, { fixed: false })).body.fixedAt).toBeUndefined()
    expect((await O.json('POST', '/api/operator/crashes/nope/fixed', { fixed: true })).status).toBe(404)
  })

  it('counts two at once as two', async () => {
    const A = (await signup(t.app, 'Ann')).client
    await Promise.all(Array.from({ length: 6 }, () => send(A, report())))
    expect((await rows())[0].times).toBe(6)
  })

  it('is read by operators only', async () => {
    const A = (await signup(t.app, 'Ann')).client
    expect((await A.json('GET', '/api/operator/crashes')).status).toBe(404)
    expect((await A.json('POST', '/api/operator/crashes/x/fixed', { fixed: true })).status).toBe(404)
  })

  it('takes nothing a report shouldn’t hold, and cleans what it does take', async () => {
    const c = new Client(t.app)
    expect((await send(c, { ...report(), note: 'hello' })).status).toBe(400)
    expect((await send(c, { ...report(), message: 'x'.repeat(401) })).status).toBe(400)
    expect((await send(c, { ...report(), where: 'elsewhere' })).status).toBe(400)
    expect((await send(c, { ...report(), message: 'x'.repeat(20_000) })).status).toBe(413)
    expect((await send(c, report({ message: 'Maria said so', page: '/r/secret', browser: 'Maria', name: 'Maria' }))).status).toBe(204)
    const kept = JSON.stringify(await rows())
    expect(kept).not.toMatch(/Maria|secret/)
    expect(kept).toContain('message left out')
  })

  it('stops counting after 20 an hour from one person or address', async () => {
    const A = (await signup(t.app, 'Ann')).client
    for (let i = 0; i < 20; i++) expect((await send(A, report())).status).toBe(204)
    expect((await send(A, report())).status).toBe(429)
    expect((await send((await signup(t.app, 'Bo')).client, report())).status).toBe(204)
    expect((await rows())[0].times).toBe(21)
  })

  it('goes 90 days after the last time, people with it; the desktop keeps none', async () => {
    const A = (await signup(t.app, 'Ann')).client
    await send(A, report())
    await send(A, report({ message: 'n is not iterable' }))
    const day = 24 * 3600_000
    await ctx().db.update(crashGroups).set({ lastAt: Date.now() - 91 * day }).where(eq(crashGroups.message, 'n is not iterable'))
    await ctx().db.update(crashGroups).set({ lastAt: Date.now() - 89 * day }).where(eq(crashGroups.message, 'e.draw is not a function'))
    expect(await pruneCrashes()).toBe(1)
    expect((await rows()).map((r) => r.message)).toEqual(['e.draw is not a function'])
    expect(await ctx().db.select().from(crashPeople)).toHaveLength(1)
    // anyone can send one, so the number of kinds is kept down as well: the latest thousand stay
    const [one] = await rows()
    await ctx().db.insert(crashGroups).values(Array.from({ length: 1002 }, (_, i) => ({ ...one, id: `crash_x${i}`, lastAt: Date.now() - i })))
    expect(await pruneCrashes()).toBe(3)
    const left = (await rows()).map((r) => r.id)
    expect(left).toHaveLength(1000)
    expect(left).toContain('crash_x0')
    expect(left).not.toContain('crash_x1001')

    ctx().config.mode = 'desktop'
    await ctx().db.delete(crashGroups)
    expect((await send(A, report())).status).toBe(204)
    expect(await rows()).toHaveLength(0)
  })
})
