// Image templates (roadmap step 27): Templates → Images shows the quote card and carousel layouts drawn in the space's
// brand, by the pictures' own code, kept once per look. Drawn in the sandboxed browser when this machine has Chrome, by
// a stand-in painter otherwise (the route's path still runs).
import fs from 'node:fs'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import sharp from 'sharp'
import { ctx } from '../context'
import { PICTURES } from '../render/postPictures'
import { type Client, setup, signup } from './helpers'

let app: Awaited<ReturnType<typeof setup>>['app']
let client: Client
let ws = ''
let painted = 0
const realPaint = PICTURES.paint

async function standInPaint(_code: string, env: { width: number; height: number }, times: number[]): Promise<Buffer[]> {
  return Promise.all(times.map((_, i) => sharp({ create: { width: env.width, height: env.height, channels: 3, background: i % 2 ? '#000000' : '#202840' } }).png().toBuffer()))
}

beforeAll(async () => {
  const t = await setup()
  app = t.app
  const chrome = !!ctx().config.chromePath && fs.existsSync(ctx().config.chromePath!)
  const paint = chrome ? realPaint : (standInPaint as typeof PICTURES.paint)
  PICTURES.paint = (async (...a: Parameters<typeof PICTURES.paint>) => {
    painted++
    return paint(...a)
  }) as typeof PICTURES.paint
  const u = await signup(app, 'Templates')
  client = u.client
  ws = u.workspaceId
}, 120_000)

afterAll(() => {
  PICTURES.paint = realPaint
})

describe('image templates', () => {
  it('draws the quote card and the carousel in the space’s brand, once per look and size', async () => {
    const r = await client.json('GET', `/api/workspaces/${ws}/picture-templates`)
    expect(r.status).toBe(200)
    expect(r.body.size).toBe('portrait')
    expect(r.body.templates.map((t: { id: string; pictures: string[] }) => [t.id, t.pictures.length])).toEqual([['quote', 1], ['carousel', 3]])
    expect(painted).toBe(2)
    const pic = await client.req('GET', r.body.templates[1].pictures[0])
    expect(pic.status).toBe(200)
    expect(pic.headers.get('content-type')).toBe('image/jpeg')
    const meta = await sharp(Buffer.from(await pic.arrayBuffer())).metadata()
    expect([meta.width, meta.height]).toEqual([1080, 1350])
    // kept: asked again, nothing is drawn
    expect((await client.json('GET', `/api/workspaces/${ws}/picture-templates`)).body).toEqual(r.body)
    expect(painted).toBe(2)
    // a new brand colour is a new look
    expect((await client.json('PUT', `/api/workspaces/${ws}/brand`, { name: 'Northwind', colors: ['#0b1830', '#ff5a5f'], fonts: { headline: 'Inter', body: 'Inter' } })).status).toBe(200)
    const again = await client.json('GET', `/api/workspaces/${ws}/picture-templates`)
    expect(again.body.brand).toMatchObject({ name: 'Northwind', colors: ['#0b1830', '#ff5a5f'] })
    expect(again.body.templates[0].pictures[0]).not.toBe(r.body.templates[0].pictures[0])
    expect(painted).toBe(4)
  })

  it('shows a carousel portrait when a size it isn’t made in is asked for', async () => {
    const r = await client.json('GET', `/api/workspaces/${ws}/picture-templates?size=landscape`)
    expect(r.body.templates.map((t: { id: string; size: string }) => [t.id, t.size])).toEqual([['quote', 'landscape'], ['carousel', 'portrait']])
    expect(r.body.templates[0]).toMatchObject({ width: 1600, height: 900 })
  })

  it('is the space’s own: another person can’t see it, and only its pictures are served', async () => {
    const r = await client.json('GET', `/api/workspaces/${ws}/picture-templates`)
    const other = await signup(app, 'Someone else')
    expect((await other.client.json('GET', `/api/workspaces/${ws}/picture-templates`)).status).toBe(404)
    expect((await other.client.req('GET', r.body.templates[0].pictures[0])).status).toBe(404)
    expect((await client.req('GET', `/api/workspaces/${ws}/picture-templates/${'a'.repeat(24)}/../../x.jpg`)).status).toBe(404)
    expect((await client.req('GET', `/api/workspaces/${ws}/picture-templates/${'a'.repeat(24)}/quote-1.jpg`)).status).toBe(404)
  })
})
