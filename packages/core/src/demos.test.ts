import { describe, expect, it } from 'vitest'
import {
  DEMOS,
  DEMO_FRAME,
  DEMO_IDEA,
  DEMO_LEAD,
  DEMO_KIT_COLOURS,
  DEMO_LOOK,
  DEMO_MAX_SECONDS,
  DEMO_RESULT_SECONDS,
  buildDemoProject,
  demoBlocked,
  demoCaption,
  demoIdeaChecks,
  demoIdeaFrom,
  demoContrast,
  demoLook,
  demoOf,
  demoPartSeconds,
  demoRecordingProblem,
  spokenWords,
  type DemoPiece,
} from './demos'
import { createProject, createTextItem, createVideoItem } from './factory'
import { addItem, insertTrack, projectDuration } from './ops'
import { FONTS } from './presets'
import type { Asset, Project } from './types'

const voice = (id: string, duration: number): Asset => ({ id, kind: 'audio', name: id, src: `/m/${id}`, duration, hasAudio: true })
const clip = (id: string, duration: number, width = 1920, height = 1080): Asset => ({ id, kind: 'video', name: id, src: `/m/${id}`, duration, width, height, hasAudio: true })
/** As the server makes them: a voice for every line, a screen a little longer than it. */
const made = (id: string, results = 1): DemoPiece[] =>
  demoOf(id)!.parts.map((part) => {
    const d = part.say ? part.say.length / 15 : 0
    return {
      part,
      ...(part.say ? { voice: voice(`v-${part.id}`, d) } : {}),
      ...(part.kind === 'screen' ? { screen: clip(`s-${part.id}`, d + 1) } : {}),
      ...(part.kind === 'result' ? { results: Array.from({ length: results }, (_, i) => ({ asset: results > 1 ? clip(`r${i}`, 20, 1080, 1920) : clip(`r${i}`, 20), from: 2 })) } : {}),
    }
  })

describe('the video made from an idea', () => {
  /** A title card, then scenes of six seconds: 'drawn' by the AI (with its clip), or anything else. */
  const film = (...kinds: string[]): Project => {
    let p = createProject({ name: 'Moon' })
    p = addItem(p, createTextItem(0, 'heading', { text: 'Moon', duration: 3 }))
    const main = p.tracks.find((t) => t.main) ?? insertTrack(p, 'video')
    main.main = true
    main.items = kinds.map((k, i) => createVideoItem(clip(`${k}${i}`, 6), 3 + i * 6, { duration: 6 }))
    const scenes = kinds.map((k, i) => ({ id: `s${i}`, title: '', headline: '', narration: '', footage: [], visual: k === 'drawn' ? { kind: 'drawn', prompt: 'x', assetId: `drawn${i}` } : k === 'failed' ? { kind: 'drawn', prompt: 'x' } : { kind: 'photo', query: 'moon', assetId: `${k}${i}` } }))
    return { ...p, ai: { script: { scenes } } } as unknown as Project
  }

  it('is shown over the cut between two scenes the AI drew, whatever else is in it', () => {
    expect(demoIdeaFrom(film('drawn', 'drawn', 'photo'))).toBe(5)
    expect(demoIdeaFrom(film('photo', 'drawn', 'drawn'))).toBe(11)
    // none side by side: the first that was drawn
    expect(demoIdeaFrom(film('photo', 'drawn', 'photo', 'drawn'))).toBe(9)
    expect(demoIdeaFrom(film('photo'))).toBe(0)
  })

  it('isn’t one to show without two drawn scenes, or with a stand-in in it', () => {
    const ok = (p: Project, notes: string[] = []) => demoIdeaChecks(p, notes).map((c) => c.ok)
    expect(ok(film('drawn', 'drawn', 'photo'))).toEqual([true, true])
    expect(ok(film('drawn', 'failed', 'photo'))).toEqual([false, true])
    const [, stoodIn] = demoIdeaChecks(film('drawn', 'drawn'), ['s02: no illustration found for “earth”, so a labelled circle stands in'])
    expect(stoodIn).toMatchObject({ ok: false, detail: expect.stringContaining('earth') })
  })
})

