// Graphics over footage (roadmap step 2, part 2a; plans/graphics-over-footage.md on the reports branch). From a
// clip's right-click menu ("Add graphics…") or the end of Edit my recording ("Add graphics next"): the recording's
// words as they now play are sent to the server, which finds the moments worth a graphic (the space's AI picks them;
// without one, the numbers and spoken lists code finds). Step 1 shows the moments, each with what it would show and
// why: switch any off, change its kind or its words, or add one at the playhead. Step 2 shows each graphic finished on
// the person's own frame, drawn by the editor's own renderer: keep or drop it, move it to the other side, or make it a
// band or the whole screen. Step 3 puts every kept graphic on at once, as ordinary shapes and text on their own tracks,
// each with a soft sound as it appears: one change, so one undo takes it all off. Part 2b: the server also says where
// the person is in the frame (the space's AI looks once at the recording's filmstrip, else a guess from the picture),
// so side panels start on the free side, and a still that would cover the face says so.
import type { Beat, BeatGraphic, BeatKind, BeatLine, BeatPlan, BrandKitDoc, Framing, GraphicLayout, GraphicSide, GraphicSound, Palette, PersonBox, PlacedBeat, Project, TranscriptWord } from '@producer/core'
import { BEAT_KINDS, BEAT_KIND_NAMES, COVER_LIMIT, StageRenderer, applyGraphics, brandPalette, changeBeatKind, editable, faceCovered, findItem, graphicBox, graphicIsUsable, graphicItems, placeBeats, recordingEnd, recordingItemIds, recordingWords, sideFor, wordLines } from '@producer/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, waitForJob } from '../lib/api'
import { toast } from '../lib/toast'
import './graphics.css'
import { LOCKED_NOTE, demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { makeResolver } from './media'
import { canCleanUp } from './RecordingCleanup'
import { useEditor } from './store'

type Phase =
  | { step: 'working'; progress: number; message: string; jobId?: string }
  | { step: 'failed'; message: string }
  | { step: 'beats' }
  | { step: 'stills' }
  | { step: 'done'; count: number }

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
  sounds: GraphicSound[]
  sound: boolean
  /** Where the person is in the recording's frame (null: not known, panels go on the right). */
  framing: Framing | null
  /** The recording file that was looked at, to tell whether it fills the canvas. */
  lookedAt?: string
}

export const useGraphics = create<GraphicsState>(() => ({ open: false, session: 0, phase: { step: 'beats' }, assetIds: [], words: [], lines: [], from: 0, until: 0, beats: [], sounds: [], sound: true, framing: null }))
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
export async function openGraphics(o: { itemId?: string; assetIds?: string[] }) {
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
  useGraphics.setState({ open: true, session, assetIds, beats: [], note: undefined, sounds: [], sound: true, framing: null, lookedAt: undefined, phase: { step: 'working', progress: 0, message: 'Starting' } })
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
    useGraphics.setState({ beats: done.result.plan.beats, note: done.result.plan.note, sounds: done.result.sounds ?? [], sound: (done.result.sounds ?? []).length > 0, framing: done.result.framing ?? null, phase: { step: 'beats' } })
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return closeGraphics()
    useGraphics.setState({ phase: { step: 'failed', message } })
  }
}

