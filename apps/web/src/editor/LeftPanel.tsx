// Left icon rail + collapsible asset panel.
import type { Asset, AssetRecord, AudioItem, FootageMoment } from '@producer/core'
import { useVoices } from '../shell/components/VoiceCard'
import { TellUs } from '../shell/problem/ReportProblem'
import { JOB_LABELS } from '../shell/util'
import { CLIP_LIBRARY, DRAWING_STYLES, MUSIC_LIBRARY, TEXT_TEMPLATES, VOICES, addAsset, addItem, createAudioItem, createShapeItem, isPathShape, itemEnd, libraryItem, momentClock, shapePath, usedAssetIds, type LibraryClip, type LibraryEntry, type LibraryTrack, type ShapeItem } from '@producer/core'
import clsx from 'clsx'
import {
  AlertTriangle,
  ArrowLeftRight,
  AudioLines,
  Bot,
  ChevronsLeft,
  CircleHelp,
  Clapperboard,
  FileText,
  Loader2,
  MessageSquare,
  Mic,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Subtitles,
  SwatchBook,
  Trash2,
  Type,
  Upload,
  Wand2,
  Replace,
  Search,
  X,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { FootageList, FOOTAGE_MIN, useFootageSearch } from '../footage/FootageFind'
import { api, waitForJob } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import * as A from './actions'
import { Empty, Menu, MenuItem, Slider } from './controls'
import { endDrag, filmstripUrl, startDrag, thumbUrl, assetUrl } from './media'
import { AssistantPanel } from './panels/AssistantPanel'
import { BrandPanel } from './panels/BrandPanel'
import { CaptionsPanel } from './panels/CaptionsPanel'
import { EffectsPanel, FiltersPanel, TransitionsPanel } from './panels/FxPanels'
import { TranscriptPanel } from './panels/TranscriptPanel'
import { type LeftTab, useEditor } from './store'
import { ViewOnly } from './viewer'
import { CommentsPanel } from './collab/CommentsPanel'
import { shortDuration } from './timelineMath'
import { libraryAssets, removeAsset, retryAsset, takeOutOfProject, trashUnused, upsertRecord, uploadFiles, useLibrary } from './uploads'
import { tipProps } from '../lib/tooltip'
import { useSystem } from '../shell/system'
import { type CustomizableItem, LibraryCustomize, fitSongToVideo } from './LibraryCustomize'
import { flush, onProjectEvent } from './persistence'
import { ConfirmDialog } from '../shell/ui'
import { ClipPreview } from './ClipPreview'
import { LibraryGraphics } from './LibraryGraphics'

const TABS: Array<{ id: LeftTab; label: string; icon: React.ReactNode; desc: string }> = [
  { id: 'media', label: 'Media', icon: <Clapperboard size={18} />, desc: 'Your uploaded videos and images, a free clip library of animations and full-motion clips, and the graphics your space has put on before. Hover a clip to preview it; press + or drag it onto the timeline.' },
  { id: 'audio', label: 'Audio', icon: <AudioLines size={18} />, desc: 'Voiceovers generated from text, a free music library to listen to and add, and your audio uploads.' },
  { id: 'text', label: 'Text', icon: <Type size={18} />, desc: 'Headings, body text, styled titles and shapes.' },
  { id: 'captions', label: 'Captions', icon: <Subtitles size={18} />, desc: 'Auto captions from speech, manual captions, caption styles, SRT import and export.' },
  { id: 'transcript', label: 'Transcript', icon: <FileText size={18} />, desc: 'Edit by text: select words to cut them, remove pauses and filler words, search what was said.' },
  { id: 'effects', label: 'Effects', icon: <Sparkles size={18} />, desc: 'Looks and motion for the selected clip: blur, glow, camera shake, VHS and more.' },
  { id: 'transitions', label: 'Transitions', icon: <ArrowLeftRight size={18} />, desc: 'How one clip turns into the next: crossfade, push, wipe, zoom.' },
  { id: 'filters', label: 'Filters', icon: <Palette size={18} />, desc: 'Colour grades for the selected clip, with adjustable strength.' },
  { id: 'brand', label: 'Brand', icon: <SwatchBook size={18} />, desc: "Your workspace's brand colours and fonts, applied to text, shapes or the background." },
  { id: 'comments', label: 'Comments', icon: <MessageSquare size={18} />, desc: 'Review comments pinned to moments (and points on the frame), from your team and from share links. Reply, resolve and jump to each.' },
  { id: 'ai', label: 'AI', icon: <Bot size={18} />, desc: 'Ask the assistant to edit for you: trim, split, add text and captions, remove silences.' },
]

export function LeftRail() {
  const active = useEditor((s) => s.activeLeftTab)
  const collapsed = useEditor((s) => s.leftCollapsed)
  return (
    <nav className="ed-rail">
      {TABS.map((t) => (
        <button
          key={t.id}
          className={clsx(active === t.id && !collapsed && 'on', t.id === 'ai' && 'rail-ai')}
          onClick={() => useEditor.setState(active === t.id && !collapsed ? { leftCollapsed: true } : { activeLeftTab: t.id, leftCollapsed: false })}
          {...tipProps(t.label, t.desc, undefined, 'right')}
        >
          {t.icon}
          <span>{t.label}</span>
        </button>
      ))}
      <div className="spacer" />
      <button onClick={() => useEditor.setState({ shortcutsOpen: true })} {...tipProps('Help', 'How to do each job step by step, every shortcut in the editor, and how to use the media library.', '?', 'right')}>
        <CircleHelp size={18} />
        <span>Help</span>
      </button>
    </nav>
  )
}

export function AssetPanel() {
  const active = useEditor((s) => s.activeLeftTab)
  const collapsed = useEditor((s) => s.leftCollapsed)
  if (collapsed) return null
  const tab = TABS.find((t) => t.id === active)!
  return (
    <aside className="ed-assets">
      <header className="ed-panelhead">
        <h3>{tab.label === 'AI' ? 'AI assistant' : tab.label}</h3>
        <button className="ed-collapse" title="Collapse panel" onClick={() => useEditor.setState({ leftCollapsed: true })}>
          <ChevronsLeft size={14} />
        </button>
      </header>
      <div className={clsx('ed-panelbody', active === 'ai' && 'flush')}>
        <ViewOnly inline>
        {active === 'media' && <MediaPanel />}
        {active === 'audio' && <AudioPanel />}
        {active === 'text' && <TextPanel />}
        {active === 'captions' && <CaptionsPanel />}
        {active === 'transcript' && <TranscriptPanel />}
        {active === 'effects' && <EffectsPanel />}
        {active === 'transitions' && <TransitionsPanel />}
        {active === 'filters' && <FiltersPanel />}
        {active === 'brand' && <BrandPanel />}
        {active === 'ai' && <AssistantPanel />}
        </ViewOnly>
        {active === 'comments' && <CommentsPanel />}
      </div>
    </aside>
  )
}

// ---------- media ----------

function useLibraryList(kinds: Asset['kind'][]) {
  useEditor((s) => s.project.assets)
  useLibrary((s) => s.records)
  return libraryAssets(kinds)
}

function UploadBox({ accept, label }: { accept: string; label: string }) {
  const input = useRef<HTMLInputElement>(null)
  const uploads = useLibrary((s) => s.uploads)
  return (
    <>
      <button
        className="ed-upload"
        onClick={() => input.current?.click()}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault()
          e.stopPropagation()
          if (e.dataTransfer.files.length) void uploadFiles(e.dataTransfer.files)
        }}
      >
        <Upload size={18} />
        <div>
          <b>{label}</b>
          <small>or drop files anywhere in the editor</small>
        </div>
      </button>
      <input
        ref={input}
        type="file"
        multiple
        accept={accept}
        hidden
        onChange={(e) => {
          if (e.target.files?.length) void uploadFiles(e.target.files)
          e.target.value = ''
        }}
      />
      {uploads.length > 0 && (
        <div className="ed-uploads">
          {uploads.map((u) => (
            <div key={u.key} className={clsx('ed-uprow', u.status)}>
              <span className="nm">{u.name}</span>
              <span className="st">{u.status === 'uploading' ? `${Math.round(u.progress * 100)}%` : u.status === 'processing' ? 'Processing…' : u.status === 'error' ? 'Failed' : 'Ready'}</span>
              <div className="bar"><div style={{ width: `${(u.status === 'uploading' ? u.progress : 1) * 100}%` }} /></div>
            </div>
          ))}
        </div>
      )}
    </>
  )
}

