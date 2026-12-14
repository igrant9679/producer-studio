// Graphics over footage, part 2a: where a graphic sits, when it shows, what it is drawn from, and how it goes on.
import { describe, expect, it } from 'vitest'
import type { Beat } from './beats'
import { addAsset, addItem, createProject, createVideoItem, evaluate, generateCaptions } from './index'
import { applyGraphics, graphicBox, graphicItems, placeBeats } from './overlays'
import { HOUSE_PALETTE } from './sceneStyle'
import type { Asset, TranscriptWord } from './types'

const W = { width: 1920, height: 1080 }
const V = { width: 1080, height: 1920 }

const inside = (b: { x: number; y: number; w: number; h: number }, c: { width: number; height: number }) =>
  b.x - b.w / 2 >= -c.width / 2 - 0.5 && b.x + b.w / 2 <= c.width / 2 + 0.5 && b.y - b.h / 2 >= -c.height / 2 - 0.5 && b.y + b.h / 2 <= c.height / 2 + 0.5

describe('where a graphic sits', () => {
  it('a panel in a third of the frame, on either side; a band low down; all inside the canvas', () => {
    const r = graphicBox(W, 'panel', 'right')
    const l = graphicBox(W, 'panel', 'left')
    expect(r.x).toBeGreaterThan(W.width / 4)
    expect(l.x).toBeCloseTo(-r.x, 5)
    expect(r.w).toBeLessThan(W.width * 0.4)
    const band = graphicBox(W, 'band', 'left')
    expect(band.y).toBeGreaterThan(0)
    expect(band.x).toBeLessThan(0)
    // portrait: a panel across the upper part, the side ignored
    const v = graphicBox(V, 'panel', 'left')
    expect(v.x).toBe(0)
    expect(v.y).toBeLessThan(0)
    for (const b of [r, l, band, v, graphicBox(V, 'band')]) expect(inside(b, b === v || b.w === V.width * 0.9 ? V : W)).toBe(true)
  })
})

const words = (text: string, from: number, step = 0.5): TranscriptWord[] => text.split(' ').map((w, i) => ({ w, start: from + i * step, end: from + i * step + 0.4 }))
const b = (id: string, start: number, end: number, graphic: Beat['graphic'], on = true): Beat => ({ id, start, end, graphic, why: '', on, from: 'ai' })

describe('when a graphic shows', () => {
  it('from just before its words, at least 4 s, never into the next graphic or past the recording; off ones skipped', () => {
    const ws = [...words('we grew forty percent', 10), ...words('first plan then build then ship it all', 30)]
    const placed = placeBeats(
      [b('a', 10, 11.9, { kind: 'stat', value: '40%', label: 'growth' }), b('x', 20, 21, { kind: 'term', text: 'off' }, false), b('c', 30, 33.9, { kind: 'list', items: ['plan', 'build', 'ship'] }), b('d', 35, 36, { kind: 'term', text: 'late' })],
      ws,
      38,
    )
    expect(placed.map((p) => p.beat.id)).toEqual(['a', 'c', 'd'])
    expect(placed[0].start).toBeCloseTo(9.8, 5)
    expect(placed[0].duration).toBeCloseTo(4, 5)
    // c would run to 1.5 s after its last word (35.4 s), but stops 0.4 s before d starts
    expect(placed[1].start + placed[1].duration).toBeCloseTo(34.6, 5)
    // d stops at the recording's end
    expect(placed[2].start + placed[2].duration).toBeCloseTo(38, 5)
    expect(placed[1].words.map((w) => w.w)).toEqual('first plan then build then ship it all'.split(' '))
    expect(placed[0].layout).toBe('panel')
    expect(placed[2].layout).toBe('band')
    expect(placed[0].side).toBe('right')
  })
})

