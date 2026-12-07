// "A finish check" (roadmap step 3, part 3a; plans/finish-check.md on the reports branch). After an export, a list in
// time order of what is wrong with the finished video, each at its second: the timeline's own faults (core
// checkProject, worked out here on the project as it is now, so a fix takes its finding away at once) and the export
// file's (the server's export.check job: black or frozen picture, missing sound, clipping, loudness, where the timeline
// doesn't explain them). Each has Show me (the editor at that second, the dialog folded into the top bar) and most a
// fix for that second only, its still before and after; the ticked fixes go on as one Undo, then Export again makes
// the same export and checks it. Opened from Export ready, a tick box in the export dialog, the Exports page
// (/edit/:id?check=<exportId>) and the end of Producer's make-a-video (the timeline alone, before any export).
import type { ExportRecord, ExportRequest, Finding, FinishCheckResult, Project } from '@producer/core'
import { StageRenderer, applyFixes, aspectOf, checkProject, editable, exportTime, findItem, findingClock, presetCanvasSize, setAspect } from '@producer/core'
import { useEffect, useMemo, useRef, useState } from 'react'
import { create } from 'zustand'
import { api, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import './finish.css'
import { demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { startExport } from './exportJobs'
import { makeResolver } from './media'
import { saveForExport } from './persistence'
import { useEditor } from './store'

type FileState =
  | { step: 'none' }
  | { step: 'working'; progress: number; message: string; jobId?: string }
  | { step: 'ready'; result: FinishCheckResult }
  | { step: 'failed'; message: string }

interface Checked {
  exportId: string
  name: string
  url: string
}

export const useFinishCheck = create<{ open: boolean; hidden: boolean; session: number; checked: Checked | null; file: FileState; ticked: string[] }>(() => ({
  open: false,
  hidden: false,
  session: 0,
  checked: null,
  file: { step: 'none' },
  ticked: [],
}))

const S = () => useEditor.getState()
const F = () => useFinishCheck.getState()

/** Check an export (the timeline at once, the file by the server), or the timeline alone. */
export async function openFinishCheck(o: { export?: Checked } = {}) {
  if (demoBlocked('The finish check')) return
  const prev = F()
  if (prev.open && prev.checked?.exportId === o.export?.exportId && prev.file.step !== 'failed') return useFinishCheck.setState({ hidden: false })
  if (prev.file.step === 'working' && prev.file.jobId) void api.cancelJob(prev.file.jobId).catch(() => undefined)
  const session = prev.session + 1
  useFinishCheck.setState({ open: true, hidden: false, session, checked: o.export ?? null, ticked: [], file: o.export ? { step: 'working', progress: 0, message: 'Starting' } : { step: 'none' } })
  useEditor.setState({ exportOpen: false })
  S().setPlaying(false)
  if (!o.export) return
  const mine = () => F().session === session
  try {
    const job = await api.checkExport(o.export.exportId)
    if (!mine()) return void api.cancelJob(job.id).catch(() => undefined)
    useFinishCheck.setState({ file: { step: 'working', progress: job.progress, message: job.message ?? 'Waiting to start', jobId: job.id } })
    const done = await waitForJob<FinishCheckResult>(job.id, (j) => mine() && useFinishCheck.setState({ file: { step: 'working', progress: j.progress, message: j.message ?? '', jobId: job.id } }))
    if (!mine()) return
    if (!done.result) throw new Error('The check didn’t come back')
    useFinishCheck.setState({ file: { step: 'ready', result: done.result } })
  } catch (e) {
    if (!mine()) return
    const message = e instanceof Error ? e.message : 'It failed'
    useFinishCheck.setState({ file: { step: 'failed', message } })
  }
}

/** Check an export of the open project by its id (the Exports page's Check), or 'timeline': the timeline alone (the
 * end of Producer's make-a-video, before any export). */
export async function openFinishCheckFor(exportId: string) {
  if (exportId === 'timeline') return openFinishCheck()
  try {
    const r: ExportRecord | undefined = (await api.exports(S().projectId)).find((x) => x.exportId === exportId)
    if (!r) return toast('That export isn’t one of this project’s any more')
    await openFinishCheck({ export: { exportId: r.exportId, name: r.name, url: r.url } })
  } catch (e) {
    toastError(e, 'Couldn’t open the export to check it')
  }
}

export function closeFinishCheck() {
  const f = F()
  if (f.file.step === 'working' && f.file.jobId) void api.cancelJob(f.file.jobId).catch(() => undefined)
  useFinishCheck.setState({ open: false, hidden: false, checked: null, file: { step: 'none' }, ticked: [], session: f.session + 1 })
}

/** Placement findings measure the shape the export was made in; their fixes move things in the project's own shape. */
const PLACEMENT = new Set<Finding['kind']>(['text-outside', 'text-unsafe', 'caption-unsafe', 'face-covered', 'caption-over-graphic'])

/** The timeline's findings for this check: in the export's part and shape, with the framing the server sent. */
export function projectFindings(project: Project, result: FinishCheckResult | null): Finding[] {
  const req = result?.request
  const shorts = req?.preset === 'shorts'
  const vertical = (p: Project) => (shorts ? true : p.height > p.width ? ('guess' as const) : undefined)
  const opts = { range: req?.range, framing: result?.framing }
  const own = checkProject(project, { ...opts, vertical: vertical(project) })
  // reframed for a platform: positions are checked in that shape, and moved by hand there
  if (req?.aspect && req.aspect !== aspectOf(project)) {
    const size = presetCanvasSize(req.aspect, Math.min(project.width, project.height))
    const shaped = setAspect(project, size.width, size.height)
    const placed = checkProject(shaped, { ...opts, vertical: vertical(shaped) })
      .filter((f) => PLACEMENT.has(f.kind))
      .map((f) => ({ ...f, fix: undefined }))
    return [...own.filter((f) => !PLACEMENT.has(f.kind)), ...placed].sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity))
  }
  return own
}

