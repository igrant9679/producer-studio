// Image templates (roadmap step 27), mounted at /api/workspaces: Templates → Images shows step 24's quote card and
// carousel layouts in the space's own brand (its colours, fonts and logo), with sample words, as places to start. The
// pictures are drawn by the same code as the real ones (render/postPictures.ts), once per brand look and size, and kept
// in storage; a change to the brand kit draws them again. Real pictures are made from an export's own words
// (Exports & sharing → Pictures), so a template is a look to start from, not a file to fill in.
//   GET /:id/picture-templates?size=portrait   the layouts, each with its pictures' addresses (any member)
//   GET /:id/picture-templates/:look/:file     one picture (any member)
import crypto from 'node:crypto'
import fs from 'node:fs'
import { Hono } from 'hono'
import { PICTURE_KIND_NAMES, PICTURE_SIZES, PICTURE_SIZE_LIST, KIND_SIZES, type PictureSize } from '@producer/core'
import { brandLook } from '../ai/thumbnails'
import { type AppEnv, requireUser } from '../auth'
import { ctx } from '../context'
import { HttpError, notFound, requireRole } from '../http'
import { drawPictures, type Slide } from '../render/postPictures'
import { tmpDir } from '../services/assets'

export const pictureTemplateRoutes = new Hono<AppEnv>()

/** Bumped when the layouts or their sample words change, so kept pictures are drawn again. */
const LAYOUTS_VERSION = 1

/** The sample words: what a quote card and a carousel look like, never presented as anything the person said. */
export function sampleSlides(name: string): { quote: Slide[]; carousel: Slide[] } {
  return {
    quote: [{ kind: 'quote', text: 'Your best line from the video goes here, in your own words.', by: name || 'Your name' }],
    carousel: [
      { kind: 'cover', text: 'Three things from the video', of: 5 },
      { kind: 'point', n: 1, of: 5, heading: 'A short heading', quote: 'And the line from the video that says it.' },
      { kind: 'end', text: 'Watch the whole video', of: 5 },
    ],
  }
}

export interface PictureTemplate {
  id: 'quote' | 'carousel'
  name: string
  about: string
  sizes: PictureSize[]
  /** The size its pictures are shown in, and theirs in pixels. */
  size: PictureSize
  width: number
  height: number
  /** The pictures, in order: the card, or a carousel's cover, a point and its end. */
  pictures: string[]
}

/** A carousel is made portrait or square only: asked for another size, it is shown portrait. */
const sizeFor = (kind: 'quote' | 'carousel', size: PictureSize): PictureSize => (KIND_SIZES[kind].includes(size) ? size : 'portrait')

const drawing = new Map<string, Promise<void>>()
const keyOf = (ws: string, look: string, file: string) => `ws/${ws}/picture-templates/${look}/${file}`

/** Draw the pictures for this look unless they are kept already (one drawing at a time per look). */
async function ensureDrawn(ws: string, look: string, size: PictureSize, b: Awaited<ReturnType<typeof brandLook>>): Promise<void> {
  if (await ctx().storage.stat(keyOf(ws, look, 'carousel-3.jpg'))) return
  const running = drawing.get(look)
  if (running) return running
  const p = (async () => {
    const s = sampleSlides(b.name)
    for (const kind of ['quote', 'carousel'] as const) {
      const out = await drawPictures({ size: sizeFor(kind, size), code: { slides: s[kind], base: b.base, accent: b.accent, name: b.name }, images: { logo: b.logo }, fonts: b.fonts })
      for (let n = 0; n < out.length; n++) await ctx().storage.put(keyOf(ws, look, `${kind}-${n + 1}.jpg`), out[n].jpg, { contentType: 'image/jpeg' })
    }
  })().finally(() => drawing.delete(look))
  drawing.set(look, p)
  return p
}

pictureTemplateRoutes.get('/:id/picture-templates', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('id')
  await requireRole(u.id, ws, 'viewer')
  const asked = c.req.query('size') as PictureSize | undefined
  const size: PictureSize = asked && PICTURE_SIZE_LIST.includes(asked) ? asked : 'portrait'
  const work = tmpDir('picture-templates')
  try {
    const b = await brandLook(ws, undefined, work)
    const look = crypto
      .createHash('sha256')
      .update(JSON.stringify({ v: LAYOUTS_VERSION, size, base: b.base, accent: b.accent, fonts: b.fonts, name: b.name, logo: b.logo ? crypto.createHash('sha256').update(b.logo).digest('hex') : null }))
      .digest('hex')
      .slice(0, 24)
    try {
      await ensureDrawn(ws, look, size, b)
    } catch (err) {
      throw new HttpError(503, 'server', `The templates couldn’t be drawn just now (${err instanceof Error ? err.message : 'unknown'}). Try again in a moment.`)
    }
    const url = (kind: string, n: number) => `/api/workspaces/${encodeURIComponent(ws)}/picture-templates/${look}/${kind}-${n}.jpg`
    const shown = (kind: 'quote' | 'carousel') => ({ size: sizeFor(kind, size), width: PICTURE_SIZES[sizeFor(kind, size)].width, height: PICTURE_SIZES[sizeFor(kind, size)].height })
    const templates: PictureTemplate[] = [
      { id: 'quote', name: PICTURE_KIND_NAMES.quote, about: 'One line from your video, big, in your colours and fonts, with your logo or name. A still from the video can go behind it.', sizes: KIND_SIZES.quote, ...shown('quote'), pictures: [url('quote', 1)] },
      { id: 'carousel', name: PICTURE_KIND_NAMES.carousel, about: 'A cover, a slide for each point with the line that says it, and an end that sends people to the video.', sizes: KIND_SIZES.carousel, ...shown('carousel'), pictures: [1, 2, 3].map((n) => url('carousel', n)) },
    ]
    return c.json({ size, brand: { name: b.name, colors: [b.base, b.accent], fonts: b.fonts, logo: !!b.logo }, templates })
  } finally {
    fs.rmSync(work, { recursive: true, force: true })
  }
})

pictureTemplateRoutes.get('/:id/picture-templates/:look/:file', async (c) => {
  const u = requireUser(c)
  const ws = c.req.param('id')
  await requireRole(u.id, ws, 'viewer')
  const look = c.req.param('look')
  const file = c.req.param('file')
  if (!/^[a-f0-9]{24}$/.test(look) || !/^(quote|carousel)-\d\.jpg$/.test(file)) throw notFound('No such picture')
  const key = keyOf(ws, look, file)
  if (!(await ctx().storage.stat(key))) throw notFound('No such picture')
  const chunks: Buffer[] = []
  for await (const chunk of await ctx().storage.getStream(key)) chunks.push(chunk as Buffer)
  return c.body(Buffer.concat(chunks), 200, { 'content-type': 'image/jpeg', 'cache-control': 'private, max-age=31536000, immutable' })
})