describe('what a graphic is drawn from', () => {
  it('a card and the diagram, inside its box, each list item appearing as it is said, in the brand’s colours', () => {
    const ws = words('first plan then build and finally ship', 30)
    const [pb] = placeBeats([b('c', 30, 33.5, { kind: 'list', title: 'How we work', items: ['Plan', 'Build', 'Ship'] })], ws, 60)
    const parts = graphicItems(pb, W, HOUSE_PALETTE)
    const box = graphicBox(W, 'panel', 'right')
    const cardItem = parts[0].item as { fill: string; width: number; transform: { x: number } }
    expect(cardItem.fill).toBe(HOUSE_PALETTE.canvas)
    expect(cardItem.transform.x).toBeCloseTo(box.x, 0)
    for (const p of parts) {
      const t = (p.item as { transform: { x: number; y: number } }).transform
      expect(Math.abs(t.x - box.x)).toBeLessThanOrEqual(box.w / 2 + 1)
      expect(Math.abs(t.y - box.y)).toBeLessThanOrEqual(box.h / 2 + 1)
      expect(p.item.start).toBeGreaterThanOrEqual(pb.start - 1e-6)
      expect(p.item.start + p.item.duration).toBeLessThanOrEqual(pb.start + pb.duration + 1e-6)
    }
    const text = (s: string) => parts.find((p) => p.layer === 'text' && (p.item as { text?: string }).text?.includes(s))!.item
    expect(text('How we work')).toBeTruthy()
    // "build" is said at 31.5 s: its step appears then (a little before, as the full-screen diagrams do)
    expect(text('Build').start).toBeGreaterThan(31)
    expect(text('Build').start).toBeLessThan(31.8)
    expect(text('Ship').start).toBeGreaterThan(text('Build').start)
  })

  it('a band: a card, an accent bar and the words, left-aligned', () => {
    const [pb] = placeBeats([b('t', 5, 7, { kind: 'term', text: 'Retrieval-augmented generation', sub: 'RAG for short' })], words('it is called RAG', 5), 30)
    const parts = graphicItems(pb, W, HOUSE_PALETTE)
    expect(parts.map((p) => p.item.name)).toEqual(['Graphic · Retrieval-augmented generation', 'Accent bar', 'Retrieval-augmented generation', 'RAG for short'])
    expect((parts[1].item as { fill: string }).fill).toBe(HOUSE_PALETTE.accent)
    expect((parts[2].item as { style: { align: string } }).style.align).toBe('left')
  })

  it('the most a graphic may hold stays inside its panel, in text a phone can read, on every shape of canvas', () => {
    const long = (n: number) => Array.from({ length: n }, (_, i) => `Item ${i + 1} has quite a few words in it here`)
    const most: Beat['graphic'][] = [
      { kind: 'stat', value: '$1,250,000', label: 'raised from our members in the first year' },
      { kind: 'list', title: 'Five things to do every week', items: long(5) },
      { kind: 'compare', left: { title: 'The old way of work', points: long(3) }, right: { title: 'The new way of work', points: long(3) } },
      { kind: 'bars', title: 'Growth by quarter', items: [1, 2, 3, 4, 5, 6].map((v) => ({ label: `Quarter ${v} of year`, value: v * 10 })), unit: '%' },
      { kind: 'timeline', title: 'How we got here', items: [1, 2, 3, 4, 5].map((v) => ({ label: `Year ${v} label`, detail: 'Something happened that year too' })) },
    ]
    for (const canvas of [W, V, { width: 1280, height: 720 }])
      for (const layout of ['panel', 'screen'] as const)
      for (const g of most) {
        const [pb] = placeBeats([{ ...b('k', 5, 9, g), layout }], [], 30)
        const box = graphicBox(canvas, layout, 'right')
        // the whole screen's text is larger: its floor too
        const u = (Math.min(canvas.width, canvas.height) / 1080) * (layout === 'screen' ? 1.45 : 1)
        for (const p of graphicItems(pb, canvas, HOUSE_PALETTE).slice(1)) {
          const it = p.item as { transform: { x: number; y: number }; width?: number; height?: number; text?: string; style?: { fontSize: number; boxWidth?: number; lineHeight: number; uppercase?: boolean; letterSpacing: number } }
          const w = it.style ? (it.style.boxWidth ?? 0) : (it.width ?? 0)
          // a text block's height: its wrapped lines (by characters, a little generous) times the line height
          const st = it.style
          const lines = st ? (it.text ?? '').split('\n').reduce((n, para) => n + Math.max(1, Math.ceil((para.length * (st.fontSize * (st.uppercase ? 0.72 : 0.56) + Math.max(0, st.letterSpacing))) / (st.boxWidth ?? 1))), 0) : 0
          const h = it.style ? lines * it.style.fontSize * it.style.lineHeight : (it.height ?? 0)
          const where = `${canvas.width}x${canvas.height} ${layout} ${g.kind} ${p.item.name}`
          expect(Math.abs(it.transform.x - box.x) + w / 2, where).toBeLessThanOrEqual(box.w / 2 + 1)
          expect(Math.abs(it.transform.y - box.y) + h / 2, where).toBeLessThanOrEqual(box.h / 2 + 1)
          // never smaller than three quarters of 30 at 1080p: the smallest size, shrunk as far as fitting may go
          if (it.style) expect(it.style.fontSize, where).toBeGreaterThanOrEqual(Math.floor(30 * u * 0.75))
        }
      }
  })

  it('the whole screen: an opaque card over all of the footage, the same rows larger, a term among them', () => {
    const g: Beat['graphic'] = { kind: 'list', title: 'How we work', items: ['Plan', 'Build', 'Ship'] }
    const [panel] = placeBeats([b('p', 5, 9, g)], [], 30)
    const [screen] = placeBeats([{ ...b('s', 5, 9, g), layout: 'screen' }], [], 30)
    expect(graphicBox(W, 'screen')).toEqual({ x: 0, y: 0, w: W.width, h: W.height })
    const sp = graphicItems(screen, W, HOUSE_PALETTE)
    const cardItem = sp[0].item as { width: number; height: number; opacity: number; transform: { x: number; y: number } }
    expect([cardItem.width, cardItem.height, cardItem.opacity, cardItem.transform.x, cardItem.transform.y]).toEqual([W.width, W.height, 1, 0, 0])
    const size = (parts: ReturnType<typeof graphicItems>, s: string) => (parts.find((p) => p.layer === 'text' && (p.item as { text?: string }).text?.includes(s))!.item as { style: { fontSize: number } }).style.fontSize
    expect(size(sp, 'Build')).toBeGreaterThan(size(graphicItems(panel, W, HOUSE_PALETTE), 'Build') * 1.3)
    // a term on the whole screen is rows (centred words), not a band
    const [term] = placeBeats([{ ...b('t', 5, 9, { kind: 'term', text: 'Retrieval-augmented generation' }), layout: 'screen' }], [], 30)
    expect(graphicItems(term, W, HOUSE_PALETTE).map((p) => p.item.name)).not.toContain('Accent bar')
  })

  it('every kind can be drawn in a panel and a band, on both shapes of canvas', () => {
    const kinds: Beat['graphic'][] = [
      { kind: 'stat', value: '3×', label: 'faster' },
      { kind: 'list', items: ['a', 'b'] },
      { kind: 'compare', left: { title: 'Old', points: ['slow'] }, right: { title: 'New', points: ['fast'] } },
      { kind: 'bars', items: [{ label: 'A', value: 1 }, { label: 'B', value: 2 }], unit: '%' },
      { kind: 'timeline', items: [{ label: '2020' }, { label: '2024', detail: 'now' }] },
      { kind: 'term', text: 'A term' },
    ]
    for (const canvas of [W, V])
      for (const g of kinds)
        for (const layout of ['panel', 'band', 'screen'] as const) {
          const [pb] = placeBeats([{ ...b('k', 5, 8, g), layout }], words('one two three four', 5), 30)
          expect(graphicItems(pb, canvas, HOUSE_PALETTE).length).toBeGreaterThan(1)
        }
  })
})

