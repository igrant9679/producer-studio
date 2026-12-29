// Producer shows itself (roadmap step 38): the screen's timeline worked out by code; an operator makes a demo, watches
// it, and chooses whether Producer's first screen shows it; three need a recording, whose person agreed; the month's
// AI is capped; members see only what is shown; the demos' space counts for nobody. The making itself (a browser, a
// voice and an export) is stood in for here; it is run for real on a computer and on the live site.
import { eq } from 'drizzle-orm'
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DemosView, ShownDemo } from '@producer/core'
import { ctx } from '../context'
import { assets, auditLog, jobs, platformSettings, usageDaily } from '../db/schema'
import { DEMO_SPACE } from '../demos/ids'
import { ZOOM_MAX, frameAt, planScreen, zoomBox, type Act } from '../demos/timeline'
import { setup, signup, type Client, type TestEnv } from './helpers'

const made = vi.hoisted(() => ({ fail: undefined as string | undefined, hold: undefined as Promise<void> | undefined, calls: [] as string[] }))
vi.mock('../demos/make', async (load) => {
  const real = await load<typeof import('../demos/make')>()
  return {
    ...real,
    makeDemo: vi.fn(async (demo: { id: string; parts: unknown[] }, o: { at: number; ctl: { stopped(): void; doing(w: string): void } }) => {
      made.calls.push(demo.id)
      o.ctl.doing('On the screen: pick')
      await made.hold
      o.ctl.stopped()
      if (made.fail) throw Object.assign(new Error(made.fail), { part: 'pick', pictured: false })
      const at = real.demoPrefix(demo.id, o.at)
      await ctx().storage.put(`${at}video.mp4`, Buffer.from('a video'))
      await ctx().storage.put(`${at}poster.jpg`, Buffer.from('a poster'))
      await ctx().storage.put(`${at}pick.png`, Buffer.from('a picture'))
      return { made: { id: demo.id, at: o.at, seconds: 41.2, bytes: 7, projectId: 'p_demo', checks: [{ what: 'It plays, with sound', ok: true }], stills: [{ id: 'pick', name: 'pick' }] } }
    }),
  }
})

const VIEW = { width: 1440, height: 810 }

describe('the screen’s timeline', () => {
  const acts: Act[] = [{ kind: 'show', pictures: [0] }, { kind: 'hold', weight: 1 }, { kind: 'move', x: 100, y: 100 }, { kind: 'press' }, { kind: 'show', pictures: [1] }, { kind: 'zoom', box: { x: 400, y: 200, width: 600, height: 300 } }, { kind: 'show', pictures: [2, 3, 4], each: 0.1 }, { kind: 'hold', weight: 3 }]

  it('takes the voice’s time, the spare shared among the holds by weight', () => {
    const p = planScreen(acts, 12, VIEW)
    expect(p.seconds).toBeCloseTo(12, 5)
    const holds = p.steps.filter((s) => s.act.kind === 'hold')
    expect(holds[1]!.seconds / holds[0]!.seconds).toBeCloseTo(3, 5)
    // never cut short: with no time to spare each hold still shows what is there
    expect(planScreen(acts, 1, VIEW).steps.filter((s) => s.act.kind === 'hold').every((s) => s.seconds >= 0.5)).toBe(true)
  })

  it('arrives where it presses, before it presses, and shows what came of it', () => {
    const p = planScreen(acts, 12, VIEW)
    const at = (kind: string) => p.steps.find((s) => s.act.kind === kind)!
    const press = at('press')
    expect(frameAt(p, press.at + 0.1)).toMatchObject({ x: 100, y: 100, picture: 0 })
    expect(frameAt(p, press.at + 0.1).press).not.toBeNull()
    const after = frameAt(p, press.at + press.seconds + 0.1)
    expect(after).toMatchObject({ picture: 1, under: 0, press: null })
    expect(after.mix).toBeGreaterThan(0)
    expect(frameAt(p, 11.9)).toMatchObject({ picture: 4, mix: 1 })
  })

  it('looks closer only so far, in the screen’s shape, never past its edge', () => {
    expect(zoomBox(null, VIEW)).toEqual({ x: 0, y: 0, ...VIEW })
    for (const b of [{ x: 1400, y: 780, width: 20, height: 20 }, { x: 0, y: 0, width: 1440, height: 810 }, { x: 300, y: 100, width: 700, height: 500 }]) {
      const z = zoomBox(b, VIEW)
      expect(z.width / z.height).toBeCloseTo(16 / 9, 5)
      expect(VIEW.width / z.width).toBeLessThanOrEqual(ZOOM_MAX + 1e-9)
      expect(z.x).toBeGreaterThanOrEqual(0)
      expect(z.x + z.width).toBeLessThanOrEqual(VIEW.width + 1e-6)
      expect(z.y + z.height).toBeLessThanOrEqual(VIEW.height + 1e-6)
    }
  })
})

