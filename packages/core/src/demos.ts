// Producer shows itself (roadmap step 38): five short videos of Producer doing its main jobs, for the website's Producer
// page and the directory listings. The server makes them (apps/server/src/demos): it does each job in a space of its own
// by pressing Producer's real buttons in a browser, records the screen as it goes, exports the result, and puts screen,
// result, voice and captions together as an ordinary Producer project. This file is the pure part: what each video says,
// how long a line of it stays up, the project it becomes, and what the Operator page shows. Nothing is published from
// here: a person takes the files, and says which ones Producer's own first screen may show.
import { captionLines } from './captionLines'
import { addAsset, addItem, insertTrack } from './ops'
import { createAudioItem, createImageItem, createProject, createShapeItem, createTextItem, createVideoItem } from './factory'
import { defaultMask } from './masks'
import { captionStyleFromPreset, defaultTextStyle } from './presets'
import type { Asset, Project, TextStyle, TrackKind, TranscriptWord } from './types'

export type DemoId = 'cleanup' | 'shorts' | 'graphics' | 'idea' | 'brandkit'

/** Where a demo's part comes from: words on a card, the screen as the job is done, or the finished result playing. */
export type DemoPartKind = 'title' | 'screen' | 'result' | 'end'
export interface DemoPart {
  id: string
  kind: DemoPartKind
  /** What the voice says over it (and the captions). A result plays with its own sound and says nothing over it. */
  say?: string
  /** A result's words under it. */
  label?: string
}
export interface Demo {
  id: DemoId
  title: string
  /** One line for the page it goes on. */
  line: string
  /** It needs a recording of someone talking, who is happy to be in an advertisement: the owner's. */
  needsRecording: boolean
  /** About what its AI costs on the server's key. */
  usd: number
  parts: DemoPart[]
}

const END = 'Producer Studio. Start a free trial at MeYouSocial dot com.'