describe('putting graphics on', () => {
  const rec: Asset = { id: 'rec', kind: 'video', name: 'me.mp4', src: '/r.mp4', duration: 60, width: 1920, height: 1080, hasAudio: true, transcript: { language: 'en', engine: 'test', segments: [{ start: 0, end: 4, text: 'we grew forty percent', words: words('we grew forty percent', 10) }] } }
  const pop: Asset = { id: 'pop', kind: 'audio', name: 'pop', src: '/pop.ogg', duration: 0.28 }
  const base = () => generateCaptions(addItem(addAsset(createProject({ id: 'p', width: 1920, height: 1080 }), rec), createVideoItem(rec, 0, { id: 'v', duration: 60 })))

  it('on their own tracks above the footage and below the captions, with a sound as each appears; nothing else changed', () => {
    const p = base()
    const placed = placeBeats([b('a', 10, 11.9, { kind: 'stat', value: '40%', label: 'growth' }), b('t', 30, 32, { kind: 'term', text: 'Acme' })], [], 60)
    const r = applyGraphics(p, placed, HOUSE_PALETTE, [{ asset: pop, sync: 0.008, volume: 0.3 }])
    expect(r.count).toBe(2)
    const names = r.project.tracks.map((t) => t.name || t.kind)
    const main = r.project.tracks.findIndex((t) => t.items.some((i) => i.id === 'v'))
    const gfx = r.project.tracks.findIndex((t) => t.name === 'Graphics 1')
    const caption = r.project.tracks.findIndex((t) => t.kind === 'caption')
    expect(gfx).toBeGreaterThan(main)
    expect(caption).toBeGreaterThan(gfx)
    expect(names).toContain('Graphic text 1')
    const fx = r.project.tracks.find((t) => t.name === 'Graphic sounds 1')!
    expect(fx.kind).toBe('audio')
    expect(fx.items.map((i) => i.start)).toEqual([placed[0].start + 0.05 - 0.008, placed[1].start + 0.05 - 0.008].map((x) => Math.round(x * 1000) / 1000))
    expect(r.project.assets.pop).toBeTruthy()
    // the footage and the captions are as they were
    expect(r.project.tracks.find((t) => t.kind === 'caption')).toEqual(p.tracks.find((t) => t.kind === 'caption'))
    expect(r.project.tracks[main]).toEqual(p.tracks.find((t) => t.items.some((i) => i.id === 'v')))
    // the preview draws the figure while it shows, and nothing of it after
    const figure = r.project.tracks.flatMap((t) => t.items).find((i) => i.type === 'text' && i.text === '40%')!
    const at = (t: number) => evaluate(r.project, t).layers.filter((l) => l.itemId === figure.id)
    expect(at(placed[0].start + 1.5).length).toBe(1)
    expect(at(placed[0].start + placed[0].duration + 0.5).length).toBe(0)
    // which items each graphic made (whole-screen ones can then go behind the person, part 6d)
    expect(Object.keys(r.itemsByBeat)).toEqual(['a', 't'])
    expect(r.itemsByBeat.a).toContain(figure.id)
    const all = r.project.tracks.filter((t) => t.name?.startsWith('Graphic') && t.kind !== 'audio').flatMap((t) => t.items.map((i) => i.id))
    expect([...r.itemsByBeat.a, ...r.itemsByBeat.t].sort()).toEqual(all.sort())
  })

  it('no sound when none is given, and nothing at all for no graphics', () => {
    const p = base()
    const placed = placeBeats([b('a', 10, 11.9, { kind: 'stat', value: '40%', label: 'growth' })], [], 60)
    expect(applyGraphics(p, placed, HOUSE_PALETTE).project.tracks.some((t) => t.kind === 'audio')).toBe(false)
    expect(applyGraphics(p, [], HOUSE_PALETTE).project).toBe(p)
  })

  it('a graphic adds few tracks: one text per row, the marker coloured inside it', () => {
    const placed = placeBeats([b('l', 10, 14, { kind: 'list', title: 'Five steps', items: ['one', 'two', 'three', 'four', 'five'] }), b('t', 30, 34, { kind: 'timeline', items: [{ label: '2020', detail: 'began' }, { label: '2024' }] })], [], 60)
    const r = applyGraphics(base(), placed, HOUSE_PALETTE)
    expect(r.project.tracks.filter((t) => t.name?.startsWith('Graphics ')).length).toBe(1)
    expect(r.project.tracks.filter((t) => t.name?.startsWith('Graphic text ')).length).toBe(6)
    const row = r.project.tracks.flatMap((t) => t.items).find((i) => i.type === 'text' && i.text.startsWith('2  two'))! as { spans?: Array<{ start: number; end: number; color?: string }> }
    expect(row.spans).toEqual([expect.objectContaining({ start: 0, end: 1, color: HOUSE_PALETTE.accent })])
  })

  it('a second run gets tracks of its own', () => {
    const placed = placeBeats([b('a', 10, 11.9, { kind: 'stat', value: '40%', label: 'growth' })], [], 60)
    const once = applyGraphics(base(), placed, HOUSE_PALETTE).project
    const twice = applyGraphics(once, placed, HOUSE_PALETTE).project
    expect(twice.tracks.filter((t) => /^Graphics \d$/.test(t.name ?? '')).map((t) => t.name)).toEqual(['Graphics 1', 'Graphics 2'])
  })
})