let env: TestEnv
let O: { client: Client; workspaceId: string; email: string }
let M: { client: Client; workspaceId: string; email: string }
beforeAll(async () => {
  env = await setup()
  O = await signup(env.app, 'Olu Operator')
  M = await signup(env.app, 'Mo Member')
  ctx().config.operatorEmails = [O.email]
  ctx().config.chromePath ??= process.execPath
}, 60_000)
beforeEach(async () => {
  made.fail = undefined
  made.hold = undefined
  made.calls.length = 0
  await ctx().db.delete(usageDaily).where(eq(usageDaily.workspaceId, DEMO_SPACE))
})

const view = async () => (await O.client.json('GET', '/api/operator/demos')).body as DemosView
const settled = () => vi.waitFor(async () => expect((await view()).running).toBeUndefined(), { timeout: 10_000, interval: 50 })
const make = (...ids: string[]) => O.client.json('POST', '/api/operator/demos/make', { ids })
const recording = async (id: string, meta: Record<string, unknown> = {}, workspaceId = DEMO_SPACE) => {
  await ctx().db.insert(assets).values({ id, workspaceId, createdBy: 'u_x', mime: 'video/mp4', kind: 'video', name: 'My talk.mp4', status: 'ready', origin: 'upload', sourceKey: `ws/${id}.mp4`, sizeBytes: 5, meta: { duration: 118, width: 1920, height: 1080, hasAudio: true, ...meta }, createdAt: Date.now(), updatedAt: Date.now() } as typeof assets.$inferInsert)
  return id
}

describe('making them (Operator → Demo videos)', () => {
  it('is the operator’s: a member gets nothing', async () => {
    for (const [m, p] of [['GET', ''], ['POST', '/make'], ['POST', '/stop'], ['PUT', '/recording'], ['PUT', '/idea/shown'], ['GET', '/idea/video']] as const) expect((await M.client.json(m, `/api/operator/demos${p}`, m === 'GET' ? undefined : {})).status).toBe(404)
  })

  it('makes one, says what it cost and keeps its files, and is out of date when its screens change', async () => {
    const v = await view()
    expect(v).toMatchObject({ enabled: true, spaceId: DEMO_SPACE, capUsd: 10, monthUsd: 0 })
    expect(v.demos.map((d) => d.id)).toEqual(['cleanup', 'shorts', 'graphics', 'idea', 'brandkit'])
    expect((await make('brandkit')).status).toBe(200)
    await settled()
    const d = (await view()).demos.find((x) => x.id === 'brandkit')!
    expect(d).toMatchObject({ changed: false, made: { seconds: 41.2, projectId: 'p_demo' } })
    expect(d.made!.shown).toBeUndefined()
    const video = await O.client.req('GET', '/api/operator/demos/brandkit/video?download=1')
    expect(await video.text()).toBe('a video')
    expect(video.headers.get('content-disposition')).toContain('producer-brandkit.mp4')
    expect((await O.client.req('GET', '/api/operator/demos/brandkit/pick')).headers.get('content-type')).toBe('image/png')
    expect((await O.client.req('GET', '/api/operator/demos/brandkit/other')).status).toBe(404)
    // another version of the screens
    const [row] = await ctx().db.select().from(platformSettings).where(eq(platformSettings.key, 'demos'))
    const s = row!.value as { made: { brandkit: { code: string } } }
    s.made.brandkit.code = 'older'
    await ctx().db.update(platformSettings).set({ value: s as never }).where(eq(platformSettings.key, 'demos'))
    expect((await view()).demos.find((x) => x.id === 'brandkit')!.changed).toBe(true)
    expect((await ctx().db.select().from(auditLog).where(eq(auditLog.kind, 'operator.demos.make'))).length).toBeGreaterThan(0)
  })

  it('makes several one after another, the brand kit first, and refuses a second start meanwhile', async () => {
    let go = () => {}
    made.hold = new Promise((r) => (go = r))
    await make('idea', 'brandkit')
    await vi.waitFor(async () => expect(made.calls).toEqual(['brandkit']))
    expect((await view()).running).toMatchObject({ id: 'brandkit', doing: 'On the screen: pick', waiting: ['idea'] })
    expect((await make('idea')).status).toBe(409)
    go()
    await settled()
    expect(made.calls).toEqual(['brandkit', 'idea'])
  })

  it('waits for a member’s job', async () => {
    await ctx().db.insert(jobs).values({ id: 'j_member', workspaceId: M.workspaceId, userId: 'u_x', kind: 'export.render', status: 'running', input: {}, createdAt: Date.now(), updatedAt: Date.now() } as typeof jobs.$inferInsert)
    await make('idea')
    await vi.waitFor(async () => expect((await view()).running?.doing).toMatch(/members’ jobs/))
    expect(made.calls).toEqual([])
    await O.client.json('POST', '/api/operator/demos/stop', {})
    await ctx().db.delete(jobs).where(eq(jobs.id, 'j_member'))
    await vi.waitFor(async () => expect((await view()).running).toBeUndefined(), { timeout: 20_000, interval: 200 })
    expect((await view()).demos.find((d) => d.id === 'idea')!.failed?.error).toMatch(/Stopped: an operator stopped it/)
  }, 30_000)

  it('says where one stopped, keeps the one made before, and cancels what it left in the queue', async () => {
    made.fail = '“Polish the voice” didn’t come up on the screen.'
    await ctx().db.insert(jobs).values({ id: 'j_left', workspaceId: DEMO_SPACE, userId: 'u_x', kind: 'ai.tts', status: 'queued', input: {}, createdAt: Date.now(), updatedAt: Date.now() } as typeof jobs.$inferInsert)
    await make('brandkit')
    await settled()
    const d = (await view()).demos.find((x) => x.id === 'brandkit')!
    expect(d.failed).toMatchObject({ part: 'pick', error: made.fail })
    expect(d.made).toBeTruthy()
    expect((await ctx().db.select().from(jobs).where(eq(jobs.id, 'j_left')))[0]!.status).toBe('cancelled')
  })

  it('stops at the month’s limit before it spends', async () => {
    const cap = ctx().config.demosMonthlyUsd
    ctx().config.demosMonthlyUsd = 1
    await make('idea')
    await settled()
    ctx().config.demosMonthlyUsd = cap
    expect(made.calls).toEqual([])
    expect((await view()).demos.find((d) => d.id === 'idea')!.failed?.error).toMatch(/\$1\.00 .* doesn’t stretch/)
  })
})

