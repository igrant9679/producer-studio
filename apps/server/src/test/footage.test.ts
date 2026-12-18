// Find it in your footage (roadmap step 17): clips looked at behind everything else, searched by what they show, what is
// said and their names, and used for cutaways before stock. The picture model is a stand-in that only knows colours (a
// search for "red" finds red pictures); ffmpeg, the sampling, the index and the search are real.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { and, eq } from 'drizzle-orm'
import { type FootageSearch, type FootageStatus, createVideoItem } from '@producer/core'
import { ctx } from '../context'
import { assets, footageIndex, projects } from '../db/schema'
import { STOCK } from '../ai/stock-check'
import { getJob } from '../jobs/queue'
import { inlineContext } from '../jobs/worker'
import { type CutawayResult, cutawayJob } from '../media/cutaway'
import { LOOK_DIM, LOOK_MODEL, LOOK_SIDE, type Looker, gridOf, lookStep, lookThrough, looksSame, packVectors, scoresOf, setLookerForTests, shownTimes, unpackVectors } from '../media/look'
import { processAsset } from '../media/process'
import { ffmpeg } from '../media/proc'
import { type AssetRow, createAssetFromFile } from '../services/assets'
import { claimClip, footageStatus, footageToUse, lookAtClip, ownFootageFor, searchFootage, setLookElsewhere, startLooking, stopLooking } from '../services/footage-index'
import { assetDoc } from '../dto'
import { type Client, setup, signup } from './helpers'

const COLOURS = ['red', 'green', 'blue']
const dims = (rgb: number[]) => {
  const v = new Float32Array(LOOK_DIM)
  const n = Math.hypot(...rgb) || 1
  rgb.forEach((x, i) => (v[i] = x / n))
  return v
}
let looks = 0
let texts: string[] = []
let failing = false
const colours: Looker = {
  text: async (words) => {
    if (failing) throw new Error('out of memory')
    texts.push(words)
    return dims(COLOURS.map((c) => (words.toLowerCase().includes(c) ? 1 : 0)))
  },
  pictures: async (file, count) => {
    if (failing) throw new Error('out of memory')
    looks += count
    const b = fs.readFileSync(file)
    expect(b.length).toBe(count * LOOK_SIDE * LOOK_SIDE * 3)
    return Array.from({ length: count }, (_, k) => {
      const at = (k * LOOK_SIDE * LOOK_SIDE + (LOOK_SIDE * LOOK_SIDE) / 2 + LOOK_SIDE / 2) * 3
      return dims([b[at], b[at + 1], b[at + 2]])
    })
  },
}

const real = { ...STOCK }
let client: Client
let viewer: Client
let stranger: Client
let ws = ''
let userId = ''
let work = ''
let project = ''
const signal = new AbortController().signal

/** A clip of plain colours, each for some seconds. */
async function film(name: string, parts: Array<[string, number]>): Promise<string> {
  const file = path.join(work, name)
  const inputs = parts.flatMap(([c, s]) => ['-f', 'lavfi', '-i', `color=c=${c}:size=320x180:rate=24:duration=${s}`])
  await ffmpeg(['-y', '-v', 'error', ...inputs, '-filter_complex', `${parts.map((_, i) => `[${i}:v]`).join('')}concat=n=${parts.length}:v=1[v]`, '-map', '[v]', '-pix_fmt', 'yuv420p', '-c:v', 'libx264', file])
  return file
}
async function clip(name: string, parts: Array<[string, number]>, o: { workspaceId?: string; origin?: string } = {}): Promise<AssetRow> {
  const row = await createAssetFromFile({ workspaceId: o.workspaceId ?? ws, userId, filePath: await film(name, parts), name, mime: 'video/mp4', kind: 'video', origin: o.origin ?? 'upload' })
  return processAsset(row.id, inlineContext({ id: `j_${row.id}`, kind: 'asset.process', workspaceId: row.workspaceId, userId, projectId: null, input: {} }))
}
const row = async (id: string) => (await ctx().db.select().from(footageIndex).where(eq(footageIndex.assetId, id)))[0]
/** Look at everything waiting, the way the loop does. */
async function lookAll() {
  const done: string[] = []
  for (let a = await claimClip(); a; a = await claimClip()) {
    expect(await lookAtClip(a, { signal })).toBe('done')
    done.push(a.id)
  }
  return done
}
const search = async (q: string, c: Client = client, workspaceId = ws) => (await c.json<FootageSearch>('GET', `/api/footage/search?workspaceId=${workspaceId}&q=${encodeURIComponent(q)}`)).body
const seen = (r: FootageSearch) => r.moments.filter((m) => m.why === 'seen').map((m) => ({ id: m.asset.asset.id, at: m.at, end: m.end }))

