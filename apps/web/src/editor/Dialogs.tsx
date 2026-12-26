// Export dialog and the editor's Help (keyboard shortcuts, the media library).
import type { ExportPreviewResult, ExportRecord, ExportRequest, Job, Project } from '@producer/core'
import { EXPORT_FPS, EXPORT_PRESETS, EXPORT_RESOLUTIONS, CLIP_LIBRARY, DRAWING_STYLES, MUSIC_LIBRARY, FINISHES, SHOTS, StageRenderer, aspectOf, filledCaptionTracks, isAudioFormat, presetCanvasSize, projectDuration, projectForExport, selectionRange } from '@producer/core'
import clsx from 'clsx'
import { AudioLines, BookOpen, BookmarkPlus, Camera, Captions, ChartColumn, Check, Clapperboard, Copy, Download, Film, GalleryHorizontal, Image as ImageIcon, Package, Keyboard, ListChecks, Loader2, Megaphone, MessageCircleWarning, Music, Play, Plus, Replace, Scissors, TriangleAlert, UserRound, Wand2, X } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router-dom'
import { GuideBrowser } from '../help/GuideBrowser'
import { useSession } from '../lib/session'
import { TellUs } from '../shell/problem/ReportProblem'
import { problemOfJob, reportProblem } from '../shell/problem/problemStore'
import { api, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import { useSystem } from '../shell/system'
import { TabPanel, Tabs } from '../shell/ui'
import { downloadUrl } from '../shell/util'
import { LoudnessField, type Loudness } from './audio/LoudnessField'
import { Field, Segmented, useFieldIds } from './controls'
import { askToNotify, cancelExport, dismissExport, startExport, useExports } from './exportJobs'
import { makeResolver } from './media'
import { openFinishCheck } from './FinishCheck'
import { openReadyToPost } from '../shell/ReadyToPost'
import { openThumbnails, postKitUrl } from '../shell/Thumbnails'
import { openPicturesToPost } from '../shell/PicturesToPost'
import { saveForExport } from './persistence'
import { useEditor } from './store'
import { timecode } from './timelineMath'
import { inOutRange, useTransport } from './transport'

// what Tab reaches: a roving tab row's other tabs (tabindex -1) are not stops, so the last stop is the selected tab
const FOCUSABLE = ['a[href]', 'button:not(:disabled)', 'input:not(:disabled)', 'select:not(:disabled)', 'textarea:not(:disabled)', '[tabindex]']
  .map((s) => `${s}:not([tabindex="-1"])`)
  .join(', ')
/** Editor dialogs open now, the topmost last: Escape closes only that one. */
const open: HTMLElement[] = []

/**
 * A modal dialog named by its heading. Focus moves into it (to `[data-autofocus]`, else its first control) and stays
 * there; Escape closes the topmost dialog only, unless `canClose` is false; focus goes back where it was.
 */
export function EditorDialog({ title, onClose, canClose = true, className, style, children }: { title: string; onClose: () => void; canClose?: boolean; className?: string; style?: React.CSSProperties; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  const titleId = useId()
  const live = useRef({ onClose, canClose })
  live.current = { onClose, canClose }
  useEffect(() => {
    const box = ref.current!
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    ;(box.querySelector<HTMLElement>('[data-autofocus]') ?? box.querySelector<HTMLElement>(FOCUSABLE) ?? box).focus()
    open.push(box)
    // Escape while focus is outside every dialog
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !e.defaultPrevented && open.at(-1) === box && live.current.canClose && live.current.onClose()
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      open.splice(open.indexOf(box), 1)
      if (opener?.isConnected) opener.focus()
    }
  }, [])
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (open.at(-1) === ref.current && canClose) onClose()
    } else if (e.key === 'Tab') {
      // Tab and Shift+Tab go round the dialog's own controls
      const f = [...ref.current!.querySelectorAll<HTMLElement>(FOCUSABLE)]
      if (!f.length) return e.preventDefault()
      const at = f.indexOf(document.activeElement as HTMLElement)
      if (e.shiftKey && at <= 0) {
        e.preventDefault()
        f[f.length - 1].focus()
      } else if (!e.shiftKey && at === f.length - 1) {
        e.preventDefault()
        f[0].focus()
      }
    }
  }
  return (
    <div className="modal-backdrop" onPointerDown={(e) => e.target === e.currentTarget && canClose && onClose()}>
      <div ref={ref} className={clsx('modal ed-dialog', className)} role="dialog" aria-modal="true" aria-labelledby={titleId} tabIndex={-1} style={style} onKeyDown={onKeyDown}>
        <header>
          <h2 id={titleId}>{title}</h2>
          <button className="btn sm ghost icon" onClick={onClose} title="Close" aria-label="Close"><X size={16} /></button>
        </header>
        {children}
      </div>
    </div>
  )
}

function fmtBytes(n: number) {
  if (n > 1e9) return `${(n / 1e9).toFixed(1)} GB`
  if (n > 1e6) return `${(n / 1e6).toFixed(1)} MB`
  return `${Math.round(n / 1e3)} KB`
}

type RangeMode = 'all' | 'inout' | 'selection'
type CaptionMode = NonNullable<ExportRequest['captions']>

const FORMATS: Array<{ value: ExportRequest['format']; label: string; title: string }> = [
  { value: 'mp4', label: 'MP4', title: 'MP4 video' },
  { value: 'webm', label: 'WebM', title: 'WebM video' },
  { value: 'gif', label: 'GIF', title: 'Animated GIF' },
  { value: 'mp3', label: 'MP3', title: 'MP3, sound only' },
  { value: 'wav', label: 'WAV', title: 'WAV, sound only' },
]

/**
 * Export: settings or a platform preset, the whole video or a part of it (in to out, the selection), captions burned
 * in or as a file, the cover frame; a quick draft of the part to check it; then the render, which carries on in the
 * background if the dialog is closed (see exportJobs).
 */