describe('what the idea demo had to do without', () => {
  it('is read from the last time that video was put together, not from an earlier one or another', async () => {
    const { assembleNotes } = await vi.importActual<typeof import('../demos/make')>('../demos/make')
    const put = (id: string, projectId: string, createdAt: number, result: unknown, status = 'done') =>
      ctx().db.insert(jobs).values({ id, workspaceId: DEMO_SPACE, projectId, userId: 'u_x', kind: 'ai.produce.assemble', status, input: {}, result, createdAt, updatedAt: createdAt } as typeof jobs.$inferInsert)
    await put('j_n1', 'p_moon', 1000, { version: 2, notes: ['s02: no illustration found for “earth”, so a labelled circle stands in'] })
    await put('j_n2', 'p_moon', 500, { version: 1, notes: ['older'] })
    await put('j_n3', 'p_else', 1500, { version: 1, notes: ['another'] })
    expect(await assembleNotes('p_moon', 400)).toEqual([expect.stringContaining('earth')])
    expect(await assembleNotes('p_moon', 1200)).toEqual([])
    await put('j_n4', 'p_moon', 2000, { version: 3 })
    expect(await assembleNotes('p_moon', 400)).toEqual([])
  })
})

describe('the recording three of them use', () => {
  it('must be there, in the demos’ space, wide, long enough and agreed to', async () => {
    const no = await make('cleanup')
    expect(no.status).toBe(409)
    expect((no.body as { error: string }).error).toMatch(/needs your recording/)
    const put = (assetId: string, agreed = true) => O.client.json('PUT', '/api/operator/demos/recording', { assetId, agreed })
    expect((await put(await recording('a_elsewhere', {}, M.workspaceId))).status).toBe(404)
    expect((await put(await recording('a_short', { duration: 20 }))).status).toBe(400)
    const good = await recording('a_talk')
    expect((await put(good, false)).status).toBe(400)
    expect((await put(good)).status).toBe(200)
    expect((await view()).recording).toEqual({ assetId: 'a_talk', name: 'My talk.mp4', seconds: 118 })
    expect((await make('cleanup')).status).toBe(200)
    await settled()
    expect(made.calls).toEqual(['cleanup'])
  })
})