describe('the five demos', () => {
  it('each opens with a card, ends where to go, and is short enough at a reading pace', () => {
    expect(DEMOS.map((d) => d.id)).toEqual(['cleanup', 'shorts', 'graphics', 'idea', 'brandkit'])
    for (const d of DEMOS) {
      expect(d.parts[0]!.kind).toBe('title')
      expect(d.parts.at(-1)!.kind).toBe('end')
      expect(new Set(d.parts.map((p) => p.id)).size).toBe(d.parts.length)
      // about 15 letters a second is how the voice speaks
      const s = d.parts.reduce((n, p) => n + demoPartSeconds({ voice: p.say ? p.say.length / 15 : 0, picture: p.kind === 'result' ? DEMO_RESULT_SECONDS : 0 }), 0)
      expect(s, d.id).toBeGreaterThan(20)
      expect(s, d.id).toBeLessThan(DEMO_MAX_SECONDS)
      // only a result plays without the voice over it
      for (const p of d.parts) expect(!!p.say, `${d.id}/${p.id}`).toBe(p.kind !== 'result')
    }
    expect(DEMO_IDEA.lengthSec).toBe(30)
  })

  it('three need the recording and say so until there is one', () => {
    expect(DEMOS.filter((d) => d.needsRecording).map((d) => d.id)).toEqual(['cleanup', 'shorts', 'graphics'])
    expect(demoBlocked(demoOf('cleanup')!, {})).toMatch(/recording/)
    expect(demoBlocked(demoOf('cleanup')!, { recording: { assetId: 'a', name: 'x', seconds: 100 } })).toBeNull()
    expect(demoBlocked(demoOf('idea')!, {})).toBeNull()
  })

  it('the recording has to be a wide video of a minute or more, with sound', () => {
    const ok = { kind: 'video' as const, duration: 120, hasAudio: true, width: 1920, height: 1080 }
    expect(demoRecordingProblem(ok)).toBeNull()
    expect(demoRecordingProblem({ ...ok, duration: 30 })).toMatch(/at least a minute/)
    expect(demoRecordingProblem({ ...ok, duration: 900 })).toMatch(/ten minutes/)
    expect(demoRecordingProblem({ ...ok, hasAudio: false })).toMatch(/no sound/)
    expect(demoRecordingProblem({ ...ok, width: 1080, height: 1920 })).toMatch(/upright/)
    expect(demoRecordingProblem({ ...ok, kind: 'audio' })).toMatch(/video/)
  })
})

describe('words and look', () => {
  it('times words across the whole line, in order, with a breath at a full stop', () => {
    const w = spokenWords('Hello there. Now we go on.', 3)
    expect(w).toHaveLength(6)
    expect(w[0]!.start).toBe(0)
    expect(w.at(-1)!.end).toBeCloseTo(3, 2)
    for (let i = 1; i < w.length; i++) expect(w[i]!.start).toBeGreaterThanOrEqual(w[i - 1]!.end - 1e-9)
    expect(w[2]!.start - w[1]!.end).toBeGreaterThan(w[3]!.start - w[2]!.end)
    expect(spokenWords('  ', 3)).toEqual([])
  })

  it('writes the web address the way people type it', () => {
    expect(demoCaption('Start at MeYouSocial dot com.')).toBe('Start at meyousocial.com.')
  })

  it('takes the kit’s first real colour that reads on the canvas, and only fonts Producer has', () => {
    // the site's own kit, as read on 22 Dec: its orange is too light on the canvas, its near-blacks aren't colours
    const look = demoLook({ colors: ['#fde68a', '#111827', '#0b0f1a', '#ffffff', '#6d28d9'], fonts: { headline: 'DM Sans', body: 'Poppins' } }, FONTS)
    expect(look.accent).toBe('#6d28d9')
    expect(look.headline).toBe('Inter')
    expect(look.body).toBe('Poppins')
    expect(demoLook(null, FONTS)).toEqual(DEMO_LOOK)
    expect(demoContrast(DEMO_LOOK.accent, DEMO_LOOK.canvas)).toBeGreaterThan(4.5)
    // the kit worn before the site is read: its accent and its words read on its main colour, and the look keeps its violet
    expect(demoContrast(DEMO_KIT_COLOURS[1]!, DEMO_KIT_COLOURS[0]!)).toBeGreaterThan(4.5)
    expect(demoContrast(DEMO_KIT_COLOURS[2]!, DEMO_KIT_COLOURS[0]!)).toBeGreaterThan(10)
    expect(demoLook({ colors: DEMO_KIT_COLOURS, fonts: { headline: 'Inter', body: 'Inter' } }, FONTS)).toEqual(DEMO_LOOK)
    expect(demoContrast(DEMO_LOOK.ink, DEMO_LOOK.canvas)).toBeGreaterThan(10)
  })
})

