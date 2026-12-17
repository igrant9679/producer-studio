// Publish through Publisher (roadmap step 12b): a space owner connects the space to MeYouSocial Publisher (address +
// write token, sealed, checked against Publisher), Send to Publisher queues publisher.send, and the job posts the
// export's words with a signed one-hour link that Publisher fetches the video from — served here, never redirected.
// Publisher is a fake at a public-looking name: fetch is stubbed, and the fake fetches the signed link from this app.
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { uid } from '@producer/core'
import { eq } from 'drizzle-orm'
import { ctx } from '../context'
import { assets, auditLog, exportsTable, publisherLinks } from '../db/schema'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { exportLink, sendJob, setPublisherGuard, verifyExport } from '../publisher'
import { type Client, setup, signup } from './helpers'

const PUB = 'https://pub.example.com'
const TOKEN = 'mys_abcdefghijklmnopqrstuvwxyz012345'
const VIDEO = Buffer.from('not really an mp4, but these exact bytes')

let app: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let viewer: Client
let workspaceId = ''
let userId = ''
let projectId = ''

type Seen = { method: string; url: string; auth: string | null; body?: Record<string, unknown> }
let seen: Seen[] = []
/** What the fake Publisher answers; `fetched` is what it got from the signed link. */
let answer: (s: Seen) => Promise<Response> | Response
let fetched: { status: number; location: string | null; bytes: Buffer } | undefined

const realFetch = globalThis.fetch

function fakePublisher() {
  vi.stubGlobal('fetch', async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input)
    if (!url.startsWith(PUB)) return realFetch(input, init)
    expect(init?.redirect).toBe('error')
    const s: Seen = { method: init?.method ?? 'GET', url, auth: new Headers(init?.headers).get('authorization'), ...(init?.body ? { body: JSON.parse(String(init.body)) } : {}) }
    seen.push(s)
    if (s.method === 'POST' && typeof s.body?.videoUrl === 'string') {
      // Publisher fetches the video from the signed link, as it would over the internet
      const u = new URL(s.body.videoUrl)
      const res = await app.request(`${u.pathname}${u.search}`)
      fetched = { status: res.status, location: res.headers.get('location'), bytes: Buffer.from(await res.arrayBuffer()) }
    }
    return answer(s)
  })
}

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const WORDS = {
  titles: [{ text: 'Why 40% of launches stall', line: 3, quote: 'forty percent' }],
  description: 'What I learned launching. #launch',
  chapters: [],
  hashtags: ['launch', 'startups'],
  captions: { youtube: 'YT words', tiktok: 'TT words', instagram: 'IG words', linkedin: '' },
  said: '',
  duration: 200,
  decidedBy: 'ai',
}

async function addExport(o: { format?: string; sizeBytes?: number; words?: boolean } = {}): Promise<string> {
  const id = uid('as')
  const now = Date.now()
  const sourceKey = `ws/${workspaceId}/assets/${id}/source.mp4`
  await ctx().storage.put(sourceKey, VIDEO, { contentType: 'video/mp4' })
  await ctx().db.insert(assets).values({ id, workspaceId, kind: 'video', name: 'export.mp4', mime: 'video/mp4', status: 'ready', origin: 'export', sourceKey, meta: { duration: 200 }, createdBy: userId, createdAt: now, updatedAt: now } as never)
  const exportId = uid('ex')
  await ctx()
    .db.insert(exportsTable)
    .values({ id: exportId, projectId, workspaceId, assetId: id, jobId: null, name: 'Launch talk', resolution: '1080p', fps: 30, format: o.format ?? 'mp4', sizeBytes: o.sizeBytes ?? VIDEO.length, duration: 200, createdBy: userId, createdAt: now, ...(o.words === false ? {} : { post: WORDS as never }) })
  return exportId
}

async function connect() {
  answer = () => json(200, { workspace: 'LSI Media', accounts: 3 })
  const r = await client.json('PUT', `/api/publisher/spaces/${workspaceId}`, { url: 'pub.example.com/some/page', token: TOKEN })
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  return r
}

async function send(exportId: string) {
  const r = await client.json<{ id: string }>('POST', `/api/publisher/exports/${exportId}/send`, {})
  expect(r.status, JSON.stringify(r.body)).toBe(200)
  const job = (await getJob(r.body.id))!
  expect(job.kind).toBe('publisher.send')
  return sendJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
}