export const DEMOS: Demo[] = [
  {
    id: 'cleanup',
    title: 'Clean up a recording',
    line: 'Repeated lines, false starts, long pauses and filler words cut; the voice polished; captions on.',
    needsRecording: true,
    usd: 0.1,
    parts: [
      { id: 'title', kind: 'title', say: 'You recorded yourself, and it took a few tries. Producer cleans it up.' },
      { id: 'pick', kind: 'screen', say: 'Choose Edit my recording, and pick the video.' },
      { id: 'plan', kind: 'screen', say: 'Producer reads what you said, and finds the repeated lines, false starts, long pauses and filler words. Your AI keeps the best take of each, and you can switch any cut off.' },
      { id: 'sound', kind: 'screen', say: 'Then it polishes the voice: noise out, loud and quiet words evened.' },
      { id: 'look', kind: 'screen', say: 'Pick a look, and add captions in your brand’s style.' },
      { id: 'done', kind: 'screen', say: 'Nothing is locked in. It is an ordinary project, and Undo takes back each step.' },
      { id: 'result', kind: 'result', label: 'The result, straight from Producer' },
      { id: 'end', kind: 'end', say: END },
    ],
  },
  {
    id: 'shorts',
    title: 'Make shorts from a long recording',
    line: 'Your AI finds the moments that stand on their own; each becomes an upright short with captions.',
    needsRecording: true,
    usd: 0.1,
    parts: [
      { id: 'title', kind: 'title', say: 'One long recording holds several short videos. Producer finds them.' },
      { id: 'pick', kind: 'screen', say: 'Choose Make shorts from a recording, and pick a talk, a webinar or a podcast.' },
      { id: 'moments', kind: 'screen', say: 'Your AI reads it all and picks the moments that stand on their own. It says why it chose each one, and you can rename it, or start and end it a line sooner or later.' },
      { id: 'make', kind: 'screen', say: 'One press makes them: upright, cut, captioned, with a hook on screen for the first few seconds.' },
      { id: 'result', kind: 'result', label: 'Each short is its own project, ready to export' },
      { id: 'end', kind: 'end', say: END },
    ],
  },
  {
    id: 'graphics',
    title: 'Graphics over footage',
    line: 'Numbers, lists and names put on screen beside you, as you say them, in your brand’s colours.',
    needsRecording: true,
    usd: 0.15,
    parts: [
      { id: 'title', kind: 'title', say: 'Some things are easier to follow when you can see them.' },
      { id: 'open', kind: 'screen', say: 'Right-click your recording, and choose Add graphics.' },
      { id: 'moments', kind: 'screen', say: 'Your AI finds the lines a graphic would help with: a number, a list, a comparison. Switch any off, or change its words.' },
      { id: 'stills', kind: 'screen', say: 'You see each one on your own picture before it goes on. Move it to the other side, or drop it.' },
      { id: 'put', kind: 'screen', say: 'Then they go on the timeline as ordinary shapes and text.' },
      { id: 'result', kind: 'result', label: 'The result, straight from Producer' },
      { id: 'end', kind: 'end', say: END },
    ],
  },
  {
    id: 'idea',
    title: 'A video from an idea',
    line: 'Describe it: Producer writes the script, narrates it, animates it and cuts it together.',
    needsRecording: false,
    usd: 3,
    parts: [
      { id: 'title', kind: 'title', say: 'No recording? Start from an idea.' },
      { id: 'idea', kind: 'screen', say: 'Describe the video in a few sentences, say how long it should be, and choose what it may show: here, scenes your AI draws.' },
      { id: 'brief', kind: 'screen', say: 'The brief sets the tone, the music, the captions and the voice.' },
      { id: 'script', kind: 'screen', say: 'Your AI writes a script, scene by scene. Read it, and change any line before anything is made.' },
      { id: 'assemble', kind: 'screen', say: 'Then Producer narrates it, draws the scenes and puts the video together.' },
      { id: 'result', kind: 'result', label: 'The finished video, straight from Producer' },
      { id: 'end', kind: 'end', say: END },
    ],
  },
  {
    id: 'brandkit',
    title: 'A brand kit from your website',
    line: 'Give Producer your web address: it reads the colours, fonts, logo and name, and you check them.',
    needsRecording: false,
    usd: 0.02,
    parts: [
      { id: 'title', kind: 'title', say: 'Your videos should look like you. Your website already does.' },
      { id: 'address', kind: 'screen', say: 'On the Brand kit page, choose Fill in from your website, and type the address.' },
      { id: 'found', kind: 'screen', say: 'Producer opens the page and reads its colours, fonts, logo and name. It shows where each one came from, and you untick what isn’t right.' },
      { id: 'saved', kind: 'screen', say: 'Fill in the kit, save it, and every new video starts in your brand.' },
      { id: 'end', kind: 'end', say: END },
    ],
  },
]
export const demoOf = (id: string): Demo | undefined => DEMOS.find((d) => d.id === id)

/**
 * What to say in the one recording three of the demos use, for the owner to read (about two minutes). It holds what
 * each demo needs: two lines said twice, an um, a pause, a list, numbers, and three moments that stand on their own.
 * [Square brackets] are what to do, not what to say.
 */
export const DEMO_TALK: string[] = [
  'Hi. I want to talk about why most of us never post the videos we record. [Pause for two seconds.]',
  'You sit down, you press record, and, um, you get halfway through a sentence. [Stop there, and say the whole line again.]',
  'You sit down, you press record, and you get halfway through a sentence before you want to start again.',
  'So here are three things that make it easier. First, plan one message. Second, keep each take short. Third, fix it in the edit, not in the room.',
  'Let me take the first one. If you try to say five things, people remember none of them. If you say one thing, they can repeat it to somebody else.',
  '[Say this line, stop half way, then say it whole.] Before you record, finish this sentence: after watching this, people will.',
  'Before you record, finish this sentence: after watching this, people will do what? If you can’t finish it, you’re not ready to record.',
  'The second thing is to keep each take short. Thirty seconds is plenty. [Pause for two seconds.] When you make a mistake, you say one line again, not the whole talk.',
  'And the third thing: let the edit do its job. Nobody sees your pauses. Nobody sees the line you said twice. They only see what you keep.',
  'That’s it. One message, short takes, and fix it in the edit. Record something this week, even if it’s only for a minute.',
]