/** The folded check, in the top bar while the person looks at a finding in the editor. */
export function FinishCheckButton() {
  const open = useFinishCheck((s) => s.open && s.hidden)
  if (!open) return null
  return (
    <button type="button" className="btn sm" onClick={() => useFinishCheck.setState({ hidden: false })} title="Back to the finish check">
      Finish check
    </button>
  )
}

export function FinishCheckHost() {
  const show = useFinishCheck((s) => s.open && !s.hidden)
  return show ? <FinishCheckDialog /> : null
}

const KIND_NAMES: Partial<Record<Finding['kind'], string>> = {
  'flash-gap': 'Flash',
  'flash-sliver': 'Flash',
  'cut-mid-word': 'Cut',
  'caption-fast': 'Caption',
  'caption-words': 'Caption',
  'caption-unsafe': 'Captions',
  'caption-over-graphic': 'Caption',
  'text-outside': 'Text',
  'text-unsafe': 'Text',
  'missing-glyph': 'Text',
  'face-covered': 'Graphic',
  'stand-in': 'Scene',
  black: 'Picture',
  freeze: 'Picture',
  silence: 'Sound',
  clipping: 'Sound',
  loudness: 'Sound',
}

/** Fixes worth seeing as a still before and after. */
const STILL_KINDS = new Set<Finding['kind']>(['flash-gap', 'flash-sliver', 'text-outside', 'text-unsafe', 'caption-unsafe', 'missing-glyph', 'face-covered'])