export function ExportDialog() {
  const project = useEditor((s) => s.project)
  const demo = useEditor((s) => s.demo)
  const projectId = useEditor((s) => s.projectId)
  const selection = useEditor((s) => s.selection)
  const transport = useTransport()
  const tracked = useExports((s) => s.byProject[projectId])
  const [name, setName] = useState(project.name)
  const [preset, setPreset] = useState('custom')
  const [resolution, setRes] = useState<ExportRequest['resolution']>('1080p')
  const [fps, setFps] = useState<ExportRequest['fps']>(([24, 25, 30, 50, 60].includes(project.fps) ? project.fps : 30) as ExportRequest['fps'])
  const [quality, setQuality] = useState<ExportRequest['quality']>('standard')
  const [format, setFormat] = useState<ExportRequest['format']>('mp4')
  const [loudness, setLoudness] = useState<Loudness>('off')
  const [rangeMode, setRangeMode] = useState<RangeMode>('all')
  const [captions, setCaptions] = useState<CaptionMode>('burn')
  const [captionFormat, setCaptionFormat] = useState<'srt' | 'vtt'>('srt')
  const [captionTrackId, setCaptionTrackId] = useState('')
  const [coverAt, setCoverAt] = useState<number | undefined>(undefined)
  // a branded cover (22 Nov 2026): the title and the brand's stamp over the cover frame
  // a video Producer made starts branded (23 Nov 2026), its brief's title on the cover
  const [brandCover, setBrandCover] = useState(!!project.ai?.brief)
  const [coverTitle, setCoverTitle] = useState(project.ai?.brief?.title?.trim() || project.name)
  // the finish check (roadmap step 3) on the export once it's done
  const [checkAfter, setCheckAfter] = useState(false)
  const coverBrand = useCoverBrand(brandCover)
  const [prev, setPrev] = useState<ExportRecord[]>([])
  const [shareUrl, setShareUrl] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  /** Why the export didn't start (the latest changes couldn't be saved). */
  const [blocked, setBlocked] = useState<string | null>(null)
  const draft = useDraftPreview(projectId)

  const close = () => {
    dismissExport(projectId)
    useEditor.setState({ exportOpen: false })
  }
  const duration = projectDuration(project)
  const audio = isAudioFormat(format)
  const io = inOutRange(transport, duration)
  const sel = selectionRange(project, selection)
  const range = rangeMode === 'inout' ? io : rangeMode === 'selection' ? sel : undefined
  const outDuration = range ? range.to - range.from : duration
  const presetDef = EXPORT_PRESETS.find((p) => p.id === preset)
  const aspect = presetDef && presetDef.aspect !== aspectOf(project) ? presetDef.aspect : undefined
  const tracks = filledCaptionTracks(project)
  // the shape and size the file comes out at
  const shape = aspect ? presetCanvasSize(aspect, Math.min(project.width, project.height)) : { width: project.width, height: project.height }
  const scale = (EXPORT_RESOLUTIONS.find((r) => r.id === resolution)?.short ?? 1080) / Math.min(shape.width, shape.height)
  const outW = Math.round((shape.width * scale) / 2) * 2
  const outH = Math.round((shape.height * scale) / 2) * 2
  // rough H.264 size: bits-per-pixel-per-frame by quality; sound only: its bit rate
  const bpp = quality === 'high' ? 0.16 : quality === 'draft' ? 0.04 : 0.09
  const estMb = audio ? (outDuration * (format === 'mp3' ? 24_000 : 192_000)) / 1e6 : ((outW * outH * fps * outDuration * bpp) / 8 / 1e6) * (format === 'gif' ? 4 : format === 'webm' ? 0.8 : 1)

  useEffect(() => {
    if (demo) return
    api.exports(projectId).then(setPrev).catch(() => undefined)
  }, [demo, projectId, tracked?.result])

  // a range that went away (selection cleared, in and out cleared) falls back to the whole video
  useEffect(() => {
    if ((rangeMode === 'inout' && !io) || (rangeMode === 'selection' && !sel)) setRangeMode('all')
  }, [rangeMode, io, sel])

  const pickPreset = (id: string) => {
    setPreset(id)
    const p = EXPORT_PRESETS.find((x) => x.id === id)
    if (!p) return
    setRes(p.resolution)
    setFps(p.fps)
    setQuality(p.quality)
    if (isAudioFormat(format) || format === 'gif') setFormat('mp4')
  }

  const request = (): ExportRequest => ({
    resolution,
    fps,
    quality,
    format,
    name,
    ...(range ? { range } : {}),
    ...(aspect && !audio ? { aspect } : {}),
    ...(presetDef && !audio ? { preset: presetDef.id } : {}),
    ...(tracks.length && !audio ? { captions, ...(captions === 'sidecar' ? { captionFormat } : {}), ...(captionTrackId && tracks.some((t) => t.id === captionTrackId) ? { captionTrackId } : {}) } : {}),
    ...(coverAt !== undefined && !audio ? { coverAt: Math.min(coverAt, outDuration) } : {}),
    ...(brandCover && !audio ? { coverBrand: { title: coverTitle.trim() || project.name } } : {}),
    ...(loudness !== 'off' && format !== 'gif' ? { loudness } : {}),
  })

  /** The render reads the saved project: never let it render an older version than the one on screen. */
  const saved = async (): Promise<boolean> => {
    setBlocked(null)
    setSaving(true)
    const why = await saveForExport().finally(() => setSaving(false))
    if (why) setBlocked(why)
    return !why
  }

  const start = async () => {
    if (demo) {
      toast('Sign in to use AI and export — the demo runs offline.')
      return
    }
    setShareUrl(null)
    try {
      if (!(await saved())) return
      await startExport(projectId, request(), { check: checkAfter })
    } catch (e) {
      toastError(e)
    }
  }

  const startDraft = async () => {
    if (demo) return toast('Sign in to render a draft — the demo runs offline.')
    try {
      if (!(await saved())) return
      await draft.start({ ...request(), format: 'mp4', preview: true })
    } catch (e) {
      toastError(e)
    }
  }

  const copyShare = async (exportId?: string) => {
    try {
      const r = await api.share(projectId, exportId)
      const url = r.url.startsWith('http') ? r.url : `${location.origin}${r.url}`
      setShareUrl(url)
      await navigator.clipboard.writeText(url).catch(() => undefined)
      toast('Share link copied')
    } catch (e) {
      toastError(e)
    }
  }

  const job = tracked?.job
  const result = tracked?.result
  // the job's own state too: a job that ended in error is never shown spinning, whatever the poll has said
  const failed = tracked?.error ?? (job?.status === 'error' ? job.error || 'The export failed.' : job?.status === 'cancelled' ? 'Cancelled' : undefined)
  const running = !!job && !result && !failed
  const busy = saving || running
  const pct = job ? (job.progress < 0 ? null : Math.round(job.progress * 100)) : 0
  const rangeOptions: Array<{ value: RangeMode; label: string; title: string }> = [
    { value: 'all', label: 'Whole video', title: 'Whole video' },
    ...(io ? [{ value: 'inout' as const, label: 'In to out', title: `In to out (${timecode(io.from, project.fps)} – ${timecode(io.to, project.fps)})` }] : []),
    ...(sel ? [{ value: 'selection' as const, label: 'Selection', title: `Selected clips (${timecode(sel.from, project.fps)} – ${timecode(sel.to, project.fps)})` }] : []),
  ]
  const exportProject = useMemo(() => projectForExport(project, { range, aspect, captions, captionTrackId: captionTrackId || undefined }), [project, range?.from, range?.to, aspect, captions, captionTrackId])
  return (
    <EditorDialog title="Export video" onClose={close} className="ed-export-dialog">
      <div className="ed-export">
        <div className="ed-export-form">
          <Field label="Name"><NameInput value={name} onChange={setName} /></Field>
          <Field label="Part">
            <Segmented size="sm" value={rangeMode} options={rangeOptions} onChange={setRangeMode} />
          </Field>
          <Field label="Format">
            <Segmented size="sm" value={format} options={FORMATS} onChange={setFormat} />
          </Field>
          <LoudnessField value={loudness} onChange={setLoudness} format={format} />
          {!audio && (
            <>
              <Field label="Preset">
                <FieldSelect value={preset} onChange={pickPreset}>
                  <option value="custom">Custom (this project’s shape)</option>
                  {EXPORT_PRESETS.map((p) => (
                    <option key={p.id} value={p.id}>{p.name} · {p.hint}</option>
                  ))}
                </FieldSelect>
              </Field>
              <Field label="Resolution">
                <Segmented size="sm" value={resolution} options={EXPORT_RESOLUTIONS.map((r) => ({ value: r.id, label: r.id === '4k' ? '4K' : r.id }))} onChange={setRes} />
              </Field>
              <Field label="Frame rate">
                <Segmented size="sm" value={String(fps)} options={EXPORT_FPS.map((f) => ({ value: String(f), label: String(f) }))} onChange={(v) => setFps(+v as ExportRequest['fps'])} />
              </Field>
              <Field label="Quality">
                <Segmented size="sm" value={quality} options={[{ value: 'draft', label: 'Draft' }, { value: 'standard', label: 'Standard' }, { value: 'high', label: 'High' }]} onChange={setQuality} />
              </Field>
              {tracks.length > 0 && (
                <Field label="Captions">
                  <Segmented size="sm" value={captions} options={[{ value: 'burn', label: 'Burn in', title: 'Burn in' }, { value: 'sidecar', label: 'File', title: 'Caption file beside the video' }, { value: 'none', label: 'None', title: 'No captions' }]} onChange={setCaptions} />
                </Field>
              )}
              {tracks.length > 0 && captions === 'sidecar' && (
                <Field label="Caption file">
                  <Segmented size="sm" value={captionFormat} options={[{ value: 'srt', label: 'SRT' }, { value: 'vtt', label: 'WebVTT' }]} onChange={setCaptionFormat} />
                </Field>
              )}
              {tracks.length > 1 && captions !== 'none' && (
                <Field label="Caption track">
                  <FieldSelect value={captionTrackId} onChange={setCaptionTrackId}>
                    <option value="">{captions === 'burn' ? 'Every caption track' : `${tracks[0].name} (first)`}</option>
                    {tracks.map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                  </FieldSelect>
                </Field>
              )}
              <Field label="Cover">
                <CoverPicker project={exportProject} value={coverAt} duration={outDuration} onChange={setCoverAt} offset={range?.from ?? 0} overlay={brandCover ? { title: coverTitle.trim() || project.name, ...coverBrand } : undefined} />
              </Field>
              <label className="ed-cover-brand">
                <input type="checkbox" checked={brandCover} onChange={(e) => setBrandCover(e.target.checked)} />
                Brand the cover: your title in your brand’s font, and your logo
              </label>
              {brandCover && (
                <Field label="Cover title">
                  <CoverTitleInput value={coverTitle} onChange={setCoverTitle} />
                </Field>
              )}
            </>
          )}
          {!demo && (
            <label className="ed-cover-brand" title="Flashes between clips, cuts inside words, captions, text off the frame, letters that can’t be drawn; and in the file, black or frozen picture, missing sound and clipping">
              <input type="checkbox" checked={checkAfter} onChange={(e) => setCheckAfter(e.target.checked)} />
              Check it when it’s done: what is wrong, each at its second, with a fix
            </label>
          )}
          <div className="ed-export-sum">
            {audio ? <span><Music size={13} /> Sound only</span> : <span><Film size={13} /> {outW}×{outH}</span>}
            <span>{timecode(outDuration, project.fps)}</span>
            <span>≈ {estMb < 1 ? '<1' : estMb.toFixed(0)} MB</span>
          </div>
          {aspect && !audio && <p className="ed-note">Reframed to {presetDef!.aspect} for this export, as the ratio menu would; the project stays {aspectOf(project) ?? `${project.width}×${project.height}`}.</p>}
          {demo && <p className="ed-note">Exports render on the server. Sign in to export this edit.</p>}
          {!demo && <p className="ed-note">Export saves your latest changes first and renders exactly what’s on screen. You can keep working while it renders.</p>}
          {blocked && (
            <p className="ed-note ed-note-warn" role="alert">
              <TriangleAlert size={13} /> Not exported: {blocked}
            </p>
          )}
        </div>
        <div className="ed-export-side">
          {job || saving ? (
            <div className="ed-export-prog">
              <div className="row">
                {result ? <Check size={16} color="var(--green)" /> : failed ? <TriangleAlert size={16} color="var(--danger)" /> : <Loader2 size={16} className="spin" />}
                <b>{result ? 'Export ready' : failed ? 'Export stopped' : saving && !job ? 'Saving your latest changes…' : job?.message || 'Queued…'}</b>
                <div className="spacer" />
                <span className="mono">{result ? '100%' : failed || pct === null ? '' : `${pct}%`}</span>
              </div>
              <div className={clsx('ed-bar', pct === null && !result && 'ind')} role="progressbar" aria-label="Export progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={result ? 100 : pct ?? undefined}>
                <div style={{ width: `${result ? 100 : pct ?? 30}%` }} />
              </div>
              {failed && <p className="ed-note ed-note-warn" role="alert"><TriangleAlert size={13} /> {failed}</p>}
              {failed && job && job.status !== 'cancelled' && <TellUs ask={problemOfJob({ id: job.id, kind: job.kind, error: failed, projectId })} className="btn sm" what="this export" />}
              {result && (
                <div className="row" style={{ gap: 8, marginTop: 12, flexWrap: 'wrap' }}>
                  <a className="btn sm primary" href={downloadUrl(result.url)} download><Download size={14} /> Download · {fmtBytes(result.sizeBytes)}</a>
                  {result.captionsUrl && <a className="btn sm" href={downloadUrl(result.captionsUrl)} download><Captions size={14} /> Caption file</a>}
                  <button className="btn sm" onClick={() => copyShare(result.exportId)}><Copy size={14} /> Copy share link</button>
                  <button className="btn sm" onClick={() => void openFinishCheck({ export: { exportId: result.exportId, name: tracked?.name ?? name, url: result.url } })} title="Watch it for faults, each at its second, with a fix for that second"><ListChecks size={14} /> Check this video</button>
                  {result.format !== 'gif' && <button className="btn sm" onClick={() => openReadyToPost({ exportId: result.exportId, name: tracked?.name ?? name, projectId: project.id, projectName: project.name })} title="Titles, a description with chapters, hashtags and a caption for each platform, written from what is said"><Megaphone size={14} /> Ready to post</button>}
                  {result.format !== 'gif' && !isAudioFormat(result.format ?? 'mp4') && <button className="btn sm" onClick={() => openThumbnails({ exportId: result.exportId, name: tracked?.name ?? name })} title="Three thumbnail designs from a frame of the video, each checked at the size people see it in a list"><ImageIcon size={14} /> Thumbnails</button>}
                  {result.format !== 'gif' && !isAudioFormat(result.format ?? 'mp4') && <button className="btn sm" onClick={() => openPicturesToPost({ exportId: result.exportId, name: tracked?.name ?? name })} title="Quote cards and carousels from what you say, in each network’s size"><GalleryHorizontal size={14} /> Pictures to post</button>}
                  <a className="btn sm" href={postKitUrl(result.exportId)} download title="One zip: the video, its thumbnails, its caption file and the words to post"><Package size={14} /> Post kit</a>
                </div>
              )}
              {shareUrl && <input className="ed-input" readOnly value={shareUrl} style={{ marginTop: 8 }} onFocus={(e) => e.target.select()} aria-label="Share link" />}
            </div>
          ) : (
            <div className="ed-export-prev">
              <div className="eyebrow">Previous exports</div>
              {demo || !prev.length ? <p className="ed-note">No exports yet.</p> : null}
              {prev.slice(0, 6).map((r) => (
                <div key={r.exportId} className="ed-prevexp">
                  <div>
                    <div className="nm">{r.name}</div>
                    <div className="sub">{r.resolution === 'audio' ? (r.format ?? 'audio').toUpperCase() : `${r.resolution} · ${r.fps} fps`} · {fmtBytes(r.sizeBytes)} · {new Date(r.createdAt).toLocaleString()}</div>
                  </div>
                  <a className="btn sm icon" href={r.url} target="_blank" rel="noreferrer" title="Download" aria-label={`Download ${r.name}`}><Download size={13} /></a>
                  {r.captionsUrl && <a className="btn sm icon" href={downloadUrl(r.captionsUrl)} download title="Caption file" aria-label={`Caption file for ${r.name}`}><Captions size={13} /></a>}
                  <button className="btn sm icon" title="Copy share link" aria-label={`Copy share link for ${r.name}`} onClick={() => copyShare(r.exportId)}><Copy size={13} /></button>
                  <button className="btn sm icon" title="Check this video" aria-label={`Check ${r.name}`} onClick={() => void openFinishCheck({ export: { exportId: r.exportId, name: r.name, url: r.url } })}><ListChecks size={13} /></button>
                  {r.format !== 'gif' && <button className="btn sm icon" title={r.hasPost ? 'Ready to post: the words written for it' : 'Ready to post'} aria-label={`Ready to post: ${r.name}`} onClick={() => openReadyToPost({ exportId: r.exportId, name: r.name, projectId: project.id, projectName: project.name })}><Megaphone size={13} /></button>}
                  {r.format !== 'gif' && !isAudioFormat(r.format ?? 'mp4') && <button className="btn sm icon" title={r.chosenThumb ? 'Thumbnails: one is chosen' : 'Thumbnails'} aria-label={`Thumbnails: ${r.name}`} onClick={() => openThumbnails({ exportId: r.exportId, name: r.name })}><ImageIcon size={13} /></button>}
                </div>
              ))}
            </div>
          )}
          {!audio && <DraftPreview draft={draft} busy={saving} range={range} fps={project.fps} onStart={startDraft} />}
        </div>
      </div>
      <footer>
        {running ? (
          <>
            <button className="btn sm" onClick={() => void cancelExport(projectId)}>Cancel export</button>
            <button
              className="btn sm"
              onClick={() => {
                askToNotify()
                close()
              }}
            >
              Keep working
            </button>
          </>
        ) : (
          <button className="btn sm" onClick={close}>{result ? 'Done' : 'Cancel'}</button>
        )}
        <button className="btn sm primary" onClick={start} disabled={busy}>
          {busy ? <Loader2 size={14} className="spin" /> : <Download size={14} />} {busy ? 'Exporting…' : result ? 'Export again' : 'Export'}
        </button>
      </footer>
    </EditorDialog>
  )
}

/** A select named by its Field label. */
function FieldSelect({ value, onChange, children }: { value: string; onChange: (v: string) => void; children: ReactNode }) {
  const field = useFieldIds()
  return (
    <select className="ed-select" id={field?.control} value={value} onChange={(e) => onChange(e.target.value)}>
      {children}
    </select>
  )
}

/**
 * The export's cover frame (its library thumbnail and share-page poster): a slider over the exported part, the
 * playhead's frame, or automatic. The picture is the export's own (its range, shape and captions) at that moment.
 */
function CoverPicker({ project, value, duration, offset, onChange, overlay }: { project: Project; value: number | undefined; duration: number; offset: number; onChange: (v: number | undefined) => void; overlay?: CoverOverlay }) {
  const playhead = useEditor((s) => s.playhead)
  const fps = project.fps
  const t = value ?? Math.min(1, duration / 2)
  const atPlayhead = playhead - offset
  return (
    <div className="ed-cover-pick">
      <CoverPreview project={project} t={t} overlay={overlay} />
      <div className="ed-cover-ctl">
        <input
          type="range"
          className="ed-range"
          min={0}
          max={Math.max(0, duration)}
          step={1 / fps}
          value={t}
          aria-label="Cover frame"
          aria-valuetext={timecode(t, fps)}
          style={{ ['--pct' as string]: `${duration > 0 ? (t / duration) * 100 : 0}%` }}
          onChange={(e) => onChange(parseFloat(e.target.value))}
        />
        <div className="row" style={{ gap: 6 }}>
          <span className="mono ed-cover-t">{value === undefined ? 'Auto' : timecode(t, fps)}</span>
          <button type="button" className="btn sm" disabled={atPlayhead < 0 || atPlayhead > duration} onClick={() => onChange(Math.max(0, Math.min(duration, atPlayhead)))}>
            Use playhead
          </button>
          {value !== undefined && (
            <button type="button" className="btn sm ghost" onClick={() => onChange(undefined)}>
              Auto
            </button>
          )}
        </div>
      </div>
    </div>
  )
}

const COVER_W = 132

/** What a branded cover adds over the frame (the server draws the real one: render/cover.ts). */
interface CoverOverlay {
  title: string
  font?: string
  accent?: string
  stamp?: string
  logoUrl?: string
}

/** The space's brand kit, as a branded cover uses it: the headline font, the accent, the logo or the name. */
function useCoverBrand(on: boolean): Omit<CoverOverlay, 'title'> {
  const workspaceId = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const [b, setB] = useState<Omit<CoverOverlay, 'title'>>({})
  useEffect(() => {
    if (!on || demo || !workspaceId) return
    let live = true
    api
      .brand(workspaceId)
      .then((k) => live && setB({ font: k.fonts.headline, accent: k.colors[1] ?? k.colors[0], ...(k.logoAssetId ? { logoUrl: `/api/media/${k.logoAssetId}/source` } : { stamp: k.name }) }))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [on, demo, workspaceId])
  return b
}

/** One frame of `project` at `t`, drawn by the preview renderer at thumbnail size (with a branded cover's look over it). */
function CoverPreview({ project, t, overlay }: { project: Project; t: number; overlay?: CoverOverlay }) {
  const ref = useRef<HTMLDivElement>(null)
  const renderer = useRef<StageRenderer | null>(null)
  const scale = COVER_W / project.width
  useEffect(() => {
    const r = new StageRenderer(ref.current!, project, { mode: 'preview', resolveUrl: makeResolver(() => project) })
    renderer.current = r
    return () => {
      renderer.current = null
      r.destroy()
    }
  }, [project])
  useEffect(() => {
    renderer.current?.render(t)
  }, [project, t])
  return (
    <div className="ed-cover" style={{ width: COVER_W, height: Math.round(project.height * scale) }} aria-hidden="true">
      <div ref={ref} className="ed-cover-stage" style={{ width: project.width, height: project.height, background: project.background, transform: `scale(${scale})` }} />
      {overlay && (
        <div className="ed-cover-brandover">
          {overlay.logoUrl ? <img src={overlay.logoUrl} alt="" className="stamp-logo" /> : overlay.stamp ? <span className="stamp">{overlay.stamp}</span> : null}
          <i style={{ background: overlay.accent ?? 'var(--accent)' }} />
          <b style={{ fontFamily: overlay.font ? `"${overlay.font}", sans-serif` : undefined }}>{overlay.title}</b>
        </div>
      )}
    </div>
  )
}

interface DraftState {
  job: Job<ExportPreviewResult> | null
  result: ExportPreviewResult | null
  error: string | null
  start: (body: ExportRequest) => Promise<void>
}

/** A quick draft render for the dialog's player (E-23): the latest one only, never an export. */
function useDraftPreview(projectId: string): DraftState {
  const [job, setJob] = useState<Job<ExportPreviewResult> | null>(null)
  const [result, setResult] = useState<ExportPreviewResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const live = useRef(true)
  useEffect(() => {
    live.current = true
    return () => {
      live.current = false
    }
  }, [])
  const start = async (body: ExportRequest) => {
    setResult(null)
    setError(null)
    const j = (await api.exportProject(projectId, body)) as unknown as Job<ExportPreviewResult>
    setJob(j)
    try {
      const done = await waitForJob<ExportPreviewResult>(j.id, (x) => live.current && setJob(x))
      if (live.current) setResult(done.result ?? null)
    } catch (e) {
      if (live.current) setError(e instanceof Error ? e.message : String(e))
    }
  }
  return { job, result, error, start }
}

function DraftPreview({ draft, busy, range, fps, onStart }: { draft: DraftState; busy: boolean; range?: { from: number; to: number }; fps: number; onStart: () => void }) {
  const running = !!draft.job && !draft.result && !draft.error
  const pct = draft.job && draft.job.progress >= 0 ? Math.round(draft.job.progress * 100) : null
  return (
    <section className="ed-draft" aria-label="Draft preview">
      <div className="row">
        <div className="eyebrow">Draft preview</div>
        <div className="spacer" />
        <button type="button" className="btn sm" onClick={onStart} disabled={running || busy}>
          {running ? <Loader2 size={13} className="spin" /> : <Play size={13} />} {running ? `Rendering${pct === null ? '…' : ` ${pct}%`}` : draft.result ? 'Render again' : 'Render draft'}
        </button>
      </div>
      <p className="ed-note">
        {range ? `${timecode(range.from, fps)} – ${timecode(range.to, fps)}` : 'The whole video'} at 360p, rendered the way the export renders: check transitions and captions before the full export.
      </p>
      {draft.error && <p className="ed-note ed-note-warn" role="alert"><TriangleAlert size={13} /> {draft.error}</p>}
      {draft.result && <video className="ed-draft-player" src={draft.result.previewUrl} controls autoPlay playsInline aria-label="Draft preview player" />}
    </section>
  )
}

/** A branded cover's title, named by its Field label. */
function CoverTitleInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const field = useFieldIds()
  return <input className="ed-input" id={field?.control} maxLength={120} value={value} onChange={(e) => onChange(e.target.value)} />
}

/** The export's name field, named by its Field label; focused first when the dialog opens. */
function NameInput({ value, onChange }: { value: string; onChange: (v: string) => void }) {
  const field = useFieldIds()
  return <input className="ed-input" id={field?.control} data-autofocus value={value} onChange={(e) => onChange(e.target.value)} />
}

const SHORTCUTS: Array<[string, Array<[string, string]>]> = [
  ['Playback', [['Space', 'Play / pause'], ['J / K / L', 'Shuttle back / stop / forward (again: faster)'], ['I / O', 'Mark in / out'], ['Alt X', 'Clear in and out'], ['← / →', 'Previous / next frame'], ['Shift ← / →', 'Back / forward 1 s'], ['Home / End', 'Go to start / end'], ['Ctrl Shift F', 'Full-screen preview'], ['Ctrl Shift L', 'Cycle theme']]],
  ['Editing', [['Ctrl B', 'Split at playhead'], ['Delete', 'Delete'], ['Shift Delete', 'Ripple delete'], ['Ctrl C / X / V', 'Copy / cut / paste'], ['Ctrl Alt V', 'Paste attributes onto the selected clips'], ['Ctrl D', 'Duplicate'], ['Ctrl L', 'Link / unlink clips (a video and its audio)'], ['Ctrl A', 'Select all'], ['Ctrl Z', 'Undo'], ['Ctrl Shift Z', 'Redo']]],
  ['Timeline', [['Ctrl = / Ctrl -', 'Zoom in / out'], ['Ctrl wheel', 'Zoom (the playhead stays put)'], ['Shift wheel', 'Scroll sideways'], ['Shift Z', 'Fit the whole project'], ['S', 'Toggle snapping'], ['M', 'Add a marker at the playhead'], ['Shift M / Alt M', 'Next / previous marker'],['Alt drag', 'Move without snapping'], ['Alt drop on a clip', 'Replace its media'], ['Ctrl / Shift click', 'Multi-select'], ['Alt [ / Alt ]', 'Previous / next keyframe']]],
  ['Timeline clip focused', [['← → ↑ ↓', 'Next clip / track'], ['Alt ← / →', 'Move a frame (Shift: a second)'], ['Alt ↑ / ↓', 'Move to the track above / below'], ['[ / ]', 'Trim start / end to playhead'], ['Shift F10', 'Clip menu']]],
  ['Marker focused (on the ruler)', [['← / →', 'Previous / next marker'], ['Alt ← / →', 'Move a frame (Shift: a second)'], ['F2', 'Rename'], ['Delete', 'Remove'], ['Shift F10', 'Marker menu']]],
  ['Sound', [['Shift drag audio edge', 'J / L cut: the sound only (the next sound rolls)'], ['Shift [ / ]', 'J / L cut to playhead (audio clip)'], ['Double-click volume line', 'Add a volume keyframe'], ['Double-click keyframe', 'Remove it']]],
  ['Canvas', [['V', 'Select tool'], ['H', 'Hand tool'], ['Arrows', 'Nudge 1 px (canvas focused)'], ['Shift arrows', 'Nudge 10 px'], ['Double-click text', 'Edit text inline'], ['Shift drag', 'Constrain / 15° rotate'], ['Alt drag', 'Move without snapping'], ['Shift R', 'Rulers and guides'], ['Ctrl / Shift click', 'Select several, then drag, scale or align them']]],
  ['Masks and chroma key (Smart tab)', [['Click', 'Add a corner of a drawn mask'], ['Enter / double-click', 'Close the drawn mask'], ['Backspace', 'Take the last corner back'], ['Shift drag rotate handle', 'Turn the mask in 15° steps'], ['Esc', 'Stop drawing, picking or editing the mask']]],
  ['Transcript words focused', [['← / →', 'Previous / next word'], ['Shift ← / →', 'Extend the selection'], ['Delete', 'Cut the words (they stay struck through)'], ['R', 'Restore struck-through words']]],
  ['Panels and menus', [['Tab, Enter (first stops)', 'Skip to the canvas or the timeline'], ['← / → on a Properties tab', 'Previous / next tab'], ['Tab in a popover (transition, freeze, track sound)', 'Next control (Shift: back); Esc closes'], ['Tab in a menu', 'Close it without choosing']]],
]

type HelpTab = 'guides' | 'keys' | 'library' | 'recording' | 'graphics' | 'check' | 'remembers' | 'shots' | 'cutout'

/** The editor's Help (? or the Help buttons): the guides (the editor's first), every shortcut, how to use the media library (music and clips), and how to edit a recording of yourself. */
export function HelpDialog() {
  const [tab, setTab] = useState<HelpTab>('guides')
  const navigate = useNavigate()
  // the demo has nobody to answer
  const user = useSession((s) => s.user)
  const desktop = useSystem((s) => s.info?.mode === 'desktop')
  const close = () => useEditor.setState({ shortcutsOpen: false })
  const openMusic = () => useEditor.setState({ activeLeftTab: 'audio', leftCollapsed: false, shortcutsOpen: false })
  const openClips = () => useEditor.setState((s) => ({ activeLeftTab: 'media', leftCollapsed: false, shortcutsOpen: false, clipLibraryAsk: s.clipLibraryAsk + 1 }))
  return (
    <EditorDialog title="Help" onClose={close} style={{ maxWidth: 760 }}>
      <div className="ed-help-tabs">
        <Tabs
          id="ed-help"
          className="ed-seg sm"
          label="Help"
          value={tab}
          onChange={setTab}
          tabs={[
            { id: 'guides', label: 'Guides', icon: <BookOpen size={13} /> },
            { id: 'keys', label: 'Keyboard shortcuts', icon: <Keyboard size={13} /> },
            { id: 'library', label: 'Media library', icon: <Clapperboard size={13} /> },
            { id: 'recording', label: 'Edit a recording', icon: <Scissors size={13} /> },
            { id: 'graphics', label: 'Graphics over footage', icon: <ChartColumn size={13} /> },
            { id: 'cutout', label: 'Cutting out the person', icon: <UserRound size={13} /> },
            { id: 'check', label: 'Finish check', icon: <ListChecks size={13} /> },
            { id: 'remembers', label: 'What Producer remembers', icon: <BookmarkPlus size={13} /> },
            { id: 'shots', label: 'Shots, finish and the beat', icon: <Camera size={13} /> },
          ]}
        />
        {user && (
          <button
            className="btn sm"
            onClick={() => {
              close()
              reportProblem()
            }}
          >
            <MessageCircleWarning size={13} /> Report a problem
          </button>
        )}
      </div>
      <TabPanel tabs="ed-help" value={tab}>
        {tab === 'guides' ? (
          <div className="ed-help-guides">
            <GuideBrowser
              page="/edit/"
              desktop={desktop}
              inputClass="ed-input"
              onGo={(to) => {
                close()
                navigate(to)
              }}
            />
          </div>
        ) : tab === 'keys' ? (
          <div className="ed-keys">
            {SHORTCUTS.map(([group, list]) => (
              <div key={group}>
                <div className="eyebrow">{group}</div>
                {list.map(([k, d]) => (
                  <div key={k} className="ed-keyrow">
                    <span>{d}</span>
                    <span className="keys">{k.split(' ').map((x, i) => (x === '/' ? <span key={i} className="muted"> / </span> : <span key={i} className="kbd">{x}</span>))}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
        ) : tab === 'library' ? (
          <MediaLibraryHelp onOpenMusic={openMusic} onOpenClips={openClips} />
        ) : tab === 'recording' ? (
          <EditRecordingHelp />
        ) : tab === 'check' ? (
          <FinishCheckHelp />
        ) : tab === 'remembers' ? (
          <RemembersHelp />
        ) : tab === 'shots' ? (
          <ShotsHelp />
        ) : tab === 'cutout' ? (
          <CutOutHelp />
        ) : (
          <GraphicsHelp />
        )}
      </TabPanel>
    </EditorDialog>
  )
}

/** Edit my recording (RecordingCleanup.tsx; New video → Edit my recording, or a clip's right-click menu). */
function EditRecordingHelp() {
  return (
    <div className="ed-help">
      <p>
        For a recording of you talking: Producer keeps your own voice and face, and makes it clean in four steps. Each step shows what it will do and waits for your yes; anything you say no to is left as it was.
      </p>
      <div className="eyebrow">Where it starts</div>
      <ul>
        <li>
          <b>Create new → Edit my recording</b> (also a choice under <b>New from recording</b>): upload the recording or pick it from your library. A project the recording’s size opens with it on the timeline, and the steps start.
        </li>
        <li>
          Or <b>Record now</b> there: your <b>Camera</b>, your <b>Screen</b> (with your microphone), or <b>Screen and camera</b> (your camera in a round bubble in the bottom-right corner, recorded into the same picture). The browser asks for the camera, microphone or screen first. Press <b>Record</b>, and after 3, 2, 1 it records; <b>Pause</b> and <b>Stop</b> sit under the picture, with a clock and a sound meter. Then watch it back and press <b>Record again</b> or <b>Use this recording</b>, which uploads it and starts the steps. Up to 60 minutes. The recording is kept in your browser as it is made, so if the tab closes the next Record now offers what was left.
        </li>
        <li>
          <b>The teleprompter:</b> type or paste your script under the picture, and it scrolls at the top of the picture, just under your camera, while you record (140 words a minute to start; − and +, or ↑ and ↓ while recording, change the pace; Space holds it). <b>Mirror</b> flips it for prompter glass. <b>Write it for me</b> has your space’s AI write a script from a topic and a length, its price shown first, following your space’s writing rules; every word can be changed before you record.
        </li>
        <li>
          <b>In the desktop app</b>, Choose what to share shows your screens and windows to pick from. Record a whole <b>Screen</b> and Producer notes where your mouse settles as you work; after Stop, <b>Zoom to where I was working</b> (ticked) adds smooth zooms to those places when the recording opens, held while you worked there. They are ordinary keyframes you can change; Undo takes them off. A window, or Screen and camera (the zoom would cut your camera off), records without them.
        </li>
        <li>
          Or right-click a video or sound clip already on the timeline and choose <b>Clean up this recording…</b>
        </li>
      </ul>
      <div className="eyebrow">The four steps</div>
      <ol>
        <li>
          <b>The cut.</b> Repeated lines (your AI picks the take to keep), false starts, pauses of half a second or more, and filler words such as “um”, each listed with its reason. The cuts are placed by the sound, where your voice has stopped. A recording transcribed before 13 December 2026 is heard once more first, which takes about as long as transcribing it did. Switch any off, press <b>Hear it</b> to listen, then apply.
        </li>
        <li>
          <b>The sound.</b> <b>Polish the voice</b> removes background noise when there is some, evens out loud and quiet words and sets the level to the online standard. Play before and after at the same loudness, then keep it or the original.
        </li>
        <li>
          <b>The look.</b> Three stills of your own frame in three looks (the one your space chose last time comes first). The one you pick goes on one adjustment layer over the recording.
        </li>
        <li>
          <b>Captions.</b> From what you said, in your brand kit’s caption look and body font.
        </li>
      </ol>
      <p>
        At the end it lists what was done. It is an ordinary project from then on: each step is one Undo, the look is an adjustment layer you can change or delete, and the captions are edited in the Captions tab. The original recording is never changed. <b>Add graphics next</b> goes on to graphics over the footage.
      </p>
      <div className="eyebrow">Conversations: interviews and podcasts</div>
      <p>
        <b>Create new → Edit a conversation</b> (or right-click a video clip → <b>Frame the conversation…</b>): Producer works out who speaks when, and asks you to name each person once. Press play to hear each voice, and check the face beside it; a face marked “best guess” is worth a second look. <b>Frame it</b> then cuts to whoever is talking. For quick exchanges choose a split view, everybody, or a cut every time; <b>Calm</b> makes fewer, longer shots.
      </p>
      <ul>
        <li>
          <b>Click a clip</b> to change who it shows, under <b>Shot</b> in Properties: one person, two side by side, or everyone. Open the window again to frame everything again, or to <b>Take the framing off</b>.
        </li>
        <li>
          <b>A camera for each person:</b> choose all the recordings (up to six, and a sound recorder’s file too). They are lined up by their sound and put on the timeline as one, with the clearest sound under them. Two recordings with no sound in common start at the same moment instead, and Producer says so.
        </li>
        <li>
          One recording with everybody in it is enlarged to show one person, so film in 4K if you can. A finished video that already cuts between people gets the names on its transcript, and nothing else.
        </li>
        <li>
          Use <b>Clean up this recording</b> first, then frame. Once the people are known, <b>Make shorts</b> and recipes show whoever is talking too. Up to three hours and six people. The names are yours: Producer tells voices apart, it doesn’t recognise anybody, and nothing is sent to an AI.
        </li>
      </ul>
      <div className="eyebrow">Shorts from a long recording</div>
      <p>
        <b>Create new → Make shorts from a recording</b> (also under <b>New from recording</b>, or right-click a video clip → <b>Make shorts from this recording…</b>): your AI reads what is said and picks the moments that stand on their own, 15 to 75 seconds each, whole sentences only. Each comes with a title, a hook and why it was picked. Play any of them, tick the ones you want, change the title or hook, and move a start or end by a sentence. Each ticked moment becomes its own 9:16 project with the recording filling the frame, the pauses, fillers and retakes cut, captions above the apps’ buttons and the hook on screen for the first seconds. With <b>The frame follows you when you move</b> (on by default), Producer first finds where you are in each moment, about twice a second (a minute or two on the server), and the 9:16 frame holds still while you stay near the middle and pans smoothly when you move. You can change any pan in the short’s project like any other keyframe. <b>Punch-in zooms</b> (Smooth unless you pick another) push in a little after each jump cut, every other shot, and on the moments that matter (a number, a list, a comparison), around your face. Quick snaps in, Slow push creeps in through each shot, None leaves the picture as it is. In any project, right-click the recording → <b>Punch-in zooms…</b> to change the style or take them off; in Edit my recording the same choice sits beside the cut, off to start. When the shorts are made, <b>Export all</b> exports every one as an MP4 for Shorts, Reels and TikTok through the export queue. Before it starts it says how many your plan lets start at once; the rest start as those finish, as long as Producer stays open. Tick <b>Run the finish check on each one</b> to have every export checked, and each short shows what it found and a Download button.
      </p>
      <div className="eyebrow">Ready to post</div>
      <p>
        On a finished export (in the export window, or on the Exports page) press <b>Ready to post</b>: your AI reads what is said and writes three titles (YouTube can test up to three against each other), a description with chapters for a video of three minutes or more, hashtags, and a caption for TikTok, Instagram Reels and LinkedIn. Each title shows the line it is built on. Producer points out any number the video never says, keeps each platform’s limits (Instagram takes five hashtags), and puts the chapters where YouTube accepts them. Change anything, press Save, and copy each platform’s text. <b>Write them again…</b> takes what should change; say the same thing twice and it is offered as a rule for posts. Nothing is posted for you.
      </p>
      <div className="eyebrow">Thumbnails</div>
      <p>
        Beside it, <b>Thumbnails</b> makes three designs for the export: <b>You, cut out</b> (you large on one side with an outline, over your brand colour), <b>Brand</b> (the frame itself with a fade, the words and your logo) and <b>Headline</b> (the words huge over a bold colour, you small at the edge). Producer picks the frame from the moments you show something and cuts you out of it for free; your AI writes two to five words that add to the title, and you can type your own. Each design is checked at the size people see it in a list, about 170 pixels wide: the words tall enough to read, standing out from what is behind them, off your face, and nothing in the bottom-right corner where YouTube shows the length (a short’s 9:16 cover keeps its words in the middle, which Instagram’s grid shows). Pick another of the six frames or type a moment, change the words, and press <b>Draw them again</b>. An AI picture behind you is optional, on your space’s picture key, with its price shown first. <b>Use this one</b> makes a design the export’s thumbnail and its share page’s poster; <b>Download</b> saves the JPG for YouTube (1280×720, under 2 MB).
      </p>
      <div className="eyebrow">The post kit</div>
      <p>
        <b>Post kit</b> (beside each export on the Exports page, in the export window, in Ready to post and in Thumbnails) downloads one zip with everything a post needs: the video, its thumbnails (the one in use as thumbnail.jpg), its caption file and the words to post, each platform’s under its own heading. It is made as it downloads, so it starts at once however long the video is. At the end of <b>Make shorts</b>, tick <b>Write their posts</b> beside Export all to have the words and a thumbnail made for every short as it finishes exporting; the price is shown before you start, and it starts unticked.
      </p>
      <div className="eyebrow">Send to Publisher</div>
      <p>
        If your space uses MeYouSocial Publisher for its social posts, a space owner connects it once in <b>Settings → Publisher</b>: Publisher’s address and a write token made there (Publisher’s Settings → API tokens), kept encrypted and never shown again; <b>Check</b> says which Publisher workspace the posts go to. Then <b>Send to Publisher</b> in Ready to post sends the export with its words: the description and hashtags as the post’s text, each platform’s caption for its networks. Publisher fetches the video from Producer itself, keeps it in its Media and makes a post that <b>waits for approval there</b> before anything is posted; the button then reads <b>Open in Publisher</b>. At the end of <b>Make shorts</b>, after Export all with Write their posts, <b>Send all to Publisher</b> sends every short that has its words, one after another. Publisher takes MP4 or WebM up to 60 MB, so export a long video at a lower resolution to send it. Sending works on the web, not from the desktop app.
      </p>
      <div className="eyebrow">Recipes</div>
      <p>
        A <b>recipe</b> is a way of editing a recording, kept to use again: which cuts to make, the zooms, the voice polish, the look, the captions, graphics, cutaways, how many shorts, and the words to post. Press <b>Save as a recipe</b> at the end of Clean up this recording, or right-click the clip in any project you edited and choose <b>Save as a recipe…</b>; the window starts from what you did. Then run it from <b>Recipes</b> in the sidebar, or tick recordings in the <b>Library</b> and choose <b>Run a recipe…</b>, up to 20 at once. The price for all of them shows first. Each recording becomes a new project and isn’t changed itself; you can close the tab while they are made. <b>Recipes</b> then lists what was done to each one and what to look at: cuts Producer wasn’t sure of are left in and counted there, and pictures your AI would draw are left for you to approve in the editor. Nothing is exported until you press <b>Export</b>.
      </p>
      <div className="eyebrow">Let Claude edit for you</div>
      <p>
        <b>Settings → Agents</b> connects Claude, ChatGPT, or another AI app that speaks MCP, to your space. <b>Connect an AI app</b> shows the address to give it, with the steps for each; the app then sends you here to choose the space and press <b>Allow</b>. An app that can’t do that, or a script, takes a key instead (<b>Make a key</b>, shown once). Then ask it in your own words: find a recording, read what is said in it, start a project, cut pauses, fillers or a passage, add titles and captions, put a logo on top. It can also <b>make shorts</b> from the moments it picks (Producer checks their length and that they don’t overlap), <b>export</b> a video and tell you when it is done, <b>write the words to post</b> (they show in Ready to post, with the same checks, and words you edited aren’t written over unless you ask), make a <b>link to share</b>, and <b>send to Publisher</b>, where the post waits for approval. Anyone with a share link can watch the video, so it should only make one when you ask. Each connection is for one space and is <b>read and edit</b> or <b>read only</b>; it has your rights, and stops when you leave the space or after 90 days unused. Each change shows in the editor as it is saved and is named after the app or key in <b>version history</b>, which also keeps the project as it was before the first one. It can also run your <b>recipes</b>: one that uses no AI starts at once, and one that does is never started by the app; it tells you the price and gives you a link, and you press Run. It can’t delete projects or media, invite people, change settings or spend your space’s AI. Remove one any time in the same place; owners see everyone’s. On the web; the desktop app has Claude Code built in.
      </p>
      <div className="eyebrow">Recordings in other languages</div>
      <p>
        Producer hears about 100 languages. Say the language when you transcribe, or leave it to tell from the first half minute: English is transcribed with the model made for English, any other language with one that hears them all. Captions, the cut, shorts and Ready to post then work in that language, and your AI writes titles, hooks and captions in it.
      </p>
      <div className="eyebrow">Dubbing</div>
      <p>
        With a translated caption track showing, <b>Dub…</b> on the <b>Captions</b> tab has one of Google’s Gemini voices speak those lines at their caption times, on your space’s own Gemini key (the price is on the button first). The dub goes on its own track named for the language; your own voice drops underneath it while it speaks, music and sound effects stay, and that language’s captions show. A line that runs long is spoken a little faster to fit. A second dub mutes the first, so one language is heard at a time; mute the dub track to hear the original. To dub in your own cloned voice, use Voice Studio in the desktop app.
      </p>
      <div className="eyebrow">Captions in other languages</div>
      <p>
        On the <b>Captions</b> tab, <b>Translate…</b> has your space’s AI translate the caption track you are looking at into up to five languages at once, its price shown on the button first. Each language becomes its own caption track with the same timing (a line that runs long is split over its own time), named for its language; the last one made is shown, and the one shown is the one exports burn in. Edit the lines like any others. Exports keep every language’s captions as files, and the post kit has them all (“My video.es.srt”).
      </p>
    </div>
  )
}

function GraphicsHelp() {
  return (
    <div className="ed-help">
      <p>
        On a recording of someone talking, Producer finds the moments a graphic would add to and puts animated graphics beside the speaker, each appearing as its words are said. Nothing goes on until you say yes.
      </p>
      <div className="eyebrow">Where it starts</div>
      <ul>
        <li>
          Right-click the recording on the timeline and choose <b>Add graphics…</b>
        </li>
        <li>
          Or press <b>Add graphics next</b> at the end of <b>Edit my recording</b>.
        </li>
      </ul>
      <div className="eyebrow">The three steps</div>
      <ol>
        <li>
          <b>The moments.</b> Your AI reads what is said and picks the moments worth a graphic: a number, a list, a comparison, bars, a timeline, or a term or name worth seeing written, each with a few words saying why. Graphics are kept at least 15 seconds apart. Switch any off, change what it shows or its words, or add one where the playhead is. Without an AI, the numbers and spoken lists a program can find are offered.
        </li>
        <li>
          <b>The stills.</b> Each graphic finished on your own frame, in your brand kit’s fonts and colours. Drop any, move one to the other side, or make it a band across the lower part or the whole screen (the footage steps aside for a few seconds while your voice goes on). A still that would cover your face says so.
        </li>
        <li>
          <b>On the timeline.</b> Every graphic you kept goes on at once, on its own tracks above the footage, with a soft sound as each one appears (a switch in step 1 turns the sound off).
        </li>
      </ol>
      <div className="eyebrow">Keeping clear of your face</div>
      <p>
        Your AI looks once at frames from across the recording to see where you are, and side panels start on the free side. With neither side free they go in a lower band, below your face. Without an AI, Producer guesses from the picture; check each still. The answer is kept with the recording, so it is asked once.
      </p>
      <div className="eyebrow">Pictures drawn by your AI</div>
      <p>
        For something you can picture but not write (an object, a process with things in it), a moment can be a picture: your AI draws it beside you, or over the whole screen. Drawing costs your AI’s credit (the price is shown), so the pictures your AI suggests start switched off. On the stills, press Draw it: your AI draws it once, in a few minutes, and shows you the still over your own frame. The animation is made when you put the graphics on. In a side panel it sits straight over the video, with no card behind it.
      </p>
      <div className="eyebrow">Cutaways</div>
      <p>
        A moment better shown than said (a place, an object, people doing something) can be a <b>cutaway</b>: a few seconds of footage over the whole screen while you keep talking. Your AI suggests some with the graphics, at most one in 30 seconds; or choose <b>A cutaway (footage)</b> in a moment’s Edit and say what it shows in a few plain words. Producer searches the free stock libraries and your AI looks at each clip before using it (up to six small pictures a cutaway), so a search for a harbour doesn’t come back as a car park. On the stills, <b>Find it now</b> shows the clip it chose, who made it and what was passed over; <b>Another</b> finds the next one. When no clip shows it, a photo is used, pushed in on slowly. The footage is silent: your voice goes on underneath.
      </p>
      <p>
        On the stills, a cutaway can take its footage from somewhere else: <b>Your media library</b> (the library clip whose title and description best match the words; none is used when none matches) or <b>An AI clip</b> made from the words by your space’s own video model. The AI clip’s price is shown before anything is made, and it is made only when you press <b>Make it now</b> or put the graphics on. Each is offered only when your space has it.
      </p>
      <p>
        At the end of <b>Edit my recording</b>, tick <b>With cutaways</b> beside Add graphics next to have your AI’s cutaways listed switched on; unticked, they are listed switched off for you to turn on. <b>Make shorts from this recording…</b> on a clip’s menu keeps the cutaways of your edit in the shorts they fall inside, over the same words (untick it in the window to leave them out).
      </p>
      <div className="eyebrow">Showing a website</div>
      <p>
        A moment can show a public web page: in a moment’s Edit, choose <b>A website</b> and give its address. In a video made from an idea, a scene’s <b>On screen</b> choice has <b>Show a website</b> too. Producer opens the page in its own browser at the video’s size, declines the cookie banner (or hides it when it has no decline), and records a smooth scroll that stops on the headings and pictures you name, as you say them.
      </p>
      <ul>
        <li>Tick <b>This page is mine, or one I have the right to show</b>: nothing is recorded without it.</li>
        <li>Producer chooses the stops itself, for free. Tick <b>Let your AI choose where it stops</b> to have your AI read the page and the words instead (a few cents).</li>
        <li>Public pages only. A page behind a sign-in, or one that asks you to prove you’re human, can’t be shown, and Producer says so: it never gets past either.</li>
        <li>Addresses on your own network, or the server’s, are refused, and so is anything the page tries to fetch from one. Nothing is downloaded and no pop-up opens.</li>
        <li>As a graphic it is recorded when you put the graphics on, in a side panel or over the whole screen; in a scene, when the video is put together. A recording is kept while the address and the words stay the same. Websites aren’t kept in your graphics library.</li>
      </ul>
      <div className="eyebrow">Behind you</div>
      <p>
        A graphic over the whole screen can go behind you instead of over you: in step 1, tick <b>The person in front of the whole-screen graphics</b>. Once they are on, your server cuts you out of the recording for the seconds they show and lays you on top. Any graphic can go behind you later: right-click it and choose <b>Put the person in front</b>. See <b>Cutting out the person</b>.
      </p>
      <p>The graphics are ordinary shapes and text (a picture is a drawn video): change a word, move one or change its timing by hand. One Undo takes them all off.</p>
    </div>
  )
}

/** "Cut-outs, websites, physics and maths", part 6d: the built-in cut-out (media/matting.ts, core/cutOut.ts). */
function CutOutHelp() {
  return (
    <div className="ed-help">
      <p>
        Producer can cut a person out of a video, with nothing to set up: your server works out, a few times a second, which part of the picture is the person, and smooths the edge between. It takes about three minutes for each minute of video, and the cut-out is kept in the media library.
      </p>
      <div className="eyebrow">Three ways to use it</div>
      <ul>
        <li>
          <b>Remove background</b> (a video clip’s <b>Smart</b> tab, under Clean up): the clip shows just the person, with whatever is beneath it on the timeline behind them.
        </li>
        <li>
          <b>New background</b> (the same tab): the person in front of your brand colour, the recording itself blurred, or a picture from the project. The recording stays underneath with its sound.
        </li>
        <li>
          <b>Put the person in front</b> (right-click a graphic, a title or a picture over a recording): the graphic goes behind you for the seconds it shows.
        </li>
      </ul>
      <p>
        <b>See it on a still first:</b> under New background, <b>Preview on a still</b> cuts the person out of the frame under the playhead (or the clip’s middle) in a second or two and shows them over the background you chose, so you can judge the edge before waiting for the whole clip. <b>Show the frame as recorded</b> compares it with the original. Nothing is added to your project.
      </p>
      <div className="eyebrow">What it is good at, and what not</div>
      <ul>
        <li>It works best with one person filling a good part of the picture, as in a talking-head recording. A small figure in a wide shot is often missed, and a second person may come out only in part.</li>
        <li>Hair and fast hands are the weak spots: their edge can come out soft, or lag a moment behind a quick move.</li>
        <li>Not on a reversed, frozen or speed-ramped clip.</li>
        <li>The new tracks are ordinary clips: move, trim or delete them like any other, and one Undo takes them off.</li>
      </ul>
      <p className="muted">If the server’s owner has set up a removal tool of their own (BG_REMOVAL_CMD), that is used instead.</p>
    </div>
  )
}

/** "Motion-graphics breadth", part 5a: named shots for AI-drawn scenes (core/shots.ts; the Shot choice in Producer's script). */
function ShotsHelp() {
  return (
    <div className="ed-help">
      <p>
        Each AI-drawn scene can have a <b>shot</b>: how the camera tells it. The script writer picks one for each drawn scene to fit what the narration shows, and never the same shot twice in a row. The drawing then uses a ready-made camera move, smooth and the same every time, instead of one the AI makes up.
      </p>
      <ul>
        {SHOTS.map((sh) => (
          <li key={sh.id}>
            <b>{sh.label}:</b> {sh.about.charAt(0).toLowerCase()}{sh.about.slice(1)}.
          </li>
        ))}
      </ul>
      <div className="eyebrow">Changing a shot</div>
      <ul>
        <li>
          In <b>New video → Producer</b>, on the script, a drawn scene has a <b>Shot</b> choice beside “On screen”: <b>Let Producer choose</b>, or one of the shots. Changing it draws that scene again the next time the video is assembled (the drawing costs what any drawing does).
        </li>
        <li>
          Motion graphics (Lottie) have no camera, so Push in, Pull back and Orbit aren’t offered for them; the other shots are told with the shapes themselves. A shot a style can’t use is left to Producer.
        </li>
        <li>
          A rule of the space wins over a shot: save “no orbits” as a drawings rule, and the drawings follow it.
        </li>
      </ul>
      <div className="eyebrow">The finish of 3D scenes</div>
      <p>
        A 3D or Blender scene is <b>finished</b> after it is drawn: bright parts can glow, and the subject can stay sharp while what is far in front of or behind it goes soft. Each 3D style has its own finish: 3D studio is Cinematic, 3D clay, 3D chart and Blender glow softly, 3D isometric stays Clean.
      </p>
      <ul>
        {FINISHES.map((f) => (
          <li key={f.id}>
            <b>{f.label}:</b> {f.about.charAt(0).toLowerCase()}{f.about.slice(1)}.
          </li>
        ))}
        <li>
          On the script, a 3D scene has a <b>Finish</b> choice beside its shot. Changing it renders that scene again from the same drawing at the next assembly: no AI and no cost, only the render’s time. 2D drawings and motion graphics have no finish.
        </li>
      </ul>
      <div className="eyebrow">On the beat</div>
      <p>
        When a video has music, the parts of a diagram, a motion scene or a graphic over footage appear <b>on the music’s beat</b> near the word that names them. A part moves at most 0.15 s, so the words still lead; one with no beat that close stays on its word. Free, and no AI: composed music keeps the beat it was written on, and a library song or your own music has its beat read from the sound.
      </p>
      <ul>
        <li>
          <b>Time reveals to the music</b> is on by default whenever the brief has music, and is in the brief beside the music. It is also in the music clip’s panel: off puts every part back on its word.
        </li>
        <li>
          Changed or moved the music? Right-click the music clip and choose <b>Retime to the music</b> (also a button in its panel). It moves only the parts Producer placed; a part you moved by hand stays where you put it.
        </li>
        <li>
          AI-drawn scenes land their entrances on the beat too. A drawn scene keeps the timing it was drawn with until it is drawn again, and its card on the script says so.
        </li>
      </ul>
      <div className="eyebrow">Four newer drawing styles</div>
      <p>Chosen in the brief under “How AI-drawn scenes are drawn”, like the others. Each is drawn in code by your AI, with nothing extra to pay for.</p>
      <ul>
        {DRAWING_STYLES.filter((d) => NEWER_STYLES.includes(d.id)).map((d) => (
          <li key={d.id}>
            <b>{d.label}:</b> {d.about.charAt(0).toLowerCase()}{d.about.slice(1)}.
          </li>
        ))}
        <li>3D chart is drawn in 3D, so its scenes take a few minutes each to render, like the other 3D styles; its numbers count up and land on the beat. Neon’s light flickers softly on the beat when there is music.</li>
      </ul>
      <div className="eyebrow">Maths in drawings</div>
      <p>
        When the narration states a formula, a graph or a number that changes, an AI-drawn scene can write the formula properly (fractions, powers, roots, Greek letters, even chemistry) and draw the graph,
        symbol by symbol and line by line as the words reach them. It works in every drawing style except Blender.
      </p>
      <ul>
        <li>
          <b>Blackboard maths</b> is a style made for it: chalk formulas and graphs on a dark board, the brand’s accent for what changes. Pick it in the brief like the others.
        </li>
        <li>Say the formula in the idea or the script (“the area is pi r squared”) and the drawing writes it out; it never invents a number the script doesn’t give.</li>
      </ul>
      <div className="eyebrow">Physics in drawings</div>
      <p>
        When things fall, bounce, roll, topple, stack or swing, an AI-drawn scene can move them with real physics: blocks that tumble and pile up, balls that bounce, a pendulum that swings.
        It works in the 2D styles and on the 3D stage, in every drawing style except Blender.
      </p>
      <ul>
        <li>Things drop in on the narration’s words: say what falls and when (“then every task comes crashing down”) in the idea, the script or a scene’s note.</li>
        <li>The motion is worked out once for the whole scene, so a scene looks the same every time it is drawn, and a redraw changes only what you asked for.</li>
      </ul>
    </div>
  )
}

/** The drawing styles added in "Motion-graphics breadth", part 5d. */
const NEWER_STYLES: readonly string[] = ['pixelart', 'neon', 'papercut', 'chart3d']

/** "Memory", part 4a: rules for the space (shell/rules/SaveRule.tsx, Settings → Rules for the AI). */
function RemembersHelp() {
  return (
    <div className="ed-help">
      <p>
        Producer remembers what you teach its AI. Nothing becomes a rule without a click, and everything kept can be seen and taken back.
      </p>
      <div className="eyebrow">Rules for the space</div>
      <p>
        When you tell the AI what to change in your own words (“no jargon”, “our product is always written Data 360”, “never put a graphic over the logo in the corner”), press <b>Save as a rule</b> beside it. From then on every AI in the space follows it: the writer, the assistant, the script, the graphics plan, the cut of a recording, the drawings and the finish check.
      </p>
      <ul>
        <li>
          <b>Where:</b> beside the rewrite box’s “Or tell it what to change…”, under each message to the assistant, beside the brief’s notes for the writer, and in Voice Studio’s writer. When you ask the assistant to remember something, it offers a card; nothing is saved until you press it.
        </li>
        <li>
          <b>Word it as a rule</b> has your space’s AI turn your words into one short instruction (about a tenth of a cent). You choose where it applies: everywhere, or only writing, graphics, cutting recordings, drawings or the finish check.
        </li>
        <li>
          <b>Your own words win.</b> Asking for something different in one request (one long sentence, this time) is done, not refused.
        </li>
        <li>
          A result made with rules says so: “Followed this space’s 3 rules”, which opens the list.
        </li>
      </ul>
      <div className="eyebrow">The rules page</div>
      <p>
        <b>Settings → Rules for the AI</b> lists each rule, where it applies, who saved it and from where. Any editor can save a rule; an owner, or whoever saved it, can edit it, switch it off or delete it. A space keeps up to 30 rules, and the ones that are on stay within 2,000 characters together (a quarter of a cent a request on Claude Opus 5.5). One space’s rules never reach another’s.
      </p>
      <div className="eyebrow">The graphics library</div>
      <p>
        Every graphic you put over your footage with <b>Add graphics</b> is kept in the space’s graphics library: a number, a list, a comparison, a term, an AI-drawn picture. Putting the same one on again counts a use; it isn’t kept twice.
      </p>
      <ul>
        <li>
          <b>Offered first.</b> When Add graphics plans a new video, a moment that says the same thing as a saved graphic (the same number and words, the same term, a picture of the same thing) gets it, marked “From your library: saved 3 Dec”. <b>Make a new one</b> takes it back to a graphic of its own.
        </li>
        <li>
          <b>A picture from the library costs nothing:</b> it isn’t drawn again. A card is drawn in your brand’s current colours, so a new brand changes old cards too.
        </li>
        <li>
          <b>Media → Graphics</b> in the editor lists the space’s graphics, most used first; press + to put one at the playhead.
        </li>
        <li>
          <b>Library → Graphics</b> lists them too: an owner, or whoever kept one, can rename or remove it. Videos that use a removed graphic keep it.
        </li>
      </ul>
      <div className="eyebrow">Rules suggested from your corrections</div>
      <p>
        Producer notices a correction you keep making and offers it as a rule, right where you made it. Nothing is saved until you press <b>Save as a rule…</b>; <b>Not now</b> means that one isn’t suggested again.
      </p>
      <ul>
        <li>
          <b>Something you ask for again:</b> the same words in the rewrite box (or the same quick rewrite, like Shorter) on another scene or video, the same request to Voice Studio’s writer on another script, or the same notes for the writer in another video’s brief. Asking again on the same scene is trying again, so it counts once.
        </li>
        <li>
          <b>A kind of graphic you turn off:</b> when you turn off every list card (or every number card, or every picture) Add graphics offers, in three videos, it suggests “Don’t put list cards over the footage.”
        </li>
        <li>
          Suggestions waiting are also listed on <b>Settings → Rules for the AI</b>. They are found by Producer itself, with no AI and no cost, from the space’s last 300 corrections in the last 90 days. A viewer is offered none.
        </li>
      </ul>
    </div>
  )
}

function FinishCheckHelp() {
  return (
    <div className="ed-help">
      <p>
        After an export, Producer watches the finished video and lists what is wrong, each at its second, with a fix for that second only. Nothing in the project changes until you tick a fix and say so.
      </p>
      <div className="eyebrow">Where it starts</div>
      <ul>
        <li>
          Press <b>Check this video</b> when the export is ready, or tick <b>Check it when it’s done</b> in the export dialog before you export.
        </li>
        <li>
          On the <b>Exports</b> page, press the check button on any export: the project opens and the check starts.
        </li>
        <li>
          At the end of Producer’s make-a-video, press <b>Open and check it</b> to check the timeline before you export it.
        </li>
      </ul>
      <div className="eyebrow">What it looks for</div>
      <ul>
        <li>
          <b>On the timeline</b>, at once: a flash of black between two clips, a sliver of a clip a few frames long, a cut that lands in the middle of a word (heard as a click), a caption too fast to read or one that says something else than is heard there (words cut out since the captions were made), text off the frame or, on a Shorts, Reels and TikTok export, under the platforms’ buttons, letters no font can draw, a graphic over your face, a caption drawn over a graphic, and a scene that shows text because its AI clip wasn’t made.
        </li>
        <li>
          <b>In the exported file</b>, in a minute or two: black or frozen picture and missing sound where the timeline shows a clip, clipping, and a mix far too quiet or loud. A fade to black, a freeze frame or a pause in the speech is meant, and isn’t listed; neither is a clip that is itself dark or still there.
        </li>
        <li>
          <b>At every cut in the speech</b>, it listens to the finished video and lists a word that sounds clipped, with its time. <b>Play</b> lets you hear it, and its fix gives the word a little more room. A word that runs straight into what you cut out has no room to give, so it is only listed. Where music covers the voice, or the project has changed since the export, it says how many cuts it couldn’t judge.
        </li>
      </ul>
      <p>“Worth a look” marks what code can’t be sure of. These checks are free: no AI is used.</p>
      <div className="eyebrow">The AI’s look</div>
      <p>
        On an exported video, <b>Have the AI look at the frames</b> sends one frame every two seconds, nine to a sheet, to your space’s AI, with what is said. It looks for what code can’t judge: text you can’t read over the picture, a word misspelt on screen, a picture that looks broken, a jarring jump in colour between clips. The button shows roughly what it costs on your AI before you press it (about 30 cents for a ten-minute video on Claude Opus 5.5), and it is counted on the Usage page. A misspelt word on one title or caption comes with its fix; the rest have Show me.
      </p>
      <div className="eyebrow">Fixing</div>
      <ol>
        <li>
          Press <b>Show me</b> (or the time) to see it in the editor; the check waits in the top bar under <b>Finish check</b>.
        </li>
        <li>
          Tick the fixes you want. <b>Before and after</b> shows a still of the change. Each fix is an ordinary edit at its second: the gap closed, the cut moved to the pause, the caption kept up longer, the title moved inside.
        </li>
        <li>
          <b>Fix the ticked ones</b> makes them all at once; one Undo takes them all off. A fault in the file is usually fixed by exporting again: <b>Export again</b> makes the same export (with the loudness set, when that was ticked) and checks it when it’s done.
        </li>
      </ol>
    </div>
  )
}

/** How to use the media library: the music (LeftPanel's MusicLibrary) and the clips (ClipLibrary); server services/media-library.ts. */
function MediaLibraryHelp({ onOpenMusic, onOpenClips }: { onOpenMusic: () => void; onOpenClips: () => void }) {
  // the panels' buttons are icons, so the steps show the same icons (named for screen readers)
  const icon = { size: 11, role: 'img', className: 'ed-help-ic' } as const
  const animations = CLIP_LIBRARY.filter((c) => c.kind === 'animation').length
  const motion = CLIP_LIBRARY.length - animations
  return (
    <div className="ed-help">
      <p>
        Music and clips you can use in any video, free: {MUSIC_LIBRARY.length} instrumental songs in different genres (made with Google’s Lyria), {animations} animations drawn by AI and {motion} full-motion AI video clips.
      </p>
      <div className="eyebrow">Music</div>
      <ol>
        <li>
          Open the <b>Audio</b> tab on the left. The songs are under <b>Music library</b>, each with its genre, mood and length.
        </li>
        <li>
          Press <Play {...icon} aria-label="Listen" fill="currentColor" /> to hear a song, and press it again to stop. Starting another song stops the one playing.
        </li>
        <li>
          Press <Plus {...icon} aria-label="Add" /> to put the song on the timeline at the playhead. It is cut to end where your video ends, with a fade out, and listed under <b>In this project</b>; adding it again uses the same file.
        </li>
        <li>On the timeline it is an ordinary audio clip: move it, trim it, and set its volume and fades in Properties.</li>
        <li>
          To change the music a video already has, press <Replace {...icon} aria-label="Use as this video’s music" /> on a song instead: it takes the place of the video’s music, cut to where that music plays and quieter under a narrator. The version before is kept in Versions.
        </li>
      </ol>
      <div className="eyebrow">Clips</div>
      <ol>
        <li>
          Open the <b>Media</b> tab on the left and choose <b>Clip library</b>, then <b>Animations</b> or <b>Full motion</b>.
        </li>
        <li>
          Hold the pointer over a clip for a glance, or press <Play {...icon} aria-label="Watch" fill="currentColor" /> on it to watch it with sound, then add it from there.
        </li>
        <li>
          Press <Plus {...icon} aria-label="Add" /> on a clip to put it on the timeline at the playhead. It joins this project’s media like any clip you upload: trim it, speed it up or slow it down, and put titles or a voiceover over it.
        </li>
      </ol>
      <div className="eyebrow">Make it your own</div>
      <ul>
        <li>
          Press <Wand2 {...icon} aria-label="Make it your own" /> on a song or a clip.
        </li>
        <li>
          <b>In your brand</b> (clips): the clip goes on with your title, a line of narrative text and your logo stamped in the corner, in your brand kit’s fonts and colours. Free, and each piece can be changed or removed on the timeline.
        </li>
        <li>
          <b>For your topic</b>: say what your video is about, and the animation is drawn again about it, the clip filmed again for it, or the song written again in the same genre to suit it. This uses your space’s own AI keys, and says what it costs before it starts.
        </li>
        <li>What it makes goes into this project’s media and onto the timeline at the playhead.</li>
      </ul>
      <div className="eyebrow">In videos Producer makes</div>
      <ul>
        <li>
          <b>Music</b>: a new brief starts with the library song that suits its tone. Pick another song from the library under <b>Music</b> in the brief and press <b>Listen</b> to hear it first. The song is cut to your video’s length, fades out at the end and gets quieter while the narrator speaks. Music composed for your video’s scenes is still there in the same list.
        </li>
        <li>
          <b>Clips</b>: when <b>Library clip</b> is ticked under the visuals, Producer shows a library clip in a scene where one shows what that scene says. In the script you can choose another clip for a scene, or another kind of visual.
        </li>
        <li>
          <b>Your brand</b>: the brief’s <b>Your logo</b> option stamps your brand kit’s logo (or its name, until you add a logo) in the bottom-right corner, and a kit’s logo also goes on the title and closing cards. When you export, <b>Brand the cover</b> starts ticked, with the video’s title.
        </li>
      </ul>
      <div className="eyebrow">Good to know</div>
      <ul>
        <li>An item shows up once it has been made. While the library is still being made, some may be missing for a little while.</li>
        <li>The animations have no sound. Each full-motion clip plays a stretch of a song from the music library; Watch says which.</li>
        <li>Your own sounds in the Audio tab can be heard before you add them too.</li>
      </ul>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        <button type="button" className="btn sm" onClick={onOpenMusic}>
          <AudioLines size={13} /> Open the music library
        </button>
        <button type="button" className="btn sm" onClick={onOpenClips}>
          <Clapperboard size={13} /> Open the clip library
        </button>
      </div>
    </div>
  )
}
