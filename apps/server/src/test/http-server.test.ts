import http from 'node:http'
import type { AddressInfo } from 'node:net'
import { serve } from '@hono/node-server'
import { afterAll, beforeAll, expect, it } from 'vitest'
import { setup, signup } from './helpers'

/** The other tests call the app itself; these go over real HTTP, through the package that serves it. */
let app: Awaited<ReturnType<typeof setup>>['app']
let server: http.Server
let base = ''
beforeAll(async () => {
  app = (await setup()).app
  server = serve({ fetch: app.fetch, port: 0, hostname: '127.0.0.1' }) as unknown as http.Server
  if (!server.listening) await new Promise((ok) => server.once('listening', ok))
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
  server.closeAllConnections()
  server.close()
})

it('takes a large upload whole, and gives back the part asked for', async () => {
  const { client, workspaceId } = await signup(app)
  const bytes = new Uint8Array(9 * 1024 * 1024).map((_, i) => (i * 31) % 251)
  const ticket = (await client.json('POST', '/api/uploads', { workspaceId, filename: 'big.mp4', mime: 'video/mp4', size: bytes.length })).body
  const put = await fetch(base + ticket.url, { method: 'PUT', body: bytes, headers: { cookie: client.cookie, 'content-type': 'video/mp4' } })
  expect(put.status).toBeLessThan(300)
  const { ctx } = await import('../context')
  const { assets } = await import('../db/schema')
  const { eq } = await import('drizzle-orm')
  const row = (await ctx().db.select().from(assets).where(eq(assets.id, ticket.assetId)))[0]!
  expect((await ctx().storage.stat(row.sourceKey!))?.size).toBe(bytes.length)

  // (as if processed: the original isn't served while it is still arriving)
  await ctx().db.update(assets).set({ status: 'ready' }).where(eq(assets.id, ticket.assetId))
  const at = `${base}/api/media/${ticket.assetId}/source`
  const part = await fetch(at, { headers: { cookie: client.cookie, range: 'bytes=5000000-5000099' } })
  expect(part.status).toBe(206)
  expect(part.headers.get('content-range')).toBe(`bytes 5000000-5000099/${bytes.length}`)
  expect(new Uint8Array(await part.arrayBuffer())).toEqual(bytes.slice(5_000_000, 5_000_100))
  const head = await fetch(at, { method: 'HEAD', headers: { cookie: client.cookie } })
  expect([head.status, head.headers.get('content-length')]).toEqual([200, String(bytes.length)])
})

it('sends live updates as they come, and lets go of a reader who leaves', async () => {
  const { client, workspaceId } = await signup(app)
  const open = async () => {
    const stop = new AbortController()
    const res = await fetch(`${base}/api/events?workspaceId=${workspaceId}`, { headers: { cookie: client.cookie }, signal: stop.signal })
    if (res.status !== 200) return { status: res.status, stop }
    const reader = res.body!.getReader()
    let said = ''
    while (!said.includes('event: ready')) said += new TextDecoder().decode((await reader.read()).value)
    return { status: res.status, stop }
  }
  // more in turn than one person may hold open at once: each has to be let go of when its reader leaves
  for (let i = 0; i < 30; i++) {
    const s = await open()
    expect(s.status).toBe(200)
    s.stop.abort()
    await new Promise((ok) => setTimeout(ok, 15))
  }
})

it('refuses a body that is too large, and answers the next request', async () => {
  const big = await fetch(`${base}/api/auth/login`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: `"${'x'.repeat(40 * 1024 * 1024)}"` }).catch((err: Error) => err)
  // the connection may be closed on somebody still sending; what matters is that it isn't taken
  if (big instanceof Response) expect(big.status).toBe(413)
  expect((await fetch(`${base}/api/health`)).status).toBe(200)
})

it('answers a malformed address without falling over', async () => {
  const ask = (path: string) =>
    new Promise<number>((ok, no) => {
      http.get({ host: '127.0.0.1', port: (server.address() as AddressInfo).port, path }, (r) => ok((r.resume(), r.statusCode!))).on('error', no)
    })
  for (const path of ['/%', '/%E0%A4%A', '/..%2f..%2fpackage.json', '/a%5C..%5Cb', '//evil.example/x']) expect(await ask(path), path).toBeLessThan(500)
  expect(await ask('/api/health')).toBe(200)
})