export function closeGraphics() {
  const { phase } = G()
  if (phase.step === 'working' && phase.jobId) void api.cancelJob(phase.jobId).catch(() => undefined)
  useGraphics.setState((st) => ({ open: false, session: st.session + 1, beats: [], words: [], lines: [], sounds: [], framing: null, lookedAt: undefined }))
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
function usePalette(): Palette | null {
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
            <p role="alert">Couldn’t find the moments: {phase.message}</p>
          </div>
          <footer>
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
            <p>
              {phase.count} {phase.count === 1 ? 'graphic' : 'graphics'} added on their own tracks above the footage. They are ordinary shapes and text: change a word, move one or change its timing by hand.
            </p>
            <p className="muted">One Undo takes them all off again.</p>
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
  const sounds = useGraphics((s) => s.sounds)
  const sound = useGraphics((s) => s.sound)
  const from = useGraphics((s) => s.from)
  const until = useGraphics((s) => s.until)
  const [editing, setEditing] = useState<string | null>(null)
  const on = beats.filter((b) => b.on)
  const ready = on.filter((b) => graphicIsUsable(b.graphic))
  const length = Math.max(0, until - from)
  const every = on.length ? length / on.length : 0
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">Step 1 of 3: the moments</p>
        {note && <p className="ed-cleanup-note">{note}</p>}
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
                      {!graphicIsUsable(b.graphic) && ' · needs more words before it can be drawn'}
                    </span>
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
        <div className="ed-gfx-row">
          <button type="button" className="btn sm" onClick={addBeatAtPlayhead}>
            Add one at the playhead
          </button>
          <label className="ed-gfx-check">
            <input type="checkbox" checked={sound && sounds.length > 0} disabled={!sounds.length} onChange={(e) => useGraphics.setState({ sound: e.target.checked })} />A soft sound as each one appears
          </label>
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
export function summary(g: BeatGraphic): string {
  switch (g.kind) {
    case 'stat':
      return `${g.value} ${g.label}`.trim()
    case 'list':
      return `${g.title ? `${g.title}: ` : ''}${g.items.join(' · ')}`
    case 'compare':
      return `${g.left.title} / ${g.right.title}`
    case 'bars':
      return `${g.title ? `${g.title}: ` : ''}${g.items.map((b) => `${b.label} ${b.value}${g.unit ?? ''}`).join(' · ')}`
    case 'timeline':
      return `${g.title ? `${g.title}: ` : ''}${g.items.map((i) => i.label).join(' → ')}`
    case 'term':
      return g.sub ? `${g.text} (${g.sub})` : g.text
  }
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
          {BEAT_KINDS.map((k) => (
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
  const sounds = useGraphics((s) => s.sounds)
  const sound = useGraphics((s) => s.sound)
  const project = useEditor((s) => s.project)
  const framing = useGraphics((s) => s.framing)
  const lookedAt = useGraphics((s) => s.lookedAt)
  const person = personOnCanvas(project, framing, lookedAt)
  const landscape = project.width >= project.height
  const apply = () => {
    if (!pal || !placed.length) return
    const r = applyGraphics(S().project, placed, pal, sound ? sounds : [])
    S().commit(r.project, r.count === 1 ? 'Graphic' : 'Graphics')
    useGraphics.setState({ phase: { step: 'done', count: r.count } })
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
                    <SegButtons
                      label="Where"
                      value={pb.layout}
                      options={[
                        { value: 'panel', label: 'Side panel' },
                        { value: 'band', label: 'Lower band' },
                        { value: 'screen', label: 'Whole screen' },
                      ]}
                      onChange={(v) => setBeat(pb.beat.id, { layout: v as GraphicLayout })}
                    />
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
        <button type="button" className="btn sm" onClick={() => useGraphics.setState({ phase: { step: 'beats' } })}>
          Back
        </button>
        <button type="button" className="btn sm primary" disabled={!pal || !placed.length} onClick={apply}>
          {placed.length === 1 ? 'Put the graphic on' : `Put ${placed.length} graphics on`}
        </button>
      </footer>
    </>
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
  const doc = useMemo(() => applyGraphics(project, [pb], pal).project, [project, pb, pal])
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
  return (
    <div className="ed-cover ed-gfx-still" style={{ width: STILL_W, height: Math.round(project.height * scale) }} role="img" aria-label={`Still at ${clock(t)}: ${summary(pb.beat.graphic)}`}>
      <div ref={ref} className="ed-cover-stage" style={{ width: project.width, height: project.height, background: project.background, transform: `scale(${scale})` }} />
    </div>
  )
}