/** What the video from an idea is about: everyday science anyone can check, and good to draw. */
export const DEMO_IDEA = {
  title: 'Why the Moon changes shape',
  idea: 'The Moon makes no light of its own: we see the half that the Sun lights up. As the Moon goes round the Earth each month, we see more or less of that lit half, from new moon to full moon and back. Friendly, for curious people of any age.',
  lengthSec: 30,
}
/** The scenes of a video made from an idea that the AI drew, as they lie on its main track. */
function drawnScenes(p: Project): Array<{ start: number; end: number }> {
  const drawn = new Set((p.ai?.script?.scenes ?? []).flatMap((s) => (s.visual?.kind === 'drawn' && s.visual.assetId ? [s.visual.assetId] : [])))
  const at = new Map<string, { start: number; end: number }>()
  for (const i of p.tracks.filter((t) => t.main).flatMap((t) => t.items)) {
    if (!('assetId' in i) || !i.assetId || !drawn.has(i.assetId)) continue
    // a clip whose last frame is held is two items: one scene all the same
    const was = at.get(i.assetId)
    at.set(i.assetId, { start: Math.min(was?.start ?? i.start, i.start), end: Math.max(was?.end ?? 0, i.start + i.duration) })
  }
  return [...at.values()].sort((a, b) => a.start - b.start)
}
/** Where the idea demo's result plays from: over the cut from one drawn scene into the next, so two of them are seen. */
export function demoIdeaFrom(p: Project): number {
  const scenes = drawnScenes(p)
  const i = scenes.findIndex((s, k) => k > 0 && s.start - scenes[k - 1]!.end < 0.5)
  return i > 0 ? Math.max(scenes[i - 1]!.start, scenes[i]!.start - 4) : (scenes[0]?.start ?? 0)
}
/** Is the video it made one to show? `notes`: what Producer said it had to do without, on the screen the demo films. */
export function demoIdeaChecks(p: Project, notes: string[]): DemoCheck[] {
  const drawn = drawnScenes(p).length
  const all = p.ai?.script?.scenes?.length ?? 0
  return [
    { what: 'The AI drew at least two of its scenes', ok: drawn >= 2, detail: `${drawn} of ${all}` },
    { what: 'Nothing stood in for something missing', ok: !notes.length, ...(notes.length ? { detail: notes.join('; ').slice(0, 300) } : {}) },
  ]
}
/** The site the brand kit demo reads: our own. */
export const DEMO_SITE = 'meyousocial.com'
/** The colour of the website the brand kit demo makes the main one, when it finds it there. */
export const DEMO_MAIN = '#111827'
/** The kit the demos' space wears until that demo has read the site: main, accent, words on it, also there. */
export const DEMO_KIT_COLOURS = [DEMO_MAIN, '#F97352', '#FFFFFF', '#6D28D9']

// ---- timing ----

/** Quiet before a part's voice starts, and after it ends. */
export const DEMO_LEAD = 0.35
export const DEMO_TAIL = 0.45
/** The longest the result plays, and the longest a screen may run past its voice (seconds). */
export const DEMO_RESULT_SECONDS = 9
export const DEMO_MAX_SECONDS = 75

/** How long a part is up: its voice with a little quiet round it, or its picture when that is longer. */
export function demoPartSeconds(p: { voice?: number; picture?: number }): number {
  const voice = p.voice ? DEMO_LEAD + p.voice + DEMO_TAIL : 0
  return Math.round(Math.max(1.5, voice, p.picture ?? 0) * 1000) / 1000
}

/**
 * When each word of a spoken line is said, from how long the whole line took: a word gets time by its letters, and
 * punctuation a breath. Close enough for captions of a few words at a time, and it needs no speech model.
 */