beforeAll(async () => {
  const t = await setup()
  work = path.join(ctx().config.dataDir, 'footage-test')
  fs.mkdirSync(work, { recursive: true })
  const u = await signup(t.app, 'Footage')
  client = u.client
  userId = (await client.json<{ user: { id: string } }>('GET', '/api/auth/me')).body.user.id
  ws = ((await client.json('POST', '/api/workspaces', { name: 'Footage team' })).body as { id: string }).id
  project = (await client.json<{ project: { id: string } }>('POST', '/api/projects', { workspaceId: ws, name: 'Talk', width: 1280, height: 720 })).body.project.id
  const v = await signup(t.app, 'Viewer')
  viewer = v.client
  const inv = await client.json('POST', `/api/workspaces/${ws}/invites`, { email: v.email, role: 'viewer' })
  expect((await viewer.json('POST', `/api/invites/${inv.body.inviteUrl.split('/invite/')[1]}/accept`)).status).toBe(200)
  stranger = (await signup(t.app, 'Stranger')).client
}, 120_000)
beforeEach(async () => {
  setLookerForTests(colours)
  failing = false
  looks = 0
  texts = []
  await ctx().db.delete(assets).where(eq(assets.workspaceId, ws))
})
afterEach(() => void Object.assign(STOCK, real))
afterAll(() => void setLookerForTests(null))

describe('what is kept of a clip', () => {
  it('samples a short clip closely, a long one less, an endless one no more than 900 times', () => {
    expect([8, 60, 600, 3600].map(lookStep)).toEqual([0.5, 1, 2, 4])
    expect(10 * 3600 / lookStep(10 * 3600)).toBeLessThanOrEqual(900)
  })
  it('a small move is the same picture, another scene is not', () => {
    const flat = (v: number) => new Uint8Array(LOOK_SIDE * LOOK_SIDE * 3).fill(v)
    const a = flat(100)
    const moved = flat(100)
    // a hand: one corner of the picture changes
    for (let y = 0; y < 28; y++) for (let x = 0; x < 28; x++) moved.fill(220, (y * LOOK_SIDE + x) * 3, (y * LOOK_SIDE + x) * 3 + 3)
    expect(looksSame(gridOf(a), gridOf(moved))).toBe(true)
    expect(looksSame(gridOf(a), gridOf(flat(120)))).toBe(false)
    const half = flat(100)
    half.fill(160, 0, half.length / 4)
    expect(looksSame(gridOf(a), gridOf(half))).toBe(false)
  })
  it('the numbers survive being packed small', () => {
    const v = [dims([1, 2, 3]), dims([0.5, 0, 0.1])]
    const p = unpackVectors(packVectors(v))
    expect(scoresOf(v[0], p)[0]).toBeCloseTo(1, 3)
    expect(scoresOf(v[0], p)[1]).toBeCloseTo(v[0][0] * v[1][0] + v[0][2] * v[1][2], 2)
  })
  it('reads the pictures’ times from ffmpeg', () => {
    expect(shownTimes('[Parsed_showinfo_2 @ 0x1] n:   0 pts:  12 pts_time:0.5 duration: 1\n[Parsed_showinfo_2 @ 0x1] n:   1 pts: 24 pts_time:1.5 dur\nframe=2')).toEqual([0.5, 1.5])
  })
  it('a clip is a few stretches, each looked at once', async () => {
    const file = await film('three.mp4', [['red', 6], ['green', 5], ['blue', 4]])
    const r = await lookThrough({ file, work, duration: 15, signal })
    expect(r.sampled).toBeGreaterThanOrEqual(28)
    expect(r.looked).toBe(3)
    expect(r.spans).toHaveLength(3)
    expect(r.spans[0].from).toBe(0)
    expect(r.spans[0].to).toBeGreaterThan(5)
    expect(r.spans[1].from).toBeCloseTo(6, 0)
    expect(r.spans[2].to).toBeGreaterThan(14)
  }, 60_000)
  it('a shot running on from one part into the next is one stretch, and times stay the clip’s own', async () => {
    const file = await film('long.mp4', [['red', 50], ['blue', 20]]) // looked through in parts of 40 seconds
    const r = await lookThrough({ file, work, duration: 70, signal })
    expect(r.spans).toHaveLength(2)
    expect(r.spans[0].to).toBeGreaterThan(48)
    expect(r.spans[1].from).toBeGreaterThan(48)
    expect(r.spans[1].from).toBeLessThan(52)
    expect(r.spans[1].to).toBeGreaterThan(68)
  }, 60_000)
})

