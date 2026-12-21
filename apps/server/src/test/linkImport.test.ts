// A video by link (roadmap step 33): what a link is, a file fetched through the address guard (redirects checked, pages,
// text and pictures refused, sizes held to), and the agents' import_video making it a recording of the space.
import fs from 'node:fs'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { eq } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { setAgentWait } from '../agents/common'
import { agentTools } from '../agents/tools'
import { ctx } from '../context'
import { assets, users } from '../db/schema'
import { finishJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { resetLimits } from '../limits'
import { driveButton, fetchLink, fileLink, fileName, importJob, looksLikeText, setImportGuardForTests, type FetchOptions } from '../media/linkImport'
import { ffmpeg } from '../media/proc'
import { type Client, claimJob, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let ws = ''
let ownerId = ''
let key = ''
let readKey = ''
let otherKey = ''
let dir = ''
let mp4: Buffer
let png: Buffer
let server: http.Server
let port = 0
/** Every request the server got: the name it was asked by, and the path. */
const asked: string[] = []

const guard = () => ({ resolve: async (h: string) => (h === 'inside.example' ? ['10.0.0.7'] : h.endsWith('.example') ? ['127.0.0.1'] : []), allowIp: (ip: string) => ip === '127.0.0.1', ports: new Set([80, 443, port]) })
const at = (p: string, host = 'files.example') => `http://${host}:${port}${p}`

let n = 0
async function tool(name: string, args: Record<string, unknown> = {}, k = key) {
  const res = await app.request('/api/mcp', { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${k}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++n, method: 'tools/call', params: { name, arguments: args } }) })
  const b = (await res.json()) as any // eslint-disable-line @typescript-eslint/no-explicit-any
  const text = b.result.content[0].text as string
  return { isError: !!b.result.isError, text, data: text.startsWith('{') ? JSON.parse(text) : undefined }
}
const assetRow = async (id: string) => (await ctx().db.select().from(assets).where(eq(assets.id, id)))[0]

