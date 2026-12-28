// Graphics over footage (roadmap step 2, part 2a; plans/graphics-over-footage.md on the reports branch). From a
// clip's right-click menu ("Add graphics…") or the end of Edit my recording ("Add graphics next"): the recording's
// words as they now play are sent to the server, which finds the moments worth a graphic (the space's AI picks them;
// without one, the numbers and spoken lists code finds). Step 1 shows the moments, each with what it would show and
// why: switch any off, change its kind or its words, or add one at the playhead. Step 2 shows each graphic finished on
// the person's own frame, drawn by the editor's own renderer: keep or drop it, move it to the other side, or make it a
// band or the whole screen. Step 3 puts every kept graphic on at once, as ordinary shapes and text on their own tracks,
// each with a soft sound as it appears: one change, so one undo takes it all off. Part 2b: the server also says where
// the person is in the frame (the space's AI looks once at the recording's filmstrip, else a guess from the picture),
// so side panels start on the free side, and a still that would cover the face says so. Part 2c: a picture, for
// something you can picture that text and shapes can't show, drawn by the space's AI: off by default and priced, its
// still drawn on a press (the AI writes the drawing once, the code stays on the server), its animation rendered as a
// transparent video only when the graphics are put on. Part 4b ("Memory"): every graphic put on is kept in the space's
// graphics library, and a moment that matches a saved one is offered it first ("From your library"), a picture for free.
import type { RuleSuggestion } from '@producer/core'
import type { Beat, BeatGraphic, FootageAsk, BeatKind, BeatLine, BeatPlan, BrandKitDoc, Framing, GraphicLayout, GraphicSide, GraphicSound, KeepGraphic, Palette, PersonBox, PlacedBeat, Project, TranscriptWord } from '@producer/core'
import { BEAT_KIND_NAMES, PERSON_BEAT_KINDS, respellBeats, cutawaySource, footageFor, momentClock, ownFootageUrl, defaultLayout, COVER_LIMIT, PICTURE_MAX, StageRenderer, applyGraphics, brandPalette, changeBeatKind, editable, estimateCost, faceCovered, findItem, graphicBox, graphicIsUsable, graphicItems, graphicSummary, kindsTurnedOff, layoutsFor, pictureBox, pictureDrawn, pictureSize, placeBeats, recordingEnd, recordingItemIds, recordingWords, sideFor, unSaved, websiteAddress, websiteSize, wordLines } from '@producer/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { CUT_OUT_ABOUT, putPersonInFront } from './cutOutActions'
import { loadSmartTools, toolUnavailable, useSmart } from './smartActions'
import { create } from 'zustand'
import { type CutawayFound, type CutawaySources, api, waitForJob } from '../lib/api'
import { graphicsApi } from '../lib/graphicsApi'
import { drawnTokens } from '../shell/producer/estimates'
import { systemApi, useIsDesktop } from '../shell/system'
import { toast } from '../lib/toast'
import './graphics.css'
import { LOCKED_NOTE, demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { makeResolver } from './media'
import { canCleanUp } from './RecordingCleanup'
import { useEditor } from './store'
import { useNames } from './panels/TranscriptNames'
import { NamesAsk } from '../shell/names/NamesAsk'
import { RulesFollowed } from '../shell/rules/SaveRule'
import { noteCorrection, RuleSuggestionCard } from '../shell/rules/SuggestRule'

type Phase =
  | { step: 'working'; progress: number; message: string; jobId?: string }
  | { step: 'failed'; message: string; back?: 'stills' }
  | { step: 'beats' }
  | { step: 'stills' }
  | { step: 'done'; count: number; pictures?: number; cutaways?: number; kept?: string; suggest?: RuleSuggestion }

interface GraphicsState {
  open: boolean
  session: number
  phase: Phase
  /** The recording's files (its clips may play the recording or a polished copy) and its words on the timeline. */
  assetIds: string[]
  words: TranscriptWord[]
  lines: BeatLine[]
  /** Where the recording starts and ends on the timeline. */
  from: number
  until: number
  beats: Beat[]
  note?: string
  /** How many of the space's rules the AI followed for this plan. */
  rules?: number
  /** Names on the graphics that aren't on the space's list, to ask about (step 47b). */
  names?: string[]
  sounds: GraphicSound[]
  sound: boolean
  /** Whole-screen graphics go behind the person, cut out on the server (part 6d). */
  inFront: boolean
  /** Where the person is in the recording's frame (null: not known, panels go on the right). */
  framing: Framing | null
  /** The recording file that was looked at, to tell whether it fills the canvas. */
  lookedAt?: string
  /** Pictures whose still is being drawn (by beat id): the job, and what it says. */
  drawing: Record<string, PictureWork>
}

interface PictureWork {
  jobId?: string
  progress: number
  message: string
  error?: string
}

export const useGraphics = create<GraphicsState>(() => ({ open: false, session: 0, phase: { step: 'beats' }, assetIds: [], words: [], lines: [], from: 0, until: 0, beats: [], sounds: [], sound: true, inFront: false, framing: null, drawing: {} }))
const G = () => useGraphics.getState()
const S = () => useEditor.getState()

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`

/** Make sure every file of the recording has its transcript in the project (fetched, else transcribed). */
async function ensureTranscripts(assetIds: string[], mine: () => boolean, say: (m: string) => void) {
  for (const id of assetIds) {
    const a = S().project.assets[id]
    if (!a || a.transcript) continue
    const rec = await api.asset(id).catch(() => null)
    if (rec?.asset.transcript) {
      S().updateMedia({ id, transcript: rec.asset.transcript })
      continue
    }
    say('Reading what was said (the first time, that takes a while for a long recording)')
    const job = await api.transcribe(id)
    const done = await waitForJob<{ transcript: NonNullable<typeof a.transcript> }>(job.id)
    if (!mine()) return
    if (done.result?.transcript) S().updateMedia({ id, transcript: done.result.transcript })
  }
}

/**
 * Open "Graphics over footage" on a recording: the clip right-clicked, or every clip of the recording's files (from the
 * end of Edit my recording, where the cut has split it and the sound step may have swapped in a polished copy).
 */
export async function openGraphics(o: { itemId?: string; assetIds?: string[]; /** Step 9c: false (Edit my recording, unless asked for) offers the AI's cutaways switched off. */ cutaways?: boolean }) {
  if (demoBlocked('Graphics over footage')) return
  if (G().open) return toast('Graphics are already being added')
  const p = S().project
  let assetIds = o.assetIds?.filter((id) => p.assets[id]) ?? []
  if (o.itemId) {
    const f = findItem(p, o.itemId)
    if (!f) return
    if (!editable(f)) return toast(LOCKED_NOTE)
    if (!canCleanUp(f.item)) return toast('Graphics go on a recording of someone talking: a video or sound clip')
    if (!assetIds.length) assetIds = [f.item.assetId]
  }
  if (!assetIds.length || !recordingItemIds(p, assetIds).length) return toast('The recording isn’t on the timeline')
  const session = G().session + 1
  useGraphics.setState({ open: true, session, assetIds, beats: [], note: undefined, rules: undefined, names: undefined, sounds: [], sound: true, framing: null, lookedAt: undefined, drawing: {}, phase: { step: 'working', progress: 0, message: 'Starting' } })
  const mine = () => G().session === session && G().open
  const say = (message: string, progress = -1, jobId?: string) => mine() && useGraphics.setState({ phase: { step: 'working', progress, message, jobId } })
  try {
    await ensureTranscripts(assetIds, mine, say)
    if (!mine()) return
    const project = S().project
    const words = recordingWords(project, assetIds)
    const lines = wordLines(words)
    if (!lines.length) throw new Error('No speech was found in this recording, so there is nothing to put graphics on')
    const ids = recordingItemIds(project, assetIds)
    const from = Math.min(...project.tracks.flatMap((t) => t.items).filter((i) => ids.includes(i.id)).map((i) => i.start))
    const until = recordingEnd(project, ids)
    // the picture to look at for where the person is: the first video clip of the recording
    const look = project.tracks
      .flatMap((t) => t.items)
      .filter((i) => ids.includes(i.id))
      .sort((a, b) => a.start - b.start)
      .map((i) => ('assetId' in i ? project.assets[i.assetId] : undefined))
      .find((a) => a?.kind === 'video')
    useGraphics.setState({ words, lines, from, until, lookedAt: look?.id })
    const job = await api.recordingGraphicsPlan({ projectId: project.id, from, lines, sound: true, ...(look ? { look: { assetId: look.id } } : {}) })
    if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
    say(job.message ?? 'Waiting to start', job.progress, job.id)
    const done = await waitForJob<{ plan: BeatPlan; sounds: GraphicSound[]; framing?: Framing | null }>(job.id, (j) => say(j.message ?? '', j.progress, job.id))
    if (!mine()) return
    if (!done.result?.plan) throw new Error('The moments didn’t come back')
    const beats = o.cutaways === false ? done.result.plan.beats.map((b) => (b.graphic.kind === 'cutaway' ? { ...b, on: false } : b)) : done.result.plan.beats
    useGraphics.setState({ beats, note: done.result.plan.note, rules: done.result.plan.rules, names: done.result.plan.names, sounds: done.result.sounds ?? [], sound: (done.result.sounds ?? []).length > 0, framing: done.result.framing ?? null, phase: { step: 'beats' } })
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return closeGraphics()
    useGraphics.setState({ phase: { step: 'failed', message: `Couldn’t find the moments: ${message}` } })
  }
}

export function closeGraphics() {
  const { phase, drawing } = G()
  if (phase.step === 'working' && phase.jobId) void api.cancelJob(phase.jobId).catch(() => undefined)
  // pictures still being drawn are stopped too: nobody will see them
  for (const w of Object.values(drawing)) if (w.jobId && !w.error) void api.cancelJob(w.jobId).catch(() => undefined)
  useGraphics.setState((st) => ({ open: false, session: st.session + 1, beats: [], words: [], lines: [], sounds: [], framing: null, lookedAt: undefined, drawing: {} }))
}

const setWork = (id: string, w: PictureWork | null) =>
  useGraphics.setState((st) => {
    const drawing = { ...st.drawing }
    if (w) drawing[id] = w
    else delete drawing[id]
    return { drawing }
  })

/** What a cutaway's footage is found with: its search words, and what is said over it (the AI checks it fits). */
export function footageWanted(pb: PlacedBeat): boolean {
  const g = pb.beat.graphic
  return g.kind === 'cutaway' && !footageFor(pb.beat)
}

/** What finding a cutaway's footage is doing, by where it comes from. */
const FINDING: Record<FootageAsk, string> = { auto: 'Looking through your footage', own: 'Looking through your footage', stock: 'Searching stock footage', library: 'Looking through your media library', ai: 'Making an AI clip' }

/** Where this space's cutaways can come from, asked once a space (step 9b). */
let sourcesAsked: { ws: string; p: Promise<CutawaySources | undefined> } | undefined
export function useCutawaySources(): CutawaySources | undefined {
  const ws = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const [got, setGot] = useState<CutawaySources>()
  useEffect(() => {
    if (demo || !ws) return
    if (sourcesAsked?.ws !== ws)
      sourcesAsked = {
        ws,
        p: api
          .cutawaysAvailable(ws)
          .then((x) => x.sources)
          .catch(() => undefined),
      }
    let alive = true
    void sourcesAsked.p.then((x) => alive && setGot(x))
    return () => {
      alive = false
    }
  }, [demo, ws])
  return got
}
/** Forget the sources asked (tests; a key added in Settings). */
export const forgetCutawaySources = () => (sourcesAsked = undefined)

/** An AI clip's price for a cutaway of `seconds`, in words: "about $0.40 for 5 s", or who is billed when it isn't known. */
export function aiClipPrice(ai: CutawaySources['ai'], seconds: number): string {
  if (!ai) return ''
  const s = Math.max(1, Math.ceil(seconds))
  if (ai.pricePerSecond) {
    const usd = ai.pricePerSecond * s
    return `about $${usd < 10 ? usd.toFixed(2) : usd.toFixed(0)} for ${s} s`
  }
  return ai.provider === 'gemini' ? `${s} s, billed to your space’s Google key` : `${s} s, billed to your space’s key`
}

/**
 * Step 9: find a cutaway's footage (step 17: the person's own first, then free stock, the space's AI looking at each
 * result first). `again` finds another:
 * the ones already used for these search words are skipped. Says so beside the cutaway when nothing showed it.
 */
export async function findFootage(pb: PlacedBeat, again = false): Promise<boolean> {
  const g = pb.beat.graphic
  const id = pb.beat.id
  const already = G().drawing[id]
  if (g.kind !== 'cutaway' || (already && !already.error)) return false
  const session = G().session
  const mine = () => G().session === session && G().open
  const prev = G().beats.find((b) => b.id === id)?.footage
  const source = cutawaySource(g)
  const avoid = again && prev?.search === g.search && (prev.asked ?? prev.source) === source ? (prev.tried ?? []) : []
  // a moment of their own footage another cutaway here has isn't offered twice
  const others = G().beats.flatMap((b) => (b.id !== id && b.footage?.source === 'own' ? [ownFootageUrl(b.footage.asset.id, b.footage.at ?? 0)] : []))
  const skip = [...avoid, ...others].slice(-40)
  setWork(id, { progress: 0, message: FINDING[source] })
  try {
    const job = await api.findCutaway({ projectId: S().project.id, search: g.search, said: pb.words.map((w) => w.w).join(' ').slice(0, 600), seconds: Math.round(pb.duration * 100) / 100, ...(skip.length ? { avoid: skip } : {}), source })
    if (!mine()) return void api.cancelJob(job.id).catch(() => undefined), false
    setWork(id, { jobId: job.id, progress: job.progress, message: FINDING[source] })
    const done = await waitForJob<CutawayFound>(job.id, (j) => mine() && setWork(id, { jobId: job.id, progress: j.progress, message: j.message ?? '' }))
    if (!mine()) return false
    const r = done.result
    if (!r?.asset) throw new Error('The footage didn’t come back')
    // the clip this one replaces was only ever on the stills: to the trash (restorable), not left in the project's media
    // (never their own footage: that is theirs, and was there before)
    if (prev?.asset && prev.source !== 'own' && prev.asset.id !== r.asset.id && !S().project.tracks.some((t) => t.items.some((it) => 'assetId' in it && it.assetId === prev.asset.id)))
      void api.deleteAsset(prev.asset.id).catch(() => undefined)
    setBeat(id, {
      footage: {
        search: g.search,
        source: r.source ?? (source === 'auto' ? 'stock' : source),
        ...(source === 'auto' ? { asked: 'auto' as const } : {}),
        asset: r.asset,
        ...(r.at !== undefined ? { at: r.at } : {}),
        ...(r.credit ? { credit: r.credit } : r.title ? { credit: { author: r.title } } : {}),
        ...(r.passedOver?.length ? { passedOver: r.passedOver } : {}),
        ...(r.clipId ? { clipId: r.clipId } : {}),
        tried: [...avoid, r.url],
      },
    })
    setWork(id, null)
    return true
  } catch (e) {
    if (!mine()) return false
    setWork(id, { progress: 0, message: '', error: e instanceof Error ? e.message : 'It failed' })
    return false
  }
}

/** The words said while a graphic shows, from when it appears (a picture's drawing is timed to them). */
const wordsFrom = (pb: PlacedBeat) => pb.words.map((w) => ({ w: w.w, start: Math.max(0, Math.round((w.start - pb.start) * 1000) / 1000), end: Math.max(0, Math.round((w.end - pb.start) * 1000) / 1000) }))

/**
 * Draw a picture's still: the space's AI writes the drawing once (a few minutes), and one frame of it comes back. The
 * code stays on the server with the job; the animation is rendered from it when the graphics are put on.
 */
export async function drawPicture(pb: PlacedBeat) {
  const g = pb.beat.graphic
  const already = G().drawing[pb.beat.id]
  if (g.kind !== 'picture' || (already && !already.error)) return
  const session = G().session
  const mine = () => G().session === session && G().open
  const id = pb.beat.id
  setWork(id, { progress: -1, message: 'Starting' })
  try {
    const project = S().project
    const job = await api.recordingGraphicsPicture({ projectId: project.id, description: g.description, words: wordsFrom(pb), duration: pb.duration, size: pictureSize(project, pb.layout) })
    if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
    setWork(id, { jobId: job.id, progress: job.progress, message: job.message ?? 'Waiting to start' })
    const done = await waitForJob<{ still: string; description: string }>(job.id, (j) => mine() && setWork(id, { jobId: job.id, progress: j.progress, message: j.message ?? '' }))
    if (!mine()) return
    if (!done.result?.still) throw new Error('The still didn’t come back')
    setBeat(id, { drawing: { jobId: job.id, still: done.result.still, description: done.result.description ?? g.description } })
    setWork(id, null)
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return setWork(id, null)
    setWork(id, { progress: 0, message: '', error: message })
  }
}

/**
 * Put the graphics on: the pictures' animations rendered first (each a transparent video at the length its graphic is
 * on screen), then everything at once in one change, so one undo takes it all off.
 */
async function putGraphicsOn(pal: Palette) {
  const session = G().session
  const mine = () => G().session === session && G().open
  const placedNow = () => placeBeats(G().beats.filter((b) => graphicIsUsable(b.graphic)), G().words, G().until)
  // a picture from the library is used as it is at its own length; at another, rendered again from the library's drawing
  // when it was kept (free), else used as it is
  const todo = placedNow().filter((pb) => {
    const d = pb.beat.drawing
    return pb.beat.graphic.kind === 'picture' && !!d && (!d.asset || d.rendered !== pb.duration) && (!!d.jobId || !!d.saved)
  })
  // part 6c: each website recorded at its box's size and its time on screen (again when the address or length changed)
  const sites = placedNow().filter((pb) => {
    const g = pb.beat.graphic
    const c = pb.beat.capture
    return g.kind === 'website' && (!c || c.url !== g.url || c.rendered !== pb.duration || !!c.ai !== !!g.ai)
  })
  // step 9: each cutaway's footage, found now if it wasn't on the stills
  const cuts = placedNow().filter(footageWanted)
  let doing = 'render the picture'
  try {
    for (const [k, pb] of cuts.entries()) {
      doing = 'find the footage'
      const g = pb.beat.graphic
      useGraphics.setState({ phase: { step: 'working', progress: 0, message: `Finding footage${cuts.length > 1 ? ` (${k + 1} of ${cuts.length})` : ''}: ${g.kind === 'cutaway' ? g.search : ''}` } })
      const ok = await findFootage(pb)
      if (!mine()) return
      if (!ok) throw new Error(`${(G().drawing[pb.beat.id]?.error ?? 'nothing showed it').replace(/\.$/, '')}. Change its search words, or drop it.`)
    }
    for (const [k, pb] of sites.entries()) {
      const g = pb.beat.graphic
      if (g.kind !== 'website' || !g.confirmed) continue
      doing = 'record the website'
      const what = `Recording the website${sites.length > 1 ? ` (${k + 1} of ${sites.length})` : ''}`
      useGraphics.setState({ phase: { step: 'working', progress: 0, message: what } })
      const project = S().project
      const job = await api.recordWebsite({ projectId: project.id, url: g.url, confirmed: true, ...websiteSize(project, pb.layout), duration: Math.min(60, pb.duration), words: wordsFrom(pb).map((w) => ({ w: w.w, start: w.start })), ...(g.ai ? { ai: true } : {}) })
      if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
      useGraphics.setState({ phase: { step: 'working', progress: job.progress, message: what, jobId: job.id } })
      const done = await waitForJob<{ asset: NonNullable<Beat['capture']>['asset']; title: string }>(job.id, (j) => mine() && useGraphics.setState({ phase: { step: 'working', progress: j.progress, message: `${what}: ${j.message ?? ''}`, jobId: job.id } }))
      if (!mine()) return
      if (!done.result?.asset) throw new Error('The recording didn’t come back')
      setBeat(pb.beat.id, { capture: { url: g.url, asset: done.result.asset, rendered: pb.duration, ...(g.ai ? { ai: true } : {}), ...(done.result.title ? { title: done.result.title } : {}) } })
    }
    doing = 'render the picture'
    for (const [k, pb] of todo.entries()) {
      const d = pb.beat.drawing!
      const what = `Rendering the animation${todo.length > 1 ? ` (${k + 1} of ${todo.length})` : ''}`
      useGraphics.setState({ phase: { step: 'working', progress: 0, message: what } })
      const job = await api.recordingGraphicsPictureRender({ projectId: S().project.id, ...(d.jobId ? { stillJobId: d.jobId } : { savedId: d.saved }), duration: pb.duration, name: d.description.slice(0, 120) })
      if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
      useGraphics.setState({ phase: { step: 'working', progress: job.progress, message: what, jobId: job.id } })
      const done = await waitForJob<{ asset: NonNullable<Beat['drawing']>['asset'] }>(job.id, (j) => mine() && useGraphics.setState({ phase: { step: 'working', progress: j.progress, message: `${what}: ${j.message ?? ''}`, jobId: job.id } }))
      if (!mine()) return
      if (!done.result?.asset) throw new Error('The animation didn’t come back')
      setBeat(pb.beat.id, { drawing: { ...d, asset: done.result.asset, rendered: pb.duration } })
    }
    if (!mine()) return
    const placed = placedNow()
    const r = applyGraphics(S().project, placed, pal, G().sound ? G().sounds : [])
    S().commit(r.project, r.count === 1 ? 'Graphic' : 'Graphics')
    // part 6d: the whole-screen ones go behind the speaker once the person is cut out (it runs on; the panel can close)
    const behind = G().inFront ? placed.filter((pb) => pb.layout === 'screen').flatMap((pb) => r.itemsByBeat[pb.beat.id] ?? []) : []
    if (behind.length) void putPersonInFront(behind)
    const done = { step: 'done' as const, count: r.count, pictures: placed.filter((pb) => pb.beat.graphic.kind === 'picture').length, cutaways: placed.filter((pb) => pb.beat.graphic.kind === 'cutaway').length }
    useGraphics.setState({ phase: done })
    // kept in the space's library meanwhile; the last step says so when it's done
    void keepInLibrary(placed).then((kept) => {
      if (kept && mine() && G().phase.step === 'done') useGraphics.setState((st) => ({ phase: { ...(st.phase as typeof done), kept } }))
    })
    // part 4c: a kind of graphic turned off every time it was offered, kept as a correction; in a third video, a rule
    const off = kindsTurnedOff(G().beats)
    const { workspaceId, demo, project } = S()
    if (off.length && !demo)
      void noteCorrection(workspaceId, { kind: 'graphic-off', graphics: off, occasion: project.id, from: { projectId: project.id, projectName: project.name } }).then((suggest) => {
        if (suggest && mine() && G().phase.step === 'done') useGraphics.setState((st) => ({ phase: { ...(st.phase as typeof done), suggest } }))
      })
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return useGraphics.setState({ phase: { step: 'stills' } })
    useGraphics.setState({ phase: { step: 'failed', message: `Couldn’t ${doing}: ${message}`, back: 'stills' } })
  }
}

/** What is sent to the library for a graphic put on: its words or picture, layout, and the saved one it came from. */
export function keepOf(pb: PlacedBeat): KeepGraphic {
  const d = pb.beat.drawing
  return {
    graphic: pb.beat.graphic,
    layout: pb.layout,
    ...(pb.beat.library ? { library: pb.beat.library.id } : {}),
    ...(pb.beat.graphic.kind === 'picture' && d?.asset ? { picture: { assetId: d.asset.id, still: d.still, rendered: d.rendered ?? pb.duration, ...(d.jobId ? { stillJobId: d.jobId } : {}) } } : {}),
  }
}

/**
 * Part 4b: the graphics just put on, kept in the space's graphics library (one already there counts a use). Says what
 * happened in one sentence for the last step; the graphics are on whatever the library says.
 */
export async function keepInLibrary(placed: PlacedBeat[]): Promise<string | undefined> {
  const { workspaceId, demo, project } = S()
  // a website is the person's page for this video, and a cutaway is footage: never kept in the library
  const keep = placed.filter((pb) => pb.beat.graphic.kind !== 'website' && pb.beat.graphic.kind !== 'cutaway')
  if (demo || !workspaceId || !keep.length) return undefined
  try {
    const r = await graphicsApi.keep(workspaceId, { projectId: project.id, projectName: project.name, graphics: keep.map(keepOf) })
    const parts = [r.added ? `${r.added} new in your space’s graphics library` : '', r.used ? `${r.used} already there, counted as used again` : ''].filter(Boolean)
    const full = r.full ? ` ${r.full === 1 ? 'One wasn’t' : `${r.full} weren’t`} kept: the library is full (500). Remove some in Library → Graphics.` : ''
    return `${parts.length ? `${parts.join('; ')}. Next time a video needs one like ${placed.length === 1 ? 'it' : 'them'}, it is offered first.` : ''}${full}`.trim() || undefined
  } catch (e) {
    return `They couldn’t be kept in your space’s graphics library: ${e instanceof Error ? e.message : 'it failed'}.`
  }
}

/** The space's animation model, for a picture's price (absent: not known, or a plan with no price). */
function usePictureAi(): { provider: string; model?: string } | undefined {
  const desktop = useIsDesktop()
  const ws = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const [ai, setAi] = useState<{ provider: string; model?: string }>()
  useEffect(() => {
    if (demo || (!desktop && !ws)) return
    let alive = true
    systemApi
      .aiSettings(desktop ? undefined : (ws ?? undefined))
      .then((x) => alive && setAi(x.effective.animation))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [demo, desktop, ws])
  return ai
}

/** Roughly what drawing one picture costs on this model, as words ("roughly $0.90"), or null when there is no price. */
export function picturePrice(ai: { provider: string; model?: string } | undefined): string | null {
  if (!ai?.model) return null
  const t = drawnTokens('clean')
  const usd = estimateCost(ai.provider, ai.model, t.input, t.output)
  if (!(usd > 0)) return null
  return `roughly $${usd < 1 ? usd.toFixed(2) : usd.toFixed(usd < 10 ? 1 : 0)}`
}

const setBeat = (id: string, patch: Partial<Beat>) => useGraphics.setState((st) => ({ beats: st.beats.map((b) => (b.id === id ? { ...b, ...patch } : b)) }))

/** A graphic added by the person at the playhead: the line being said there, as a term to start with. */
export function addBeatAtPlayhead() {
  const { lines, beats } = G()
  const t = S().playhead
  // the line being said at the playhead, else the nearest one within a moment, else the next one
  const near = (l: BeatLine) => (t < l.start ? l.start - t : t > l.end ? t - l.end : 0)
  const close = [...lines].sort((a, b) => near(a) - near(b))[0]
  const line = close && near(close) <= 0.3 ? close : lines.find((l) => l.start >= t)
  if (!line) return toast('Move the playhead to where something is said')
  const text = line.text.split(/\s+/).slice(0, 6).join(' ').replace(/[,.;:]+$/, '')
  const id = `p${Date.now().toString(36)}`
  const added: Beat = { id, start: line.start, end: line.end, graphic: { kind: 'term', text }, why: 'added by you', on: true, from: 'person', layout: 'band', side: sideFor(G().framing) }
  useGraphics.setState({ beats: [...beats, added].sort((a, b) => a.start - b.start) })
}

/** The brand palette the graphics are drawn in: the space's kit (the project's own copy in the demo). */
export function usePalette(): Palette | null {
  const workspaceId = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const projectBrand = useEditor((s) => s.project.brand)
  const [kit, setKit] = useState<Pick<BrandKitDoc, 'colors' | 'fonts'> | null | undefined>(demo || !workspaceId ? (projectBrand ?? null) : undefined)
  useEffect(() => {
    if (demo || !workspaceId) return
    let alive = true
    api
      .brand(workspaceId)
      .then((b) => alive && setKit(b))
      .catch(() => alive && setKit(projectBrand ?? null))
    return () => {
      alive = false
    }
  }, [demo, workspaceId, projectBrand])
  return useMemo(() => (kit === undefined ? null : brandPalette(kit)), [kit])
}

export function GraphicsHost() {
  const open = useGraphics((s) => s.open)
  return open ? <GraphicsDialog /> : null
}

function GraphicsDialog() {
  const phase = useGraphics((s) => s.phase)
  const pal = usePalette()
  return (
    <EditorDialog title="Graphics over footage" onClose={closeGraphics} className="ed-cleanup ed-gfx" style={{ maxWidth: phase.step === 'stills' ? 860 : 680 }}>
      {phase.step === 'working' && (
        <>
          <div className="ed-cleanup-body" role="status">
            <p>{phase.message || 'Working'}</p>
            <progress max={1} value={phase.progress >= 0 ? phase.progress : undefined} aria-label="Finding the moments for graphics" />
            <p className="muted">It reads what is said and finds the moments a graphic would add to: a number, a list, a comparison. Nothing changes until you say yes.</p>
          </div>
          <footer>
            <button type="button" className="btn sm" onClick={closeGraphics}>
              Stop
            </button>
          </footer>
        </>
      )}
      {phase.step === 'failed' && (
        <>
          <div className="ed-cleanup-body">
            <p role="alert">{phase.message}</p>
          </div>
          <footer>
            {phase.back && (
              <button type="button" className="btn sm" onClick={() => useGraphics.setState({ phase: { step: 'stills' } })}>
                Back
              </button>
            )}
            <button type="button" className="btn sm" onClick={closeGraphics}>
              Close
            </button>
          </footer>
        </>
      )}
      {phase.step === 'beats' && <BeatMap />}
      {phase.step === 'stills' && <Stills pal={pal} />}
      {phase.step === 'done' && (
        <>
          <div className="ed-cleanup-body">
            <p className="ed-cleanup-step">Done</p>
            <p>{doneSentence(phase)}</p>
            {phase.kept && <p>{phase.kept}</p>}
            <p className="muted">One Undo takes them all off again.</p>
            {phase.suggest && <RuleSuggestionCard suggestion={phase.suggest} workspaceId={useEditor.getState().workspaceId ?? undefined} onDone={() => useGraphics.setState((st) => ({ phase: { ...st.phase, suggest: undefined } as GraphicsState['phase'] }))} />}
          </div>
          <footer>
            <button type="button" className="btn sm primary" data-autofocus onClick={closeGraphics}>
              Close
            </button>
          </footer>
        </>
      )}
    </EditorDialog>
  )
}

/** Step 1: the moments, in time order, each with what it would show and why. */
function BeatMap() {
  const beats = useGraphics((s) => s.beats)
  const note = useGraphics((s) => s.note)
  const rules = useGraphics((s) => s.rules)
  const names = useGraphics((s) => s.names)
  const ws = useNames().ws
  const sounds = useGraphics((s) => s.sounds)
  const sound = useGraphics((s) => s.sound)
  const from = useGraphics((s) => s.from)
  const until = useGraphics((s) => s.until)
  const inFront = useGraphics((s) => s.inFront)
  const tools = useSmart((s) => s.tools)
  useEffect(() => void loadSmartTools(), [])
  const [editing, setEditing] = useState<string | null>(null)
  const on = beats.filter((b) => b.on)
  const screens = on.filter((b) => (b.layout ?? defaultLayout(b.graphic)) === 'screen').length
  const cutOutReady = !!tools && !toolUnavailable(tools, 'removeBackground')
  const ready = on.filter((b) => graphicIsUsable(b.graphic))
  const length = Math.max(0, until - from)
  const every = on.length ? length / on.length : 0
  const price = picturePrice(usePictureAi())
  const pictures = beats.some((b) => b.graphic.kind === 'picture')
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">Step 1 of 3: the moments</p>
        {note && <p className="ed-cleanup-note">{note}</p>}
        <RulesFollowed n={rules} />
        <NamesAsk ws={ws} names={names} where="on a graphic" onSpell={(r) => useGraphics.setState((s) => ({ beats: s.beats.map((b) => (b.library ? b : respellBeats([b], [r])[0]!)) }))} />
        <p>
          {on.length ? (
            <>
              <b>
                {on.length} {on.length === 1 ? 'graphic' : 'graphics'}
              </b>{' '}
              in {clock(length)}
              {on.length > 1 && every >= 30 ? `, about one every ${every >= 90 ? `${Math.round(every / 60)} minutes` : 'minute'}` : ''}. Switch any off, change what it shows, or add one where the playhead is.
            </>
          ) : (
            'No graphics yet. Add one where the playhead is, or switch one back on.'
          )}
        </p>
        {beats.length > 0 && (
          <ul className="ed-cleanup-list ed-gfx-list" aria-label="The moments">
            {beats.map((b) => (
              <li key={b.id} className={b.on ? undefined : 'off'}>
                <label>
                  <input type="checkbox" checked={b.on} onChange={(e) => setBeat(b.id, { on: e.target.checked })} />
                  <span className="ed-cleanup-at">{clock(b.start)}</span>
                  <span className="ed-cleanup-what">
                    <b>{BEAT_KIND_NAMES[b.graphic.kind]}:</b> {summary(b.graphic)}
                    <span className="ed-cleanup-why muted">
                      {b.why}
                      {!graphicIsUsable(b.graphic) && (b.graphic.kind === 'website' ? ' · needs a web address and your word that it’s yours to show' : ' · needs more words before it can be drawn')}
                    </span>
                    {b.library && <FromLibrary beat={b} />}
                  </span>
                </label>
                <button type="button" className="btn sm ghost" aria-expanded={editing === b.id} onClick={() => setEditing(editing === b.id ? null : b.id)}>
                  {editing === b.id ? 'Done' : 'Edit'}
                </button>
                {editing === b.id && <BeatEditor beat={b} />}
              </li>
            ))}
          </ul>
        )}
        {pictures && (
          <p className="muted" role="note">
            A picture is drawn by your AI, after you have seen its still: {price ? `${price} each` : 'it uses your AI’s credit'}, and a few minutes. The pictures your AI suggests start switched off.
          </p>
        )}
        <div className="ed-gfx-row">
          <button type="button" className="btn sm" onClick={addBeatAtPlayhead}>
            Add one at the playhead
          </button>
          <label className="ed-gfx-check">
            <input type="checkbox" checked={sound && sounds.length > 0} disabled={!sounds.length} onChange={(e) => useGraphics.setState({ sound: e.target.checked })} />A soft sound as each one appears
          </label>
          {screens > 0 && (
            <label className="ed-gfx-check" title={CUT_OUT_ABOUT}>
              <input type="checkbox" checked={inFront} disabled={!cutOutReady} onChange={(e) => useGraphics.setState({ inFront: e.target.checked })} />
              The person in front of the whole-screen {screens === 1 ? 'graphic' : 'graphics'} (cut out on your server, a few minutes)
            </label>
          )}
        </div>
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={closeGraphics}>
          Cancel
        </button>
        <button type="button" className="btn sm primary" disabled={!ready.length} onClick={() => useGraphics.setState({ phase: { step: 'stills' } })}>
          See the stills
        </button>
      </footer>
    </>
  )
}

/** A graphic in a few words, for the list. */
export const summary = (g: BeatGraphic): string => graphicSummary(g)

const savedOn = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })

/** "From your library: saved 3 Dec", with "Make a new one" (the moment back to its own graphic, drawn anew). */
function FromLibrary({ beat }: { beat: Beat }) {
  const picture = beat.graphic.kind === 'picture'
  return (
    <span className="ed-gfx-lib">
      <span>
        From your library: saved {savedOn(beat.library!.savedAt)}
        {picture ? ', drawn already (free)' : ', in your brand’s colours'}
      </span>
      <button
        type="button"
        className="btn sm ghost"
        onClick={(e) => {
          e.preventDefault()
          useGraphics.setState((st) => ({ beats: st.beats.map((b) => (b.id === beat.id ? unSaved(b) : b)) }))
        }}
      >
        Make a new one
      </button>
    </span>
  )
}

const linesOf = (s: string, max: number) =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
    .slice(0, max)

function BeatEditor({ beat }: { beat: Beat }) {
  const g = beat.graphic
  const set = (graphic: BeatGraphic) => setBeat(beat.id, { graphic })
  return (
    <div className="ed-gfx-edit">
      <label>
        What it shows
        <select value={g.kind} onChange={(e) => setBeat(beat.id, changeBeatKind(beat, e.target.value as BeatKind))}>
          {PERSON_BEAT_KINDS.map((k) => (
            <option key={k} value={k}>
              {BEAT_KIND_NAMES[k]}
            </option>
          ))}
        </select>
      </label>
      {g.kind === 'stat' && (
        <>
          <label>
            The figure
            <input value={g.value} maxLength={14} onChange={(e) => set({ ...g, value: e.target.value })} />
          </label>
          <label>
            What it is
            <input value={g.label} maxLength={60} onChange={(e) => set({ ...g, label: e.target.value })} />
          </label>
        </>
      )}
      {g.kind === 'term' && (
        <>
          <label>
            The words
            <input value={g.text} maxLength={56} onChange={(e) => set({ ...g, text: e.target.value })} />
          </label>
          <label>
            Second line (or none)
            <input value={g.sub ?? ''} maxLength={60} onChange={(e) => set({ kind: 'term', text: g.text, ...(e.target.value ? { sub: e.target.value } : {}) })} />
          </label>
        </>
      )}
      {(g.kind === 'list' || g.kind === 'bars' || g.kind === 'timeline') && (
        <>
          <label>
            Heading (or none)
            <input value={g.title ?? ''} maxLength={40} onChange={(e) => set({ ...g, title: e.target.value || undefined })} />
          </label>
          <label>
            {g.kind === 'list' ? 'One item per line' : g.kind === 'bars' ? 'One bar per line: label: value' : 'One per line: label — detail'}
            <textarea
              rows={4}
              defaultValue={g.kind === 'list' ? g.items.join('\n') : g.kind === 'bars' ? g.items.map((b) => `${b.label}: ${b.value}`).join('\n') : g.items.map((i) => (i.detail ? `${i.label} — ${i.detail}` : i.label)).join('\n')}
              onChange={(e) => {
                const ls = linesOf(e.target.value, g.kind === 'bars' ? 6 : 5)
                if (g.kind === 'list') set({ ...g, items: ls.map((l) => l.slice(0, 48)) })
                else if (g.kind === 'bars')
                  set({
                    ...g,
                    items: ls.flatMap((l) => {
                      const m = /^(.*?)[:=]\s*(-?[\d.,]+)/.exec(l)
                      const v = m ? Number(m[2].replace(/,/g, '')) : NaN
                      return m && Number.isFinite(v) && v >= 0 ? [{ label: m[1].trim().slice(0, 24), value: v }] : []
                    }),
                  })
                else set({ ...g, items: ls.map((l) => { const [label, detail] = l.split(/\s+[—–-]\s+/); return { label: label.slice(0, 28), ...(detail ? { detail: detail.slice(0, 40) } : {}) } }) })
              }}
            />
          </label>
        </>
      )}
      {g.kind === 'picture' && (
        <label>
          What to draw (the thing itself, and what it does while you talk about it)
          <textarea rows={3} defaultValue={g.description} maxLength={PICTURE_MAX} onChange={(e) => set({ kind: 'picture', description: e.target.value })} />
        </label>
      )}
      {g.kind === 'cutaway' && (
        <>
          <label>
            What the footage shows (a few plain words, like “harbour at dawn”)
            <input value={g.search} maxLength={60} onChange={(e) => set({ kind: 'cutaway', search: e.target.value, ...(g.source ? { source: g.source } : {}) })} />
          </label>
          <span className="muted">A few seconds of footage over the whole screen while you keep talking: your own footage when some of it shows this, else free stock (your AI looks at each one before using it, up to nine small pictures), or on the next step a clip from your media library or an AI clip. You see the one chosen on the next step.</span>
        </>
      )}
      {g.kind === 'website' && (
        <>
          <label>
            The page to show
            <input type="url" inputMode="url" placeholder="example.com/pricing" value={g.url} maxLength={2048} onChange={(e) => set({ kind: 'website', url: e.target.value, confirmed: g.confirmed, ...(g.ai ? { ai: true } : {}) })} />
          </label>
          {g.url.trim() && !websiteAddress(g.url) && <span className="ps-field-err">That isn’t a web address. Give one like example.com/pricing.</span>}
          <label className="ed-gfx-check">
            <input type="checkbox" checked={g.confirmed} onChange={(e) => set({ ...g, confirmed: e.target.checked })} />
            This page is mine, or one I have the right to show in a video.
          </label>
          <label className="ed-gfx-check">
            <input type="checkbox" checked={!!g.ai} onChange={(e) => set({ kind: 'website', url: g.url, confirmed: g.confirmed, ...(e.target.checked ? { ai: true } : {}) })} />
            Let your AI choose where it stops (a few cents)
          </label>
          <span className="muted">Recorded when you put the graphics on: it scrolls to the headings and pictures you name as you say them, and a cookie banner is declined. Public pages only: one behind a sign-in or a “prove you’re human” check can’t be shown.</span>
        </>
      )}
      {g.kind === 'compare' && (
        <>
          {(['left', 'right'] as const).map((side) => (
            <fieldset key={side}>
              <legend>{side === 'left' ? 'First side' : 'Second side'}</legend>
              <input aria-label={`${side === 'left' ? 'First' : 'Second'} side heading`} value={g[side].title} maxLength={30} onChange={(e) => set({ ...g, [side]: { ...g[side], title: e.target.value } })} />
              <textarea aria-label={`${side === 'left' ? 'First' : 'Second'} side points, one per line`} rows={3} defaultValue={g[side].points.join('\n')} onChange={(e) => set({ ...g, [side]: { ...g[side], points: linesOf(e.target.value, 3).map((l) => l.slice(0, 48)) } })} />
            </fieldset>
          ))}
        </>
      )}
    </div>
  )
}

/** The graphics as they will play, from the kept moments that can be drawn. */
function usePlaced(): PlacedBeat[] {
  const beats = useGraphics((s) => s.beats)
  const words = useGraphics((s) => s.words)
  const until = useGraphics((s) => s.until)
  return useMemo(() => placeBeats(beats.filter((b) => graphicIsUsable(b.graphic)), words, until), [beats, words, until])
}

/** Step 2: each graphic finished on the person's own frame. */
/**
 * The person's box on the canvas, when the recording looked at fills it (the same shape; Edit my recording makes the
 * project the recording's own size). Otherwise the covering check is left out: the box would be in the wrong place.
 */
export function personOnCanvas(project: Project, framing: Framing | null, assetId: string | undefined): PersonBox | null {
  const a = assetId ? project.assets[assetId] : undefined
  if (!framing?.person || !a?.width || !a.height) return null
  return Math.abs(a.width / a.height - project.width / project.height) < 0.02 ? framing.person : null
}

/** One sentence on where the person is and what that means for the graphics. */
export function framingNote(f: Framing | null): string | null {
  if (!f?.person) return null
  const mid = (f.person.left + f.person.right) / 2
  const where = mid < 0.4 ? 'on the left of the frame' : mid > 0.6 ? 'on the right of the frame' : 'in the middle of the frame'
  const then = f.free === 'neither' ? 'so the graphics go in a lower band, below your face' : `so side panels go on the ${f.free}`
  return f.from === 'ai' ? `Your AI looked at the recording: you are ${where}, ${then}.` : `A guess from the picture (your AI didn’t look at it): you seem to be ${where}, ${then}. Check each still.`
}

function Stills({ pal }: { pal: Palette | null }) {
  const placed = usePlaced()
  const wanted = useGraphics((s) => s.beats.filter((b) => b.on && graphicIsUsable(b.graphic)).length)
  const left = wanted - placed.length
  const project = useEditor((s) => s.project)
  const framing = useGraphics((s) => s.framing)
  const lookedAt = useGraphics((s) => s.lookedAt)
  const person = personOnCanvas(project, framing, lookedAt)
  const landscape = project.width >= project.height
  const drawing = useGraphics((s) => s.drawing)
  const price = picturePrice(usePictureAi())
  // every picture needs its still before the graphics go on (the still is the person's yes to its price)
  const undrawn = placed.filter((pb) => !pictureDrawn(pb.beat)).length
  const busy = Object.values(drawing).some((w) => !w.error)
  const apply = () => {
    if (!pal || !placed.length || undrawn || busy) return
    void putGraphicsOn(pal)
  }
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">Step 2 of 3: the stills</p>
        <p>Each graphic on your own frame, finished. Drop any you don’t want, move one to the other side, or make it a band across the lower part or the whole screen.</p>
        {framingNote(framing) && <p className="muted">{framingNote(framing)}</p>}
        {left > 0 && (
          <p className="ed-cleanup-note">
            {left === 1 ? '1 graphic is' : `${left} graphics are`} left out: {left === 1 ? 'it' : 'each'} would be on screen for less than a second and a half before the next one starts. Go back and switch one of the two off, or add it further along.
          </p>
        )}
        {!pal ? (
          <p role="status">Getting your brand kit…</p>
        ) : !placed.length ? (
          <p className="ed-cleanup-note">No graphics are left: go back and switch some on.</p>
        ) : (
          <ul className="ed-gfx-stills" aria-label="The stills">
            {placed.map((pb) => (
              <li key={pb.beat.id}>
                <GraphicStill project={project} pb={pb} pal={pal} />
                {pb.beat.graphic.kind === 'picture' && <PictureControls pb={pb} work={drawing[pb.beat.id]} price={price} />}
                {pb.beat.graphic.kind === 'cutaway' && <CutawayControls pb={pb} work={drawing[pb.beat.id]} />}
                {pb.layout !== 'screen' && faceCovered(graphicBox(project, pb.layout, pb.side), project, person) > COVER_LIMIT && (
                  <p className="ed-cleanup-note" role="note">
                    This covers your face: move it to the other side, or make it a band or the whole screen.
                  </p>
                )}
                <div className="ed-gfx-still-ctl">
                  <span>
                    <b>{clock(pb.start)}</b> {BEAT_KIND_NAMES[pb.beat.graphic.kind]}: {summary(pb.beat.graphic)}
                  </span>
                  <div className="ed-gfx-row">
                    <SegButtons label="Where" value={pb.layout} options={layoutsFor(pb.beat.graphic).map((l) => ({ value: l, label: LAYOUT_NAMES[l] }))} onChange={(v) => setBeat(pb.beat.id, { layout: v as GraphicLayout })} />
                    {landscape && pb.layout !== 'screen' && <SegButtons label="Side" value={pb.side} options={[{ value: 'left', label: 'Left' }, { value: 'right', label: 'Right' }]} onChange={(v) => setBeat(pb.beat.id, { side: v as GraphicSide })} />}
                    <button type="button" className="btn sm ghost" onClick={() => setBeat(pb.beat.id, { on: false })}>
                      Drop
                    </button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        )}
      </div>
      <footer>
        {undrawn > 0 && (
          <span className="muted" role="note">
            Draw {undrawn === 1 ? 'the picture’s still' : 'each picture’s still'} first, or drop {undrawn === 1 ? 'it' : 'them'}.
          </span>
        )}
        <button type="button" className="btn sm" onClick={() => useGraphics.setState({ phase: { step: 'beats' } })}>
          Back
        </button>
        <button type="button" className="btn sm primary" disabled={!pal || !placed.length || undrawn > 0 || busy} onClick={apply}>
          {placed.length === 1 ? 'Put the graphic on' : `Put ${placed.length} graphics on`}
        </button>
      </footer>
    </>
  )
}

/** What went on, in words: graphics are shapes and text to change by hand; cutaways are silent stock footage. */
export function doneSentence(d: { count: number; pictures?: number; cutaways?: number }): string {
  const cuts = d.cutaways ?? 0
  const graphics = d.count - cuts
  const g = graphics
    ? `${graphics} ${graphics === 1 ? 'graphic' : 'graphics'} added on their own tracks above the footage. ${graphics === 1 ? 'It is' : 'They are'} ordinary shapes and text${d.pictures ? ` (${d.pictures === 1 ? 'the picture is a drawn video' : 'the pictures are drawn videos'})` : ''}: change a word, move one or change its timing by hand.`
    : ''
  const c = cuts ? `${cuts === 1 ? 'A cutaway' : `${cuts} cutaways`} added over the footage, silent, so your voice goes on underneath. Move ${cuts === 1 ? 'it' : 'one'} or change ${cuts === 1 ? 'its' : 'its'} timing by hand.` : ''
  return [g, c].filter(Boolean).join(' ')
}

/** A stock clip's credit as one line: its maker (without the web address some libraries put beside the name) and library. */
export function creditLine(c: { author?: string; source?: string } | undefined): string {
  const author = (c?.author ?? '').replace(/\s*\(\s*https?:\/\/[^)]*\)\s*/g, ' ').replace(/https?:\/\/\S+/g, '').replace(/\s+/g, ' ').trim()
  return [author, c?.source].filter(Boolean).join(' on ')
}

const LAYOUT_NAMES: Record<GraphicLayout, string> = { panel: 'Side panel', band: 'Lower band', screen: 'Whole screen' }

/** Under a cutaway's still (step 9): find its footage, what was found and from where, what was passed over, Another. */
export function CutawayControls({ pb, work }: { pb: PlacedBeat; work?: PictureWork }) {
  const sources = useCutawaySources()
  const g = pb.beat.graphic
  if (g.kind !== 'cutaway') return null
  const f = footageFor(pb.beat)
  const source = cutawaySource(g)
  const price = aiClipPrice(sources?.ai, pb.duration)
  if (work && !work.error)
    return (
      <div className="ed-gfx-picture" role="status">
        <p>{work.message || FINDING[source]}…</p>
        <progress max={1} value={work.progress >= 0 ? work.progress : undefined} aria-label="Finding footage" />
      </div>
    )
  // the places this space has footage in; the one chosen is offered even when it has gone (so it can be changed)
  // with none of their own looked through, finding the best is finding stock: one button
  const own = !!sources?.own || source === 'own' || source === 'stock'
  const offered: FootageAsk[] = ['auto', ...(own ? (['own', 'stock'] as const) : []), ...(sources?.library || source === 'library' ? (['library'] as const) : []), ...(sources?.ai || source === 'ai' ? (['ai'] as const) : [])]
  const choose = (to: FootageAsk) => {
    if (to === source) return
    const { source: _old, ...rest } = g
    setBeat(pb.beat.id, { graphic: to === 'auto' ? rest : { ...rest, source: to } })
    setWork(pb.beat.id, null)
  }
  const credit = creditLine(f?.credit)
  const what = !f
    ? ''
    : f.source === 'own'
      ? `From your own footage: “${f.asset.name}”${f.asset.kind === 'video' ? `, from ${momentClock(f.at ?? 0)}` : ''}`
      : f.source === 'library'
      ? `From your media library${f.credit?.author ? `: ${f.credit.author}` : ''}`
      : f.source === 'ai'
        ? 'An AI clip made from your words'
        : `${f.asset.kind === 'image' ? 'A photo (no clip showed it), pushed in on slowly' : 'Stock footage'}${credit ? `: ${credit}` : ''}${f.credit?.licence ? ` (${f.credit.licence})` : ''}`
  return (
    <div className="ed-gfx-picture">
      {offered.length > 1 && (
        <div role="group" aria-label="Where the footage comes from" className="ed-gfx-where">
          {offered.map((s) => (
            <button key={s} type="button" className={s === source ? 'btn sm' : 'btn sm ghost'} aria-pressed={s === source} onClick={() => choose(s)}>
              {s === 'auto' ? (own ? 'Yours, then stock' : 'Stock (free)') : s === 'own' ? 'Your footage' : s === 'stock' ? 'Stock (free)' : s === 'library' ? 'Your media library' : 'An AI clip'}
            </button>
          ))}
        </div>
      )}
      {source === 'ai' && <p className="muted">{sources?.ai ? `An AI clip is made from the search words by your space’s video model: ${price}. It’s made only when you press Make it, or when you put the graphics on.` : 'Your space has no AI video model now: add one in Settings → AI, or choose stock.'}</p>}
      {work?.error && <p role="alert">Couldn’t find footage: {work.error}</p>}
      {f ? (
        <>
          <p className="muted">{what}. Silent: your voice goes on underneath.</p>
          {!!f.passedOver?.length && (
            <p className="muted">
              Your AI passed over {f.passedOver.length === 1 ? 'one' : f.passedOver.length}: {f.passedOver.join('; ')}.
            </p>
          )}
        </>
      ) : (
        !work?.error && <p className="muted">{source === 'ai' ? 'Not made yet.' : 'Not found yet.'} It’s {source === 'ai' ? 'made' : 'found'} when you put the graphics on, or now to see it first.</p>
      )}
      <button type="button" className={f ? 'btn sm ghost' : 'btn sm'} onClick={() => void findFootage(pb, !!f)}>
        {source === 'ai' ? (f ? `Make another (${price})` : `Make it now (${price})`) : f ? 'Another' : 'Find it now'}
      </button>
    </div>
  )
}

/** Under a picture's still: draw it (with its price), what the drawing is doing, or why it failed. */
function PictureControls({ pb, work, price }: { pb: PlacedBeat; work?: PictureWork; price: string | null }) {
  const drawn = pictureDrawn(pb.beat)
  if (work && !work.error)
    return (
      <div className="ed-gfx-picture" role="status">
        <p>Your AI is drawing it: {work.message || 'starting'}. It takes a few minutes; you can set the other graphics meanwhile.</p>
        <progress max={1} value={work.progress >= 0 ? work.progress : undefined} aria-label="Drawing the picture" />
      </div>
    )
  if (pb.beat.library && drawn && !work)
    return (
      <div className="ed-gfx-picture">
        <p className="muted">From your library, drawn already: it costs nothing{pb.beat.drawing?.rendered && Math.abs(pb.beat.drawing.rendered - pb.duration) > 0.01 && !pb.beat.drawing.saved ? ', and plays for its own length' : ''}.</p>
      </div>
    )
  return (
    <div className="ed-gfx-picture">
      {work?.error && <p role="alert">Couldn’t draw it: {work.error}</p>}
      {!drawn && <p className="muted">{pb.beat.drawing ? 'Its description changed since it was drawn.' : 'Not drawn yet.'} Your AI draws it once and shows you the still; the animation is made when you put the graphics on.</p>}
      <button type="button" className={drawn ? 'btn sm ghost' : 'btn sm'} onClick={() => void drawPicture(pb)}>
        {drawn || pb.beat.drawing ? 'Draw it again' : 'Draw it'}
        {price ? ` (${price})` : ''}
      </button>
    </div>
  )
}

function SegButtons({ label, value, options, onChange }: { label: string; value: string; options: Array<{ value: string; label: string }>; onChange: (v: string) => void }) {
  return (
    <div className="ed-gfx-seg" role="group" aria-label={label}>
      {options.map((o) => (
        <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

const STILL_W = 380

/** When a graphic is complete: just after its last part has arrived. */
export function stillTime(pb: PlacedBeat, project: Project, pal: Palette): number {
  const parts = graphicItems(pb, project, pal)
  const last = Math.max(pb.start, ...parts.map((p) => p.item.start + (('animations' in p.item && p.item.animations?.in?.duration) || 0.5)))
  return Math.min(last + 0.15, pb.start + pb.duration - 0.35)
}

/** One frame of the project with this graphic on it, drawn by the preview renderer at still size. */
function GraphicStill({ project, pb, pal }: { project: Project; pb: PlacedBeat; pal: Palette }) {
  const ref = useRef<HTMLDivElement>(null)
  // a picture is shown by its still (over the frame, below), not its rendered video
  const drawingOf = pb.beat.drawing
  const shown = useMemo(() => (drawingOf?.asset ? { ...pb, beat: { ...pb.beat, drawing: { ...drawingOf, asset: undefined } } } : pb), [pb, drawingOf])
  const doc = useMemo(() => applyGraphics(project, [shown], pal).project, [project, shown, pal])
  const t = useMemo(() => stillTime(pb, project, pal), [pb, project, pal])
  const scale = STILL_W / project.width
  useEffect(() => {
    const r = new StageRenderer(ref.current!, doc, { mode: 'preview', resolveUrl: makeResolver(() => doc) })
    r.render(t)
    // a second draw once the frame's video has had a moment to seek
    const again = window.setTimeout(() => r.render(t), 400)
    return () => {
      window.clearTimeout(again)
      r.destroy()
    }
  }, [doc, t])
  const picture = pb.beat.graphic.kind === 'picture'
  const box = picture ? pictureBox(project, pb.layout, pb.side) : null
  const drawn = picture && pictureDrawn(pb.beat)
  return (
    <div className="ed-cover ed-gfx-still" style={{ width: STILL_W, height: Math.round(project.height * scale) }} role="img" aria-label={`Still at ${clock(t)}: ${summary(pb.beat.graphic)}`}>
      <div ref={ref} className="ed-cover-stage" style={{ width: project.width, height: project.height, background: project.background, transform: `scale(${scale})` }} />
      {box && (
        <div
          className={drawn ? 'ed-gfx-drawn' : 'ed-gfx-undrawn'}
          style={{ left: (project.width / 2 + box.x - box.w / 2) * scale, top: (project.height / 2 + box.y - box.h / 2) * scale, width: box.w * scale, height: box.h * scale }}
        >
          {drawn ? <img src={pb.beat.drawing!.still} alt="" /> : <span>Not drawn yet</span>}
        </div>
      )}
    </div>
  )
}