describe('looking at what is in a space', () => {
  it('looks at videos and pictures once each, not at exports or what is in the trash', async () => {
    const a = await clip('a.mp4', [['red', 4], ['blue', 4]])
    const out = await clip('export.mp4', [['red', 3]], { origin: 'render' })
    const binned = await clip('binned.mp4', [['red', 3]])
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, binned.id))
    expect((await footageStatus(ws)).waiting).toBe(1)
    expect(await lookAll()).toEqual([a.id])
    expect(await row(out.id)).toBeUndefined()
    const kept = await row(a.id)
    expect(kept).toMatchObject({ status: 'done', model: LOOK_MODEL, lockedBy: null, attempts: 1 })
    expect(kept.spans).toHaveLength(4)
    expect(await footageStatus(ws)).toMatchObject({ sees: true, looked: 1, waiting: 0 })
    expect(await claimClip()).toBeNull()
  }, 60_000)

  it('one at a time per clip; a server that went away is taken over, three tries at most', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    const now = Date.now()
    expect((await claimClip(now))?.id).toBe(a.id)
    expect(await claimClip(now + 60_000)).toBeNull()
    expect((await claimClip(now + 11 * 60_000))?.id).toBe(a.id)
    expect((await claimClip(now + 22 * 60_000))?.id).toBe(a.id)
    expect((await row(a.id)).attempts).toBe(3)
    expect(await claimClip(now + 33 * 60_000)).toBeNull()
  }, 60_000)

  it('a clip that can’t be looked at is tried again later, then left, and the space isn’t told to wait for it', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    failing = true
    for (let i = 0; i < 3; i++) {
      const got = await claimClip(Date.now() + i * 11 * 60_000)
      expect(got?.id).toBe(a.id)
      expect(await lookAtClip(got!, { signal })).toBe('error')
    }
    expect(await row(a.id)).toMatchObject({ status: 'error', attempts: 3, error: expect.stringContaining('out of memory') })
    expect(await claimClip(Date.now() + 60 * 60_000)).toBeNull()
    expect((await footageStatus(ws)).waiting).toBe(0)
  }, 60_000)

  it('a linked desktop leaves a clip whose file is only in the cloud, and asks again a day later (step 30a)', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    let here = false
    const asked: string[] = []
    setLookElsewhere(async (x, key) => (asked.push(`${x.id} ${key}`), !here))
    try {
      const now = Date.now()
      const got = await claimClip(now)
      expect(got?.id).toBe(a.id)
      const before = looks
      expect(await lookAtClip(got!, { signal })).toBe('away')
      expect(looks).toBe(before)
      expect(asked).toEqual([`${a.id} ${got!.proxyKey ?? got!.sourceKey}`])
      expect(await row(a.id)).toMatchObject({ status: 'away', attempts: 0, lockedBy: null })
      // not waiting for it here, and not asked about again until a day has passed
      expect((await footageStatus(ws)).waiting).toBe(0)
      expect(await claimClip(now + 60 * 60_000)).toBeNull()
      // its file has come down meanwhile: looked at as any other, on the first try
      here = true
      const again = await claimClip(Date.now() + 25 * 3600_000)
      expect(again?.id).toBe(a.id)
      expect(await lookAtClip(again!, { signal })).toBe('done')
      expect(await row(a.id)).toMatchObject({ status: 'done', attempts: 1 })
    } finally {
      setLookElsewhere(undefined)
    }
  }, 60_000)

  it('a deploy that stops it costs no try, and it is taken up again at once', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    const ac = new AbortController()
    const got = (await claimClip())!
    ac.abort()
    expect(await lookAtClip(got, { signal: ac.signal })).toBe('stopped')
    expect((await row(a.id)).attempts).toBe(0)
    expect(await lookAll()).toEqual([a.id])
  }, 60_000)

  it('a file replaced in place is looked at again, and what the old one showed is no longer found', async () => {
    const a = await clip('a.mp4', [['red', 4]])
    await lookAll()
    expect(seen(await search('red'))).toHaveLength(1)
    const late = await row(a.id)
    const b = await clip('b.mp4', [['blue', 4]])
    await ctx().db.update(assets).set({ sourceKey: b.sourceKey, proxyKey: b.proxyKey, sha256: b.sha256 }).where(eq(assets.id, a.id))
    expect(seen(await search('red'))).toEqual([])
    await lookAll()
    expect((await row(a.id)).sourceKey).not.toBe(late.sourceKey)
    expect(seen(await search('red'))).toEqual([])
    expect(seen(await search('blue')).map((m) => m.id).sort()).toEqual([a.id, b.id].sort())
  }, 60_000)

  it('a file replaced while it is being looked at doesn’t keep the old one’s pictures', async () => {
    const a = await clip('a.mp4', [['red', 4]])
    const got = (await claimClip())!
    await ctx().db.update(footageIndex).set({ lockedBy: 'another server' }).where(eq(footageIndex.assetId, a.id))
    await lookAtClip(got, { signal })
    expect((await row(a.id)).status).toBe('working')
  }, 60_000)

  it('the same file twice is looked at once', async () => {
    const a = await clip('a.mp4', [['red', 4]])
    await lookAll()
    const before = looks
    const [twin] = await ctx().db.insert(assets).values({ ...a, id: 'as_twin_footage', name: 'copy.mp4' }).returning()
    await lookAll()
    expect(looks).toBe(before)
    expect((await row(twin.id)).vectors).toBe((await row(a.id)).vectors)
    expect(seen(await search('red'))).toHaveLength(2)
  }, 60_000)

  it('goes with its clip when that is deleted for good', async () => {
    const a = await clip('a.mp4', [['red', 4]])
    await lookAll()
    await ctx().db.delete(assets).where(eq(assets.id, a.id))
    expect(await row(a.id)).toBeUndefined()
  }, 60_000)

  it('the loop finds them on its own, and stops when told', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    startLooking({ everyMs: 20, quietMs: 20 })
    for (let i = 0; i < 200 && (await row(a.id))?.status !== 'done'; i++) await new Promise((r) => setTimeout(r, 50))
    await stopLooking()
    expect((await row(a.id)).status).toBe('done')
    const b = await clip('b.mp4', [['red', 3]])
    await new Promise((r) => setTimeout(r, 150))
    expect(await row(b.id)).toBeUndefined()
  }, 60_000)
})