beforeAll(async () => {
  ;({ app } = await setup())
  const s = await signup(app, 'Ada')
  ws = s.workspaceId
  ownerId = (await ctx().db.select().from(users).where(eq(users.email, s.email)))[0].id
  const make = async (c: Client, w: string, access: string) => (await c.json('POST', `/api/agents/spaces/${w}/keys`, { name: 'Chat', access })).body.secret as string
  key = await make(s.client, ws, 'edit')
  readKey = await make(s.client, ws, 'read')
  const o = await signup(app, 'Bo')
  otherKey = await make(o.client, o.workspaceId, 'edit')
  ctx().config.limits.agentPerMinute = 10_000
  await resetLimits()
  setAgentWait(0)

  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ps-link-'))
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=15', '-f', 'lavfi', '-i', 'sine=frequency=330', '-t', '2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', path.join(dir, 'talk.mp4')])
  await ffmpeg(['-f', 'lavfi', '-i', 'testsrc2=size=64x64', '-frames:v', '1', path.join(dir, 'pic.png')])
  mp4 = fs.readFileSync(path.join(dir, 'talk.mp4'))
  png = fs.readFileSync(path.join(dir, 'pic.png'))
  server = http.createServer((req, res) => {
    asked.push(`${req.headers.host} ${req.url}`)
    const send = (type: string, body: Buffer | string, more: Record<string, string> = {}) => void res.writeHead(200, { 'content-type': type, 'content-length': String(Buffer.byteLength(body)), ...more }).end(body)
    const move = (to: string) => void res.writeHead(302, { location: to }).end()
    const part = (length?: number) => {
      res.writeHead(200, { 'content-type': 'video/mp4', ...(length ? { 'content-length': String(length) } : {}) })
      res.write(mp4.subarray(0, 3000))
    }
    switch ((req.url ?? '').split('?')[0]) {
      case '/talk.mp4': return send('video/mp4', mp4)
      case '/named': return send('application/octet-stream', mp4, { 'content-disposition': `attachment; filename="x.mp4"; filename*=UTF-8''Caf%C3%A9%20%2F%20talk.mp4` })
      case '/unsized': part(); return void res.end(mp4.subarray(3000))
      case '/moved': return move('/talk.mp4')
      case '/inside': return move(at('/talk.mp4', 'inside.example'))
      case '/metadata': return move('http://169.254.169.254/latest/meta-data')
      case '/scheme': return move('file:///etc/passwd')
      case '/round': return move('/round')
      case '/page': return send('text/html; charset=utf-8', '<!doctype html><p>Watch it here')
      case '/playlist.mp4': return send('video/mp4', '#EXTM3U\n#EXTINF:1,\nfile:///etc/passwd\n')
      case '/liar.mp4': return send('video/mp4', Buffer.concat([Buffer.from([0, 1, 2, 3]), Buffer.alloc(4000, 7)]))
      case '/pic': return send('image/png', png)
      case '/doc.pdf': return send('application/pdf', '%PDF-1.7')
      case '/empty.mp4': return send('video/mp4', '')
      case '/private': return void res.writeHead(403).end('no')
      case '/cut': part(mp4.length); return void setTimeout(() => res.destroy(), 30)
      case '/stuck': return part(mp4.length)
      default: return void res.writeHead(404).end()
    }
  })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
  setImportGuardForTests(guard())
}, 120_000)
afterAll(() => {
  setImportGuardForTests(undefined)
  server?.closeAllConnections()
  server?.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

describe('what a link is', () => {
  it('a Drive or Dropbox share link asks for the file itself', () => {
    const id = '1AbCdEfGhIjKlMnOpQrStUv'
    for (const l of [`https://drive.google.com/file/d/${id}/view?usp=sharing`, `https://drive.google.com/open?id=${id}`, `drive.google.com/uc?export=download&id=${id}`, `https://drive.google.com/file/u/0/d/${id}/edit`, `https://drive.usercontent.google.com/download?id=${id}`])
      expect(fileLink(l), l).toEqual({ from: 'drive', url: `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t` })
    expect(fileLink(`https://drive.google.com/file/d/${id}/view?resourcekey=0-abc`).url).toContain('&resourcekey=0-abc')
    expect(fileLink('https://www.dropbox.com/scl/fi/abc/talk.mp4?rlkey=k1&dl=0')).toEqual({ from: 'dropbox', url: 'https://www.dropbox.com/scl/fi/abc/talk.mp4?rlkey=k1&dl=1' })
    expect(fileLink('https://dropbox.com/s/abc/talk.mp4?raw=1').url).toBe('https://dropbox.com/s/abc/talk.mp4?dl=1')
    expect(fileLink('files.example/a.mp4')).toEqual({ from: 'web', url: 'https://files.example/a.mp4' })
  })

  it('says what to do about a folder, a document, a watching page or no address at all', () => {
    const no = (l: string, why: RegExp) => expect(() => fileLink(l), l).toThrow(why)
    no('https://drive.google.com/drive/folders/1AbCdEfGhIjKlMn', /Drive folder/)
    no('https://drive.google.com/drive/my-drive', /doesn’t say which file/)
    no('https://docs.google.com/document/d/1AbCdEfGhIjKlMn/edit', /Google document/)
    no('https://www.dropbox.com/scl/fo/abc/xyz?rlkey=1', /Dropbox folder/)
    no('https://www.dropbox.com/home', /Dropbox folder/)
    for (const l of ['https://www.youtube.com/watch?v=x', 'https://youtu.be/x', 'https://vm.tiktok.com/x', 'https://x.com/a/status/1']) no(l, /for watching.*original file/)
    no('file:///etc/passwd', /Only web addresses/)
    no('ftp://files.example/a.mp4', /Only web addresses/)
    no('not an address', /isn’t a web address/)
    // names that only end the same way are other sites
    expect(fileLink('https://notyoutube.com/a.mp4').from).toBe('web')
    expect(fileLink('https://drive.google.com.evil.example/file/d/1AbCdEfGhIjKlMn').from).toBe('web')
  })

  it('finds the button of Drive’s “too big to scan” page, and only a button of Drive’s', () => {
    const page = (action: string) => `<html><form id="download-form" action="${action}" method="get"><input type="submit" value="Download anyway"/><input type="hidden" name="id" value="1Abc"><input type="hidden" name="confirm" value="t"><input type="hidden" name="uuid" value="u-1"></form></html>`
    expect(driveButton(page('https://drive.usercontent.google.com/download'))).toBe('https://drive.usercontent.google.com/download?id=1Abc&confirm=t&uuid=u-1')
    expect(driveButton(page('https://evil.example/download'))).toBeUndefined()
    expect(driveButton(page('/download'))).toBeUndefined()
    expect(driveButton('<html>Sign in</html>')).toBeUndefined()
  })

  it('takes the file’s own name, never a path', () => {
    const u = new URL('https://files.example/a/My%20talk.mp4?x=1')
    expect(fileName(undefined, u)).toBe('My talk.mp4')
    expect(fileName('attachment; filename="../../etc/pass wd.mp4"', u)).toBe('pass wd.mp4')
    expect(fileName('attachment; filename=plain.mp4', u)).toBe('plain.mp4')
    expect(fileName(`attachment; filename="${Buffer.from('Café.mp4').toString('latin1')}"`, u)).toBe('Café.mp4')
    expect(fileName("attachment; filename*=UTF-8''%E0%A4%A", u)).toBe('My talk.mp4')
    expect(fileName(undefined, new URL('https://files.example/'))).toBe('')
  })

  it('knows text from media', () => {
    for (const s of ['#EXTM3U\n', '<html>', 'ffconcat version 1.0\nfile x', 'plain é text', '']) expect(looksLikeText(Buffer.from(s)), s).toBe(true)
    expect(looksLikeText(mp4.subarray(0, 100))).toBe(false)
    expect(looksLikeText(png)).toBe(false)
  })
})

describe('fetching it', () => {
  const get = (p: string, o: Partial<FetchOptions> = {}, host?: string) => fetchLink({ from: 'web', url: at(p, host) }, fs.mkdtempSync(path.join(dir, 'g')), { ...guard(), maxBytes: 50_000_000, ...o })

  it('keeps the bytes, the name and the type, after a redirect too', async () => {
    const sizes: number[] = []
    const a = await get('/talk.mp4', { onSize: async (s) => void sizes.push(s) })
    expect(a).toMatchObject({ name: 'talk.mp4', mime: 'video/mp4', size: mp4.length })
    expect(fs.readFileSync(a.file).equals(mp4)).toBe(true)
    expect(sizes).toEqual([mp4.length])
    expect(await get('/named')).toMatchObject({ name: 'talk.mp4', mime: 'video/mp4' })
    expect(await get('/moved')).toMatchObject({ name: 'talk.mp4', size: mp4.length })
    expect((await get('/unsized')).size).toBe(mp4.length)
  })

  it('never follows a link inside the network, from the start or by a redirect', async () => {
    asked.length = 0
    await expect(get('/talk.mp4', {}, 'inside.example')).rejects.toThrow(/private or internal/)
    await expect(get('/inside')).rejects.toThrow(/private or internal/)
    await expect(get('/metadata')).rejects.toThrow(/private or internal|Port/)
    await expect(get('/scheme')).rejects.toThrow(/Only web addresses/)
    expect(asked).toEqual(['/inside', '/metadata', '/scheme'].map((p) => `files.example:${port} ${p}`))
    await expect(get('/round')).rejects.toThrow(/one address to another/)
  })

  it('refuses what isn’t a video, saying what it was', async () => {
    await expect(get('/page')).rejects.toThrow(/a web page, not a video file/)
    await expect(get('/playlist.mp4')).rejects.toThrow(/text file/)
    await expect(get('/pic')).rejects.toThrow(/a picture/)
    await expect(get('/doc.pdf')).rejects.toThrow(/isn’t a video \(application\/pdf\)/)
    await expect(get('/empty.mp4')).rejects.toThrow(/empty file/)
    await expect(get('/gone.mp4')).rejects.toThrow(/no file at that address/)
    await expect(get('/private')).rejects.toThrow(/asks for a sign-in/)
    // a share link nobody else can open
    const o = { ...guard(), maxBytes: 1e9 }
    await expect(fetchLink({ from: 'drive', url: at('/page') }, dir, o)).rejects.toThrow(/General access.*Anyone with the link/)
    await expect(fetchLink({ from: 'drive', url: at('/gone') }, dir, o)).rejects.toThrow(/General access/)
    await expect(fetchLink({ from: 'dropbox', url: at('/page') }, dir, o)).rejects.toThrow(/In Dropbox/)
  })

  it('stops at the size limit, said or not, when the space is full, and when the file stops coming', async () => {
    await expect(get('/talk.mp4', { maxBytes: 4000 })).rejects.toThrow(/larger than/)
    await expect(get('/unsized', { maxBytes: 4000 })).rejects.toThrow(/larger than/)
    await expect(get('/talk.mp4', { onSize: async () => Promise.reject(new Error('full')) })).rejects.toThrow('full')
    await expect(get('/cut')).rejects.toThrow(/stopped halfway/)
    await expect(get('/stuck', { idleMs: 200 })).rejects.toThrow(/stopped/)
    const stop = new AbortController()
    setTimeout(() => stop.abort(new Error('cancelled')), 100)
    await expect(get('/stuck', { signal: stop.signal })).rejects.toThrow()
  })
})

describe('import_video', () => {
  it('is a tool that reaches outside, and not one for a reading key', async () => {
    expect(agentTools('edit').find((t) => t.name === 'import_video')!.annotations).toMatchObject({ readOnlyHint: false, destructiveHint: false, openWorldHint: true })
    expect((await tool('import_video', {}, readKey)).text).toMatch(/only reads/)
  })

  it('makes a recording of the space, once however often it is asked', async () => {
    const url = at('/named')
    const r = await tool('import_video', { url })
    expect(r.isError, r.text).toBe(false)
    expect(r.data).toMatchObject({ kind: 'media.import', status: 'queued', next: expect.stringMatching(/get_job/) })
    expect((await tool('import_video', { url })).data.jobId).toBe(r.data.jobId)
    const job = await claimJob(r.data.jobId)
    await finishJob(job.id, (await importJob(inlineContext(job as never))) as never, 'test-worker')
    const done = (await tool('get_job', { jobId: job.id })).data
    expect(done).toMatchObject({ status: 'done', assetId: expect.any(String), seconds: expect.any(Number) })
    const row = await assetRow(done.assetId)
    expect(row).toMatchObject({ workspaceId: ws, createdBy: ownerId, projectId: null, kind: 'video', status: 'ready', origin: 'upload', name: 'talk.mp4', mime: 'video/mp4', size: mp4.length })
    expect(row.meta).toMatchObject({ width: 320, height: 180, hasAudio: true, linkedFrom: 'files.example' })
    expect(row.thumbKey).toBeTruthy()
    expect((await tool('list_recordings')).data.recordings.map((x: { id: string }) => x.id)).toContain(row.id)
    // asked again: the same one, until it is thrown away; another space gets its own
    expect((await tool('import_video', { url })).data).toMatchObject({ jobId: job.id, assetId: row.id })
    expect((await tool('import_video', { url }, otherKey)).data.jobId).not.toBe(job.id)
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, row.id))
    expect((await tool('import_video', { url })).data.jobId).not.toBe(job.id)
  }, 60_000)

  it('run again after a restart, it carries on with the same recording', async () => {
    const r = await tool('import_video', { url: at('/talk.mp4'), name: 'Our talk' })
    const job = await claimJob(r.data.jobId)
    const first = await importJob(inlineContext(job as never))
    const had = await assetRow(first.asset.asset.id)
    expect(had.name).toBe('Our talk')
    await ctx().db.update(assets).set({ status: 'error', error: 'stopped' }).where(eq(assets.id, had.id))
    asked.length = 0
    const again = await importJob(inlineContext(job as never))
    expect(again.asset.asset.id).toBe(had.id)
    expect((await assetRow(had.id)).status).toBe('ready')
    expect(asked).toEqual([])
  }, 60_000)

  it('says why nothing came, and leaves no recording behind', async () => {
    expect(await tool('import_video', { url: 'https://youtu.be/abc' })).toMatchObject({ isError: true, text: expect.stringMatching(/for watching/) })
    const before = (await ctx().db.select().from(assets).where(eq(assets.workspaceId, ws))).length
    const run = async (p: string) => {
      const r = await tool('import_video', { url: at(p) })
      return importJob(inlineContext((await claimJob(r.data.jobId)) as never))
    }
    await expect(run('/page')).rejects.toThrow(/web page/)
    await expect(run('/liar.mp4')).rejects.toThrow(/isn’t a video or a sound the server can read/)
    await expect(run('/inside')).rejects.toThrow(/private or internal/)
    expect((await ctx().db.select().from(assets).where(eq(assets.workspaceId, ws))).length).toBe(before)
  }, 60_000)
})