function MediaPanel() {
  const list = useLibraryList(['video', 'image'])
  const loading = useLibrary((s) => s.loading)
  const [filter, setFilter] = useState<'all' | 'video' | 'image'>('all')
  // This project (tracker #17): what its timeline uses or used, and what was uploaded in it; Library: the whole space
  const projectId = useEditor((s) => s.projectId)
  const projectAssets = useEditor((s) => s.project.assets)
  const tracks = useEditor((s) => s.project.tracks)
  const records = useLibrary((s) => s.records)
  const mine = (id: string) => !!projectAssets[id] || records.find((r) => r.asset.id === id)?.projectId === projectId
  const ours = list.filter((x) => mine(x.asset.id))
  const [chosen, setChosen] = useState<'project' | 'library' | 'clips' | 'graphics' | null>(null)
  // the Help's "Open the clip library"
  const clipAsk = useEditor((s) => s.clipLibraryAsk)
  useEffect(() => {
    if (clipAsk) setChosen('clips')
  }, [clipAsk])
  const scope = chosen ?? (ours.length ? 'project' : 'library')
  const scoped = scope === 'project' ? ours : list
  const shown = scoped.filter((x) => filter === 'all' || x.asset.kind === filter)
  // not on the timeline (tracker #18): taken out of the project, or into the media trash
  const brand = useEditor((s) => s.project.brand)
  const used = usedAssetIds({ tracks, brand })
  // what the app made for itself is no clip left unused: the project's exports, and the pictures its AI clips are made from
  const kept = (id: string) => {
    const r = records.find((x) => x.asset.id === id)
    return !!r && (r.origin === 'render' || !!r.reference)
  }
  const unused = scope === 'project' ? ours.filter((x) => !used.has(x.asset.id) && !kept(x.asset.id)) : []
  const [tidy, setTidy] = useState(false)
  // a clip that failed can't be used: they go last, under the ones that can
  const ordered = [...shown.filter((x) => !isFailed(x.status)), ...shown.filter((x) => isFailed(x.status))]
  const failed = list.filter((x) => isFailed(x.status))
  const whyFailed = failed.map((f) => records.find((r) => r.asset.id === f.asset.id)?.error).find(Boolean)
  // step 17: find a shot by what it shows or what is said, and put it on from there
  const [q, setQ] = useState('')
  const demo = useEditor((s) => s.demo)
  const workspaceId = useEditor((s) => s.workspaceId)
  const footage = useFootageSearch(demo ? undefined : workspaceId, q)
  const [watching, setWatching] = useState<FootageMoment>()
  const finding = !demo && q.trim().length >= FOOTAGE_MIN
  const addMoment = (m: FootageMoment) => putMoment(m)
  return (
    <>
      <UploadBox accept="video/*,image/*,audio/*" label="Upload from this device" />
      {!demo && (
        <div className="ft-box">
          <Search size={14} className="look" aria-hidden />
          <input className="input" type="text" value={q} maxLength={200} onChange={(e) => setQ(e.target.value)} placeholder="Find a shot: “whiteboard”" aria-label="Find a shot in your footage" />
          {q && (
            <button type="button" className="btn ghost sm icon" onClick={() => setQ('')} aria-label="Clear the search">
              <X size={13} />
            </button>
          )}
        </div>
      )}
      {finding ? (
        <div style={{ marginTop: 14 }}>
          <FootageList r={footage} q={q} narrow names canListen onOpen={setWatching} onAdd={addMoment} />
        </div>
      ) : (
        <>
      <div className="ed-seg ed-media-scope" role="tablist" aria-label="Which media">
        {([['project', `This project${ours.length ? ` · ${ours.length}` : ''}`], ['library', `Library · ${list.length}`], ['clips', 'Clip library'], ['graphics', 'Graphics']] as const).map(([v, label]) => (
          <button key={v} role="tab" aria-selected={scope === v} className={clsx(scope === v && 'on')} onClick={() => setChosen(v)}>
            {label}
          </button>
        ))}
      </div>
      {scope === 'clips' ? (
        <ClipLibrary />
      ) : scope === 'graphics' ? (
        <LibraryGraphics />
      ) : (
        <>
      {unused.length > 0 && (
        <div className="ed-unusedbar" role="status">
          <span>{unused.length} {unused.length === 1 ? 'clip isn’t' : 'clips aren’t'} on the timeline</span>
          <button className="act" aria-haspopup="menu" aria-expanded={tidy} onClick={() => (setChosen(scope), setTidy((v) => !v))}>
            Remove…
          </button>
          <Menu open={tidy} onClose={() => setTidy(false)} className="ed-unusedpop" label="Remove unused clips">
            <MenuItem
              onClick={() => {
                setTidy(false)
                void takeOutOfProject(unused.map((x) => x.asset.id))
              }}
              label={`Take ${unused.length === 1 ? 'it' : 'them'} out of this project (the library keeps ${unused.length === 1 ? 'it' : 'them'})`}
            />
            <MenuItem
              onClick={() => {
                setTidy(false)
                if (window.confirm(`Move ${unused.length} clip${unused.length === 1 ? '' : 's'} to the media trash? Other projects that use ${unused.length === 1 ? 'it' : 'them'} keep playing ${unused.length === 1 ? 'it' : 'them'}, and the trash can put ${unused.length === 1 ? 'it' : 'them'} back.`))
                  void trashUnused(unused.map((x) => x.asset.id))
              }}
              danger
              label={`Move ${unused.length === 1 ? 'it' : 'them'} to the media trash`}
            />
          </Menu>
        </div>
      )}
      {failed.length > 0 && (
        <div className="ed-failedbar" role="status">
          <AlertTriangle size={14} />
          <span>{failed.length === 1 ? '1 clip failed' : `${failed.length} clips failed`}</span>
          {/* here rather than on the clip's card, which has no room for a third button */}
          <TellUs className="act" ask={{ job: { what: JOB_LABELS['asset.process'], error: whyFailed || 'Processing failed' } }} what={failed.length === 1 ? 'this clip' : 'these clips'} />
          {failed.length > 1 && (
            <button
              className="act"
              onClick={() => {
                if (window.confirm(`Remove ${failed.length} failed clips from your media library? They go to the media trash.`)) for (const f of failed) void removeAsset(f.asset.id)
              }}
            >
              <Trash2 size={12} /> Remove all
            </button>
          )}
        </div>
      )}
      <div className="ed-chiprow" style={{ margin: '12px 0 10px' }}>
        {(['all', 'video', 'image'] as const).map((f) => (
          <button key={f} className={clsx('chip', filter === f && 'active')} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'video' ? 'Videos' : 'Images'}
          </button>
        ))}
      </div>
      {loading && !list.length && (
        <div className="ed-grid2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: '16/10' }} />
          ))}
        </div>
      )}
      {!loading && !shown.length && (scope === 'project' && list.length ? (
        <Empty icon={<Clapperboard size={22} />} title="Nothing in this project yet">Upload from this device, or add clips you already have from the <button className="linklike" onClick={() => setChosen('library')}>Library</button>.</Empty>
      ) : (
        <Empty icon={<Clapperboard size={22} />} title="No media yet">Upload video or images to start editing.</Empty>
      ))}
      <div className="ed-grid2">
        {ordered.map(({ asset, status }) => (
          <AssetCard key={asset.id} asset={asset} ready={status === 'ready'} status={status} />
        ))}
      </div>
        </>
      )}
        </>
      )}
      {watching && (
        <ClipPreview
          title={watching.asset.asset.name}
          detail={watching.asset.asset.kind === 'image' ? undefined : `From ${momentClock(watching.at)}`}
          src={assetUrl(watching.asset.asset, watching.asset.asset.id, watching.asset.asset.kind === 'video' ? 'proxy' : 'media')}
          kind={watching.asset.asset.kind}
          startAt={watching.at}
          poster={thumbUrl(watching.asset.asset)}
          onAdd={() => addMoment(watching)}
          onClose={() => setWatching(undefined)}
        />
      )}
    </>
  )
}