describe('what members see', () => {
  it('nothing until an operator shows it, then the video and its poster and no more', async () => {
    const shown = async () => ((await M.client.json('GET', '/api/demos')).body as { demos: ShownDemo[] }).demos
    expect(await shown()).toEqual([])
    expect((await M.client.req('GET', '/api/demos/cleanup/video')).status).toBe(404)
    expect((await O.client.json('PUT', '/api/operator/demos/shorts/shown', { shown: true })).status).toBe(404)
    await O.client.json('PUT', '/api/operator/demos/cleanup/shown', { shown: true })
    expect(await shown()).toMatchObject([{ id: 'cleanup', title: 'Clean up a recording', seconds: 41.2 }])
    expect(await (await M.client.req('GET', '/api/demos/cleanup/video')).text()).toBe('a video')
    expect((await M.client.req('GET', '/api/demos/cleanup/pick')).status).toBe(404)
    expect((await env.app.request('/api/demos')).status).toBe(401)
    // made again, it stays shown
    await make('cleanup')
    await settled()
    expect(await shown()).toHaveLength(1)
    await O.client.json('PUT', '/api/operator/demos/cleanup/shown', { shown: false })
    expect(await shown()).toEqual([])
  })

  it('on the demos’ own screens the lists show only uploads, not what earlier demos left', async () => {
    const { Caller } = await import('../rehearsal/space')
    await ctx().db.insert(assets).values({ id: 'a_left', workspaceId: DEMO_SPACE, createdBy: 'u_x', mime: 'video/mp4', kind: 'video', name: 'Demo screen: idea', status: 'ready', origin: 'demo', sourceKey: 'ws/a_left.mp4', meta: {}, createdAt: Date.now(), updatedAt: Date.now() } as typeof assets.$inferInsert)
    const names = async (c: Client) => ((await c.json('GET', `/api/assets?workspaceId=${DEMO_SPACE}&kind=video`)).body.items as Array<{ asset: { name: string } }>).map((a) => a.asset.name)
    const { token } = await Caller.openWithToken('u_demos', 1)
    const D = Object.assign(Object.create(Object.getPrototypeOf(O.client)), O.client, { cookie: `ps_session=${token}` }) as Client
    expect(await names(D)).not.toContain('Demo screen: idea')
    expect(await names(D)).toContain('My talk.mp4')
    expect(await names(O.client)).toContain('Demo screen: idea')
  })

  it('the demos’ browser reaches a bucket only through this server; a member still goes straight to it', async () => {
    const { Caller } = await import('../rehearsal/space')
    const { token } = await Caller.openWithToken('u_demos', 1)
    const D = Object.assign(Object.create(Object.getPrototypeOf(O.client)), O.client, { cookie: `ps_session=${token}` }) as Client
    const store = ctx().storage
    const was = { presignPut: store.presignPut, presignGet: store.presignGet }
    store.presignPut = async (key) => `https://bucket.test/put/${key}`
    store.presignGet = async (key) => `https://bucket.test/get/${key}`
    try {
      const png = new Uint8Array([137, 80, 78, 71])
      const ticket = async (c: Client, workspaceId: string) => (await c.json('POST', '/api/uploads', { workspaceId, filename: 'logo.png', mime: 'image/png', size: png.length })).body as { assetId: string; url: string }
      const own = await ticket(D, DEMO_SPACE)
      expect(own.url).toBe(`/api/uploads/${own.assetId}/data`)
      expect((await D.req('PUT', own.url, png, { 'content-type': 'image/png' })).status).toBe(200)
      expect((await ticket(M.client, M.workspaceId)).url).toMatch(/^https:\/\/bucket\.test\/put\//)
      // the operator looking at the demos' space is on the website's own address
      expect((await ticket(O.client, DEMO_SPACE)).url).toMatch(/^https:\/\/bucket\.test\/put\//)
      // what it plays, too: a colour look and a level are worked out in the browser, which another origin forbids
      await ctx().db.update(assets).set({ status: 'ready' }).where(eq(assets.id, own.assetId))
      const played = await D.req('GET', `/api/media/${own.assetId}/source`)
      expect(played.status).toBe(200)
      expect(new Uint8Array(await played.arrayBuffer())).toEqual(png)
      expect((await O.client.req('GET', `/api/media/${own.assetId}/source`)).status).toBe(302)
    } finally {
      Object.assign(store, was)
    }
  })

  it('the demos’ space isn’t counted on Live site, nor held to a member’s limits', async () => {
    const { liveSite } = await import('../services/liveSite')
    const counts = async () => JSON.stringify((await liveSite()).weeks.map(({ from, to, ...w }) => (void [from, to], w)))
    const before = await counts()
    await ctx().db.insert(jobs).values({ id: 'j_house', workspaceId: DEMO_SPACE, userId: 'u_x', kind: 'export.render', status: 'done', input: {}, createdAt: Date.now(), updatedAt: Date.now() } as typeof jobs.$inferInsert)
    expect(await counts()).toBe(before)
    const { assertStorageRoom } = await import('../limits')
    const l = ctx().config.limits
    const was = l.storageBytesPerWorkspace
    l.storageBytesPerWorkspace = 10
    await expect(assertStorageRoom(M.workspaceId, 1000)).rejects.toThrow(/storage/)
    await expect(assertStorageRoom(DEMO_SPACE, 1000)).resolves.toBeUndefined()
    l.storageBytesPerWorkspace = was
  })
})