describe('cutaways (step 9)', () => {
  const said = words('and the harbour at dawn is where it all began for us that year', 20)
  const cut = (o: Partial<Beat> = {}): Beat => ({ id: 'c1', start: 20, end: 26, graphic: { kind: 'cutaway', search: 'harbour at dawn' }, why: 'a place: the harbour', on: true, from: 'ai', ...o })
  const clip: Asset = { id: 'as_clip', kind: 'video', name: 'harbour.mp4', src: '/h.mp4', duration: 12, width: 1280, height: 720 }
  const photo: Asset = { id: 'as_photo', kind: 'image', name: 'harbour.jpg', src: '/h.jpg', width: 1600, height: 900 }

  it('is a few seconds on the whole screen, whatever layout it was given, never into the next moment', () => {
    const [pb] = placeBeats([cut({ layout: 'panel' })], said, 100)
    expect(pb.layout).toBe('screen')
    expect(pb.duration).toBeGreaterThanOrEqual(3)
    expect(pb.duration).toBeLessThanOrEqual(6)
    // its words run for 7 s: a cutaway still stops at 6
    expect(pb.start + pb.duration).toBeCloseTo(pb.start + 6, 5)
    const short = placeBeats([cut({ end: 20.5 })], words('the harbour', 20), 100)[0]
    expect(short.duration).toBeGreaterThanOrEqual(3)
    const [first] = placeBeats([cut(), { ...cut(), id: 'n', start: 24, graphic: { kind: 'term', text: 'Next' } }], said, 100)
    expect(first.start + first.duration).toBeLessThanOrEqual(24 - 0.4 + 1e-9)
  })

  it('found footage covers the frame, silent, a moment into the clip, fading in and out', () => {
    const [pb] = placeBeats([cut({ footage: { search: 'harbour at dawn', source: 'stock', asked: 'auto', asset: clip } })], said, 100)
    const parts = graphicItems(pb, W, HOUSE_PALETTE)
    expect(parts).toHaveLength(1)
    const v = parts[0].item as import('./types').VideoItem
    expect(v.type).toBe('video')
    expect(v.assetId).toBe('as_clip')
    expect(v.volume).toBe(0)
    expect(v.fit).toBe('cover')
    expect(v.in).toBe(0.5)
    expect(v.start).toBe(pb.start)
    expect(v.duration).toBeCloseTo(pb.duration, 3)
    expect(v.animations?.in?.preset).toBe('fade')
    expect(v.animations?.out?.preset).toBe('fade')
    // a clip shorter than the moment starts at its beginning and is never stretched past its end
    // step 17: their own footage starts at the moment that shows it, and never past its end
    const own = (at: number) => graphicItems({ ...pb, beat: { ...pb.beat, footage: { search: 'harbour at dawn', source: 'own', asked: 'auto', at, asset: { ...clip, duration: 60 } } } }, W, HOUSE_PALETTE)[0].item as import('./types').VideoItem
    expect(own(31.5).in).toBe(31.5)
    expect(own(0).in).toBe(0)
    expect(own(59).in).toBeCloseTo(60 - pb.duration, 5)
    const tiny = graphicItems({ ...pb, beat: { ...pb.beat, footage: { search: 'harbour at dawn', source: 'stock', asked: 'auto', asset: { ...clip, duration: 2 } } } }, W, HOUSE_PALETTE)[0].item as import('./types').VideoItem
    expect(tiny.in).toBe(0)
    expect(tiny.duration).toBe(2)
  })

  it('a photo pushes in slowly; footage found for other words, or none, shows a card saying what it will be', () => {
    const [pb] = placeBeats([cut({ footage: { search: 'harbour at dawn', source: 'stock', asked: 'auto', asset: photo } })], said, 100)
    const img = graphicItems(pb, W, HOUSE_PALETTE)[0].item as import('./types').ImageItem
    expect(img.type).toBe('image')
    expect(img.fit).toBe('cover')
    expect(img.keyframes.scale?.map((k) => k.value)).toEqual([1, 1.08])
    expect(img.keyframes.scale?.at(-1)?.t).toBeCloseTo(pb.duration, 3)
    const stale = graphicItems({ ...pb, beat: { ...pb.beat, graphic: { kind: 'cutaway', search: 'a crowded train' } } }, W, HOUSE_PALETTE)
    expect(stale.map((p) => p.item.type)).toEqual(['shape', 'text'])
    expect(JSON.stringify(stale)).toContain('Footage of: a crowded train')
  })

  it('goes on with its footage in the project’s media, over the recording and under the captions', () => {
    const p0 = addAsset(createProject({ width: 1920, height: 1080 }), { id: 'rec', kind: 'video', name: 'rec.mp4', src: '/r.mp4', duration: 60, width: 1920, height: 1080 })
    const p = addItem(p0, createVideoItem(p0.assets.rec, 0, { duration: 60 }))
    const placed = placeBeats([cut({ footage: { search: 'harbour at dawn', source: 'stock', asked: 'auto', asset: clip } })], said, 60)
    const r = applyGraphics(p, placed, HOUSE_PALETTE)
    expect(r.project.assets.as_clip).toEqual(clip)
    const at = evaluate(r.project, placed[0].start + 1).layers
    const rec = at.findIndex((l) => l.assetId === 'rec')
    const over = at.findIndex((l) => l.assetId === 'as_clip')
    // drawn over the recording (layers go bottom to top), from half a second into the clip
    expect(rec).toBeGreaterThanOrEqual(0)
    expect(over).toBeGreaterThan(rec)
    expect(at[over].mediaTime).toBeCloseTo(1.5, 2)
    // and silent: only the recording is heard
    expect(evaluate(r.project, placed[0].start + 1).audio.every((a) => a.assetId !== 'as_clip' || a.volume === 0)).toBe(true)
  })
})