/** The least of a clip put on for a moment: a glimpse is hard to take hold of on the timeline. */
const MOMENT_MIN = 3

/**
 * A found shot goes where the playhead is: on the main track when it is free there, else on a layer over it (the main
 * track would push it to the end). A shot picked for what it shows goes over somebody talking without its own sound.
 */
export function putMoment(m: FootageMoment): string | undefined {
  const { project, playhead } = useEditor.getState()
  const range = momentRange(m)
  const until = playhead + (range.duration ?? (m.asset.asset.kind === 'image' ? 4 : m.asset.asset.duration ?? 4))
  const over = m.asset.asset.kind !== 'audio' && !!project.tracks.find((t) => t.main)?.items.some((i) => i.start < until - 0.01 && i.start + i.duration > playhead + 0.01)
  const muted = over && m.why === 'seen' && m.asset.asset.kind === 'video'
  const id = A.addAssetAt(m.asset.asset, playhead, { ...range, overlay: over, muted })
  if (id && muted) toast('Added over your video, with its own sound off')
  return id
}

/** What of a clip is put on for a moment found in it: from there to where the shot (or the line) ends. */
export function momentRange(m: FootageMoment): { in?: number; duration?: number } {
  const length = m.asset.asset.duration
  if (m.asset.asset.kind === 'image' || m.why === 'named' || !length) return {}
  const at = Math.max(0, Math.min(m.at, length - Math.min(MOMENT_MIN, length)))
  return { in: at, duration: Math.round(Math.min(length - at, Math.max(MOMENT_MIN, m.end - at)) * 1000) / 1000 }
}

/** "1.2 GB": file sizes for the hover card. */
function fileSize(bytes?: number): string | undefined {
  if (!bytes) return undefined
  const u = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let v = bytes
  while (v >= 1024 && i < u.length - 1) {
    v /= 1024
    i++
  }
  return `${v >= 10 || i === 0 ? Math.round(v) : v.toFixed(1)} ${u[i]}`
}

const isFailed = (status: string) => status === 'error'