describe('searching it', () => {
  it('finds the moment, not only the clip; by what is said; by name', async () => {
    const a = await clip('holiday.mp4', [['red', 6], ['blue', 6]])
    const b = await clip('office.mp4', [['green', 5]])
    await lookAll()
    const words = (text: string) => ({ language: 'en', segments: [{ text: 'Hello there.', start: 0, end: 1, words: [] }, { text, start: 2.5, end: 4, words: [] }] })
    await ctx().db.update(assets).set({ meta: { ...b.meta, transcript: words('The price is 100% fair, says the BLUE team.') } as never }).where(eq(assets.id, b.id))
    const r = await search('blue')
    expect(seen(r)).toEqual([{ id: a.id, at: expect.closeTo(6, 0), end: expect.closeTo(12, 0) }])
    expect(r.moments.filter((m) => m.why === 'said')).toEqual([expect.objectContaining({ at: 2.5, end: 4, snippet: expect.stringContaining('BLUE team') })])
    // the record that comes back is a light one: no transcript in every result
    expect(JSON.stringify(r)).not.toContain('Hello there')
    expect((await search('holiday')).moments.map((m) => [m.why, m.asset.asset.id])).toEqual([['named', a.id]])
    // % is itself
    expect((await search('100% fair')).moments).toHaveLength(1)
    expect((await search('%')).moments.filter((m) => m.why !== 'said')).toEqual([])
    expect((await search('purple elephants')).moments).toEqual([])
  }, 60_000)

  it('a weak match is left out beside a strong one, and shown when it is all there is', async () => {
    const strong = await clip('poppies.mp4', [['red', 3]])
    const weak = await clip('lawn.mp4', [['0x60ff00', 3]])
    await lookAll()
    const found = async (q: string) => seen(await search(q)).map((m) => m.id)
    expect(await found('something red')).toEqual([strong.id])
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, strong.id))
    expect(await found('something red')).toEqual([weak.id])
  }, 60_000)

  it('asks the model in its own words, once for the same search', async () => {
    await clip('a.mp4', [['red', 3]])
    await lookAll()
    await search('find shots of a RED car and me')
    await search('find shots of a red car and me')
    expect(texts).toEqual(['a RED car and a person'])
  }, 60_000)

  it('says what it can’t find yet', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    await ctx().db.update(assets).set({ meta: { ...a.meta, hasAudio: true } }).where(eq(assets.id, a.id))
    const r = (await client.json<FootageStatus>('GET', `/api/footage?workspaceId=${ws}`)).body
    expect(r).toEqual({ sees: true, looked: 0, waiting: 1, unheard: 1, unheardIds: [a.id] })
  }, 60_000)

  it('a model that fails still leaves words and names to search, and says so', async () => {
    await clip('crimson harbour.mp4', [['red', 3]])
    await lookAll()
    failing = true
    const r = await search('crimson')
    expect(r.sees).toBe(false)
    expect(r.moments.map((m) => m.why)).toEqual(['named'])
    setLookerForTests(null)
    expect(await search('harbour')).toMatchObject({ sees: false, waiting: 0, moments: [expect.objectContaining({ why: 'named' })] })
  }, 60_000)

  it('is for the space’s own people, and only finds the space’s own clips', async () => {
    const a = await clip('a.mp4', [['red', 3]])
    await lookAll()
    expect(seen(await search('red', viewer)).map((m) => m.id)).toEqual([a.id])
    for (const url of [`/api/footage?workspaceId=${ws}`, `/api/footage/search?workspaceId=${ws}&q=red`]) expect([403, 404]).toContain((await stranger.json('GET', url)).status)
    const theirs = ((await stranger.json('POST', '/api/workspaces', { name: 'Elsewhere' })).body as { id: string }).id
    expect((await search('red', stranger, theirs)).moments).toEqual([])
    expect((await client.json('GET', `/api/footage/search?workspaceId=${ws}&q=${'x'.repeat(201)}`)).status).toBe(400)
    expect((await client.json('GET', '/api/footage/search?q=red')).status).toBe(400)
    await ctx().db.update(assets).set({ trashedAt: Date.now() }).where(eq(assets.id, a.id))
    expect((await search('red')).moments).toEqual([])
  }, 60_000)
})