describe('buildDemoProject', () => {
  const p = buildDemoProject({ demo: demoOf('cleanup')!, pieces: made('cleanup'), look: DEMO_LOOK })
  const items = (name: string) => p.tracks.filter((t) => t.name === name).flatMap((t) => t.items)

  it('lays the parts end to end with no gap and nothing on the main track', () => {
    expect(p.tracks.find((t) => t.main)!.items).toEqual([])
    const want = made('cleanup').reduce((n, x) => n + demoPartSeconds({ voice: x.voice?.duration, picture: x.screen?.duration ?? (x.results ? DEMO_RESULT_SECONDS : 0) }), 0)
    expect(projectDuration(p)).toBeCloseTo(want, 1)
    // from the first screen to the result's end, the picture never drops out
    const pics = [...items('Screen')].sort((a, b) => a.start - b.start)
    for (let i = 1; i < pics.length; i++) expect(pics[i]!.start).toBeCloseTo(pics[i - 1]!.start + pics[i - 1]!.duration, 2)
  })

  it('the voice starts just after its part, and only the result is heard besides', () => {
    const voices = items('Voice')
    expect(voices).toHaveLength(demoOf('cleanup')!.parts.filter((x) => x.say).length)
    expect(voices[0]!.start).toBe(DEMO_LEAD)
    const heard = items('Screen').filter((i) => i.type === 'video' && !i.muted)
    expect(heard.map((i) => i.name)).toEqual(['result 1'])
  })

  it('holds a screen’s last frame when its line is longer', () => {
    const pieces = made('cleanup').map((x) => (x.part.id === 'plan' ? { ...x, screen: clip('short', 3) } : x))
    const q = buildDemoProject({ demo: demoOf('cleanup')!, pieces, look: DEMO_LOOK })
    const held = q.tracks.flatMap((t) => t.items).find((i) => i.name === 'plan (held)')
    expect(held?.type === 'video' && held.freezeAt).toBeCloseTo(2.95, 2)
  })

  it('captions every spoken line under the screen, never over it', () => {
    const track = p.tracks.find((t) => t.kind === 'caption')!
    expect(track.items.length).toBeGreaterThan(8)
    const y = track.captionStyle!.position * DEMO_FRAME.height
    expect(y - track.captionStyle!.style.fontSize).toBeGreaterThan(DEMO_FRAME.screen.top + DEMO_FRAME.screen.height)
    const said = track.items.map((i) => (i as { text: string }).text).join(' ')
    expect(said).toContain('meyousocial.com')
  })

  it('puts three shorts side by side inside the frame, one of them heard', () => {
    const q = buildDemoProject({ demo: demoOf('shorts')!, pieces: made('shorts', 3), look: DEMO_LOOK })
    const r = q.tracks.flatMap((t) => t.items).filter((i) => i.name?.startsWith('result'))
    expect(r).toHaveLength(3)
    const w = DEMO_FRAME.screen.height * (9 / 16)
    const xs = r.map((i) => (i as { transform: { x: number } }).transform.x).sort((a, b) => a - b)
    expect(xs[1]! - xs[0]!).toBeGreaterThan(w)
    expect(Math.abs(xs[0]!) + w / 2).toBeLessThan(DEMO_FRAME.width / 2)
    expect(r.filter((i) => i.type === 'video' && !i.muted)).toHaveLength(1)
  })
})