export function spokenWords(text: string, seconds: number): TranscriptWord[] {
  const words = text.split(/\s+/).filter(Boolean)
  const weigh = (w: string) => Math.max(2, w.replace(/[^\p{L}\p{N}]/gu, '').length) + 1
  const breath = (w: string) => (/[.!?:]$/.test(w) ? 5 : /[,;]$/.test(w) ? 2.5 : 0)
  const total = words.reduce((n, w, i) => n + weigh(w) + (i < words.length - 1 ? breath(w) : 0), 0)
  if (!total) return []
  const k = seconds / total
  let t = 0
  return words.map((w, i) => {
    const start = t
    const end = t + weigh(w) * k
    t = end + (i < words.length - 1 ? breath(w) * k : 0)
    return { w, start: Math.round(start * 1000) / 1000, end: Math.round(end * 1000) / 1000 }
  })
}

/** Said one way, written another: the voice is given words it reads well, the captions what people type. */
export const demoCaption = (say: string) => say.replace(/MeYouSocial dot com/gi, 'meyousocial.com')

// ---- the project ----

export interface DemoLook {
  canvas: string
  ink: string
  accent: string
  headline: string
  body: string
}
/** The MeYouSocial look, until the brand kit demo has read the site itself. */
export const DEMO_LOOK: DemoLook = { canvas: '#EEE8FA', ink: '#111827', accent: '#6D28D9', headline: 'Inter', body: 'Inter' }

const lum = (hex: string) => {
  const n = parseInt(hex.slice(1), 16)
  const f = (v: number) => (v / 255 <= 0.03928 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4)
  return 0.2126 * f((n >> 16) & 255) + 0.7152 * f((n >> 8) & 255) + 0.0722 * f(n & 255)
}
/** How well one colour reads on another (WCAG contrast, 1 to 21). */
export const demoContrast = (a: string, b: string) => {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
  return (x! + 0.05) / (y! + 0.05)
}

/** A colour, not a grey or a near-black: the cards' line and name are where the brand shows. */
const colourful = (hex: string) => {
  const c = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16))
  return Math.max(...c) - Math.min(...c) >= 60
}