beforeAll(async () => {
  const t = await setup()
  app = t.app
  ;(ctx().config as { publicUrl?: string }).publicUrl = 'https://studio.example.com'
  const u = await signup(app, 'Owner')
  client = u.client
  userId = (await client.json('GET', '/api/auth/me')).body.user.id as string
  workspaceId = ((await client.json('POST', '/api/workspaces', { name: 'Sending team' })).body as { id: string }).id
  projectId = (await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId, name: 'Launch talk', width: 1920, height: 1080 })).body.project.id
  const v = await signup(app, 'Editor')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${workspaceId}/invites`, { email: v.email, role: 'editor' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
  setPublisherGuard({ resolve: async () => ['93.184.216.34'] })
  fakePublisher()
})
afterEach(() => {
  seen = []
  fetched = undefined
})
afterAll(() => {
  vi.unstubAllGlobals()
  setPublisherGuard({})
  ;(ctx().config as { publicUrl?: string }).publicUrl = undefined
})

describe('connecting a space', () => {
  it('refuses an address that isn’t https, and a token Publisher didn’t make, each said by its field', async () => {
    const a = await client.json('PUT', `/api/publisher/spaces/${workspaceId}`, { url: 'http://pub.example.com', token: TOKEN })
    expect(a.status).toBe(400)
    expect(a.body.error).toContain('url: Publisher’s address has to start with https://')
    const b = await client.json('PUT', `/api/publisher/spaces/${workspaceId}`, { url: PUB, token: 'sk-ant-1234567890abcdefghij' })
    expect(b.status).toBe(400)
    expect(b.body.error).toContain('token: Publisher’s tokens start with mys_')
  })

  it('only an owner connects; an editor can see whether it is connected', async () => {
    const r = await viewer.json('PUT', `/api/publisher/spaces/${workspaceId}`, { url: PUB, token: TOKEN })
    expect(r.status).toBe(403)
    expect((await viewer.json('GET', `/api/publisher/spaces/${workspaceId}`)).status).toBe(200)
  })

  it('keeps the origin and the token sealed, checks it with Publisher, and never gives the token back', async () => {
    const r = await connect()
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'GET', url: `${PUB}/api/v1/social-posts`, auth: `Bearer ${TOKEN}` })
    expect(r.body.link).toMatchObject({ url: PUB, tokenHint: 'mys_abcdef…', workspace: 'LSI Media', accounts: 3 })
    expect(r.body.link.checkError).toBeUndefined()
    const row = (await ctx().db.select().from(publisherLinks).where(eq(publisherLinks.workspaceId, workspaceId)))[0]
    expect(JSON.stringify(row)).not.toContain(TOKEN.slice(4))
    const got = await viewer.json('GET', `/api/publisher/spaces/${workspaceId}`)
    expect(JSON.stringify(got.body)).not.toContain(TOKEN.slice(4))
    const kinds = (await ctx().db.select().from(auditLog).where(eq(auditLog.workspaceId, workspaceId))).map((a) => a.kind)
    expect(kinds).toContain('publisher.connected')
  })

  it('a refused token is kept with what went wrong, in words to act on', async () => {
    await connect()
    answer = () => json(401, { error: 'Bad token' })
    const r = await client.json('POST', `/api/publisher/spaces/${workspaceId}/check`, {})
    expect(r.status).toBe(200)
    expect(r.body.link.checkError).toContain('Publisher refused the token')
    expect(r.body.link.workspace).toBeUndefined()
  })

  it('an address that points inside a network is never called', async () => {
    await connect()
    seen = []
    setPublisherGuard({ resolve: async () => ['10.0.0.5'] })
    try {
      const r = await client.json('POST', `/api/publisher/spaces/${workspaceId}/check`, {})
      expect(r.body.link.checkError).toContain('Publisher’s address was refused')
      expect(seen).toHaveLength(0)
    } finally {
      setPublisherGuard({ resolve: async () => ['93.184.216.34'] })
    }
  })
})

describe('sending an export', () => {
  it('posts the words with a signed link Publisher can fetch the video from, and keeps the post on the export', async () => {
    await connect()
    seen = []
    answer = (s) => json(201, { id: 'post_1', url: `${PUB}/social/approvals?open=post_1`, existing: false, echo: s.body })
    const id = await addExport()
    const r = await send(id)
    expect(seen).toHaveLength(1)
    const body = seen[0].body!
    expect(seen[0]).toMatchObject({ method: 'POST', url: `${PUB}/api/v1/social-posts`, auth: `Bearer ${TOKEN}` })
    expect(body).toMatchObject({ externalId: `producer:${id}`, title: 'Why 40% of launches stall', text: 'What I learned launching. #launch\n\n#startups', captions: { youtube: 'YT words', tiktok: 'TT words', instagram: 'IG words' } })
    expect(body.captions).not.toHaveProperty('linkedin')
    expect(String(body.videoUrl)).toMatch(new RegExp(`^https://studio\\.example\\.com/api/publisher/exports/${id}/file\\?exp=\\d+&sig=`))
    // served here, whole, never a redirect to storage (Publisher refuses redirects)
    expect(fetched).toMatchObject({ status: 200, location: null })
    expect(fetched!.bytes.equals(VIDEO)).toBe(true)
    expect(r.published).toMatchObject({ postId: 'post_1', url: `${PUB}/social/approvals?open=post_1`, by: userId })
    const row = (await ctx().db.select().from(exportsTable).where(eq(exportsTable.id, id)))[0]
    expect(row.published?.postId).toBe('post_1')
    const words = await client.json('GET', `/api/exports/${id}/post`)
    expect(words.body.send).toMatchObject({ connected: true, problem: null, published: { postId: 'post_1' } })
  })

  it('a post address that isn’t on Publisher’s own address is not trusted: it is built from the id', async () => {
    await connect()
    answer = () => json(201, { id: 'post 2', url: 'https://elsewhere.example/phish' })
    const r = await send(await addExport())
    expect(r.published.url).toBe(`${PUB}/social/approvals?open=post%202`)
  })

  it('Publisher already having it says so', async () => {
    await connect()
    answer = () => json(200, { id: 'post_3', existing: true })
    const r = await send(await addExport())
    expect(r.published.existing).toBe(true)
  })

  it('Publisher’s refusal comes back in its words', async () => {
    await connect()
    answer = () => json(400, { error: 'What Producer sent doesn’t read as an MP4 or WebM video.' })
    await expect(send(await addExport())).rejects.toThrow('Publisher said: What Producer sent doesn’t read as an MP4 or WebM video.')
    answer = () => json(503, {})
    await expect(send(await addExport())).rejects.toThrow('Publisher couldn’t take it right now (503)')
  })

  it('an export that can’t go is refused before anything is queued, with what to do', async () => {
    await connect()
    const gif = await client.json('POST', `/api/publisher/exports/${await addExport({ format: 'gif' })}/send`, {})
    expect(gif.status).toBe(400)
    expect(gif.body.error).toContain('Export as MP4')
    const big = await client.json('POST', `/api/publisher/exports/${await addExport({ sizeBytes: 61 * 1024 * 1024 })}/send`, {})
    expect(big.body.error).toContain('Publisher takes up to 60 MB')
    const bare = await client.json('POST', `/api/publisher/exports/${await addExport({ words: false })}/send`, {})
    expect(bare.body.error).toContain('Write the words to post first')
    expect(seen.filter((s) => s.method === 'POST')).toHaveLength(0)
  })

  it('a space that isn’t connected says who connects it', async () => {
    await connect()
    const d = await client.json('DELETE', `/api/publisher/spaces/${workspaceId}`)
    expect(d.body.link).toBeNull()
    const r = await client.json('POST', `/api/publisher/exports/${await addExport()}/send`, {})
    expect(r.status).toBe(400)
    expect(r.body.error).toContain('An owner connects it in Settings → Publisher')
    expect((await client.json('GET', `/api/publisher/spaces/${workspaceId}`)).body.link).toBeNull()
  })
})