/** A failure's reason, short enough for a tile; the whole of it is in the hover card. A file that never arrived can't be retried. */
export function failedReason(error?: string | null): { short: string; canRetry: boolean } {
  const e = (error ?? '').trim()
  if (/^Upload failed|never reached storage|couldn't be found in storage/i.test(e)) return { short: 'The file never reached storage: upload it again', canRetry: false }
  if (!e) return { short: 'Processing failed', canRetry: true }
  const first = e.replace(/^Processing failed:\s*/i, '').split(/[.:]\s/)[0].replace(/\.$/, '')
  return { short: first.length > 70 ? `${first.slice(0, 68)}…` : first, canRetry: true }
}

/** What a clip's tile says about it. "uploading" with no upload running in this tab never finished. */
function clipState(status: string, progress?: { p: number; message: string }, localUpload?: { progress: number }) {
  if (status === 'ready') return { kind: 'ready' as const, label: '' }
  if (status === 'error') return { kind: 'failed' as const, label: 'Failed' }
  if (status === 'uploading') {
    return localUpload ? { kind: 'busy' as const, label: `Uploading ${Math.round(localUpload.progress * 100)}%` } : { kind: 'failed' as const, label: "Upload didn't finish" }
  }
  if (progress && progress.p > 0) return { kind: 'busy' as const, label: `${progress.message || 'Processing'} ${Math.round(progress.p * 100)}%` }
  return { kind: 'busy' as const, label: progress?.message || 'Processing' }
}

function AssetCard({ asset, ready, status }: { asset: Asset; ready: boolean; status: string }) {
  const [watching, setWatching] = useState(false)
  const [frac, setFrac] = useState<number | null>(null)
  const [hovering, setHovering] = useState(false)
  const [videoOk, setVideoOk] = useState(false)
  const videoRef = useRef<HTMLVideoElement>(null)
  const hoverTimer = useRef<number | undefined>(undefined)
  const inProject = useEditor((s) => !!s.project.assets[asset.id])
  const record = useLibrary((s) => s.records.find((r) => r.asset.id === asset.id))
  const progress = useLibrary((s) => s.progress[asset.id])
  const localUpload = useLibrary((s) => s.uploads.find((u) => u.status === 'uploading' && u.name === asset.name))
  const state = clipState(status, progress, status === 'uploading' ? localUpload : undefined)
  const failure = failedReason(record?.error)
  const strip = filmstripUrl(asset)
  const fs = asset.filmstrip
  // A video's thumbnail exists once the server says so (asset.thumbnail). Asking earlier got a 404, the image hid
  // itself, and the same URL never loaded again when processing finished: a black tile until the page reloaded.
  const th = asset.kind === 'video' && !asset.thumbnail && status !== 'ready' ? undefined : thumbUrl(asset)
  const [thumbFailed, setThumbFailed] = useState(false)
  useEffect(() => setThumbFailed(false), [th, asset.thumbnail, status])
  const idx = fs && frac !== null ? Math.min(fs.frames - 1, Math.floor(frac * fs.frames)) : 0
  // Hover preview: real frames from the edit proxy, following the pointer. The filmstrip shows until it loads.
  const canPreview = ready && asset.kind === 'video'
  const add = () => {
    if (!ready) return toast(state.kind === 'failed' ? 'This clip failed: retry it or remove it' : 'Still processing, try again in a moment')
    A.addAssetAt(asset, useEditor.getState().playhead)
  }
  useEffect(() => {
    const v = videoRef.current
    if (!v || !videoOk || frac === null || !asset.duration) return
    const t = Math.max(0, Math.min(asset.duration - 0.05, frac * asset.duration))
    if (Math.abs(v.currentTime - t) > 0.04) v.currentTime = t
  }, [frac, videoOk, asset.duration])
  useEffect(() => () => window.clearTimeout(hoverTimer.current), [])

  const facts = [
    asset.kind === 'video' && asset.duration !== undefined ? shortDuration(asset.duration) : asset.kind === 'image' ? 'Image' : undefined,
    asset.width && asset.height ? `${asset.width}×${asset.height}` : undefined,
    fileSize(asset.sizeBytes),
  ].filter(Boolean)
  const tipDesc = [
    facts.join(' · '),
    state.kind === 'failed'
      ? record?.error || (status === 'uploading' ? 'The upload stopped before the file reached storage. Remove this clip and upload the file again.' : 'Processing failed.')
      : state.kind === 'busy'
        ? `${state.label}. It can be used once it's ready.`
        : 'Hover to preview · press + or double-click to add at the playhead · or drag it onto the timeline.',
  ]
    .filter(Boolean)
    .join('\n')

  return (
    <div
      className={clsx('ed-asset', !ready && 'pending', state.kind === 'failed' && 'failed')}
      draggable={ready}
      onDragStart={(e) => startDrag(e, { kind: 'asset', asset })}
      onDragEnd={endDrag}
      onDoubleClick={add}
      {...tipProps(asset.name, tipDesc)}
    >
      <div
        className="thumb"
        onMouseEnter={() => {
          if (!canPreview) return
          hoverTimer.current = window.setTimeout(() => setHovering(true), 150)
        }}
        onMouseMove={(e) => {
          const r = e.currentTarget.getBoundingClientRect()
          setFrac(Math.max(0, Math.min(0.999, (e.clientX - r.left) / r.width)))
        }}
        onMouseLeave={() => {
          window.clearTimeout(hoverTimer.current)
          setFrac(null)
          setHovering(false)
          setVideoOk(false)
        }}
      >
        {strip && fs && frac !== null ? (
          <div className="sprite" style={{ backgroundImage: `url("${strip}")`, backgroundSize: `${fs.frames * 100}% 100%`, backgroundPosition: `${fs.frames > 1 ? (idx / (fs.frames - 1)) * 100 : 0}% 0` }} />
        ) : th ? (
          !thumbFailed ? (
            <img key={`${th}|${asset.thumbnail ?? ''}|${status}`} src={th} alt="" draggable={false} loading="lazy" onError={() => setThumbFailed(true)} />
          ) : (
            <div className="ph" />
          )
        ) : (
          <div className="ph" />
        )}
        {hovering && canPreview && (
          <video
            ref={videoRef}
            className={clsx('hoverprev', videoOk && 'on')}
            src={assetUrl(asset, asset.id, 'proxy')}
            muted
            playsInline
            preload="auto"
            onLoadedData={() => setVideoOk(true)}
            onError={() => setVideoOk(false)}
          />
        )}
        {frac !== null && (strip || videoOk) && <div className="scrub" style={{ left: `${frac * 100}%` }} />}
        {asset.kind === 'video' && asset.duration !== undefined && (
          <span className="dur">{frac !== null && videoOk ? shortDuration(frac * asset.duration) : shortDuration(asset.duration)}</span>
        )}
        {asset.kind === 'image' && <span className="dur">IMG</span>}
        {state.kind === 'busy' && (
          <span className="proc">
            <Loader2 size={14} className="spin" /> {state.label}
          </span>
        )}
        {state.kind === 'failed' && (
          <span className="proc failed">
            <span className="why">
              <AlertTriangle size={14} /> {state.label}
            </span>
            {status === 'error' && <span className="reason">{failure.short}</span>}
            <span className="acts">
              {status === 'error' && failure.canRetry && (
                <button
                  className="act"
                  onClick={(e) => {
                    e.stopPropagation()
                    void retryAsset(asset.id)
                  }}
                  {...tipProps('Retry', 'Process this clip again. Works when the file reached storage.')}
                >
                  <RotateCcw size={12} /> Retry
                </button>
              )}
              <button
                className="act"
                onClick={(e) => {
                  e.stopPropagation()
                  if (window.confirm(`Remove "${asset.name}" from your media library?`)) void removeAsset(asset.id)
                }}
                {...tipProps('Remove', 'Delete this clip from the media library. Upload the file again to replace it.')}
              >
                <Trash2 size={12} /> Remove
              </button>
            </span>
          </span>
        )}
        {inProject && <span className="used" {...tipProps('Used in this project')} />}
        {canPreview && (
          <button
            className="watch"
            onClick={(e) => {
              e.stopPropagation()
              setWatching(true)
            }}
            {...tipProps('Watch', 'Play this clip with sound before you use it.')}
            aria-label={`Watch ${asset.name}`}
          >
            <Play size={14} fill="currentColor" />
          </button>
        )}
        {ready && (
          <button
            className="add"
            onClick={(e) => {
              e.stopPropagation()
              add()
            }}
            {...tipProps('Add at playhead', 'Put this clip on the timeline where the playhead is.')}
          >
            <Plus size={14} />
          </button>
        )}
      </div>
      <div className="nm">{asset.name}</div>
      {watching && <ClipPreview title={asset.name} detail={asset.duration !== undefined ? shortDuration(asset.duration) : undefined} src={assetUrl(asset, asset.id, 'proxy')} poster={th} onAdd={add} onClose={() => setWatching(false)} />}
    </div>
  )
}

// ---------- text ----------

function TextPanel() {
  const cats = [...new Set(TEXT_TEMPLATES.map((t) => t.category))].filter((c) => c !== 'Basic')
  const addShape = (k: (typeof SHAPES)[number]) => {
    const s = useEditor.getState()
    const it = createShapeItem(s.playhead, { shape: k.shape, name: k.name, fill: k.fill, width: k.w, height: k.h, ...(k.shape === 'line' ? { stroke: undefined } : {}) })
    s.commit(addItem(s.project, it), 'Add shape', { selection: [it.id] })
  }
  return (
    <>
      <div className="ed-textadd">
        <button draggable onDragStart={(e) => startDrag(e, { kind: 'text', templateId: 'heading' })} onDragEnd={endDrag} onClick={() => A.addText('heading')}>
          <span style={{ fontSize: '1.25rem', fontWeight: 800 }}>Add heading</span>
        </button>
        <button draggable onDragStart={(e) => startDrag(e, { kind: 'text', templateId: 'body' })} onDragEnd={endDrag} onClick={() => A.addText('body')}>
          <span style={{ fontSize: '0.8125rem', fontWeight: 500 }}>Add body text</span>
        </button>
      </div>
      {cats.map((c) => (
        <div key={c} className="ed-group">
          <div className="eyebrow">{c}</div>
          <div className="ed-grid2">
            {TEXT_TEMPLATES.filter((t) => t.category === c).map((t) => (
              <button
                key={t.id}
                className="ed-tpl"
                draggable
                onDragStart={(e) => startDrag(e, { kind: 'text', templateId: t.id })}
                onDragEnd={endDrag}
                onClick={() => A.addText(t.id)}
                title={`${t.name} — click to add, or drag to the timeline`}
              >
                <span
                  className="sample"
                  style={{
                    fontFamily: `'${t.style.fontFamily ?? 'Inter'}', Inter, sans-serif`,
                    fontWeight: t.style.fontWeight ?? 700,
                    fontStyle: t.style.italic ? 'italic' : undefined,
                    fontSize: Math.max(11, Math.min(26, (t.style.fontSize ?? 72) * 0.15)),
                    letterSpacing: (t.style.letterSpacing ?? 0) * 0.15,
                    color: t.style.color ?? '#fff',
                    WebkitTextStroke: t.style.stroke ? `${Math.max(0.6, t.style.stroke.width * 0.15)}px ${t.style.stroke.color}` : undefined,
                    paintOrder: 'stroke fill',
                    background: t.style.background?.color,
                    padding: t.style.background ? '3px 7px' : undefined,
                    borderRadius: t.style.background ? Math.min(6, t.style.background.radius * 0.4) : undefined,
                    textShadow: t.style.glow ? `0 0 8px ${t.style.glow.color}, 0 0 16px ${t.style.glow.color}` : undefined,
                  }}
                >
                  {t.text}
                </span>
                <small>{t.name}</small>
              </button>
            ))}
          </div>
        </div>
      ))}
      <div className="ed-group">
        <div className="eyebrow">Shapes</div>
        <div className="ed-grid2">
          {SHAPES.map((k) => (
            <button key={k.shape} className="ed-tpl" onClick={() => addShape(k)}>
              <ShapeIcon shape={k.shape} colour={k.fill} />
              <small>{k.name}</small>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}

// ---------- audio ----------

let previewEl: HTMLAudioElement | null = null

function AudioPanel() {
  const list = useLibraryList(['audio'])
  const project = useEditor((s) => s.project)
  const [playing, setPlaying] = useState<string | null>(null)
  // a sound still on its way (a library track the server is composing for the first time takes a while)
  const [waiting, setWaiting] = useState<string | null>(null)
  useEffect(() => () => previewEl?.pause(), [])
  const toggle = (key: string, url: string) => {
    if (playing === key) {
      previewEl?.pause()
      setPlaying(null)
      setWaiting(null)
      return
    }
    previewEl?.pause()
    const el = new Audio(url)
    previewEl = el
    el.volume = 0.7
    el.onended = () => previewEl === el && setPlaying(null)
    el.onwaiting = () => previewEl === el && setWaiting(key)
    el.onplaying = () => previewEl === el && setWaiting(null)
    setWaiting(key)
    void el.play().catch((err: unknown) => {
      if (previewEl !== el) return
      setPlaying(null)
      setWaiting(null)
      // a pause before it started is no failure
      if (!(err instanceof DOMException && err.name === 'AbortError')) toast('This sound can’t be played here. Try again in a moment.')
    })
    setPlaying(key)
  }
  const inProject = list.filter((x) => project.assets[x.asset.id])
  const others = list.filter((x) => !project.assets[x.asset.id])
  const row = ({ asset, status }: { asset: Asset; status: string }) => (
    <div
      key={asset.id}
      className="ed-audiorow"
      draggable={status === 'ready'}
      onDragStart={(e) => startDrag(e, { kind: 'asset', asset })}
      onDragEnd={endDrag}
    >
      <button className="pl" onClick={() => toggle(asset.id, assetUrl(asset, asset.id, 'media'))} aria-label={`${playing === asset.id ? 'Stop' : 'Listen to'} ${asset.name}`} title="Listen">
        {waiting === asset.id ? <Loader2 size={13} className="spin" /> : playing === asset.id ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
      </button>
      <div className="meta">
        <div className="nm">{asset.name}</div>
        <div className="sub">{asset.duration ? shortDuration(asset.duration) : '—'}{status !== 'ready' ? ` · ${status}` : ''}</div>
      </div>
      <button className="add" title="Add at playhead" disabled={status !== 'ready'} onClick={() => A.addAssetAt(asset, useEditor.getState().playhead)}>
        <Plus size={14} />
      </button>
    </div>
  )
  return (
    <>
      <VoiceoverBox />
      <div className="ed-group">
        <div className="eyebrow">In this project</div>
        {inProject.length ? inProject.map(row) : <p className="ed-note">No audio in this project yet.</p>}
      </div>
      <MusicLibrary playing={playing} waiting={waiting} toggle={toggle} />
      <div className="ed-group">
        <div className="eyebrow">Uploads</div>
        <UploadBox accept="audio/*" label="Upload audio" />
        <div style={{ height: 8 }} />
        {others.map(row)}
      </div>
    </>
  )
}

/**
 * The music library (19 Nov 2026; AI songs since 21 Nov): MUSIC_LIBRARY's tracks that have been made (an operator has
 * them made with Google's Lyria; server services/media-library.ts), free to use in any video. Listen first; + puts the
 * track at the playhead (the first time in a space, as a new clip in its media).
 */
function MusicLibrary({ playing, waiting, toggle }: { playing: string | null; waiting: string | null; toggle: (key: string, url: string) => void }) {
  const demo = useEditor((s) => s.demo)
  // the library is made on the cloud server: the desktop app's own server has none
  const desktop = useSystem((s) => s.info?.mode === 'desktop')
  // the demo has no server to ask: it shows what the library holds
  const [tracks, setTracks] = useState<Array<LibraryEntry<LibraryTrack>> | null>(() => (demo ? MUSIC_LIBRARY.map((t) => ({ ...t, ready: true })) : null))
  const [adding, setAdding] = useState<string | null>(null)
  useEffect(() => {
    if (demo) return
    let live = true
    api
      .musicLibrary()
      .then((t) => live && setTracks(t))
      .catch(() => live && setTracks([]))
    return () => {
      live = false
    }
  }, [demo])
  const add = async (t: LibraryTrack) => {
    if (A.demoBlocked('the music library')) return
    const s = useEditor.getState()
    if (!s.workspaceId) return
    setAdding(t.id)
    try {
      const rec = await api.addLibraryMusic(t.id, { workspaceId: s.workspaceId, projectId: s.projectId || undefined })
      upsertRecord(rec)
      fitSongToVideo(A.addAssetAt(rec.asset, useEditor.getState().playhead))
      toast(`Added “${t.title}” at the playhead`)
    } catch (e) {
      toastError(e)
    } finally {
      setAdding(null)
    }
  }
  const ready = (tracks ?? []).filter((t) => t.ready)
  const [custom, setCustom] = useState<CustomizableItem | null>(null)
  // a song as the video's music (24 Nov 2026, after the owner asked twice for a video's music to be changed): the server
  // fits it where the music plays, keeps the version before, and the editor takes the new version in
  const [swapTo, setSwapTo] = useState<LibraryTrack | null>(null)
  const [using, setUsing] = useState(false)
  const projectId = useEditor((s) => s.projectId)
  const applySong = async (t: LibraryTrack) => {
    const s = useEditor.getState()
    if (!s.projectId) return
    setUsing(true)
    try {
      await flush()
      const job = await api.setVideoMusic(t.id, { projectId: s.projectId })
      const done = job.status === 'done' ? job : await waitForJob<{ version: number }>(job.id)
      if (done.status !== 'done') throw new Error(done.error || 'The music couldn’t be changed')
      await onProjectEvent({ id: s.projectId, version: done.result?.version ?? useEditor.getState().version + 1 })
      toast(`The music is now “${t.title}”. The version before is in Versions.`)
      setSwapTo(null)
    } catch (e) {
      toastError(e, 'Couldn’t change the music')
    } finally {
      setUsing(false)
    }
  }
  return (
    <div className="ed-group" role="group" aria-label="Music library">
      <div className="eyebrow">Music library{tracks ? ` · ${ready.length}` : ''}</div>
      {!tracks ? (
        <p className="ed-note">
          <Loader2 size={12} className="spin" /> Loading the library…
        </p>
      ) : !ready.length ? (
        <p className="ed-note">{desktop ? 'The music library comes from producerstudio.app: link this computer to your account (Settings → This computer) and its songs appear here.' : 'The library’s music is being made. Each track appears here when it is ready.'}</p>
      ) : (
        <p className="ed-note">Free to use in any video. Listen first; + adds the song at the playhead, cut to end with your video; the swap button makes it this video’s music in place of the music it has; the wand remakes it for your topic.</p>
      )}
      {ready.map((t) => {
        const key = `library:${t.id}`
        return (
          <div key={t.id} className="ed-audiorow">
            <button className="pl" onClick={() => (A.demoBlocked('the music library') ? undefined : toggle(key, api.musicPreviewUrl(t.id)))} aria-label={`${playing === key ? 'Stop' : 'Listen to'} ${t.title}`} title="Listen">
              {waiting === key ? <Loader2 size={13} className="spin" /> : playing === key ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
            </button>
            <div className="meta">
              <div className="nm">{t.title}</div>
              <div className="sub">
                {t.genre} · {t.mood}
                {t.seconds ? ` · ${shortDuration(t.seconds)}` : ''}
              </div>
            </div>
            {!desktop && (
              <button className="add ghost" aria-label={`Make ${t.title} your own`} title="Make it your own" onClick={() => setCustom({ kind: 'music', ...t })}>
                <Wand2 size={13} />
              </button>
            )}
            {!demo && projectId && (
              <button className="add ghost" aria-label={`Use ${t.title} as this video’s music`} title="Use as this video’s music" onClick={() => setSwapTo(t)}>
                <Replace size={13} />
              </button>
            )}
            <button className="add" aria-label={`Add ${t.title} at the playhead`} title="Add at playhead" disabled={adding === t.id} onClick={() => void add(t)}>
              {adding === t.id ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
            </button>
          </div>
        )
      })}
      {custom && <LibraryCustomize item={custom} onClose={() => setCustom(null)} />}
      {swapTo && (
        <ConfirmDialog
          title={`Use “${swapTo.title}” as this video’s music?`}
          body="It takes the place of the music the video has now, on its Music track and anywhere else, cut to where that music plays (the whole video when it has none), and quieter while a narrator speaks. The version before is kept in Versions, to go back to."
          confirmLabel="Use this song"
          danger={false}
          busy={using}
          onConfirm={() => void applySong(swapTo)}
          onClose={() => !using && setSwapTo(null)}
        />
      )}
    </div>
  )
}

/**
 * The clip library (21 Nov 2026): CLIP_LIBRARY's animations (drawn by AI) and full-motion clips (AI video) that have
 * been made, free to use in any video. A clip plays on hover; + puts it at the playhead (the first time in a space, as
 * a new clip in its media).
 */
export function ClipLibrary() {
  const demo = useEditor((s) => s.demo)
  const desktop = useSystem((s) => s.info?.mode === 'desktop')
  const [clips, setClips] = useState<Array<LibraryEntry<LibraryClip>> | null>(() => (demo ? CLIP_LIBRARY.map((c) => ({ ...c, ready: true })) : null))
  const [kind, setKind] = useState<LibraryClip['kind']>('animation')
  const [adding, setAdding] = useState<string | null>(null)
  useEffect(() => {
    if (demo) return
    let live = true
    api
      .clipLibrary()
      .then((c) => live && setClips(c))
      .catch(() => live && setClips([]))
    return () => {
      live = false
    }
  }, [demo])
  const add = async (c: LibraryClip) => {
    if (A.demoBlocked('the clip library')) return
    const s = useEditor.getState()
    if (!s.workspaceId) return
    setAdding(c.id)
    try {
      const rec = await api.addLibraryClip(c.id, { workspaceId: s.workspaceId, projectId: s.projectId || undefined })
      upsertRecord(rec)
      A.addAssetAt(rec.asset, useEditor.getState().playhead)
      toast(`Added “${c.title}” at the playhead`)
    } catch (e) {
      toastError(e)
    } finally {
      setAdding(null)
    }
  }
  const ready = (clips ?? []).filter((c) => c.ready)
  const count = (k: LibraryClip['kind']) => ready.filter((c) => c.kind === k).length
  const shown = ready.filter((c) => c.kind === kind)
  const style = (id?: string) => DRAWING_STYLES.find((d) => d.id === id)?.label
  const [custom, setCustom] = useState<CustomizableItem | null>(null)
  return (
    <div className="ed-group" role="group" aria-label="Clip library">
      <p className="ed-note">Free to use in any video: animations drawn by AI, and full-motion AI video. Hover for a glance, or press play to watch with sound; + adds the clip at the playhead; the wand makes it your own (your brand, your topic).</p>
      <div className="ed-chiprow" style={{ margin: '4px 0 10px' }}>
        {(['animation', 'motion'] as const).map((k) => (
          <button key={k} className={clsx('chip', kind === k && 'active')} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === 'animation' ? 'Animations' : 'Full motion'}
            {clips ? ` · ${count(k)}` : ''}
          </button>
        ))}
      </div>
      {!clips ? (
        <div className="ed-grid2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="skeleton" style={{ aspectRatio: '16/10' }} />
          ))}
        </div>
      ) : !shown.length ? (
        <p className="ed-note">{ready.length ? 'None of these are ready yet.' : desktop ? 'The clip library comes from producerstudio.app: link this computer to your account (Settings → This computer) and its clips appear here.' : 'The clips are being made. Each one appears here when it is ready.'}</p>
      ) : (
        <div className="ed-grid2">
          {shown.map((c) => (
            <LibraryClipCard key={c.id} clip={c} detail={c.kind === 'animation' ? (style(c.style) ?? 'Animation') : 'Full motion'} adding={adding === c.id} onAdd={() => void add(c)} onCustomize={() => setCustom(c)} demo={demo} />
          ))}
        </div>
      )}
      {custom && <LibraryCustomize item={custom} onClose={() => setCustom(null)} />}
    </div>
  )
}

/** One clip of the clip library: its poster frame, the clip itself on hover, and + to add it. */
function LibraryClipCard({ clip, detail, adding, onAdd, onCustomize, demo }: { clip: LibraryEntry<LibraryClip>; detail: string; adding: boolean; onAdd: () => void; onCustomize: () => void; demo: boolean }) {
  const [watching, setWatching] = useState(false)
  const [hovering, setHovering] = useState(false)
  const [videoOk, setVideoOk] = useState(false)
  const [posterFailed, setPosterFailed] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  return (
    <div className="ed-asset ed-libclip" {...tipProps(clip.title, `${detail}. ${clip.prompt}`)}>
      <div
        className="thumb"
        onMouseEnter={() => {
          if (demo) return
          timer.current = window.setTimeout(() => setHovering(true), 150)
        }}
        onMouseLeave={() => {
          window.clearTimeout(timer.current)
          setHovering(false)
          setVideoOk(false)
        }}
      >
        {!demo && !posterFailed ? <img src={api.clipPosterUrl(clip.id)} alt="" draggable={false} loading="lazy" onError={() => setPosterFailed(true)} /> : <div className="ph" />}
        {hovering && <video className={clsx('hoverprev', videoOk && 'on')} src={api.clipPreviewUrl(clip.id)} muted loop autoPlay playsInline preload="auto" onLoadedData={() => setVideoOk(true)} onError={() => setVideoOk(false)} />}
        <span className="dur">{shortDuration(clip.seconds)}</span>
        <button className="add" aria-label={`Add ${clip.title} at the playhead`} disabled={adding} onClick={onAdd} title="Add at playhead">
          {adding ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
        </button>
        <button className="add mine" aria-label={`Make ${clip.title} your own`} onClick={onCustomize} title="Make it your own">
          <Wand2 size={13} />
        </button>
        {!demo && (
          <button className="watch" aria-label={`Watch ${clip.title}`} title="Watch it, with sound" onClick={() => setWatching(true)}>
            <Play size={14} fill="currentColor" />
          </button>
        )}
      </div>
      <div className="nm">{clip.title}</div>
      <div className="sub">{detail}</div>
      {watching && <ClipPreview title={clip.title} detail={`${detail} · ${shortDuration(clip.seconds)}${clip.song ? ` · Music: ${libraryItem(clip.song)?.title ?? clip.song}, from the music library` : ''}`} src={api.clipPreviewUrl(clip.id)} poster={api.clipPosterUrl(clip.id)} onAdd={onAdd} onCustomize={onCustomize} onClose={() => setWatching(false)} />}
    </div>
  )
}

export function VoiceoverBox() {
  const voices = useVoices()
  const [text, setText] = useState('')
  const [voice, setVoice] = useState<string>('af_heart')
  const [speed, setSpeed] = useState(1)
  const [busy, setBusy] = useState<number | null>(null)
  const sample = useRef<HTMLAudioElement | null>(null)
  const generate = async () => {
    if (A.demoBlocked('AI voiceover')) return
    const s = useEditor.getState()
    if (!text.trim()) return toast('Write the voiceover script first')
    if (!s.workspaceId) return toast('No workspace')
    setBusy(0)
    // it lands where the playhead was when it was asked for, in the project it was asked for
    const at = s.playhead
    const session = s.session
    try {
      const job = await api.tts({ workspaceId: s.workspaceId, projectId: s.projectId, text, voice, speed, name: `Voiceover · ${text.slice(0, 24)}` })
      const done = await waitForJob<{ asset: AssetRecord; duration: number }>(job.id, (j) => setBusy(j.progress < 0 ? 0 : j.progress))
      const res = done.result!
      const st = useEditor.getState()
      if (st.session !== session) {
        toast('Your voiceover is ready in the project you made it for, under Uploads in its Audio panel.')
        return
      }
      let p = addAsset(st.project, res.asset.asset)
      const item = createAudioItem(res.asset.asset, at, { duration: res.duration || res.asset.asset.duration || 3, name: 'Voiceover', tts: { text, voice, speed } })
      const free = p.tracks.find((t) => t.kind === 'audio' && !t.locked && !t.items.some((i) => i.start < at + item.duration && itemEnd(i) > at))
      p = addItem(p, item as AudioItem, free?.id)
      st.commit(p, 'Add voiceover', { selection: [item.id] })
      toast(`Voiceover added at ${shortDuration(at)}`)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }
  const playSample = () => {
    if (A.demoBlocked('voice samples')) return
    sample.current?.pause()
    sample.current = new Audio(api.voiceSampleUrl(voice))
    void sample.current.play().catch(() => toast('Sample unavailable'))
  }
  const v = voices.find((x) => x.id === voice) ?? VOICES.find((x) => x.id === voice)
  const custom = voices.filter((x) => x.source === 'clone' || x.source === 'design')
  return (
    <div className="ed-vo">
      <div className="row" style={{ marginBottom: 8 }}>
        <Mic size={14} color="var(--accent)" />
        <b style={{ fontSize: '0.8125rem' }}>Voiceover</b>
        <span className="muted" style={{ fontSize: '0.6875rem' }}>text to speech</span>
      </div>
      <textarea className="ed-textarea" rows={4} aria-label="Narration" placeholder="Type what the narrator should say…" value={text} onChange={(e) => setText(e.target.value)} />
      <div className="row" style={{ gap: 6, marginTop: 8 }}>
        <select className="ed-select" aria-label="Voice" value={voice} onChange={(e) => setVoice(e.target.value)} style={{ flex: 1 }}>
          {custom.length > 0 && (
            <optgroup label="My voices">
              {custom.map((x) => (
                <option key={x.id} value={x.id} disabled={x.available === false}>{x.name} — {x.available === false ? (x.detail ?? 'unavailable') : x.style}</option>
              ))}
            </optgroup>
          )}
          {['American English', 'British English'].map((lang) => (
            <optgroup key={lang} label={lang}>
              {VOICES.filter((x) => x.lang === lang).map((x) => (
                <option key={x.id} value={x.id}>{x.name} — {x.style}</option>
              ))}
            </optgroup>
          ))}
        </select>
        <button className="btn sm icon" title={`Play ${v?.name} sample`} onClick={playSample}>
          <Play size={13} />
        </button>
      </div>
      <Slider label="Speed" value={speed} min={0.5} max={2} step={0.05} suffix="×" onChange={setSpeed} />
      <button className="btn primary sm" style={{ width: '100%', marginTop: 6 }} onClick={generate} disabled={busy !== null}>
        {busy !== null ? <Loader2 size={14} className="spin" /> : <Wand2 size={14} />}
        {busy !== null ? `Generating… ${Math.round(busy * 100)}%` : 'Generate and add at playhead'}
      </button>
    </div>
  )
}

/** The shapes the Text panel adds (tracker #8), at a size that reads on a 1080p canvas. */
const SHAPES: Array<{ shape: ShapeItem['shape']; name: string; fill: string; w: number; h: number }> = [
  { shape: 'rect', name: 'Rectangle', fill: '#ff5a5f', w: 480, h: 270 },
  { shape: 'ellipse', name: 'Circle', fill: '#22c3e6', w: 320, h: 320 },
  { shape: 'triangle', name: 'Triangle', fill: '#ffb020', w: 320, h: 280 },
  { shape: 'polygon', name: 'Hexagon', fill: '#7c5cff', w: 320, h: 320 },
  { shape: 'star', name: 'Star', fill: '#ffd23f', w: 320, h: 320 },
  { shape: 'arrow', name: 'Arrow', fill: '#ff5a5f', w: 420, h: 180 },
  { shape: 'bubble', name: 'Speech bubble', fill: '#ffffff', w: 480, h: 300 },
  { shape: 'line', name: 'Line', fill: '#ffffff', w: 480, h: 8 },
]

/** A shape drawn the way the canvas draws it, small. */
function ShapeIcon({ shape, colour }: { shape: ShapeItem['shape']; colour: string }) {
  if (isPathShape(shape)) return <svg width={30} height={26} viewBox="0 0 30 26" aria-hidden="true"><path d={shapePath(shape, 30, 26)} fill={colour} /></svg>
  if (shape === 'line') return <svg width={30} height={26} viewBox="0 0 30 26" aria-hidden="true"><rect x={0} y={11.5} width={30} height={3} rx={1.5} fill={colour} /></svg>
  return <svg width={30} height={26} viewBox="0 0 30 26" aria-hidden="true">{shape === 'ellipse' ? <circle cx={15} cy={13} r={12} fill={colour} /> : <rect x={0} y={4} width={30} height={18} rx={3} fill={colour} />}</svg>
}