/** The look from the space's brand kit, as the site has it; the MeYouSocial one where the kit has nothing readable. */
export function demoLook(kit: { colors: string[]; fonts: { headline: string; body: string } } | null | undefined, families: readonly string[]): DemoLook {
  if (!kit) return DEMO_LOOK
  const hex = kit.colors.filter((c) => /^#[0-9a-f]{6}$/i.test(c))
  const accent = hex.find((c) => demoContrast(c, DEMO_LOOK.canvas) >= 4.5 && c.toLowerCase() !== DEMO_LOOK.ink.toLowerCase() && colourful(c)) ?? DEMO_LOOK.accent
  const font = (f: string) => (families.includes(f) ? f : DEMO_LOOK.body)
  return { ...DEMO_LOOK, accent, headline: font(kit.fonts.headline), body: font(kit.fonts.body) }
}

/** Where the screen sits in the video: 16:9, with room under it for the captions, so they never cover a button. */
export const DEMO_FRAME = { width: 1920, height: 1080, screen: { width: 1632, height: 918, top: 30 } } as const

/** One part as it was made: its voice, the screen recorded, or the results to play side by side. */
export interface DemoPiece {
  part: DemoPart
  voice?: Asset
  screen?: Asset
  results?: Array<{ asset: Asset; from: number }>
}

const seconds = (a: Asset | undefined) => a?.duration ?? 0

/** The demo as an ordinary project: a card, the screens with the voice over them, the result, and where to go. */
export function buildDemoProject(o: { demo: Demo; pieces: DemoPiece[]; look: DemoLook; logo?: Asset }): Project {
  const { width: W, height: H, screen: box } = DEMO_FRAME
  const { look } = o
  let p = createProject({ name: `Demo: ${o.demo.title}`, width: W, height: H, background: look.canvas })
  // the main track packs its clips edge to edge, so nothing goes on it: the cards between the screens would close up
  const lane = (kind: TrackKind, name: string): string => {
    const t = insertTrack(p, kind)
    t.name = name
    return t.id
  }
  const screens = lane('overlay', 'Screen')
  const beside = lane('overlay', 'Beside it')
  const mark = lane('overlay', 'Accent')
  const titles = lane('text', 'Title')
  const lines = lane('text', 'Line')
  const voice = lane('audio', 'Voice')
  const style = (s: Partial<TextStyle>): TextStyle => defaultTextStyle({ fontFamily: look.body, color: look.ink, ...s })
  /** The screen's corners, a little rounded. */
  const mask = { ...defaultMask('rect'), width: 1, height: 1, radius: 0.035 }
  const boxY = Math.round(box.top + box.height / 2 - H / 2)
  const captions: TranscriptWord[][] = []
  let t = 0
  for (const piece of o.pieces) {
    const { part } = piece
    const results = piece.results ?? []
    const d = demoPartSeconds({ voice: seconds(piece.voice), picture: piece.screen ? seconds(piece.screen) : results.length ? Math.min(DEMO_RESULT_SECONDS, ...results.map((r) => Math.max(1.5, seconds(r.asset) - r.from))) : 0 })
    if (piece.screen) {
      p = addAsset(p, piece.screen)
      p = addItem(p, createVideoItem(piece.screen, t, { name: part.id, duration: Math.min(d, seconds(piece.screen)), muted: true, transform: { x: 0, y: boxY, scale: box.width / W, rotation: 0 }, mask }), screens)
      // a line longer than its screen: the last frame is held, never a gap
      const left = d - seconds(piece.screen)
      if (left > 0.02) p = addItem(p, createVideoItem(piece.screen, t + seconds(piece.screen), { name: `${part.id} (held)`, duration: left, muted: true, freezeAt: Math.max(0, seconds(piece.screen) - 0.05), transform: { x: 0, y: boxY, scale: box.width / W, rotation: 0 }, mask }), screens)
    }
    results.forEach((r, i) => {
      p = addAsset(p, r.asset)
      const upright = (r.asset.height ?? 1) > (r.asset.width ?? 1)
      // 'contain' fits the canvas; the box is a fraction of it either way
      const scale = box.height / H
      const w = upright ? (box.height * (r.asset.width ?? 9)) / (r.asset.height ?? 16) : box.width
      const gap = 40
      const x = Math.round((i - (results.length - 1) / 2) * (w + gap))
      p = addItem(p, createVideoItem(r.asset, t, { name: `result ${i + 1}`, duration: d, in: r.from, muted: i > 0, fadeOut: 0.4, transform: { x, y: boxY, scale, rotation: 0 } }), i === 0 ? screens : beside)
    })
    if (part.kind === 'title' || part.kind === 'end') {
      const end = part.kind === 'end'
      p = addItem(p, createShapeItem(t, { name: 'Accent', duration: d, shape: 'rect', width: 160, height: 12, radius: 6, fill: look.accent, transform: { x: 0, y: end ? 70 : -150, scale: 1, rotation: 0 } }), mark)
      p = addItem(p, createTextItem(t, 'heading', { name: 'Title', text: end ? 'Producer Studio' : o.demo.title, duration: d, style: style({ fontFamily: look.headline, fontSize: 104, fontWeight: 700, boxWidth: 1500, lineHeight: 1.1 }), transform: { x: 0, y: end ? -40 : 0, scale: 1, rotation: 0 }, animations: { in: { preset: 'rise', duration: 0.5 } } }), titles)
      p = addItem(p, createTextItem(t, 'heading', { name: end ? 'Where to go' : 'Producer Studio', text: end ? 'meyousocial.com' : 'Producer Studio', duration: d, style: style({ fontSize: end ? 60 : 44, fontWeight: 600, color: look.accent, boxWidth: 1500 }), transform: { x: 0, y: end ? 160 : 170, scale: 1, rotation: 0 }, animations: { in: { preset: 'fade', duration: 0.6 } } }), lines)
      if (o.logo?.width && o.logo.height) {
        p = addAsset(p, o.logo)
        const want = 84
        const fit = Math.min(W / o.logo.width, H / o.logo.height)
        p = addItem(p, createImageItem(o.logo, t, { name: 'Logo', duration: d, transform: { x: 0, y: -330, scale: want / (o.logo.height * fit), rotation: 0 }, animations: { in: { preset: 'fade', duration: 0.5 } } }), beside)
      }
    }
    if (part.label && results.length)
      p = addItem(p, createTextItem(t, 'heading', { name: 'Label', text: part.label, duration: d, style: style({ fontSize: 42, fontWeight: 600, boxWidth: 1600 }), transform: { x: 0, y: Math.round(H * 0.94 - H / 2), scale: 1, rotation: 0 } }), titles)
    if (piece.voice && part.say) {
      p = addAsset(p, piece.voice)
      p = addItem(p, createAudioItem(piece.voice, t + DEMO_LEAD, { name: 'Voice' }), voice)
      const at = t + DEMO_LEAD
      captions.push(spokenWords(demoCaption(part.say), seconds(piece.voice)).map((w) => ({ ...w, start: w.start + at, end: w.end + at })))
    }
    t = Math.round((t + d) * 1000) / 1000
  }
  if (captions.length) {
    const track = insertTrack(p, 'caption')
    const base = captionStyleFromPreset('clean', { width: W, height: H })
    track.captionStyle = { ...base, mode: 'line', maxWordsPerLine: 11, position: 0.94, highlightColor: look.accent, style: style({ fontSize: 42, fontWeight: 600, boxWidth: 1700 }) }
    track.items = captions.flatMap((words) => captionLines(words, 11, 1 / p.fps))
  }
  return p
}

// ---- what is kept, and what the Operator page shows ----

export interface DemoCheck {
  what: string
  ok: boolean
  detail?: string
}
/** One made demo: its files in storage (the server serves them), and what it was made with. */
export interface DemoMade {
  id: DemoId
  at: number
  ms: number
  seconds: number
  bytes: number
  usd: number
  /** The project it is, in the demos' space. */
  projectId: string
  /** What the screens' code was (a fingerprint): it is worth making again when that has changed. */
  code: string
  checks: DemoCheck[]
  /** Pictures of the screens, for the listings: a name each. */
  stills: Array<{ id: string; name: string }>
  /** Shown on Producer's own first screen (a person's choice). */
  shown?: boolean
}
export interface DemoFailed {
  at: number
  error: string
  /** The part it was on. */
  part?: string
  /** There is a picture of the screen where it stopped. */
  pictured?: boolean
}
export interface DemoRow extends Pick<Demo, 'id' | 'title' | 'line' | 'needsRecording' | 'usd'> {
  made?: DemoMade
  failed?: DemoFailed
  /** The code its screens come from has changed since it was made. */
  changed?: boolean
}
export interface DemosView {
  enabled: boolean
  /** Why this server doesn't make them. */
  off?: string
  spaceId?: string
  /** The recording three of them use. */
  recording?: { assetId: string; name: string; seconds: number }
  running?: { id: DemoId; doing: string; since: number; waiting: DemoId[] }
  demos: DemoRow[]
  monthUsd: number
  capUsd: number
}
/** A demo Producer's own first screen offers. */
export interface ShownDemo {
  id: DemoId
  title: string
  line: string
  seconds: number
  at: number
}

/** Why a demo can't be made now, or null. */
export function demoBlocked(d: Pick<Demo, 'needsRecording'>, v: Pick<DemosView, 'recording'>): string | null {
  return d.needsRecording && !v.recording ? 'It needs your recording first.' : null
}

/** The recording is long enough to have shorts in it and short enough to be worked on quickly. */
export const DEMO_RECORDING_SECONDS = { min: 60, max: 600 } as const
export function demoRecordingProblem(a: Pick<Asset, 'kind' | 'duration' | 'hasAudio' | 'width' | 'height'>): string | null {
  if (a.kind !== 'video') return 'It has to be a video.'
  const d = a.duration ?? 0
  if (d < DEMO_RECORDING_SECONDS.min) return `It is ${Math.round(d)} seconds long. The shorts need at least a minute of talking; about two minutes is best.`
  if (d > DEMO_RECORDING_SECONDS.max) return 'It is longer than ten minutes. About two minutes is best.'
  if (a.hasAudio === false) return 'It has no sound, so there is nothing to clean up or caption.'
  if ((a.height ?? 0) > (a.width ?? 1)) return 'It is upright. Record it wide (16:9): the demos are wide, and the shorts are cut upright from it.'
  return null
}