describe('this server’s address', () => {
  it('is PUBLIC_URL, else the https address the Send was asked on — never a bare or odd host', async () => {
    const { publicBase } = await import('../publisher')
    expect(publicBase('evil.example')).toBe('https://studio.example.com')
    const cfg = ctx().config as { publicUrl?: string }
    cfg.publicUrl = undefined
    try {
      expect(publicBase('producerstudio.app')).toBe('https://producerstudio.app')
      expect(publicBase('Producerstudio.app, proxy.internal')).toBe('https://producerstudio.app')
      expect(publicBase('localhost:8787')).toBeUndefined()
      expect(publicBase('a/b.com')).toBeUndefined()
      expect(publicBase(undefined)).toBeUndefined()
    } finally {
      cfg.publicUrl = 'https://studio.example.com'
    }
  })
})

describe('the signed link', () => {
  it('is refused when changed, for another export, or run out', async () => {
    const a = await addExport()
    const b = await addExport()
    const good = new URL(exportLink(a))
    expect((await app.request(`${good.pathname}${good.search}`)).status).toBe(200)
    const sig = good.searchParams.get('sig')!
    const exp = good.searchParams.get('exp')!
    const tampered = `${good.pathname}?exp=${exp}&sig=${sig.slice(0, -2)}xx`
    expect((await app.request(tampered)).status).toBe(403)
    expect((await app.request(`/api/publisher/exports/${b}/file?exp=${exp}&sig=${sig}`)).status).toBe(403)
    expect((await app.request(`${good.pathname}?exp=${Number(exp) + 60}&sig=${sig}`)).status).toBe(403)
    expect(verifyExport(a, exp, sig)).toBe(true)
    // storage that hands out its own links (S3) is still served from here: Publisher refuses a redirect
    const storage = ctx().storage as { presignGet?: unknown }
    storage.presignGet = async () => 'https://bucket.example/signed'
    try {
      const res = await app.request(`${good.pathname}${good.search}`)
      expect(res.status).toBe(200)
      expect(res.headers.get('location')).toBeNull()
      expect(Buffer.from(await res.arrayBuffer()).equals(VIDEO)).toBe(true)
    } finally {
      delete storage.presignGet
    }
    expect(verifyExport(a, exp, sig, (Number(exp) + 1) * 1000)).toBe(false)
  })
})