function FinishCheckDialog() {
  const project = useEditor((s) => s.project)
  const projectId = useEditor((s) => s.projectId)
  const { checked, file, ticked } = useFinishCheck()
  const result = file.step === 'ready' ? file.result : null
  const own = useMemo(() => projectFindings(project, result), [project, result])
  const all = useMemo(() => [...own, ...(result?.findings ?? [])].sort((a, b) => (a.t ?? Infinity) - (b.t ?? Infinity)), [own, result])
  const tick = new Set(ticked.filter((id) => all.some((f) => f.id === id)))
  const fixable = all.filter((f) => f.fix || f.reexport?.loudness)
  const range = result?.request.range
  const toggle = (id: string) => useFinishCheck.setState((s) => ({ ticked: s.ticked.includes(id) ? s.ticked.filter((x) => x !== id) : [...s.ticked, id] }))
  const chosen = all.filter((f) => tick.has(f.id))
  const edits = chosen.filter((f) => f.fix)
  const loudness = chosen.find((f) => f.reexport?.loudness)?.reexport?.loudness

  const showMe = (f: Finding) => {
    const s = S()
    s.setPlaying(false)
    if (f.t !== undefined) s.setPlayhead(f.t)
    const ids = (f.itemIds ?? []).filter((id) => editable(findItem(s.project, id)))
    if (ids.length) s.select(ids)
    useFinishCheck.setState({ hidden: true })
  }

  const fix = () => {
    if (!edits.length) return
    const s = S()
    const after = applyFixes(s.project, edits)
    if (after === s.project) return toast('Nothing could be changed: the clips may be on a locked track')
    s.setPlaying(false)
    s.commit(after, edits.length === 1 ? `Finish check: ${edits[0].fix!.label}` : `Finish check: ${edits.length} fixes`)
    useFinishCheck.setState((st) => ({ ticked: st.ticked.filter((id) => !edits.some((f) => f.id === id)) }))
    toast(`${edits.length === 1 ? 'Fixed 1 thing' : `Fixed ${edits.length} things`}. Undo takes ${edits.length === 1 ? 'it' : 'them all'} off.`)
  }

  const exportAgain = async () => {
    if (!result || !checked) return
    const body: ExportRequest = { ...result.request, ...(loudness ? { loudness } : {}) }
    try {
      if (edits.length) fix()
      const why = await saveForExport()
      if (why) return toast(`Not exported: ${why}`)
      await startExport(projectId, body, { check: true })
      closeFinishCheck()
      toast(`Exporting ${body.name?.trim() || 'it'} again. It is checked when it’s done.`)
    } catch (e) {
      toastError(e, 'Couldn’t start the export')
    }
  }

  const working = file.step === 'working'
  return (
    <EditorDialog title="Finish check" onClose={closeFinishCheck} className="ed-cleanup ed-finish" style={{ maxWidth: 820 }}>
      <div className="ed-cleanup-body ed-finish-body">
        <p className="ed-finish-what">
          {checked ? (
            <>
              {working ? 'Checking' : 'Checked'} <b>{checked.name}</b>{range ? `, ${findingClock(range.from)} to ${findingClock(range.to)} of the timeline` : ''}.
            </>
          ) : (
            <>Checking the timeline. Export it to check the file too: black or frozen picture, missing sound, clipping and loudness.</>
          )}
        </p>
        {working && (
          <div className="ed-finish-file" role="status">
            <span>{file.message || 'Watching the export'}</span>
            <progress max={1} value={file.progress >= 0 ? file.progress : undefined} aria-label="Checking the export" />
          </div>
        )}
        {file.step === 'failed' && <p className="ed-cleanup-note" role="alert">The export file couldn’t be checked: {file.message}. The timeline’s findings below are complete.</p>}
        {result?.changedSince && <p className="ed-cleanup-note">The project has changed since this export: what the file shows may already be fixed. Export again to check the latest.</p>}
        {result && all.length > 0 && !result.findings.length && <p className="muted ed-finish-note">The file itself is fine: no black or frozen picture, missing sound or clipping.</p>}
        {result?.notes.map((n) => (
          <p key={n} className="muted ed-finish-note">
            {n}
          </p>
        ))}
        <p className="ed-finish-count" aria-live="polite">
          {all.length ? `${all.length} ${all.length === 1 ? 'thing' : 'things'} to look at${fixable.length ? `, ${fixable.length} with a fix` : ''}.` : working ? 'Nothing on the timeline so far.' : 'Nothing to look at.'}
        </p>
        {!all.length && !working && (
          <p className="muted">
            No flashes between clips, cuts inside words, captions too fast or saying what isn’t said, text off the frame, missing letters or graphics over the face{result ? ', and the file has no black or frozen picture, missing sound or clipping' : ''}.
          </p>
        )}
        {all.length > 0 && (
          <ul className="ed-cleanup-list ed-finish-list" aria-label="What to look at">
            {all.map((f) => (
              <FindingRow key={f.id} f={f} project={project} ticked={tick.has(f.id)} onTick={() => toggle(f.id)} onShow={() => showMe(f)} exportUrl={checked?.url} range={range} />
            ))}
          </ul>
        )}
      </div>
      <footer>
        <button type="button" className="btn sm" onClick={closeFinishCheck}>
          Close
        </button>
        {checked && result && (
          <button type="button" className="btn sm" onClick={exportAgain} title="The same export again, checked when it’s done">
            {edits.length ? 'Fix and export again' : 'Export again'}
            {loudness ? ', loudness set' : ''}
          </button>
        )}
        <button type="button" className="btn sm primary" data-autofocus onClick={fix} disabled={!edits.length}>
          {edits.length ? `Fix the ticked ${edits.length === 1 ? 'one' : edits.length}` : 'Fix the ticked ones'}
        </button>
      </footer>
    </EditorDialog>
  )
}