describe('cutaways from it', () => {
  async function find(b: Record<string, unknown> = {}): Promise<CutawayResult> {
    const r = await client.json<{ id: string }>('POST', '/api/cutaways', { projectId: project, search: 'something red', seconds: 3, ...b })
    expect(r.status, JSON.stringify(r.body)).toBe(200)
    const job = (await getJob(r.body.id))!
    return cutawayJob(inlineContext({ id: job.id, kind: job.kind, workspaceId: job.workspaceId, userId: job.userId, projectId: job.projectId, input: job.input }))
  }
  const onTimeline = async (a: AssetRow) => {
    const [p] = await ctx().db.select().from(projects).where(eq(projects.id, project))
    const doc = structuredClone(p.doc)
    doc.assets[a.id] = assetDoc(a)
    doc.tracks.find((t) => t.main)!.items = [createVideoItem(assetDoc(a), 0)]
    await ctx().db.update(projects).set({ doc }).where(eq(projects.id, project))
  }
  const noStock = () => {
    STOCK.search = (async () => []) as typeof STOCK.search
    ctx().config.freeMedia = true
  }

  it('the moment that shows it, long enough, and another when asked; then says there is no more', async () => {
    const a = await clip('a.mp4', [['blue', 5], ['red', 6], ['green', 2], ['red', 2]])
    await lookAll()
    noStock()
    const r = await find({ source: 'own' })
    expect(r).toMatchObject({ source: 'own', asset: { id: a.id }, title: 'a.mp4' })
    expect(r.at).toBeGreaterThanOrEqual(5)
    expect(r.at! + 3).toBeLessThanOrEqual(11.3)
    expect(r.url).toBe(`own:${a.id}@${r.at}`)
    // the other red one is too short, and the same shot isn't "another"
    await expect(find({ source: 'own', avoid: [r.url] })).rejects.toThrow(/Nothing else in your own footage/)
    // it is their clip: nothing was copied
    expect(await ctx().db.select().from(assets).where(eq(assets.workspaceId, ws))).toHaveLength(1)
  }, 60_000)

  it('another is another shot of it, when one long moment holds several', async () => {
    const a = await clip('reds.mp4', [['red', 6], ['0xff6e00', 6]])
    await lookAll()
    noStock()
    const first = await find({ source: 'own' })
    const second = await find({ source: 'own', avoid: [first.url] })
    expect([first.asset.id, second.asset.id]).toEqual([a.id, a.id])
    expect(Math.abs(second.at! - first.at!)).toBeGreaterThanOrEqual(3)
    await expect(find({ source: 'own', avoid: [first.url, second.url] })).rejects.toThrow(/Nothing else in your own footage/)
  }, 60_000)

  it('never the recording being edited, nor another copy of it', async () => {
    const talk = await clip('talk.mp4', [['red', 8]])
    const [again] = await ctx().db.insert(assets).values({ ...talk, id: 'as_again_footage', name: 'talk again.mp4' }).returning()
    const [polished] = await ctx().db.insert(assets).values({ ...talk, id: 'as_polished_footage', sha256: 'other', meta: { ...talk.meta, derivedFrom: { assetId: talk.id } } as never }).returning()
    await lookAll()
    await onTimeline(polished)
    noStock()
    expect((await footageToUse(ws, { skip: [polished.id] })).skip.sort()).toEqual([talk.id, again.id, polished.id].sort())
    await expect(find({ source: 'own' })).rejects.toThrow(/Nothing in your own footage/)
    const broll = await clip('broll.mp4', [['red', 7]])
    await lookAll()
    expect((await find({ source: 'own' })).asset.id).toBe(broll.id)
  }, 90_000)

  it('the space’s AI has the last word; then stock, when asked for both', async () => {
    const a = await clip('a.mp4', [['red', 6]])
    await lookAll()
    ctx().config.freeMedia = true
    STOCK.search = (async () => [{ id: 's1', url: 'https://example/1', pageUrl: 'https://example/p/1', author: 'A', authorUrl: '', previewImage: '', duration: 8, width: 320, height: 180, kind: 'video', source: 'commons', licence: 'CC0' }]) as never
    STOCK.download = (async () => ({ file: await film('stock.mp4', [['red', 4]]), mime: 'video/mp4', provider: 'commons', model: 's1' })) as never
    const pictures: string[] = []
    STOCK.shows = async (o) => (pictures.push(path.basename(o.picture)), pictures.length === 1 ? { shows: false, reason: 'a plain wall' } : { shows: true, reason: 'red' })
    expect(await find({ source: 'auto' })).toMatchObject({ source: 'stock' })
    expect(pictures).toHaveLength(2)
    STOCK.shows = async () => ({ shows: true, reason: 'red' })
    expect(await find({ source: 'auto' })).toMatchObject({ source: 'own', asset: { id: a.id } })
    // a page opened before this says nothing: stock, as it always meant
    expect(await find()).toMatchObject({ source: 'stock' })
  }, 90_000)

  it('a picture of theirs, once; a stretch already on screen, not twice', async () => {
    const file = path.join(work, 'pic.png')
    await ffmpeg(['-y', '-v', 'error', '-f', 'lavfi', '-i', 'color=c=red:size=320x180', '-frames:v', '1', file])
    const made = await createAssetFromFile({ workspaceId: ws, userId, filePath: file, name: 'pic.png', mime: 'image/png', kind: 'image', origin: 'upload' })
    await processAsset(made.id, inlineContext({ id: 'j_pic', kind: 'asset.process', workspaceId: ws, userId, projectId: null, input: {} }))
    const a = await clip('a.mp4', [['red', 4]])
    await lookAll()
    const q = { workspaceId: ws, q: 'red', seconds: 3, skip: [] as string[] }
    expect((await ownFootageFor({ ...q, used: [] })).map((f) => f.asset.id).sort()).toEqual([a.id, made.id].sort())
    expect(await ownFootageFor({ ...q, used: [{ assetId: made.id, from: 0, to: 0 }, { assetId: a.id, from: 1, to: 3 }] })).toEqual([])
  }, 60_000)

  it('is offered only where something has been looked at', async () => {
    const own = async () => (await client.json<{ sources: { own: number } }>('GET', `/api/cutaways?workspaceId=${ws}`)).body.sources.own
    const a = await clip('a.mp4', [['red', 3]])
    expect(await own()).toBe(0)
    expect((await client.json('POST', '/api/cutaways', { projectId: project, search: 'something red', seconds: 3, source: 'own' })).status).toBe(404)
    await lookAll()
    expect(await own()).toBe(1)
    await ctx().db.delete(assets).where(and(eq(assets.id, a.id)))
  }, 60_000)
})