describe('what is coming up there (step 24c)', () => {
  const at = (h: number) => new Date(Date.UTC(2026, 11, 20, h)).toISOString()
  const QUEUE = {
    days: 14,
    timeZone: 'Europe/London',
    calendar: `${PUB}/social/calendar`,
    scheduled: [
      { id: 'p2', at: at(15), words: 'Later', networks: ['linkedin'], state: 'scheduled', fromProducer: null, url: `${PUB}/social/p2/edit` },
      { id: 'p1', at: at(9), words: '“Ship it.” — Sam', networks: ['instagram', 'linkedin'], state: 'scheduled', fromProducer: 'producer:ex_abc:pictures:set_1', url: `${PUB}/social/p1/edit`, accountId: 'secret' },
      { id: 'p3', at: at(10), words: 'Elsewhere', networks: ['x'], state: 'scheduled', fromProducer: null, url: 'https://evil.example/p3' },
      { id: 'p4', at: null, words: 'No time', networks: [], state: 'scheduled', fromProducer: null, url: `${PUB}/social/p4/edit` },
    ],
    waiting: [{ id: 'w1', at: null, words: 'Held', networks: ['threads'], state: 'waiting', fromProducer: 'producer:ex_abc', url: `${PUB}/social/approvals?open=w1` }],
  }

  it('a space not connected says so, and asks nobody', async () => {
    const other = ((await client.json('POST', '/api/workspaces', { name: 'Quiet team' })).body as { id: string }).id
    const r = await client.json('GET', `/api/publisher/spaces/${other}/queue`)
    expect(r.body).toEqual({ connected: false })
    expect(seen).toEqual([])
  })

  it('reads Publisher’s queue with the token, keeps only what is safe, sorted, and asks at most once a minute', async () => {
    await connect()
    seen = []
    answer = () => json(200, QUEUE)
    const r = await viewer.json<{ scheduled: Array<{ id: string; at: number; exportId: string | null }>; waiting: unknown[]; timeZone: string }>('GET', `/api/publisher/spaces/${workspaceId}/queue`)
    expect(r.status).toBe(200)
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ method: 'GET', url: `${PUB}/api/v1/social-posts/queue?days=14`, auth: `Bearer ${TOKEN}` })
    // the other site's link and the scheduled post with no time are dropped; account ids never pass
    expect(r.body.scheduled.map((p) => p.id)).toEqual(['p1', 'p2'])
    expect(r.body.scheduled[0]).toEqual({ id: 'p1', at: Date.parse(at(9)), words: '“Ship it.” — Sam', networks: ['instagram', 'linkedin'], state: 'scheduled', exportId: 'ex_abc', url: `${PUB}/social/p1/edit` })
    expect(r.body.waiting).toEqual([{ id: 'w1', at: null, words: 'Held', networks: ['threads'], state: 'waiting', exportId: 'ex_abc', url: `${PUB}/social/approvals?open=w1` }])
    expect(r.body.timeZone).toBe('Europe/London')
    await viewer.json('GET', `/api/publisher/spaces/${workspaceId}/queue`)
    expect(seen).toHaveLength(1)
    await viewer.json('GET', `/api/publisher/spaces/${workspaceId}/queue?fresh=1`)
    expect(seen).toHaveLength(2)
  })

  it('an older Publisher, and a refusal, are said in words', async () => {
    answer = () => json(404, { error: 'Not found' })
    const r = await client.json<{ connected: boolean; error: string }>('GET', `/api/publisher/spaces/${workspaceId}/queue?fresh=1`)
    expect(r.body).toEqual({ connected: true, error: 'Publisher at this address doesn’t share its queue yet. It needs updating.' })
    answer = () => json(401, { error: 'no' })
    const r2 = await client.json<{ error: string }>('GET', `/api/publisher/spaces/${workspaceId}/queue?fresh=1`)
    expect(r2.body.error).toContain('refused the token')
  })
})