function FindingRow({ f, project, ticked, onTick, onShow, exportUrl, range }: { f: Finding; project: Project; ticked: boolean; onTick: () => void; onShow: () => void; exportUrl?: string; range?: { from: number; to: number } }) {
  const [stills, setStills] = useState(false)
  const can = !!f.fix || !!f.reexport?.loudness
  const at = exportTime(f, range)
  return (
    <li className={f.sure === 'check' ? 'ed-finish-maybe' : undefined}>
      <span className="ed-finish-tick">{can ? <input type="checkbox" checked={ticked} onChange={onTick} aria-label={`Fix: ${f.what}`} /> : null}</span>
      <div className="ed-finish-main">
        <div className="ed-finish-line">
          {f.t !== undefined ? (
            <button type="button" className="ed-finish-at mono" onClick={onShow} title="Show me in the editor">
              {findingClock(f.t)}
            </button>
          ) : (
            <span className="ed-finish-at mono muted">all</span>
          )}
          <span className="ed-finish-kind">{KIND_NAMES[f.kind] ?? 'Other'}</span>
          {f.sure === 'check' && <span className="ed-finish-badge">Worth a look</span>}
          {f.from === 'file' && <span className="ed-finish-badge">In the file</span>}
        </div>
        <p>{f.what}</p>
        {f.fix && <p className="ed-finish-fix">Fix: {f.fix.label}.</p>}
        {!f.fix && f.reexport?.loudness && <p className="ed-finish-fix">Fix: export again with the loudness set.</p>}
        {!f.fix && f.reexport && !f.reexport.loudness && <p className="muted ed-finish-fix">Exporting again usually fixes it; Show me to look at the timeline there.</p>}
        <div className="ed-finish-acts">
          {f.t !== undefined && (
            <button type="button" className="btn sm" onClick={onShow}>
              Show me
            </button>
          )}
          {f.fix && STILL_KINDS.has(f.kind) && f.t !== undefined && (
            <button type="button" className="btn sm" aria-expanded={stills} onClick={() => setStills((v) => !v)}>
              {stills ? 'Hide before and after' : 'Before and after'}
            </button>
          )}
        </div>
        {stills && <FixStills project={project} f={f} />}
      </div>
      {f.from === 'file' && exportUrl && at !== undefined && <video className="ed-finish-frame" src={`${exportUrl}#t=${at}`} preload="metadata" muted playsInline aria-label={`The export at ${findingClock(at)}`} />}
    </li>
  )
}

const STILL_W = 260

/** The moment a finding's still shows: inside a flash, else its own second. */
const stillAt = (f: Finding) => (f.until !== undefined && (f.kind === 'flash-gap' || f.kind === 'flash-sliver') ? (f.t! + f.until) / 2 : f.t!)

function FixStills({ project, f }: { project: Project; f: Finding }) {
  const after = useMemo(() => applyFixes(project, [f]), [project, f])
  const t = stillAt(f)
  return (
    <div className="ed-finish-stills">
      <figure>
        <Still project={project} t={t} label={`Before, at ${findingClock(t)}`} />
        <figcaption>Before</figcaption>
      </figure>
      <figure>
        <Still project={after} t={t} label={`After the fix, at ${findingClock(t)}`} />
        <figcaption>After</figcaption>
      </figure>
    </div>
  )
}

/** One frame of a project, drawn by the preview renderer at still size. */
function Still({ project, t, label }: { project: Project; t: number; label: string }) {
  const ref = useRef<HTMLDivElement>(null)
  const scale = STILL_W / project.width
  useEffect(() => {
    const r = new StageRenderer(ref.current!, project, { mode: 'preview', resolveUrl: makeResolver(() => project) })
    r.render(t)
    // a second draw once the frame's video has had a moment to seek
    const again = window.setTimeout(() => r.render(t), 400)
    return () => {
      window.clearTimeout(again)
      r.destroy()
    }
  }, [project, t])
  return (
    <div className="ed-cover ed-finish-still" style={{ width: STILL_W, height: Math.round(project.height * scale) }} role="img" aria-label={label}>
      <div ref={ref} className="ed-cover-stage" style={{ width: project.width, height: project.height, background: project.background, transform: `scale(${scale})` }} />
    </div>
  )
}
