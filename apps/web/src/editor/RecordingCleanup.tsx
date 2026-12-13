// "Clean up this recording" (Edit my recording, part 1a; plans/edit-my-recording.md on the reports branch). From a
// clip's right-click menu: the server plans the cuts (repeated lines, false starts, pauses, filler words; the space's
// AI chooses which take of a repeated line stays), and this dialog shows every cut with its reason, lets each be
// switched off or heard in place, and applies the ones left on as one undoable change. Then the sound (part 1b):
// Polish the voice makes a copy of the recording's sound (noise removed when there is some, words evened out, the
// level set to -16 LUFS), plays a few seconds before and after at the same loudness, and swaps it in on a yes. Then
// the look (part 1c): three stills of the recording's own frame in three looks (the space's last choice first), one
// adjustment layer over the recording on a yes; and captions in the brand kit's caption look. It ends with a short
// note of what was done. New video → Edit my recording opens the editor with the recording on it and starts here.
import type { AudioItem, BrandKitDoc, CutKind, CutPlan, Item, SmartJobResult, VideoItem } from '@producer/core'
import {
  CAPTION_PRESETS,
  FILTERS,
  NEUTRAL_ADJUST,
  RECORDING_LOOK_INTENSITY,
  adjustToFilter,
  applyCutPlan,
  applyPunchIns,
  PUNCH_STYLES,
  type PunchStyle,
  applyRecordingLook,
  applyWholeFileCopy,
  brandCaptionStyle,
  clipLocalAt,
  clipSourceRange,
  editable,
  findItem,
  generateCaptions,
  itemEnd,
  lookChoices,
  matchedVolumes,
  planCutSeconds,
  recordingItemIds,
  sourceRange,
  recipeFromProject,
} from '@producer/core'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, mediaUrl, waitForJob } from '../lib/api'
import { putWaitingZooms } from './cursorZoomActions'
import { toast, toastError } from '../lib/toast'
import './recording.css'
import { LOCKED_NOTE, addAssetAt, captionsAtLeastOneFrame, demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { openGraphics } from './GraphicsOverFootage'
import { useEditor } from './store'
import { useLibrary } from './uploads'
import { RulesFollowed } from '../shell/rules/SaveRule'
import { openSaveRecipe } from '../shell/recipes/SaveRecipe'

type Phase =
  | { step: 'working'; progress: number; message: string; jobId?: string }
  | { step: 'ready'; plan: CutPlan }
  | { step: 'failed'; message: string }
  | { step: 'sound' }
  | { step: 'look' }
  | { step: 'captions' }
  | { step: 'done' }

/**
 * The clip the dialog was opened on and its recording (the cut splits the clip; the sound step works on the file),
 * every file the recording's clips may now play (the recording, then its polished copy) and what was done so far.
 */
export const useRecordingCleanup = create<{ itemId: string | null; assetId: string | null; assetIds: string[]; notes: string[]; session: number; phase: Phase; soundJobId?: string }>(() => ({
  itemId: null,
  assetId: null,
  assetIds: [],
  notes: [],
  session: 0,
  phase: { step: 'working', progress: 0, message: '' },
}))

const note = (line: string) => useRecordingCleanup.setState((st) => ({ notes: [...st.notes, line] }))
/** The steps in order: the sound, the look (a picture only), captions, then the note of what was done. */
const toSound = () => useRecordingCleanup.setState({ phase: { step: 'sound' } })
const toLook = () => {
  const { assetId } = useRecordingCleanup.getState()
  const kind = assetId ? S().project.assets[assetId]?.kind : undefined
  useRecordingCleanup.setState({ phase: { step: kind === 'audio' ? 'captions' : 'look' } })
}
const toCaptions = () => useRecordingCleanup.setState({ phase: { step: 'captions' } })
const toDone = () => useRecordingCleanup.setState({ phase: { step: 'done' } })
const STEPS = 4
const stepLabel = (n: number, what: string) => `Step ${n} of ${STEPS}: ${what}`

const S = () => useEditor.getState()

const KINDS: Array<{ kind: CutKind; label: string; hint: string }> = [
  { kind: 'retake', label: 'Repeated lines', hint: 'A line said again: the take kept is the one shown as kept' },
  { kind: 'restart', label: 'False starts', hint: 'A few words said twice in a row' },
  { kind: 'pause', label: 'Pauses', hint: 'Silences of half a second or more, keeping a breath at each side' },
  { kind: 'filler', label: 'Filler words', hint: 'um, uh and the like' },
]

const clock = (t: number) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const secs = (s: number) => (s >= 60 ? `${Math.floor(s / 60)} min ${Math.round(s % 60)} s` : `${s < 10 ? s.toFixed(1) : Math.round(s)} s`)

/** Whether a clip can be cleaned up: a video or sound clip with media, not a freeze frame. */
export function canCleanUp(it: Item): it is VideoItem | AudioItem {
  return (it.type === 'video' && it.freezeAt === undefined) || it.type === 'audio'
}

/** Start planning for a clip and open the dialog (the plan arrives into it). */
export async function openRecordingCleanup(itemId: string) {
  if (demoBlocked('Clean up this recording')) return
  const s = S()
  const f = findItem(s.project, itemId)
  if (!f) return
  if (!editable(f)) return toast(LOCKED_NOTE)
  const it = f.item
  if (!canCleanUp(it)) return toast('Only a video or sound clip can be cleaned up by what is said in it')
  if (useRecordingCleanup.getState().itemId) return toast('A recording is already being cleaned up')
  const range = clipSourceRange(it, 0, s.project.assets[it.assetId]?.duration) ?? { from: sourceRange(it).start, to: sourceRange(it).end }
  const session = useRecordingCleanup.getState().session + 1
  useRecordingCleanup.setState({ itemId, assetId: it.assetId, assetIds: [it.assetId], notes: [], session, soundJobId: undefined, phase: { step: 'working', progress: 0, message: 'Starting' } })
  const mine = () => useRecordingCleanup.getState().session === session && useRecordingCleanup.getState().itemId === itemId
  try {
    const job = await api.recordingCutPlan({ projectId: s.project.id, itemId, assetId: it.assetId, start: range.from, end: range.to })
    if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
    useRecordingCleanup.setState({ phase: { step: 'working', progress: job.progress, message: job.message ?? 'Waiting to start', jobId: job.id } })
    const done = await waitForJob<{ plan: CutPlan }>(job.id, (j) => mine() && useRecordingCleanup.setState({ phase: { step: 'working', progress: j.progress, message: j.message ?? '', jobId: job.id } }))
    if (!mine()) return
    if (!done.result?.plan) throw new Error('The plan didn’t come back')
    useRecordingCleanup.setState({ phase: { step: 'ready', plan: done.result.plan } })
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    if (/cancelled/i.test(message)) return closeRecordingCleanup()
    useRecordingCleanup.setState({ phase: { step: 'failed', message } })
  }
}

/**
 * New video → Edit my recording: put the recording on the timeline (unless a clip already plays it) and start the
 * four steps on it. The project was just made for it, so the clip starts at 0 on the main track.
 */
export async function startRecordingEdit(assetId: string) {
  if (demoBlocked('Edit my recording')) return
  try {
    let rec = await api.asset(assetId)
    for (let i = 0; i < 600 && rec.status !== 'ready' && rec.status !== 'error'; i++) {
      await new Promise((r) => setTimeout(r, 1000))
      rec = await api.asset(assetId)
    }
    if (rec.status !== 'ready') throw new Error(rec.error ?? 'The recording couldn’t be read')
    const s = S()
    const existing = recordingItemIds(s.project, [assetId])[0]
    const itemId = existing ?? addAssetAt(rec.asset, 0)
    // a screen recorded in the desktop app: the zooms to where the mouse settled (10c), before the cut
    if (itemId) putWaitingZooms(assetId)
    if (itemId) await openRecordingCleanup(itemId)
  } catch (e) {
    toastError(e)
  }
}

export function closeRecordingCleanup() {
  const { phase, soundJobId } = useRecordingCleanup.getState()
  if (phase.step === 'working' && phase.jobId) void api.cancelJob(phase.jobId).catch(() => undefined)
  if (phase.step === 'sound' && soundJobId) void api.cancelJob(soundJobId).catch(() => undefined)
  stopStretch()
  useRecordingCleanup.setState((st) => ({ itemId: null, assetId: null, assetIds: [], notes: [], soundJobId: undefined, session: st.session + 1 }))
}

export function RecordingCleanupHost() {
  const itemId = useRecordingCleanup((s) => s.itemId)
  // another project opened: the plan belongs to the old one
  const projectId = useEditor((s) => s.project.id)
  const opened = useRef(projectId)
  useEffect(() => {
    if (itemId && projectId !== opened.current) closeRecordingCleanup()
    opened.current = projectId
  }, [projectId, itemId])
  return itemId ? <RecordingCleanupDialog itemId={itemId} /> : null
}

/** Play the timeline from a little before a cut to a little after it (the cut isn't made yet, so it is heard). */
function hearAround(itemId: string, start: number, end: number) {
  const s = S()
  const it = findItem(s.project, itemId)?.item
  if (!it || !canCleanUp(it)) return
  const a = clipLocalAt(it, start)
  const b = clipLocalAt(it, end)
  if (!Number.isFinite(a) || !Number.isFinite(b)) return
  const from = Math.max(it.start, it.start + Math.min(a, b) - 1.5)
  const to = Math.min(itemEnd(it), it.start + Math.max(a, b) + 1.5)
  s.setPlaying(false)
  s.setPlayhead(from)
  s.setPlaying(true)
  const stop = useEditor.subscribe((st) => {
    if (!st.playing) return stop()
    if (st.playhead >= to) {
      stop()
      st.setPlaying(false)
    }
  })
}

function RecordingCleanupDialog({ itemId }: { itemId: string }) {
  const phase = useRecordingCleanup((s) => s.phase)
  return (
    <EditorDialog title="Clean up this recording" onClose={closeRecordingCleanup} className="ed-cleanup" style={{ maxWidth: 640 }}>
      {phase.step === 'working' && (
        <>
          <div className="ed-cleanup-body" role="status">
            <p>{phase.message || 'Working'}</p>
            <progress max={1} value={phase.progress >= 0 ? phase.progress : undefined} aria-label="Planning the cut" />
            <p className="muted">It reads what was said (the first time, that takes a while for a long recording), then finds what to cut. Nothing changes until you apply it.</p>
          </div>
          <footer>
            <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
              Stop
            </button>
          </footer>
        </>
      )}
      {phase.step === 'failed' && (
        <>
          <div className="ed-cleanup-body">
            <p role="alert">Couldn’t plan the cut: {phase.message}</p>
          </div>
          <footer>
            <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
              Close
            </button>
            <button type="button" className="btn sm" onClick={() => (note('The cut: couldn’t be planned, nothing cut.'), toSound())}>
              Go on to the sound
            </button>
          </footer>
        </>
      )}
      {phase.step === 'ready' && <PlanReview itemId={itemId} plan={phase.plan} />}
      {phase.step === 'sound' && <SoundStep />}
      {phase.step === 'look' && <LookStep />}
      {phase.step === 'captions' && <CaptionsStep />}
      {phase.step === 'done' && <DoneStep />}
    </EditorDialog>
  )
}

function PlanReview({ itemId, plan }: { itemId: string; plan: CutPlan }) {
  const formId = useId()
  const [on, setOn] = useState<Set<string>>(() => new Set(plan.cuts.filter((c) => c.on).map((c) => c.id)))
  const [show, setShow] = useState<CutKind | 'all'>('all')
  // punch-in zooms (part 7c): off to start in Edit my recording, a choice beside the cut
  const [punch, setPunch] = useState<PunchStyle>('none')
  const counts = useMemo(() => Object.fromEntries(KINDS.map((k) => [k.kind, plan.cuts.filter((c) => c.kind === k.kind)])) as Record<CutKind, CutPlan['cuts']>, [plan])
  const cutSecs = planCutSeconds(plan, on)
  const length = plan.range.end - plan.range.start
  const why = useMemo(() => new Map(plan.groups.map((g) => [g.id, g.why])), [plan])
  const shown = show === 'all' ? plan.cuts : counts[show]
  const toggle = (id: string) => setOn((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    return next
  })
  const setKind = (kind: CutKind, value: boolean) => setOn((prev) => {
    const next = new Set(prev)
    for (const c of counts[kind]) value ? next.add(c.id) : next.delete(c.id)
    return next
  })
  const apply = () => {
    const s = S()
    const cur = findItem(s.project, itemId)?.item
    if (!cur || !('assetId' in cur) || cur.assetId !== plan.assetId) {
      toast('The clip changed or went away meanwhile, so nothing was cut. Plan it again from its menu.')
      return closeRecordingCleanup()
    }
    const n = plan.cuts.filter((c) => on.has(c.id)).length
    if (!n) return closeRecordingCleanup()
    const cut = applyCutPlan(s.project, plan, on)
    const after = cut !== s.project && punch !== 'none' ? applyPunchIns(cut, plan.assetId, { style: punch }) : cut
    if (cut === s.project) {
      toast('Nothing could be cut from this clip')
      return closeRecordingCleanup()
    }
    s.setPlaying(false)
    s.commit(captionsAtLeastOneFrame(after), 'Clean up recording')
    const zoom = punch === 'none' ? '' : `, with ${PUNCH_STYLES.find((x) => x.style === punch)!.label.toLowerCase()} punch-in zooms`
    toast(`Cut ${n} ${n === 1 ? 'stretch' : 'stretches'}, ${secs(cutSecs)} in all${zoom}. Undo puts them back.`)
    note(`The cut: ${n} ${n === 1 ? 'stretch' : 'stretches'} cut, ${secs(cutSecs)} in all${zoom}.`)
    toSound()
  }
  if (!plan.cuts.length)
    return (
      <>
        <div className="ed-cleanup-body">
          <p className="ed-cleanup-step">{stepLabel(1, 'the cut')}</p>
          <p>{plan.note ?? 'Nothing to cut: no repeated lines, false starts, long pauses or filler words were found in this clip.'}</p>
        </div>
        <footer>
          <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
            Close
          </button>
          <button type="button" className="btn sm primary" data-autofocus onClick={() => (note('The cut: nothing to cut.'), toSound())}>
            Next: the sound
          </button>
        </footer>
      </>
    )
  return (
    <>
    <form
      id={formId}
      className="ed-cleanup-body ed-cleanup-plan"
      onSubmit={(e) => {
        e.preventDefault()
        apply()
      }}
    >
      <p className="ed-cleanup-step">{stepLabel(1, 'the cut')}</p>
      {plan.note && <p className="ed-cleanup-note">{plan.note}</p>}
      <RulesFollowed n={plan.rules} />
      <fieldset className="ed-cleanup-kinds">
        <legend>What to cut</legend>
        {KINDS.filter((k) => counts[k.kind].length).map((k) => {
          const all = counts[k.kind]
          const nOn = all.filter((c) => on.has(c.id)).length
          return (
            <label key={k.kind} title={k.hint}>
              <input
                type="checkbox"
                checked={nOn === all.length}
                ref={(el) => {
                  if (el) el.indeterminate = nOn > 0 && nOn < all.length
                }}
                onChange={(e) => setKind(k.kind, e.target.checked)}
              />
              {k.label} <span className="muted">({nOn === all.length ? all.length : `${nOn} of ${all.length}`})</span>
            </label>
          )
        })}
      </fieldset>
      <label className="ed-cleanup-punch" title={PUNCH_STYLES.find((x) => x.style === punch)?.hint}>
        Zoom in at the cuts and key moments{' '}
        <select value={punch} onChange={(e) => setPunch(e.target.value as PunchStyle)}>
          {PUNCH_STYLES.map((x) => (
            <option key={x.style} value={x.style}>{x.style === 'none' ? 'No' : x.label}</option>
          ))}
        </select>
      </label>
      <div className="ed-cleanup-filter" role="group" aria-label="Show">
        {(['all', ...KINDS.filter((k) => counts[k.kind].length).map((k) => k.kind)] as const).map((k) => (
          <button key={k} type="button" aria-pressed={show === k} onClick={() => setShow(k)}>
            {k === 'all' ? `All ${plan.cuts.length}` : KINDS.find((x) => x.kind === k)!.label}
          </button>
        ))}
      </div>
      <ul className="ed-cleanup-list" aria-label="Cuts">
        {shown.map((c) => {
          const g = c.group ? why.get(c.group) : undefined
          return (
            <li key={c.id} className={on.has(c.id) ? 'on' : 'off'}>
              <label>
                <input type="checkbox" checked={on.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Cut ${c.text ? `“${c.text}”` : c.reason} at ${clock(c.start - plan.range.start)}`} />
                <span className="ed-cleanup-at">{clock(c.start - plan.range.start)}</span>
                <span className="ed-cleanup-what">
                  {c.text ? <s className={on.has(c.id) ? undefined : 'kept'}>{c.text}</s> : <span>{c.reason}</span>}
                  {c.text && <span className="muted"> {c.reason}</span>}
                  {g && <span className="muted ed-cleanup-why"> Your AI: {g}</span>}
                </span>
              </label>
              <button type="button" className="btn sm ghost ed-cleanup-hear" onClick={() => hearAround(itemId, c.start, c.end)} title="Play from a moment before to a moment after">
                Hear it
              </button>
            </li>
          )
        })}
      </ul>
      <p className="ed-cleanup-total">
        Cuts {secs(cutSecs)} of {secs(length)}: the clip goes from {clock(length)} to {clock(Math.max(0, length - cutSecs))}.
      </p>
    </form>
    <footer>
      <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
        Cancel
      </button>
      <button type="button" className="btn sm" onClick={() => (note('The cut: skipped.'), toSound())} title="Cut nothing and go on to the sound">
        Skip to the sound
      </button>
      <button type="submit" form={formId} className="btn sm primary" data-autofocus disabled={!on.size}>
        {on.size ? `Apply ${on.size} ${on.size === 1 ? 'cut' : 'cuts'}` : 'Nothing switched on'}
      </button>
    </footer>
    </>
  )
}

// ---------- step 2: the sound ----------

let playing: HTMLAudioElement | null = null

/** Stop the before-and-after, if it is playing. */
function stopStretch() {
  playing?.pause()
  playing = null
}

/** Play seconds `from`..`to` of a file at `volume` (one at a time). */
function playStretch(assetId: string, from: number, to: number, volume: number, onEnd: () => void) {
  stopStretch()
  const a = new Audio(mediaUrl(assetId, 'source'))
  playing = a
  a.volume = volume
  a.preload = 'auto'
  const end = () => {
    if (playing === a) stopStretch()
    a.removeEventListener('timeupdate', tick)
    onEnd()
  }
  const tick = () => a.currentTime >= to && end()
  a.addEventListener('timeupdate', tick)
  a.addEventListener('ended', end, { once: true })
  a.addEventListener('pause', end, { once: true })
  a.addEventListener('loadedmetadata', () => {
    a.currentTime = from
    void a.play().catch(end)
  }, { once: true })
}

type Sound = { step: 'offer' } | { step: 'working'; progress: number; message: string } | { step: 'ready'; result: SmartJobResult } | { step: 'failed'; message: string }

function SoundStep() {
  const assetId = useRecordingCleanup((s) => s.assetId)
  const session = useRecordingCleanup((s) => s.session)
  const [sound, setSound] = useState<Sound>({ step: 'offer' })
  const [heard, setHeard] = useState<'before' | 'after' | null>(null)
  useEffect(() => stopStretch, [])
  if (!assetId) return null
  const mine = () => useRecordingCleanup.getState().session === session && useRecordingCleanup.getState().phase.step === 'sound'
  const polish = async () => {
    setSound({ step: 'working', progress: 0, message: 'Starting' })
    try {
      const job = await api.smartTool(assetId, 'voice')
      if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
      useRecordingCleanup.setState({ soundJobId: job.id })
      const done = await waitForJob<SmartJobResult>(job.id, (j) => mine() && setSound({ step: 'working', progress: j.progress, message: j.message ?? '' }))
      if (!mine()) return
      useRecordingCleanup.setState({ soundJobId: undefined })
      if (!done.result) throw new Error('The polished sound didn’t come back')
      const rec = done.result.asset
      const recs = useLibrary.getState().records
      if (!recs.some((r) => r.asset.id === rec.asset.id)) useLibrary.setState({ records: [rec, ...recs] })
      setSound({ step: 'ready', result: done.result })
    } catch (e) {
      if (!mine()) return
      const message = e instanceof Error ? e.message : 'It failed'
      if (/cancelled/i.test(message)) return closeRecordingCleanup()
      setSound({ step: 'failed', message })
    }
  }
  const keep = (result: SmartJobResult) => {
    stopStretch()
    const s = S()
    const { project, swapped } = applyWholeFileCopy(s.project, result.sourceAssetId, result.asset.asset)
    if (!swapped) {
      toast('No clip uses this recording any more, so nothing changed. The polished copy is in the media library.')
      note('The sound: unchanged (no clip used the recording any more).')
      return toLook()
    }
    s.setPlaying(false)
    s.commit(project, 'Polish the voice')
    useRecordingCleanup.setState((st) => ({ assetIds: [...st.assetIds, result.asset.asset.id] }))
    toast(`Voice polished${swapped > 1 ? ` on ${swapped} clips` : ''}. Undo puts the original sound back.`)
    const v = result.voice
    note(`The sound: voice polished${v?.cleaned ? ', background noise removed' : ''}, level set to ${v?.afterLufs ?? -16} LUFS.`)
    toLook()
  }
  const original = () => {
    stopStretch()
    note('The sound: the original kept.')
    toLook()
  }
  if (sound.step === 'offer')
    return (
      <>
        <div className="ed-cleanup-body">
          <p className="ed-cleanup-step">{stepLabel(2, 'the sound')}</p>
          <p>
            <strong>Polish the voice:</strong> removes background noise when there is some (hiss, hum, air conditioning), evens out loud and quiet words, and sets the level to the online standard. You hear a few seconds before and after, then choose. The original is kept.
          </p>
        </div>
        <footer>
          <button type="button" className="btn sm" onClick={() => (note('The sound: skipped.'), toLook())}>
            Skip to the look
          </button>
          <button type="button" className="btn sm primary" data-autofocus onClick={() => void polish()}>
            Polish the voice
          </button>
        </footer>
      </>
    )
  if (sound.step === 'working')
    return (
      <>
        <div className="ed-cleanup-body" role="status">
          <p className="ed-cleanup-step">{stepLabel(2, 'the sound')}</p>
          <p>{sound.message || 'Working'}</p>
          <progress max={1} value={sound.progress >= 0 ? sound.progress : undefined} aria-label="Polishing the voice" />
        </div>
        <footer>
          <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
            Stop
          </button>
        </footer>
      </>
    )
  if (sound.step === 'failed')
    return (
      <>
        <div className="ed-cleanup-body">
          <p className="ed-cleanup-step">{stepLabel(2, 'the sound')}</p>
          <p role="alert">Couldn’t polish the voice: {sound.message}</p>
        </div>
        <footer>
          <button type="button" className="btn sm" onClick={closeRecordingCleanup}>
            Close
          </button>
          <button type="button" className="btn sm" onClick={() => (note('The sound: couldn’t be polished, the original kept.'), toLook())}>
            Go on to the look
          </button>
        </footer>
      </>
    )
  const r = sound.result
  const v = r.voice
  const vol = v ? matchedVolumes(v) : { before: 1, after: 1 }
  const hear = (which: 'before' | 'after') => {
    if (!v) return
    if (heard === which) {
      stopStretch()
      return setHeard(null)
    }
    setHeard(which)
    playStretch(which === 'before' ? r.sourceAssetId : r.asset.asset.id, v.preview.from, v.preview.to, vol[which], () => setHeard((h) => (h === which ? null : h)))
  }
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">{stepLabel(2, 'the sound')}</p>
        {v && (
          <ul className="ed-cleanup-report">
            <li>
              {v.cleaned
                ? `Background noise at ${v.noiseDb} dB in the pauses: removed.`
                : v.noiseDb === null
                  ? 'Background noise couldn’t be measured, so none was removed.'
                  : `A quiet room (${v.noiseDb <= -90 ? 'silent' : `${v.noiseDb} dB`} in the pauses): no noise to remove.`}
            </li>
            <li>Loud and quiet words evened out, and the pauses between them lowered a little.</li>
            <li>{v.beforeLufs === null ? `Level set to ${v.afterLufs} LUFS.` : `Level ${v.beforeLufs} LUFS → ${v.afterLufs} LUFS, the online standard.`}</li>
          </ul>
        )}
        {v && (
          <div className="ed-cleanup-ab" role="group" aria-label="Before and after">
            <button type="button" className="btn sm" aria-pressed={heard === 'before'} onClick={() => hear('before')}>
              {heard === 'before' ? 'Stop' : 'Play before'}
            </button>
            <button type="button" className="btn sm" aria-pressed={heard === 'after'} onClick={() => hear('after')}>
              {heard === 'after' ? 'Stop' : 'Play after'}
            </button>
            <span className="muted">
              {clock(v.preview.from)}–{clock(v.preview.to)}, both at the same loudness
            </span>
          </div>
        )}
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={original} title="Keep the original sound (the polished copy stays in the media library)">
          Keep the original
        </button>
        <button type="button" className="btn sm primary" data-autofocus onClick={() => keep(r)}>
          Use the polished voice
        </button>
      </footer>
    </>
  )
}

// ---------- step 3: the look ----------

const filterName = (id: string) => FILTERS.find((f) => f.id === id)?.name ?? id

function LookStep() {
  const assetIds = useRecordingCleanup((s) => s.assetIds)
  const assetId = useRecordingCleanup((s) => s.assetId)
  const workspaceId = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  // the space's last choice, offered first (undefined: still asking)
  const [last, setLast] = useState<string | null | undefined>(demo || !workspaceId ? null : undefined)
  const [pick, setPick] = useState<string | null>(null)
  const [still, setStill] = useState(true)
  useEffect(() => {
    if (demo || !workspaceId) return
    let alive = true
    api
      .recordingLook(workspaceId)
      .then((r) => {
        if (!alive) return
        setLast(r.look)
        if (r.look) setPick(r.look)
      })
      .catch(() => alive && setLast(null))
    return () => {
      alive = false
    }
  }, [demo, workspaceId])
  if (!assetId) return null
  const choices = lookChoices(last)
  const use = () => {
    if (!pick) return none()
    const s = S()
    const r = applyRecordingLook(s.project, assetIds, pick)
    if (!r) {
      toast('The recording isn’t on the timeline any more, so no look was added')
      note('The look: none (the recording wasn’t on the timeline).')
      return toCaptions()
    }
    s.commit(r.project, `Look: ${filterName(pick)}`)
    if (workspaceId && !demo) void api.setRecordingLook(workspaceId, pick).catch(() => undefined)
    note(`The look: ${filterName(pick)}, on one adjustment layer over the recording.`)
    toCaptions()
  }
  const none = () => {
    note('The look: none.')
    toCaptions()
  }
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">{stepLabel(3, 'the look')}</p>
        <p>One look over the whole recording, on an adjustment layer you can change or remove later. Pick one or none.</p>
        <div className="ed-cleanup-looks" role="radiogroup" aria-label="Look">
          {[null, ...choices].map((id) => {
            const filter = id ? adjustToFilter(NEUTRAL_ADJUST, id, RECORDING_LOOK_INTENSITY).filter : ''
            return (
              <button key={id ?? 'none'} type="button" role="radio" aria-checked={pick === id} className={pick === id ? 'on' : undefined} onClick={() => setPick(id)}>
                {still ? <img src={mediaUrl(assetId, 'thumb')} alt="" style={filter ? { filter } : undefined} onError={() => setStill(false)} /> : <span className="ed-cleanup-nostill" style={filter ? { filter } : undefined} />}
                <span>
                  {id ? filterName(id) : 'No look'}
                  {id && id === last && <small> · your last look</small>}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={none}>
          Skip to captions
        </button>
        <button type="button" className="btn sm primary" data-autofocus onClick={use}>
          {pick ? `Use ${filterName(pick)}` : 'Go on without a look'}
        </button>
      </footer>
    </>
  )
}

// ---------- step 4: captions ----------

/** The recording's clips need their words in the project for captions: the server has them once it transcribed. */
async function withTranscripts(assetIds: string[]) {
  const s = S()
  const known = assetIds.map((id) => s.project.assets[id]).find((a) => a?.transcript)?.transcript
  for (const id of assetIds) {
    const a = S().project.assets[id]
    if (!a || a.transcript) continue
    const rec = await api.asset(id).catch(() => null)
    // the polished copy lines up with the recording exactly, so the recording's words fit it
    const transcript = rec?.asset.transcript ?? known
    if (transcript) S().updateMedia({ id, transcript })
  }
}

function CaptionsStep() {
  const assetIds = useRecordingCleanup((s) => s.assetIds)
  const session = useRecordingCleanup((s) => s.session)
  const workspaceId = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const projectBrand = useEditor((s) => s.project.brand)
  const [kit, setKit] = useState<Pick<BrandKitDoc, 'captionPreset' | 'fonts'> | null | undefined>(demo || !workspaceId ? (projectBrand ?? null) : undefined)
  const [busy, setBusy] = useState(false)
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
  const preset = CAPTION_PRESETS.find((c) => c.id === (kit?.captionPreset ?? 'clean')) ?? CAPTION_PRESETS[0]
  const add = async () => {
    setBusy(true)
    try {
      await withTranscripts(assetIds)
      if (useRecordingCleanup.getState().session !== session) return
      const p = S().project
      const style = brandCaptionStyle(kit, { width: p.width, height: p.height })
      const next = captionsAtLeastOneFrame(generateCaptions(p, { itemIds: recordingItemIds(p, assetIds), style }))
      const n = next.tracks.filter((t) => t.kind === 'caption').reduce((k, t) => k + t.items.length, 0)
      if (!n) {
        toast('No speech found to caption')
        note('Captions: none (no speech found).')
        return toDone()
      }
      S().commit(next, 'Captions')
      note(`Captions: ${n} ${n === 1 ? 'line' : 'lines'} in your brand’s ${preset.name} look.`)
      toDone()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">{stepLabel(4, 'captions')}</p>
        <p>
          Captions from what is said, in your brand kit’s caption look{kit === undefined ? '' : `: ${preset.name}${kit?.fonts?.body ? `, in ${kit.fonts.body}` : ''}`}. You can restyle or edit any line in Captions afterwards.
        </p>
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={() => (note('Captions: none.'), toDone())}>
          No captions
        </button>
        <button type="button" className="btn sm primary" data-autofocus disabled={busy || kit === undefined} onClick={() => void add()}>
          {busy ? 'Adding…' : 'Add captions'}
        </button>
      </footer>
    </>
  )
}

// ---------- the end ----------

function DoneStep() {
  const notes = useRecordingCleanup((s) => s.notes)
  // cutaways (step 9c): off to start here, like every choice that adds something new to the recording
  const [cutaways, setCutaways] = useState(false)
  const graphicsNext = () => {
    const assetIds = useRecordingCleanup.getState().assetIds
    closeRecordingCleanup()
    void openGraphics({ assetIds, cutaways })
  }
  const saveRecipe = () => {
    if (demoBlocked('Recipes')) return
    const steps = recipeFromProject(S().project)
    closeRecordingCleanup()
    openSaveRecipe(steps)
  }
  return (
    <>
      <div className="ed-cleanup-body">
        <p className="ed-cleanup-step">Done</p>
        <ul className="ed-cleanup-report" aria-label="What was done">
          {notes.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
        <p className="muted">It is an ordinary project now: change anything by hand, and Undo takes back each step.</p>
        <label className="ed-cleanup-cutaways">
          <input type="checkbox" checked={cutaways} onChange={(e) => setCutaways(e.target.checked)} /> With cutaways: a few seconds of footage of what you talk about, over the recording
        </label>
        <p className="muted">Your AI suggests where with the graphics; you see each one before it goes on.{cutaways ? '' : ' Unticked, its cutaways are listed switched off.'}</p>
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={saveRecipe} title="Keep these choices and run them on your next recordings">
          Save as a recipe
        </button>
        <button type="button" className="btn sm" onClick={graphicsNext}>
          Add graphics next
        </button>
        <button type="button" className="btn sm primary" data-autofocus onClick={closeRecordingCleanup}>
          Close
        </button>
      </footer>
    </>
  )
}
