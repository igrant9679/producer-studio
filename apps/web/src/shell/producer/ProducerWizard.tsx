import { AI_LOOKS, CAPTION_PLACES, CAPTION_PRESETS, CAPTION_SIZES, DRAWING_STYLES, FONTS, MUSIC_STYLES, PRODUCE_LIMITS, SFX_PREVIEW_ROLES, aiLookOf, captionStyleFromPreset, sfxKitFor, drawingStyleOf, is3dDrawingStyle, isBlenderStyle, shotFor, shotLabel, shotsFor, SHOTS, FINISHES, finishFor, finishLabel, finishOf, hasFinish, styleFinish, isLibraryMusic, libraryClipAbout, libraryKitFor, librarySongFor, musicChoice, musicStyleFor, roughChanges, roughChangesLine, roughIsCurrent, videoParts, type LibraryClip, type LibraryEntry, type AnimationStyle, type AssetRecord, type DiagramType, type ProduceCapabilities, type RuleSuggestion, type SceneVisual, type ScriptScene, type SystemInfo, type TemplateSummary, type VisualKind, type Voice, websiteAddress } from '@producer/core'
import clsx from 'clsx'
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Check,
  CheckCircle2,
  Circle,
  Clapperboard,
  Copy,
  FileVideo,
  FolderOpen,
  GripVertical,
  Library,
  Lightbulb,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Scissors,
  Smartphone,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
  X,
  ListChecks,
} from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { api, mediaUrl } from '../../lib/api'
import { useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { filterVoices, useVoices, VoiceCard, VOICE_FILTERS, type VoiceFilter } from '../components/VoiceCard'
import { sysFetch, systemApi, useIsDesktop, useSystem } from '../system'
import { Modal, Popover, Progress, RadioCards, Spinner, Thumb, useAsync, useFilePicker, usePageTitle } from '../ui'
import { formatBytes, formatDuration, formatTime, ssGet } from '../util'
import { ANIMATION_INFO, DIAGRAM_INFO, VISUAL_KIND_INFO, defaultVisual, diagramFromText, diagramToText, objectsFromText, objectsToText, withFinish, withPrompt, withShot } from './sceneVisuals'
import RoughStep from './RoughStep'
import { TellUs } from '../problem/ReportProblem'
import { problemOfRun } from '../problem/problemStore'
import { useRough } from './roughStore'
import { useLibraryClips, useLibrarySongs } from './useLibrary'
import { handoffSource, takeProducerHandoff } from './handoff'
import {
  briefTitleFromPrompt,
  canAdvance,
  canShowStep,
  draftKey,
  IDEA_LENGTHS,
  initialState,
  insertScene,
  isIdea,
  moveScene,
  narrationSeconds,
  newScene,
  readyAssetIds,
  removeScene,
  sanitizeForResume,
  sceneWords,
  staleBriefFields,
  stateFromProject,
  stepFromSearch,
  stepsFor,
  assembledOnce,
  storageKey,
  type WizardAsset,
  DEFAULT_TONE,
  TONES,
  toneForIdea,
  unsavedDraft,
  updateScene,
  validateBrief,
  wizardWorkspace,
  workspaceMismatch,
  type Brief,
  type StepId,
  type WizardState,
  animationOnly,
  assembleLine,
  everything,
} from './wizardLogic'
import {
  addLibraryAssets,
  cancelRun,
  followActiveJob,
  markDraftSaved,
  removeWizardAsset,
  resumeDraft,
  resumeProcessingAssets,
  resumeRun,
  runAssemble,
  runGenerate, runRough,
  saveDraft,
  uploadToWizard,
  useWizard,
} from './wizardStore'
import { assembleRemaining, estimateAssemble, estimateDrawnCost, estimateWrite, formatEstimate, formatRange, remainingSeconds, type TimeRange } from './estimates'
import { loadTranscriptionInfo, useTranscribeLanguage } from '../../editor/panels/TranscribeLanguage'
import { FootagePicker } from './FootagePicker'
import { NarratorControl, ScriptVersionsButton } from './sceneTools'
import { brandApi } from '../../lib/brandApi'
import { toast } from '../../lib/toast'
import { loadSaved, useTtsDraft } from '../voicestudio/ttsDraft'
import { EditRecordingModal } from '../EditRecording'
import { MakeShortsModal } from '../MakeShorts'
import { RulesFollowed, SaveRuleButton } from '../rules/SaveRule'
import { noteCorrection, RuleSuggestionCard } from '../rules/SuggestRule'
import './producer.css'

function Stepper({ s, onJump }: { s: WizardState; onJump: (id: StepId) => void }) {
  const steps = stepsFor(s)
  const cur = steps.findIndex((x) => x.id === s.step)
  return (
    <ol className={clsx('ps-stepper', steps.length > 5 && 'six')} aria-label="Steps">
      {steps.map((st, i) => {
        const done = i < cur || (st.id === 'assemble' && s.run.status === 'done' && s.run.phase === 'assemble')
        const reachable = canShowStep(s, st.id)
        return (
          <li key={st.id} className={clsx(i === cur && 'on', done && 'done')}>
            <button disabled={!reachable || i === cur} onClick={() => onJump(st.id)} aria-current={i === cur ? 'step' : undefined}>
              <span className="ps-step-n">{done ? <Check size={13} strokeWidth={3} /> : i + 1}</span>
              <span className="ps-step-text">
                <strong>{st.label}</strong>
                <span>{st.hint}</span>
              </span>
            </button>
          </li>
        )
      })}
    </ol>
  )
}

// ---------------- ① upload ----------------
function LibraryPicker({ workspaceId, media, onClose, onPick }: { workspaceId: string; media?: boolean; onClose: () => void; onPick: (recs: AssetRecord[]) => void }) {
  // recordings are videos; a video made from an idea can also use images
  const { data, loading, error, reload } = useAsync(() => api.assets(workspaceId, media ? undefined : 'video'), [workspaceId, media])
  const [sel, setSel] = useState<Set<string>>(new Set())
  const list = (data ?? []).filter((a) => (a.asset.kind === 'video' || (media && a.asset.kind === 'image')) && a.status !== 'error')
  const noun = media ? `clip${sel.size === 1 ? '' : 's'} and image${sel.size === 1 ? '' : 's'}` : `recording${sel.size === 1 ? '' : 's'}`
  return (
    <Modal
      title="Choose from your library"
      subtitle={media ? 'Pick clips and images you’ve already uploaded to this space.' : "Pick recordings you've already uploaded to this space."}
      onClose={onClose}
      width={760}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!sel.size} onClick={() => onPick(list.filter((a) => sel.has(a.asset.id)))}>Add {sel.size || ''} {media && sel.size === 1 ? (list.find((a) => sel.has(a.asset.id))?.asset.kind === 'image' ? 'image' : 'clip') : noun}</button>
        </>
      }
    >
      {error ? (
        <div className="ps-alert" role="alert">Couldn’t load this space’s {media ? 'media' : 'videos'}. <button className="btn sm" onClick={reload}>Retry</button></div>
      ) : loading ? (
        <div className="ps-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '16/9' }} />)}
        </div>
      ) : !list.length ? (
        <div className="muted" style={{ padding: 30, textAlign: 'center' }}>{media ? 'No clips or images in this space yet — upload some instead.' : 'No videos in this space yet — upload one instead.'}</div>
      ) : (
        <div className="ps-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>
          {list.map((a) => {
            const on = sel.has(a.asset.id)
            return (
              <button
                key={a.asset.id}
                className={clsx('ps-pick', on && 'on')}
                onClick={() =>
                  setSel((cur) => {
                    const n = new Set(cur)
                    if (n.has(a.asset.id)) n.delete(a.asset.id)
                    else n.add(a.asset.id)
                    return n
                  })
                }
              >
                <Thumb src={mediaUrl(a.asset.id, 'thumb')} seed={a.asset.id}>
                  {a.asset.duration ? <span className="ps-thumb-badge">{formatDuration(a.asset.duration)}</span> : null}
                  {on && <span className="ps-pick-check"><Check size={14} strokeWidth={3} /></span>}
                </Thumb>
                <span className="ps-pick-name">{a.asset.name}</span>
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}

/** The files added to this video: progress while they upload and process, then ready (or why not). */
function WizardFiles({ s, locked }: { s: WizardState; locked: boolean }) {
  if (!s.assets.length) return null
  return (
    <div className="ps-files">
      {s.assets.map((a) => (
        <div key={a.localId} className={clsx('ps-file', a.status)}>
          <div className="ps-file-thumb">
            {a.assetId && a.status === 'ready' ? <Thumb src={mediaUrl(a.assetId, 'thumb')} seed={a.assetId} /> : <FileVideo size={20} />}
          </div>
          <div className="ps-file-meta">
            <strong title={a.name}>{a.name}</strong>
            <span>
              {a.status === 'uploading' && `Uploading · ${Math.round(a.progress * 100)}%`}
              {a.status === 'processing' && 'Processing — building preview & audio'}
              {a.status === 'ready' && [a.duration ? formatDuration(a.duration) : null, a.size ? formatBytes(a.size) : null, s.transcribed.includes(a.assetId ?? '') ? 'Transcribed' : 'Ready'].filter(Boolean).join(' · ')}
              {a.status === 'error' && <span style={{ color: 'var(--danger)' }}>{a.error ?? 'Failed'}</span>}
            </span>
            {(a.status === 'uploading' || a.status === 'processing') && <Progress value={a.status === 'processing' ? -1 : a.progress} />}
          </div>
          {a.status === 'ready' ? <CheckCircle2 size={18} style={{ color: 'var(--green)' }} /> : a.status === 'error' ? <AlertTriangle size={18} style={{ color: 'var(--danger)' }} /> : <Spinner />}
          <button className="btn ghost sm icon" disabled={locked && a.status === 'ready'} title={locked ? 'Already used in the script' : 'Remove'} aria-label={`Remove ${a.name}`} onClick={() => removeWizardAsset(a.localId)}>
            <X size={14} />
          </button>
        </div>
      ))}
    </div>
  )
}

const isMediaFile = (f: File) => f.type.startsWith('video/') || f.type.startsWith('image/')

/** Your own clips and images for a video made from an idea: optional, and the writer builds scenes around them. */
function YourMedia({ s, workspaceId }: { s: WizardState; workspaceId: string }) {
  const [drag, setDrag] = useState(false)
  const [lib, setLib] = useState(false)
  const pick = useFilePicker('video/*,image/*', true, (files) => void uploadToWizard(workspaceId, files.filter(isMediaFile)))
  const maxUpload = useSystem((st) => st.info?.limits?.uploadBytes)
  return (
    <>
      <span className="label" style={{ marginTop: 18 }}>Your clips and images <span className="muted" style={{ fontWeight: 400 }}>· optional</span></span>
      <div
        className={clsx('ps-drop ps-drop-compact', drag && 'over')}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const files = Array.from(e.dataTransfer.files).filter(isMediaFile)
          if (files.length) void uploadToWizard(workspaceId, files)
        }}
      >
        <span>
          Photos, product shots, b-roll or short clips. Producer builds scenes around them and fills the rest with the visuals ticked below.
          {maxUpload ? ` Up to ${formatBytes(maxUpload).replace('.0 ', ' ')} each.` : ''}
        </span>
        <div className="row" style={{ marginTop: 8 }}>
          <button className="btn" onClick={pick}><Upload size={15} /> Add files</button>
          <button className="btn" onClick={() => setLib(true)}><Library size={15} /> From library</button>
        </div>
      </div>
      <WizardFiles s={s} locked={s.scenes.length > 0} />
      {lib && (
        <LibraryPicker
          media
          workspaceId={workspaceId}
          onClose={() => setLib(false)}
          onPick={(recs) => {
            addLibraryAssets(recs, workspaceId)
            setLib(false)
          }}
        />
      )}
    </>
  )
}

function UploadStep({ s, workspaceId }: { s: WizardState; workspaceId: string }) {
  const [drag, setDrag] = useState(false)
  const [lib, setLib] = useState(false)
  const pick = useFilePicker('video/*', true, (files) => void uploadToWizard(workspaceId, files))
  const locked = !!s.projectId && s.transcribed.length > 0
  // the server's own limit (MAX_UPLOAD_MB), not a guess
  const maxUpload = useSystem((st) => st.info?.limits?.uploadBytes)
  return (
    <>
      <div className="ps-wz-intro">
        <h2>Add your recordings</h2>
        <p>Screen captures, demos, talking heads — Producer transcribes every file and picks the strongest moments for the script. Add one or several.</p>
      </div>
      <div
        className={clsx('ps-drop', drag && 'over')}
        onDragOver={(e) => {
          e.preventDefault()
          setDrag(true)
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDrag(false)
          const files = Array.from(e.dataTransfer.files).filter((f) => f.type.startsWith('video/'))
          if (files.length) void uploadToWizard(workspaceId, files)
        }}
      >
        <div className="ps-drop-icon"><Upload size={26} /></div>
        <strong>Drop video files here</strong>
        <span className="muted">MP4, MOV or WebM{maxUpload ? ` · up to ${formatBytes(maxUpload).replace('.0 ', ' ')} each` : ''}</span>
        <div className="row" style={{ marginTop: 10 }}>
          <button className="btn primary" onClick={pick}><Upload size={15} /> Choose files</button>
          <button className="btn" onClick={() => setLib(true)}><Library size={15} /> From library</button>
        </div>
      </div>

      <WizardFiles s={s} locked={locked} />
      {lib && (
        <LibraryPicker
          workspaceId={workspaceId}
          onClose={() => setLib(false)}
          onPick={(recs) => {
            addLibraryAssets(recs, workspaceId)
            setLib(false)
          }}
        />
      )}
    </>
  )
}

function PartToggle({ label, hint, on, disabled, onChange }: { label: string; hint: string; on: boolean; disabled?: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={clsx('ps-part', on && 'on', disabled && 'off')}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <b>{label}</b>
        <small>{hint}</small>
      </span>
    </label>
  )
}

const ALL_KINDS: Array<Exclude<VisualKind, 'footage'>> = ['motion', 'diagram', 'animation', 'drawn', 'library', 'photo', 'stock', 'image', 'aiVideo']
const DEFAULT_KINDS: VisualKind[] = ['motion', 'diagram', 'animation', 'drawn', 'library', 'photo', 'stock', 'image']

/** "Pexels, Wikimedia Commons" → "from Pexels or Wikimedia Commons". */
const fromLibraries = (names: string[] | undefined) => (names?.length ? ` (free, from ${names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0]})` : '')

/** What this space can make, and why not when it can't. */
function kindStatus(k: Exclude<VisualKind, 'footage'>, caps: ProduceCapabilities | undefined): { available: boolean; note: string } {
  if (k === 'motion' || k === 'diagram') return { available: true, note: VISUAL_KIND_INFO[k].hint }
  if (k === 'animation') return caps?.kinds && !caps.kinds.includes('animation') ? { available: false, note: 'Illustrations are turned off on this server' } : { available: true, note: `${VISUAL_KIND_INFO.animation.hint} (free, open-source art)` }
  if (k === 'drawn') return caps?.kinds && !caps.kinds.includes('drawn') ? { available: false, note: 'Needs the export’s browser on this server' } : { available: true, note: `${VISUAL_KIND_INFO.drawn.hint}. Your AI writes each drawing, then checks its own frames: about 5 to 20 minutes a scene, and the most AI credit of any visual.` }
  if (k === 'library')
    return caps?.kinds && !caps.kinds.includes('library')
      ? { available: false, note: 'The media library hasn’t been made on this server yet' }
      : { available: true, note: `${VISUAL_KIND_INFO.library.hint}, where one shows what a scene says. Free and instant.` }
  if (k === 'photo') return caps?.stockSources?.photo.length ? { available: true, note: `${VISUAL_KIND_INFO.photo.hint}${fromLibraries(caps.stockSources.photo)}.` } : { available: false, note: 'Stock photos aren’t set up on this server yet' }
  const who = (p: 'openai' | 'gemini' | 'fal') => (p === 'openai' ? 'your OpenAI account' : p === 'fal' ? 'your fal.ai account (Wan)' : 'your Google account')
  if (k === 'image') return caps?.image ? { available: true, note: `${VISUAL_KIND_INFO.image.hint}. Billed to ${who(caps.image.provider)}.` } : { available: false, note: 'Needs an OpenAI or Gemini key in Settings → AI' }
  if (k === 'aiVideo')
    return caps?.video
      ? { available: true, note: `${VISUAL_KIND_INFO.aiVideo.hint}. Billed to ${who(caps.video.provider)}, at most ${caps.maxAiClips} clips per video.` }
      : { available: false, note: 'Needs a Gemini or fal.ai key in Settings → AI (OpenAI no longer offers video)' }
  return caps?.stockSources ? (caps.stockSources.video.length ? { available: true, note: `${VISUAL_KIND_INFO.stock.hint}${fromLibraries(caps.stockSources.video)}.` } : { available: false, note: 'Stock footage isn’t set up on this server yet' }) : caps?.stock ? { available: true, note: `${VISUAL_KIND_INFO.stock.hint}.` } : { available: false, note: 'Stock footage isn’t set up on this server yet' }
}

/**
 * The AI clips a script will make and roughly what they cost: clips not made yet (one made before for the same shot
 * is reused, free), each as long as its scene up to the model's longest clip (with long shots, up to the longest it
 * can be extended to, for a scene 2 s or more past one clip), at the key's price a second when its price list gave one.
 * The image painted first for each clip is billed to the image key and isn't counted.
 */
export function aiClipEstimate(scenes: ScriptScene[], caps: ProduceCapabilities | undefined, fullMotion = false, longShots = false): { clips: number; seconds: number; cost?: number } | undefined {
  if (!caps?.video) return undefined
  const max = fullMotion ? (caps.maxAiClipsFullMotion ?? caps.maxAiClips) : caps.maxAiClips
  const todo = scenes.filter((sc) => sc.visual?.kind === 'aiVideo' && !sc.visual.assetId).slice(0, max)
  if (!todo.length) return undefined
  const { maxSeconds, extendTo } = caps.video
  const shot = (want: number) => (longShots && extendTo && want - maxSeconds >= 2 ? Math.min(extendTo, want) : Math.min(maxSeconds, want))
  const seconds = todo.reduce((t, sc) => t + shot(Math.max(2, Math.round(narrationSeconds(sc.narration) + 1))), 0)
  return { clips: todo.length, seconds, ...(caps.video.pricePerSecond ? { cost: Math.round(seconds * caps.video.pricePerSecond * 100) / 100 } : {}) }
}

const money = (n: number) => `$${n < 10 ? n.toFixed(2) : Math.round(n)}`

function IdeaPanel({ s, workspaceId }: { s: WizardState; workspaceId: string }) {
  const patch = useWizard((st) => st.patch)
  const b = s.brief
  const set = (p: Partial<Brief>) => patch((st) => ({ brief: { ...st.brief, ...p } }))
  const caps = useAsync(() => api.produceCapabilities(workspaceId), [workspaceId])
  const kinds = b.visualKinds ?? DEFAULT_KINDS
  const len = b.lengthSec ?? 60
  return (
    <>
      <div className="ps-wz-intro">
        <h2>Describe your video</h2>
        <p>A topic, an outline or a finished script. Producer plans the scenes, writes the narration and animates it — with your own clips and images if you add some. No recording needed.</p>
      </div>
      <label className="label" htmlFor="ps-idea">The idea</label>
      <textarea
        id="ps-idea"
        className="input"
        rows={7}
        maxLength={PRODUCE_LIMITS.ideaChars}
        value={b.idea ?? ''}
        onChange={(e) => set({ idea: e.target.value })}
        placeholder="e.g. Show new customers how onboarding works in three steps, and why it saves them a week. Friendly, for small-business owners."
      />
      <div className="muted" style={{ fontSize: '0.7187rem', marginTop: 4, textAlign: 'right' }}>{(b.idea ?? '').length.toLocaleString()} / {PRODUCE_LIMITS.ideaChars.toLocaleString()} characters</div>
      <span className="label" style={{ marginTop: 10 }}>Length</span>
      <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} role="radiogroup" aria-label="Length">
        {IDEA_LENGTHS.map((sec) => (
          <button key={sec} role="radio" aria-checked={len === sec} className={clsx('chip', len === sec && 'active')} onClick={() => set({ lengthSec: sec })}>
            {sec < 60 ? `${sec} seconds` : sec === 60 ? '1 minute' : `${sec / 60} minutes`}
          </button>
        ))}
      </div>
      <YourMedia s={s} workspaceId={workspaceId} />
      <span className="label" style={{ marginTop: 18 }}>{readyAssetIds(s).length ? 'Visuals for the other scenes' : 'Visuals Producer may use'}</span>
      <div className="ps-kinds">
        {ALL_KINDS.map((k) => {
          const st = kindStatus(k, caps.data)
          const on = st.available && (k === 'motion' || kinds.includes(k))
          return (
            <label key={k} data-kind={k} className={clsx('ps-kind', !st.available && 'off', on && 'on')}>
              <input
                type="checkbox"
                checked={on}
                disabled={!st.available || k === 'motion' || caps.loading}
                onChange={() => set({ visualKinds: kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k] })}
              />
              <span>
                <strong>{VISUAL_KIND_INFO[k].label}</strong>
                <span>{caps.loading && k !== 'motion' && k !== 'diagram' ? 'Checking…' : st.note}</span>
              </span>
            </label>
          )
        })}
      </div>
      {kindStatus('drawn', caps.data).available && kinds.includes('drawn') && (
        <div className="ps-field" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="ps-draw-style">How AI-drawn scenes are drawn</label>
          <select id="ps-draw-style" className="input" value={drawingStyleOf(b.drawingStyle)} onChange={(e) => set({ drawingStyle: e.target.value })}>
            {DRAWING_STYLES.filter((d) => !isBlenderStyle(d.id) || caps.data?.blender || isBlenderStyle(b.drawingStyle)).map((d) => (
              <option key={d.id} value={d.id}>{d.label}</option>
            ))}
          </select>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {DRAWING_STYLES.find((d) => d.id === drawingStyleOf(b.drawingStyle))?.about}.{is3dDrawingStyle(b.drawingStyle) ? ' 3D scenes take a few minutes each to render.' : ''}
            {isBlenderStyle(b.drawingStyle)
              ? caps.data?.blender?.where === 'computer'
                ? ` Rendered by ${caps.data.blender.version || 'Blender'} on this computer: each scene takes several minutes, more without a good graphics card.`
                : caps.data?.blender?.where === 'runpod'
                  ? ' Rendered on a graphics card rented from RunPod for this video (about $0.70 an hour, billed to your RunPod account): starting it takes a few minutes, then each scene a few more.'
                  : ' Blender isn’t set up here (install it on this computer, or add a RunPod key in Settings → AI), so these scenes will be drawn in the 3D studio style.'
              : ''}{' '}
            Changing it redraws those scenes the next time the video is made.
          </div>
        </div>
      )}
      {caps.data?.video && (
        <label className={clsx('ps-kind', b.motion === 'full' && 'on')} style={{ marginTop: 12 }}>
          <input
            type="checkbox"
            checked={b.motion === 'full'}
            disabled={caps.loading}
            onChange={() => set(b.motion === 'full' ? { motion: undefined } : { motion: 'full', visualKinds: kinds.includes('aiVideo') ? kinds : [...kinds, 'aiVideo'] })}
          />
          <span>
            <strong>Full motion</strong>
            <span>
              Every scene becomes an AI video clip{caps.data.video.fromPicture ? ', each starting from a picture painted first' : ''}: a fully animated film. About {Math.max(3, Math.round(len / 8))} clips for this length
              {caps.data.video.pricePerSecond ? `, roughly ${money(len * caps.data.video.pricePerSecond)}` : ''}, billed to your {caps.data.video.provider === 'fal' ? 'fal.ai' : caps.data.video.provider === 'openai' ? 'OpenAI' : 'Google'} account
              {caps.data.video.fromPicture && caps.data.image ? ` (the pictures to your ${caps.data.image.provider === 'openai' ? 'OpenAI' : 'Google'} account)` : ''}. Takes a few minutes per clip.
            </span>
          </span>
        </label>
      )}
      {caps.data?.video && (b.motion === 'full' || kinds.includes('aiVideo')) && (
        <>
          <label className={clsx('ps-kind', b.flow && 'on')} style={{ marginTop: 8 }}>
            <input type="checkbox" checked={b.flow === true} disabled={caps.loading} onChange={() => set({ flow: b.flow ? undefined : true })} />
            <span>
              <strong>Flowing scenes</strong>
              <span>
                An AI clip that follows another starts on that clip’s last frame, so the film runs on from shot to shot instead of cutting
                {caps.data.video.references ? ' (it is sent that frame instead of the characters’ pictures; their looks are still described)' : ''}. Turning it on remakes the clips
                that follow another the next time the video is made.
              </span>
            </span>
          </label>
          {caps.data.video.extendTo && (
            <label className={clsx('ps-kind', b.longShots && 'on')} style={{ marginTop: 8 }}>
              <input type="checkbox" checked={b.longShots === true} disabled={caps.loading} onChange={() => set({ longShots: b.longShots ? undefined : true })} />
              <span>
                <strong>Long shots</strong>
                <span>
                  A scene longer than {caps.data.video.maxSeconds} s gets one shot extended to its length (up to {caps.data.video.extendTo} s), instead of its clip slowed down or held on
                  its last frame. The extra seconds are billed to your Google account.
                </span>
              </span>
            </label>
          )}
        </>
      )}
      {(caps.data?.image || caps.data?.video) && (kinds.includes('image') || kinds.includes('aiVideo') || b.motion === 'full') && (
        <div className="ps-field" style={{ marginTop: 12 }}>
          <label className="label" htmlFor="ps-ai-look">Look of AI pictures and clips</label>
          <select id="ps-ai-look" className="input" value={aiLookOf(b.aiLook)} onChange={(e) => set({ aiLook: e.target.value === 'auto' ? undefined : e.target.value })}>
            {AI_LOOKS.map((l) => (
              <option key={l.id} value={l.id}>{l.label}</option>
            ))}
          </select>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>{AI_LOOKS.find((l) => l.id === aiLookOf(b.aiLook))?.about}. The same look for every generated picture and clip, so they belong to one film.</div>
        </div>
      )}
    </>
  )
}

function StartStep({ s, workspaceId }: { s: WizardState; workspaceId: string }) {
  const patch = useWizard((st) => st.patch)
  const idea = isIdea(s)
  // once a script exists, its scenes belong to one source
  const locked = s.scenes.length > 0
  const choose = (source: 'recordings' | 'idea') => patch((st) => ({ brief: { ...st.brief, source } }))
  const [own, setOwn] = useState(false)
  const [shorts, setShorts] = useState(false)
  return (
    <div className="ps-wz-body">
      <div className="ps-source" role="radiogroup" aria-label="Make the video from">
        <button role="radio" aria-checked={!idea} className={clsx('ps-source-opt', !idea && 'on')} disabled={locked && idea} onClick={() => choose('recordings')}>
          <FileVideo size={22} />
          <strong>From recordings</strong>
          <span>Screen captures, demos or talking heads. Producer transcribes them and writes the script around your best moments.</span>
        </button>
        <button role="radio" aria-checked={idea} className={clsx('ps-source-opt', idea && 'on')} disabled={locked && !idea} onClick={() => choose('idea')}>
          <Lightbulb size={22} />
          <strong>From an idea, clips or images</strong>
          <span>Describe it or paste a script. Producer animates it with text, diagrams and moving illustrations, your own clips and photos, free stock footage and photos, and AI images.</span>
        </button>
        <button className="ps-source-opt" disabled={locked} onClick={() => setOwn(true)}>
          <Scissors size={22} />
          <strong>Edit my recording</strong>
          <span>Keep your own voice and face. Producer cuts the mistakes and pauses, polishes the voice, gives it a look and adds captions, with a yes from you at each step.</span>
        </button>
        <button className="ps-source-opt" disabled={locked} onClick={() => setShorts(true)}>
          <Smartphone size={22} />
          <strong>Shorts from a recording</strong>
          <span>A long talk, webinar or podcast. Your AI picks the moments that stand on their own, and each one you choose becomes a 9:16 short with captions.</span>
        </button>
      </div>
      {own && <EditRecordingModal onClose={() => setOwn(false)} />}
      {shorts && <MakeShortsModal onClose={() => setShorts(false)} />}
      {idea ? <IdeaPanel s={s} workspaceId={workspaceId} /> : <UploadStep s={s} workspaceId={workspaceId} />}
    </div>
  )
}

// ---------------- ② brief ----------------
// ---------- hearing the brief's sound before it is picked (19 Nov 2026) ----------

let briefSounds: HTMLAudioElement[] = []
let briefTimers: ReturnType<typeof setTimeout>[] = []
function stopBriefSound() {
  for (const a of briefSounds) a.pause()
  for (const t of briefTimers) clearTimeout(t)
  briefSounds = []
  briefTimers = []
}

/** One thing playing at a time: a music style's library track, or the sound effects one after another. */
function useBriefSound() {
  const [on, setOn] = useState<string | null>(null)
  useEffect(() => () => stopBriefSound(), [])
  const play = (key: string, urls: string[], gapMs = 0) => {
    const was = on
    stopBriefSound()
    if (was === key) return setOn(null)
    setOn(key)
    urls.forEach((url, i) => {
      const go = () => {
        const a = new Audio(url)
        a.volume = 0.8
        briefSounds.push(a)
        if (i === urls.length - 1) a.onended = () => setOn((k) => (k === key ? null : k))
        void a.play().catch((err: unknown) => {
          if (err instanceof DOMException && err.name === 'AbortError') return
          setOn((k) => (k === key ? null : k))
          toast('That sound can’t be played here. Try again in a moment.')
        })
      }
      if (i === 0) go()
      else briefTimers.push(setTimeout(go, i * gapMs))
    })
  }
  const stop = () => {
    stopBriefSound()
    setOn(null)
  }
  return { on, play, stop }
}

/** What the captions will look like: a frame of the video's shape with a line of them in the chosen look. */
function CaptionSample({ b, brandPreset, brandFont }: { b: Brief; brandPreset?: string; brandFont?: string }) {
  const [w, h] = b.aspect === '9:16' ? [1080, 1920] : b.aspect === '1:1' ? [1080, 1080] : [1920, 1080]
  const look = captionStyleFromPreset(b.captionPreset ?? brandPreset ?? 'clean', { width: w, height: h })
  const box = b.aspect === '9:16' ? 150 : b.aspect === '1:1' ? 220 : 320
  const k = box / w
  const st = look.style
  const size = Math.max(7, st.fontSize * (CAPTION_SIZES[b.captionSize ?? 'medium'] ?? 1) * k)
  const place = b.captionPosition ? CAPTION_PLACES[b.captionPosition] : undefined
  const top = Math.round((place ?? look.position) * 1000) / 10
  const bg = st.background
  return (
    <div className="ps-capsample" style={{ width: box, height: (box * h) / w }} aria-hidden>
      <span
        style={{
          top: `${top}%`,
          fontFamily: `'${b.captionFont ?? brandFont ?? st.fontFamily}', sans-serif`,
          fontSize: size,
          fontWeight: st.fontWeight,
          fontStyle: st.italic ? 'italic' : undefined,
          textTransform: st.uppercase ? 'uppercase' : undefined,
          color: st.color,
          WebkitTextStroke: st.stroke ? `${Math.max(0.5, st.stroke.width * k)}px ${st.stroke.color}` : undefined,
          textShadow: st.shadow ? `0 ${st.shadow.y * k}px ${st.shadow.blur * k}px ${st.shadow.color}` : undefined,
          background: bg ? `color-mix(in srgb, ${bg.color} ${Math.round((bg.opacity ?? 1) * 100)}%, transparent)` : undefined,
          padding: bg ? `${bg.padding * k}px ${bg.padding * k * 1.4}px` : undefined,
          borderRadius: bg ? bg.radius * k : undefined,
        }}
      >
        Your captions <em style={{ color: look.mode === 'line' ? undefined : look.highlightColor, fontStyle: 'inherit' }}>look</em> like this
      </span>
    </div>
  )
}

function BriefStep({ s, templates, tplLoading }: { s: WizardState; templates: TemplateSummary[]; tplLoading: boolean }) {
  const patch = useWizard((st) => st.patch)
  const b = s.brief
  const set = (p: Partial<Brief>) => patch((st) => ({ brief: { ...st.brief, ...p } }))
  const [touched, setTouched] = useState(false)
  const errs = touched ? validateBrief(b) : {}
  // the video's own space's voices (cloned voices belong to a space)
  const voices = useVoices(s.workspaceId)
  const [vf, setVf] = useState<VoiceFilter>('All')
  // the voices starred in Voice Studio for this space
  const favourites = useTtsDraft((st) => (s.workspaceId ? st.favourites[s.workspaceId] : undefined))
  useEffect(() => {
    if (s.workspaceId) void loadSaved(s.workspaceId)
  }, [s.workspaceId])
  const shown = filterVoices(voices, vf, '', favourites ?? [])
  // the space's brand kits: a video can use another than the default
  // (a new video has no space of its own until its project is made: it is made in the one open now)
  const sessionWs = useSession((st) => st.workspaceId)
  const kitWs = wizardWorkspace(s, sessionWs)
  const kits = useAsync(() => (kitWs ? brandApi.kits(kitWs).then((l) => l.items) : Promise.resolve([])), [kitWs])
  const builtIn = templates.filter((t) => t.builtIn)
  const custom = !TONES.includes(b.tone)
  const parts = videoParts(b)
  const idea = b.source === 'idea'
  const onlyAnimation = idea && !parts.narration && !parts.onScreenText && !parts.cards
  const sound = useBriefSound()
  // a library song (the one picked, or the tone's), else a composed style: what the server will play
  const songs = useLibrarySongs()
  const songIds = (songs ?? []).map((t) => t.id)
  const choice = musicChoice(b.music, b.tone, songIds)
  const song = choice && 'library' in choice ? songs?.find((t) => t.id === choice.library) : undefined
  const music = choice && 'style' in choice ? choice.style : undefined
  const toneSong = songs?.find((t) => t.id === librarySongFor(b.tone, songIds))
  // the list shows a library setting as its composed fallback where the library has no songs (a desktop)
  const musicValue = songs && !songs.length && isLibraryMusic(b.music) ? 'auto' : (b.music ?? 'off')
  // another style or song picked while one plays: that one stops, so the button offers the new one
  const listening = song ? `song:${song.id}` : music
  const heard = useRef(listening)
  useEffect(() => {
    if (heard.current !== listening && sound.on === 'music') sound.stop()
    heard.current = listening
  }, [listening, sound])
  const kit = kits.data?.find((k) => (b.brandKitId ? k.id === b.brandKitId : k.default))?.doc
  const brandPreset = kit?.captionPreset
  return (
    <div className="ps-wz-body">
      <div className="ps-wz-intro">
        <h2>Write the brief</h2>
        <p>Tell Producer who this is for and what it should achieve. The more specific, the sharper the script.</p>
      </div>
      <div className="ps-brief-grid">
        <div className="ps-field" style={{ gridColumn: '1 / -1' }}>
          <label className="label" htmlFor="b-title">Title</label>
          <input id="b-title" className="input ps-input-lg" value={b.title} onChange={(e) => set({ title: e.target.value })} onBlur={() => setTouched(true)} placeholder="e.g. Spring release — 90-second product tour" />
          {errs.title && <div className="ps-field-err">{errs.title}</div>}
        </div>
        <div className="ps-field">
          <label className="label" htmlFor="b-aud">Audience</label>
          <input id="b-aud" className="input" value={b.audience} onChange={(e) => set({ audience: e.target.value })} placeholder="Who is watching? e.g. Ops managers evaluating us" />
        </div>
        <div className="ps-field">
          <label className="label" htmlFor="b-goal">Goal</label>
          <input id="b-goal" className="input" value={b.goal} onChange={(e) => set({ goal: e.target.value })} placeholder="What should they do or understand afterwards?" />
        </div>
        <div className="ps-field" style={{ gridColumn: '1 / -1' }}>
          <span className="label">Tone</span>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            {TONES.map((t) => (
              <button key={t} className={clsx('chip', b.tone === t && 'active')} onClick={() => set({ tone: t })}>{t}</button>
            ))}
            <input className="input" style={{ width: 220, height: 28, borderRadius: 999 }} placeholder="Or describe it…" value={custom ? b.tone : ''} onChange={(e) => set({ tone: e.target.value || 'Confident' })} aria-label="Custom tone" />
          </div>
        </div>
        <div className="ps-field" style={{ gridColumn: '1 / -1' }}>
          <div className="row" style={{ marginBottom: 6, flexWrap: 'wrap' }}>
            <span className="label" style={{ margin: 0 }}>What’s in the video</span>
            <span className="spacer" />
            {idea && <button className={clsx('chip', onlyAnimation && 'active')} aria-pressed={onlyAnimation} onClick={() => patch((st) => ({ brief: onlyAnimation ? everything(st.brief) : animationOnly(st.brief) }))}>Just the animation</button>}
          </div>
          <div className="ps-parts">
            {idea && <PartToggle label="Narration" hint="A voice reads the script" on={parts.narration} onChange={(on) => set({ narration: on })} />}
            <PartToggle label="Captions" hint={parts.narration ? 'The narration’s words along the bottom' : 'Needs narration'} on={parts.captions} disabled={!parts.narration} onChange={(on) => set({ captions: on })} />
            <PartToggle label="Words on screen" hint="Headlines, labels and words in animations" on={parts.onScreenText} onChange={(on) => set({ onScreenText: on })} />
            <PartToggle label="Title and closing cards" hint="A card at the start and at the end" on={parts.cards} onChange={(on) => set({ cards: on })} />
          </div>
        </div>
        <div className="ps-field">
          <label className="label" htmlFor="b-music">Music</label>
          <select id="b-music" className="input" value={musicValue} onChange={(e) => set({ music: e.target.value })}>
            {songs === undefined && isLibraryMusic(b.music) && <option value={b.music}>From the media library…</option>}
            {!!songs?.length && (
              <optgroup label="Songs from the media library">
                <option value="library">Suits the tone ({toneSong?.title})</option>
                {songs.map((t) => <option key={t.id} value={`library:${t.id}`}>{t.title} · {t.genre}</option>)}
              </optgroup>
            )}
            <optgroup label="Composed for your video">
              <option value="auto">Suits the tone ({MUSIC_STYLES.find((m) => m.id === musicStyleFor('auto', b.tone))?.label})</option>
              {MUSIC_STYLES.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </optgroup>
            <option value="off">No music</option>
          </select>
          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
            {song
              ? `${song.genre}, ${song.mood.charAt(0).toLowerCase()}${song.mood.slice(1)}. A finished song from the media library, cut to your video’s length with a fade at the end${parts.narration ? ', and quieter while the narrator speaks' : ''}. Free.`
              : music
                ? `${MUSIC_STYLES.find((m) => m.id === music)?.about}. Composed for this video on its scene changes${parts.narration ? ', and quieter while the narrator speaks' : ''}. Free.`
                : parts.narration
                  ? 'The video has narration only.'
                  : 'The video has no sound but any effects you add.'}
          </div>
          {song && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} aria-pressed={sound.on === 'music'} onClick={() => sound.play('music', [api.musicPreviewUrl(song.id)])}>
              {sound.on === 'music' ? <Pause size={13} /> : <Play size={13} />} {sound.on === 'music' ? 'Stop' : `Listen to ${song.title}`}
            </button>
          )}
          {music && (
            <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} aria-pressed={sound.on === 'music'} onClick={() => sound.play('music', [api.styleSampleUrl(music)])}>
              {sound.on === 'music' ? <Pause size={13} /> : <Play size={13} />} {sound.on === 'music' ? 'Stop' : `Listen to ${MUSIC_STYLES.find((m) => m.id === music)?.label}`}
            </button>
          )}
          {music && <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>A sample of this style, made the way your video’s own music is (composed for its scenes); the first listen can take a little while.</div>}
          {(song || music) && (
            <label className="row" style={{ gap: 8, alignItems: 'flex-start', marginTop: 8 }}>
              <input type="checkbox" role="switch" aria-label="Time reveals to the music" checked={b.onBeat !== false} onChange={(e) => set({ onBeat: e.target.checked ? undefined : false })} />
              <span>Time reveals to the music: each part of a scene appears on the beat near the word that names it, at most 0.15 s away so the words still lead.</span>
            </label>
          )}
        </div>
        <div className="ps-field">
          <span className="label">Sound effects</span>
          <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
            <input type="checkbox" checked={b.soundEffects === true} onChange={(e) => set({ soundEffects: e.target.checked })} />
            <span>A whoosh on each scene change and a soft pop as graphics appear{parts.cards ? ', with a ding on the close card' : ''}. Free, and each one is a clip you can move or delete.</span>
          </label>
          <button type="button" className="btn btn-ghost btn-sm" style={{ marginTop: 6 }} aria-pressed={sound.on === 'sfx'} onClick={() => sound.play('sfx', SFX_PREVIEW_ROLES.map((r) => api.sfxPreviewUrl(song ? libraryKitFor(song) : sfxKitFor(music), r)), 900)}>
            {sound.on === 'sfx' ? <Pause size={13} /> : <Play size={13} />} {sound.on === 'sfx' ? 'Stop' : 'Listen to the effects'}
          </button>
        </div>
        {parts.captions && (
          <div className="ps-field" style={{ gridColumn: '1 / -1' }}>
            <span className="label">How the captions look</span>
            <div className="ps-capopts">
              <div className="ps-capctl">
                <div className="row" style={{ flexWrap: 'wrap', gap: 6 }} role="radiogroup" aria-label="Caption look">
                  {CAPTION_PRESETS.map((c) => {
                    const chosen = (b.captionPreset ?? brandPreset ?? 'clean') === c.id
                    return (
                      <button key={c.id} type="button" role="radio" aria-checked={chosen} className={clsx('chip', chosen && 'active')} onClick={() => set({ captionPreset: c.id })}>
                        {c.name}
                      </button>
                    )
                  })}
                </div>
                <div className="ps-capline">
                  <label className="label" htmlFor="b-capfont" style={{ margin: 0 }}>Font</label>
                  <select id="b-capfont" className="input" value={b.captionFont ?? ''} onChange={(e) => set({ captionFont: e.target.value || undefined })}>
                    <option value="">The brand’s font{kit?.fonts.body ? ` (${kit.fonts.body})` : ''}</option>
                    {FONTS.map((f) => <option key={f} value={f}>{f}</option>)}
                  </select>
                </div>
                <div className="ps-capline">
                  <span className="label" style={{ margin: 0 }}>Size</span>
                  <div className="ps-seg" role="radiogroup" aria-label="Caption size">
                    {(['small', 'medium', 'large'] as const).map((z) => (
                      <button key={z} type="button" role="radio" aria-checked={(b.captionSize ?? 'medium') === z} className={(b.captionSize ?? 'medium') === z ? 'on' : ''} onClick={() => set({ captionSize: z })}>
                        {z === 'small' ? 'Small' : z === 'medium' ? 'Medium' : 'Large'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ps-capline">
                  <span className="label" style={{ margin: 0 }}>Place</span>
                  <div className="ps-seg" role="radiogroup" aria-label="Caption place">
                    {(['top', 'middle', 'bottom'] as const).map((z) => (
                      <button key={z} type="button" role="radio" aria-checked={(b.captionPosition ?? 'bottom') === z} className={(b.captionPosition ?? 'bottom') === z ? 'on' : ''} onClick={() => set({ captionPosition: z })}>
                        {z === 'top' ? 'Top' : z === 'middle' ? 'Middle' : 'Bottom'}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>Every caption can still be restyled in the editor (Captions panel).</div>
              </div>
              <CaptionSample b={b} brandPreset={brandPreset} brandFont={kit?.fonts.body} />
            </div>
          </div>
        )}
        <div className="ps-field" style={{ gridColumn: '1 / -1' }}>
          <span className="label">Aspect ratio</span>
          <div className="ps-seg">
            {(['16:9', '9:16', '1:1'] as const).map((a) => (
              <button key={a} className={b.aspect === a ? 'on' : ''} onClick={() => set({ aspect: a })} disabled={!!s.projectId && s.scenes.length > 0 && b.aspect !== a} title={s.projectId && s.scenes.length ? 'Fixed once the project is created' : undefined}>
                <i className={`ps-ar ps-ar-${a.replace(':', '-')}`} /> {a} <span className="muted" style={{ fontWeight: 500 }}>{a === '16:9' ? 'Landscape' : a === '9:16' ? 'Vertical' : 'Square'}</span>
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="ps-field">
        <span className="label">Template look</span>
        <div className="ps-looks">
          {tplLoading && !builtIn.length
            ? Array.from({ length: 5 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '16/10' }} />)
            : builtIn.map((t) => (
                <button key={t.id} className={clsx('ps-look', b.template === t.id && 'on')} onClick={() => set({ template: t.id })} aria-pressed={b.template === t.id}>
                  <Thumb src={t.thumbnailUrl} seed={t.id} aspect={16 / 10} />
                  <span className="ps-look-name">{t.name}</span>
                  <span className="ps-look-cat">{t.category} · {t.aspect}</span>
                  {b.template === t.id && <span className="ps-pick-check"><Check size={13} strokeWidth={3} /></span>}
                </button>
              ))}
          {!tplLoading && !builtIn.length && <div className="muted">Template looks are unavailable right now — Producer will use its default look.</div>}
        </div>
      </div>

      {(kits.data?.length ?? 0) > 1 && (
        <div className="ps-field">
          <label className="label" htmlFor="b-kit">Brand kit</label>
          <select id="b-kit" className="input" style={{ maxWidth: 360 }} value={b.brandKitId ?? 'default'} onChange={(e) => set({ brandKitId: e.target.value === 'default' ? undefined : e.target.value })}>
            {kits.data!.map((k) => <option key={k.id} value={k.id}>{k.doc.name || 'Untitled kit'}{k.default ? ' (default)' : ''}</option>)}
          </select>
        </div>
      )}

      <div className="ps-field">
        <span className="label">Your logo</span>
        <label className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={b.logoStamp === true} onChange={(e) => set({ logoStamp: e.target.checked })} />
          <span>Stamp {kit?.logoAssetId ? 'your logo' : `“${kit?.name || 'your brand’s name'}”`} small in the bottom-right corner through the scenes.</span>
        </label>
        <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
          {kit?.logoAssetId
            ? `Your logo also opens and closes the video${parts.cards ? ', above the title and on the closing card' : ' when the title and closing cards are on'}.`
            : 'Your brand kit has no logo yet, so its name is stamped. Add a logo on the Brand kit page and it’s used instead, and on the title and closing cards too.'}
        </div>
      </div>

      {parts.narration && <div className="ps-field">
        <div className="row" style={{ marginBottom: 8 }}>
          <span className="label" style={{ margin: 0 }}>Narration voice</span>
          <span className="spacer" />
          <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
            {VOICE_FILTERS.slice(0, 6).map((f) => (
              <button key={f} className={clsx('chip', vf === f && 'active')} onClick={() => setVf(f)}>{f}</button>
            ))}
          </div>
        </div>
        <RadioCards className="ps-voice-grid" label="Narration voice">
          {shown.map((v) => (
            <VoiceCard key={v.id} v={v} compact selected={b.voice === v.id} onSelect={() => set({ voice: v.id })} />
          ))}
        </RadioCards>
        {errs.voice && <div className="ps-field-err">{errs.voice}</div>}
      </div>}

      <div className="ps-field">
        <div className="ps-label-row">
          <label className="label" htmlFor="b-notes">Notes for the writer (optional)</label>
          <SaveRuleButton text={b.notes ?? ''} where="writing" from={{ source: 'brief', projectName: b.title || undefined }} label="Save as a rule for every video" />
        </div>
        <textarea id="b-notes" className="input" rows={3} value={b.notes ?? ''} onChange={(e) => set({ notes: e.target.value })} placeholder="Must-mention features, words to avoid, call to action, target length…" />
      </div>
    </div>
  )
}

/** How long a step should take (an estimate), and while it runs about how long is left. */
function TimeEstimate({ total, running, progress, left: leftNow }: { total: number | TimeRange; running: boolean; progress?: number; /** What is left, when the caller knows better than total × what's undone. */ left?: number }) {
  const { from, to } = typeof total === 'number' ? { from: total, to: total } : total
  const left = leftNow !== undefined ? formatEstimate(leftNow) : formatRange({ from: remainingSeconds(from, progress), to: remainingSeconds(to, progress) })
  return (
    <p className="muted ps-estimate" style={{ fontSize: '0.8125rem', margin: '0 0 12px' }}>
      {running ? `Estimated time left: ${left}.` : `This usually takes ${formatRange({ from, to })}.`} You can leave this page: it keeps going.
    </p>
  )
}

/**
 * Before a video with AI-drawn scenes is assembled: what the drawings will roughly cost on the space's animation model.
 * A drawing is minutes of a strong model's work, so it is said before the button is pressed, not found on the bill.
 */
function DrawnCost({ scenes, drawingStyle, workspaceId, compact }: { scenes: ScriptScene[]; drawingStyle?: string; workspaceId?: string; /** One short line, for beside the Assemble button. */ compact?: boolean }) {
  const desktop = useIsDesktop()
  const [ai, setAi] = useState<{ provider: string; model?: string }>()
  const sessionWs = useSession((st) => st.workspaceId)
  const ws = workspaceId ?? sessionWs
  const has = scenes.some((sc) => sc.visual?.kind === 'drawn')
  useEffect(() => {
    if (!has || (!desktop && !ws)) return
    let alive = true
    systemApi
      .aiSettings(desktop ? undefined : ws)
      .then((x) => alive && setAi(x.effective.animation))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [has, desktop, ws])
  if (!ai?.model) return null
  const c = estimateDrawnCost(scenes, { drawingStyle, provider: ai.provider, model: ai.model })
  if (!c.scenes || c.total < 0.5) return null
  if (compact)
    return (
      <span className="muted" role="note" style={{ fontSize: '0.7812rem', maxWidth: 360, textAlign: 'right' }} title={`${c.scenes} AI-drawn scene${c.scenes === 1 ? '' : 's'} on ${ai.model}. A lighter model in Settings → AI → Animation model draws faster and for less.`}>
        {c.scenes} AI-drawn scene{c.scenes === 1 ? '' : 's'}: {formatEstimate(estimateAssemble(scenes, { drawingStyle }))} and roughly {money(c.total)} of AI credit
      </span>
    )
  return (
    <p className="muted ps-estimate" role="note" style={{ fontSize: '0.8125rem', margin: '0 0 12px' }}>
      {c.scenes} AI-drawn scene{c.scenes === 1 ? '' : 's'} on {ai.model}: roughly {money(c.total)} of your AI key’s credit{c.scenes > 1 ? ` (about ${money(c.each)} a scene)` : ''}. A lighter model in Settings → AI → Animation model draws faster and for less.
    </p>
  )
}

// ---------------- ③ generate ----------------
function PipelineRow({ label, state, detail }: { label: string; state: 'todo' | 'run' | 'done' | 'error'; detail?: string }) {
  return (
    <div className={clsx('ps-pipe-row', state)}>
      <span className="ps-pipe-dot">
        {state === 'done' ? <Check size={14} strokeWidth={3} /> : state === 'run' ? <Spinner size={14} /> : state === 'error' ? <X size={14} /> : <Circle size={10} />}
      </span>
      <div>
        <strong>{label}</strong>
        {detail && <span>{detail}</span>}
      </div>
    </div>
  )
}

function GenerateStep({ s, onRun }: { s: WizardState; onRun: () => void }) {
  const r = s.run
  const pace = useTranscribeLanguage((st) => st.info?.pace)
  useEffect(() => {
    void loadTranscriptionInfo()
  }, [])
  const ids = readyAssetIds(s)
  const phases = ['create', 'transcribe', 'script'] as const
  const pi = r.phase ? phases.indexOf(r.phase as (typeof phases)[number]) : -1
  const stateOf = (i: number): 'todo' | 'run' | 'done' | 'error' => {
    if (r.status === 'done' || s.scenes.length) return 'done'
    if (i < pi) return 'done'
    if (i === pi) return r.status === 'error' ? 'error' : r.status === 'running' ? 'run' : 'todo'
    if (i === 0 && s.projectId) return 'done'
    if (i === 1 && ids.length && ids.every((id) => s.transcribed.includes(id))) return 'done'
    return 'todo'
  }
  return (
    <div className="ps-wz-body ps-gen">
      <div className="ps-gen-orb" aria-hidden>
        <Sparkles size={34} />
      </div>
      <h2>{r.status === 'error' ? 'Something went wrong' : r.status === 'running' ? 'Producing your script' : r.interrupted ? 'Pick up where you left off' : 'Ready to write'}</h2>
      <p className="ps-gen-line" aria-live="polite">
        {r.status === 'error' ? r.error : r.message ?? (isIdea(s) ? `Producer will plan the scenes, choose their visuals and write a script for “${s.brief.title}”.` : `Producer will transcribe ${ids.length} recording${ids.length === 1 ? '' : 's'} and write a script for “${s.brief.title}”.`)}
      </p>
      {r.status === 'running' && (
        <div style={{ width: '100%', maxWidth: 440, margin: '4px auto 20px' }}>
          <Progress value={r.progress ?? -1} />
        </div>
      )}
      {r.status !== 'error' && !s.scenes.length && <TimeEstimate total={estimateWrite(s, pace)} running={r.status === 'running'} progress={r.phase === 'script' ? r.progress : undefined} />}
      <div className="ps-pipe">
        <PipelineRow label="Create project" state={stateOf(0)} detail={s.projectId ? 'Saved to your library' : undefined} />
        {!isIdea(s) && <PipelineRow label="Transcribe recordings" state={stateOf(1)} detail={`${s.transcribed.filter((id) => ids.includes(id)).length} of ${ids.length} done`} />}
        <PipelineRow label={isIdea(s) ? 'Plan scenes and write the script' : 'Write the script'} state={stateOf(2)} detail={isIdea(s) ? 'Scenes, visuals, headlines and narration from your idea' : 'Scenes, headlines and narration from your brief'} />
      </div>
      <div className="row" style={{ justifyContent: 'center', marginTop: 24 }}>
        {r.status === 'running' ? (
          <button className="btn" onClick={cancelRun}><Square size={13} /> Stop</button>
        ) : (
          <button className="btn primary" onClick={onRun}>
            {r.status === 'error' ? <><RotateCcw size={15} /> Try again</> : r.interrupted ? <><RefreshCw size={15} /> Resume</> : <><Sparkles size={15} /> Write the script</>}
          </button>
        )}
        {r.status === 'error' && (
          <TellUs className="btn" ask={problemOfRun(s, r.phase === 'transcribe' ? 'ai.transcribe' : 'ai.produce.script')} what="the script" />
        )}
      </div>
    </div>
  )
}

// ---------------- ④ review ----------------
/** Part 4c: the quick rewrites, and the rule each would be if the person keeps asking for it. */
const QUICK_REWRITES: Array<[label: string, rule: string]> = [
  ['Shorter', 'Keep the narration short.'],
  ['Punchier', 'Write punchy narration.'],
  ['Friendlier', 'Write the narration in a friendly voice.'],
  ['Simpler words', 'Use simple words in the narration.'],
  ['More detail', 'Give more detail in the narration.'],
]

function RewriteButton({ scene, brief, workspaceId, projectId, onText, onBusy, onSuggest }: { scene: ScriptScene; brief: Brief; workspaceId?: string; projectId?: string; onText: (t: string) => void; onBusy: (b: boolean) => void; onSuggest?: (s: RuleSuggestion | undefined) => void }) {
  const [instr, setInstr] = useState('')
  const [busy, setBusy] = useState(false)
  // what the person typed for the last rewrite (offered as a rule), and how many of the space's rules it followed
  const [asked, setAsked] = useState('')
  const [rules, setRules] = useState<number>()
  const ctrl = useRef<AbortController>()
  useEffect(() => () => ctrl.current?.abort(), [])
  /** `correction`: what the person asked for, kept in the space (part 4c) — a typed instruction, or a quick one's rule. */
  async function go(instruction: string, close: () => void, typed = false, correction?: string) {
    close()
    onSuggest?.(undefined)
    const original = scene.narration
    setBusy(true)
    onBusy(true)
    setAsked('')
    ctrl.current = new AbortController()
    let acc = ''
    try {
      const out = await api.write(
        {
          kind: 'rewrite',
          prompt: instruction || 'Rewrite this narration so it is clearer, tighter and more engaging. Keep the meaning and roughly the same length.',
          context: [`Video: ${brief.title}`, brief.audience && `Audience: ${brief.audience}`, brief.goal && `Goal: ${brief.goal}`, `Tone: ${brief.tone}`, `Scene: ${scene.title}`, scene.headline && `Headline: ${scene.headline}`, `Narration: ${original}`].filter(Boolean).join('\n'),
          maxWords: Math.max(20, Math.round(sceneWords(original) * 1.4)),
          workspaceId,
        },
        (d) => {
          acc += d
          onText(acc.trimStart())
        },
        ctrl.current.signal,
      )
      if (!acc.trim()) onText(original)
      else {
        setRules(out?.rules)
        if (typed && instruction) setAsked(instruction)
        const said = correction ?? (typed ? instruction : '')
        // the same correction on this scene again is trying again; on another scene or video, a habit
        if (said) void noteCorrection(workspaceId, { kind: 'note', text: said, where: 'writing', occasion: `${projectId ?? brief.title}|${scene.id}`, from: { source: 'rewrite', ...(projectId ? { projectId } : {}), ...(brief.title ? { projectName: brief.title } : {}) } }).then((sg) => sg && onSuggest?.(sg))
      }
    } catch (e) {
      onText(original)
      if (!(e instanceof DOMException && e.name === 'AbortError')) toastError(e)
    } finally {
      setBusy(false)
      onBusy(false)
    }
  }
  return (
    <>
    {!busy && <RulesFollowed n={rules} />}
    {!busy && asked && <SaveRuleButton text={asked} where="writing" from={{ source: 'rewrite', projectName: brief.title || undefined }} />}
    <Popover
      align="right"
      style={{ width: 320, padding: 12 }}
      trigger={({ toggle, open }) => (
        <button className="btn sm ps-ai-btn" onClick={toggle} aria-expanded={open} disabled={busy}>
          {busy ? <Spinner size={13} /> : <Wand2 size={13} />} {busy ? 'Rewriting…' : 'Rewrite with AI'}
        </button>
      )}
    >
      {(close) => (
        <div>
          <div className="eyebrow" style={{ marginBottom: 8 }}>Rewrite narration</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            {QUICK_REWRITES.map(([c, rule]) => (
              <button key={c} className="chip" onClick={() => go(`Rewrite this narration: ${c.toLowerCase()}.`, close, false, rule)}>{c}</button>
            ))}
          </div>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              void go(instr.trim(), close, true)
            }}
          >
            <input className="input" autoFocus placeholder="Or tell it what to change…" value={instr} onChange={(e) => setInstr(e.target.value)} />
            <button className="btn primary sm" style={{ marginTop: 8, width: '100%' }}><Sparkles size={13} /> Rewrite</button>
          </form>
        </div>
      )}
    </Popover>
    </>
  )
}

/** What fills the screen in a scene made from an idea: the kind, and what it shows (points, diagram, prompt, search). */
function VisualEditor({ scene, kinds, caps, media, drawingStyle, onChange }: { scene: ScriptScene; kinds: Array<Exclude<VisualKind, 'footage'>>; caps?: ProduceCapabilities; media: WizardAsset[]; drawingStyle?: string; onChange: (v: SceneVisual) => void }) {
  const v = scene.visual as Exclude<SceneVisual, { kind: 'footage' }>
  // raw text while typing (blank lines, half-written bars); the scene keeps what parses
  const [text, setText] = useState(() => (v.kind === 'motion' ? (v.points ?? []).join('\n') : v.kind === 'diagram' ? diagramToText(v.diagram) : v.kind === 'animation' ? objectsToText(v.objects) : ''))
  const [diagType, setDiagType] = useState<DiagramType>(v.kind === 'diagram' ? v.diagram.type : 'steps')
  const [err, setErr] = useState<string>()
  const options = kinds.includes(v.kind) ? kinds : [...kinds, v.kind]
  const clips = useLibraryClips()
  const setKind = (k: Exclude<VisualKind, 'footage'>) => {
    const nv = defaultVisual(k, scene, media.map((a) => a.assetId!), (clips ?? []).map((c) => c.id))
    setErr(undefined)
    if (nv.kind === 'diagram') {
      setDiagType(nv.diagram.type)
      setText(diagramToText(nv.diagram))
    } else if (nv.kind === 'animation') setText(objectsToText(nv.objects))
    else setText('')
    onChange(nv)
  }
  const parseDiagram = (type: DiagramType, t: string) => {
    const r = diagramFromText(type, t)
    setErr(r.error)
    if (r.diagram) onChange({ kind: 'diagram', diagram: r.diagram })
  }
  // something made at assembly (your own media and library clips aren't made, they're chosen)
  const made = v.kind !== 'media' && v.kind !== 'library' && 'assetId' in v && v.assetId
  const credit = (v.kind === 'stock' || v.kind === 'photo') && v.credit && /^https:\/\//.test(v.credit.url) ? v.credit : undefined
  // a drawn scene's named shot, where the video's drawing style can use it (else Producer chooses)
  const shot = v.kind === 'drawn' ? shotFor(v.shot, drawingStyle) : undefined
  // a 3D or Blender scene's finish: the person's, else the style's own (2D and motion graphics have none)
  const finishes = v.kind === 'drawn' && hasFinish(drawingStyle)
  const ownFinish = finishes ? styleFinish(drawingStyle) : undefined
  const finish = v.kind === 'drawn' ? finishFor(v.finish, drawingStyle) : undefined
  return (
    <div className="ps-visual">
      <div className="ps-visual-head">
        <label className="label" htmlFor={`vk-${scene.id}`}>On screen</label>
        <select id={`vk-${scene.id}`} className="input" value={v.kind} onChange={(e) => setKind(e.target.value as Exclude<VisualKind, 'footage'>)}>
          {options.map((k) => (
            <option key={k} value={k}>{VISUAL_KIND_INFO[k].label}</option>
          ))}
        </select>
        {v.kind === 'diagram' && (
          <select
            className="input"
            aria-label="Diagram type"
            value={diagType}
            onChange={(e) => {
              const t = e.target.value as DiagramType
              setDiagType(t)
              parseDiagram(t, text)
            }}
          >
            {(Object.keys(DIAGRAM_INFO) as DiagramType[]).map((t) => (
              <option key={t} value={t}>{DIAGRAM_INFO[t].label}</option>
            ))}
          </select>
        )}
        {v.kind === 'animation' && (
          <select className="input" aria-label="How they move" value={v.style} onChange={(e) => onChange({ ...v, style: e.target.value as AnimationStyle })}>
            {(Object.keys(ANIMATION_INFO) as AnimationStyle[]).map((t) => (
              <option key={t} value={t}>{ANIMATION_INFO[t].label}</option>
            ))}
          </select>
        )}
        {v.kind === 'drawn' && (
          <select className="input" aria-label="Shot" value={shot ?? ''} onChange={(e) => onChange(withShot(v, e.target.value))} title="How the camera tells this scene. Changing it draws the scene again at the next assembly.">
            <option value="">Let Producer choose</option>
            {shotsFor(drawingStyle).map((sh) => (
              <option key={sh.id} value={sh.id}>{sh.label}</option>
            ))}
          </select>
        )}
        {v.kind === 'drawn' && finishes && (
          <select
            className="input"
            aria-label="Finish"
            value={finishOf(v.finish) ?? ''}
            onChange={(e) => onChange(withFinish(v, e.target.value))}
            title={`How the 3D picture is finished: ${FINISHES.find((f) => f.id === finish)?.about.toLowerCase()}. Changing it renders the scene again from the same drawing, with no AI.`}
          >
            <option value="">{`The style’s own (${finishLabel(ownFinish)})`}</option>
            {FINISHES.map((f) => (
              <option key={f.id} value={f.id}>{f.label}</option>
            ))}
          </select>
        )}
        <span className="muted ps-visual-hint">{v.kind === 'animation' ? ANIMATION_INFO[v.style].hint : shot ? `${SHOTS.find((sh) => sh.id === shot)!.about}.` : VISUAL_KIND_INFO[v.kind].hint}</span>
      </div>
      {v.kind === 'motion' && (
        <textarea
          className="input"
          rows={3}
          aria-label="On-screen points"
          placeholder="Up to 4 short points, one per line (optional)"
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            onChange({ kind: 'motion', points: e.target.value.split('\n').map((l) => l.trim()).filter(Boolean).slice(0, 4) })
          }}
        />
      )}
      {v.kind === 'diagram' && (
        <>
          <textarea
            className="input"
            rows={4}
            aria-label="Diagram contents"
            placeholder={DIAGRAM_INFO[diagType].placeholder}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              parseDiagram(diagType, e.target.value)
            }}
          />
          {err && <div className="ps-field-err">{err}</div>}
        </>
      )}
      {(v.kind === 'image' || v.kind === 'aiVideo' || v.kind === 'drawn') && (
        <textarea
          className="input"
          rows={3}
          aria-label={v.kind === 'image' ? 'Image description' : v.kind === 'drawn' ? 'What the animation shows' : 'Video clip description'}
          placeholder={v.kind === 'image' ? 'What the picture shows: subject, setting, light, style. No words or logos.' : v.kind === 'drawn' ? 'Beat by beat: what is drawn and what moves, e.g. a seed sprouts on “start”, grows into a tree on “grow”, apples appear on “results”.' : 'One continuous shot: subject, action, camera move, setting, light.'}
          value={v.prompt}
          onChange={(e) => onChange(withPrompt(v, e.target.value))}
        />
      )}
      {v.kind === 'media' && <MediaChoice v={v} media={media} onChange={onChange} />}
      {v.kind === 'library' && <LibraryChoice v={v} clips={clips} onChange={onChange} />}
      {v.kind === 'website' && <WebsiteChoice v={v} onChange={onChange} />}
      {v.kind === 'stock' && <input className="input" aria-label="Stock footage search" placeholder="A short, concrete search, e.g. team meeting whiteboard" value={v.query} onChange={(e) => onChange(withPrompt(v, e.target.value))} />}
      {v.kind === 'photo' && <input className="input" aria-label="Stock photo search" placeholder="A short, concrete search, e.g. farmer in a wheat field" value={v.query} onChange={(e) => onChange(withPrompt(v, e.target.value))} />}
      {v.kind === 'animation' && (
        <>
          <textarea
            className="input"
            rows={3}
            aria-label="What the animation shows"
            placeholder={'One thing per line, with an optional caption after a colon\nrocket: Launch\nglobe: Reach\nmoney bag: Revenue'}
            value={text}
            onChange={(e) => {
              setText(e.target.value)
              const r = objectsFromText(e.target.value, v.objects)
              setErr(r.error)
              if (r.objects) onChange({ ...v, objects: r.objects })
            }}
          />
          {err && <div className="ps-field-err">{err}</div>}
          {v.objects.some((o) => o.assetId) && (
            <div className="ps-visual-made">
              {v.objects.filter((o) => o.assetId).map((o) => (
                <Thumb key={o.assetId} src={mediaUrl(o.assetId!, 'thumb')} seed={o.assetId!} className="ps-win-thumb" />
              ))}
              <span>Found at the last assembly; kept while the names stay the same.</span>
            </div>
          )}
        </>
      )}
      {made && (
        <div className="ps-visual-made">
          <Thumb src={mediaUrl(made, 'thumb')} seed={made} className="ps-win-thumb" />
          <span>
            {v.kind === 'website' ? `Recorded at the last assembly${v.title ? ` (“${v.title}”)` : ''}; it’s kept while the address and the narration stay the same.` : v.kind === 'drawn' ? `Drawn at the last assembly; it’s kept while this description and shot stay the same (a changed narration is drawn again to its new timing).${finishes ? ' Another finish renders it again from the same drawing, with no AI.' : ''}${v.beat ? ' Drawn on the music’s beat: it keeps that timing until it’s drawn again.' : ''}` : 'Made at the last assembly; it’s reused while this description stays the same.'}
            {credit && (
              <>
                {' '}{v.kind === 'photo' ? 'Photo' : 'Video'} by{' '}
                <a href={credit.url} target="_blank" rel="noreferrer noopener">{credit.author}</a> on {credit.source ?? 'Pexels'}
                {credit.licence ? ` (${credit.licence}: the video credits it in the corner)` : ''}.
              </>
            )}
            {(v.kind === 'stock' || v.kind === 'photo') && v.passedOver?.length ? (
              <> Your AI passed over {v.passedOver.length === 1 ? 'one that didn’t fit' : `${v.passedOver.length} that didn’t fit`} first ({v.passedOver.join('; ')}).</>
            ) : null}
          </span>
        </div>
      )}
      {v.kind === 'aiVideo' && caps?.video && !made && <div className="muted ps-visual-hint">Made at assembly{caps.video.fromPicture ? ': a picture of the opening frame is painted first, then animated' : ''}: a few minutes, billed per second to your {caps.video.provider === 'openai' ? 'OpenAI' : caps.video.provider === 'fal' ? 'fal.ai' : 'Google'} account.</div>}
    </div>
  )
}

/**
 * A website scene (part 6c): the address, and the person's word that the page is theirs or one they have the right to
 * show (nothing is recorded without it). Recorded at assembly: a changed address is recorded again.
 */
function WebsiteChoice({ v, onChange }: { v: Extract<SceneVisual, { kind: 'website' }>; onChange: (v: SceneVisual) => void }) {
  const address = websiteAddress(v.url)
  return (
    <div className="ps-website">
      <input
        className="input"
        type="url"
        inputMode="url"
        aria-label="Website address"
        placeholder="The page to show, e.g. example.com/pricing"
        value={v.url}
        maxLength={2048}
        onChange={(e) => onChange({ kind: 'website', url: e.target.value, confirmed: v.confirmed, ...(v.ai ? { ai: true } : {}) })}
      />
      {v.url.trim() && !address && <div className="ps-field-err">That isn’t a web address. Give one like example.com/pricing.</div>}
      <label className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={v.confirmed} onChange={(e) => onChange({ ...v, confirmed: e.target.checked })} />
        <span>This page is mine, or one I have the right to show in a video.</span>
      </label>
      <label className="row" style={{ gap: 6, alignItems: 'flex-start' }}>
        <input type="checkbox" checked={!!v.ai} onChange={(e) => onChange({ kind: 'website', url: v.url, confirmed: v.confirmed, ...(e.target.checked ? { ai: true } : {}) })} />
        <span>Let your AI choose where it stops (a few cents). Otherwise Producer stops on the headings and pictures whose words you say.</span>
      </label>
      <div className="muted ps-visual-hint">
        Recorded at assembly, scrolling to the headings and pictures the narration names. A cookie banner is declined. Public pages only: a page behind a sign-in or a “prove you’re human” check can’t be shown, and the scene shows its words instead.
      </div>
    </div>
  )
}

/** Which of your clips or images a scene shows, and where a clip starts. */
/** Which library clip a scene shows: its poster, the list of clips made (animations, then filmed) and what it shows. */
function LibraryChoice({ v, clips, onChange }: { v: Extract<SceneVisual, { kind: 'library' }>; clips?: Array<LibraryEntry<LibraryClip>>; onChange: (v: SceneVisual) => void }) {
  const cur = clips?.find((c) => c.id === v.id)
  const group = (kind: LibraryClip['kind']) => (clips ?? []).filter((c) => c.kind === kind)
  return (
    <div className="ps-visual-made ps-media-choice">
      <img src={api.clipPosterUrl(v.id)} alt="" className="ps-win-thumb" loading="lazy" />
      <select className="input" aria-label="Which library clip" value={v.id} onChange={(e) => onChange({ kind: 'library', id: e.target.value })}>
        {!cur && <option value={v.id}>{clips ? 'A clip no longer in the library' : 'Loading the library…'}</option>}
        {(['animation', 'motion'] as const).map((k) =>
          group(k).length ? (
            <optgroup key={k} label={k === 'animation' ? 'Animations' : 'Full motion'}>
              {group(k).map((c) => (
                <option key={c.id} value={c.id}>{c.title}</option>
              ))}
            </optgroup>
          ) : null,
        )}
      </select>
      {cur && (
        <span>
          {libraryClipAbout(cur)} {Math.max(1, Math.round(cur.seconds ?? 8))} s; a longer scene holds its last frame.
        </span>
      )}
    </div>
  )
}

function MediaChoice({ v, media, onChange }: { v: Extract<SceneVisual, { kind: 'media' }>; media: WizardAsset[]; onChange: (v: SceneVisual) => void }) {
  const cur = media.find((a) => a.assetId === v.assetId)
  const clip = !!cur?.duration
  return (
    <div className="ps-visual-made ps-media-choice">
      <Thumb src={mediaUrl(v.assetId, 'thumb')} seed={v.assetId} className="ps-win-thumb" />
      <select className="input" aria-label="Which clip or image" value={v.assetId} onChange={(e) => onChange({ kind: 'media', assetId: e.target.value })}>
        {!cur && <option value={v.assetId}>A clip or image no longer added</option>}
        {media.map((a) => (
          <option key={a.assetId} value={a.assetId}>{a.name}{a.duration ? ` · ${formatDuration(a.duration)}` : ''}</option>
        ))}
      </select>
      {clip && (
        <label className="row" style={{ gap: 6, whiteSpace: 'nowrap' }}>
          <span className="muted">Start at</span>
          <input
            className="input"
            type="number"
            min={0}
            max={Math.max(0, Math.floor((cur.duration ?? 0) - 0.5))}
            step={0.5}
            style={{ width: 80 }}
            aria-label="Start the clip at (seconds)"
            value={v.start ?? 0}
            onChange={(e) => {
              const n = Number(e.target.value)
              onChange({ kind: 'media', assetId: v.assetId, ...(Number.isFinite(n) && n > 0 ? { start: n } : {}) })
            }}
          />
          <span className="muted">s</span>
        </label>
      )}
    </div>
  )
}

export function SceneCard({ scene, index, total, s, kinds, caps, voices, onChange, onMove, onDelete, onAddAfter, onRenarrate, dragProps }: {
  scene: ScriptScene
  index: number
  total: number
  s: WizardState
  kinds: Array<Exclude<VisualKind, 'footage'>>
  caps?: ProduceCapabilities
  voices: Voice[]
  onChange: (p: Partial<ScriptScene>) => void
  onMove: (to: number) => void
  onDelete: () => void
  onAddAfter: () => void
  onRenarrate: () => void
  dragProps: React.HTMLAttributes<HTMLDivElement> & { draggable: boolean }
}) {
  const [busy, setBusy] = useState(false)
  const [confirmDel, setConfirmDel] = useState(false)
  // the footage window being picked on its video
  const [picking, setPicking] = useState<number>()
  // part 4c: a rule suggested by a correction the person made here again
  const [suggest, setSuggest] = useState<RuleSuggestion>()
  const assetName = (id: string) => s.assets.find((a) => a.assetId === id)?.name ?? 'Recording'
  const ready = s.assets.filter((a) => a.status === 'ready' && a.assetId)
  const secs = narrationSeconds(scene.narration)
  const footSecs = scene.footage.reduce((t, f) => t + Math.max(0, f.end - f.start), 0)
  const setWin = (i: number, p: Partial<ScriptScene['footage'][number]>) => onChange({ footage: scene.footage.map((f, j) => (j === i ? { ...f, ...p } : f)) })
  const visualScene = !!scene.visual && scene.visual.kind !== 'footage'
  const parts = videoParts(s.brief)
  return (
    <div className="ps-scene" {...dragProps}>
      <div className="ps-scene-rail">
        <span className="ps-scene-grip" title="Drag to reorder"><GripVertical size={16} /></span>
        <span className="ps-scene-n">{String(index + 1).padStart(2, '0')}</span>
        <button className="btn ghost sm icon" disabled={index === 0} onClick={() => onMove(index - 1)} aria-label="Move up"><ArrowUp size={14} /></button>
        <button className="btn ghost sm icon" disabled={index === total - 1} onClick={() => onMove(index + 1)} aria-label="Move down"><ArrowDown size={14} /></button>
      </div>
      <div className="ps-scene-main">
        <div className="ps-scene-top">
          <input className="ps-scene-title" value={scene.title} onChange={(e) => onChange({ title: e.target.value })} aria-label={`Scene ${index + 1} title`} placeholder="Scene title" />
          <span className="spacer" />
          {parts.narration && <RewriteButton scene={scene} brief={s.brief} workspaceId={s.workspaceId} projectId={s.projectId} onText={(t) => onChange({ narration: t })} onBusy={setBusy} onSuggest={setSuggest} />}
          {parts.narration && <NarratorControl scene={scene} voices={voices} briefVoice={s.brief.voice} assembled={!!scene.voice} onChange={(narrator) => onChange({ narrator })} onRenarrate={onRenarrate} />}
          {confirmDel ? (
            <span className="row" style={{ gap: 6 }}>
              <button className="btn sm" style={{ borderColor: 'var(--danger)', color: 'var(--danger)' }} onClick={onDelete}>Delete scene</button>
              <button className="btn ghost sm" onClick={() => setConfirmDel(false)}>Keep</button>
            </span>
          ) : (
            <button className="btn ghost sm icon" onClick={() => setConfirmDel(true)} aria-label={`Delete scene ${index + 1}`} title="Delete scene"><Trash2 size={14} /></button>
          )}
        </div>
        {parts.onScreenText && <label className="label" htmlFor={`hl-${scene.id}`}>On-screen headline</label>}
        {parts.onScreenText && <input id={`hl-${scene.id}`} className="input" value={scene.headline} onChange={(e) => onChange({ headline: e.target.value })} placeholder="Short title shown on screen" />}
        <label className="label" htmlFor={`nar-${scene.id}`} style={{ marginTop: parts.onScreenText ? 12 : 0 }}>{parts.narration ? 'Narration' : 'What happens (not spoken)'}</label>
        <textarea id={`nar-${scene.id}`} className={clsx('input ps-narration', busy && 'streaming')} rows={3} maxLength={PRODUCE_LIMITS.narrationChars} value={scene.narration} onChange={(e) => onChange({ narration: e.target.value })} readOnly={busy} placeholder="What the narrator says during this scene" />
        {suggest && !busy && <RuleSuggestionCard compact suggestion={suggest} workspaceId={s.workspaceId} onDone={() => setSuggest(undefined)} />}
        <div className="ps-scene-stats">
          <span>{sceneWords(scene.narration)} words</span>
          <span>≈ {formatDuration(secs)} {parts.narration ? 'spoken' : 'on screen'}</span>
          {scene.visual?.kind === 'drawn' && shotFor(scene.visual.shot, s.brief.drawingStyle) && <span>Shot: {shotLabel(scene.visual.shot)}</span>}
          {scene.visual?.kind === 'drawn' && hasFinish(s.brief.drawingStyle) && finishOf(scene.visual.finish) && <span>Finish: {finishLabel(scene.visual.finish)}</span>}
          {!visualScene && <span className={footSecs && secs > footSecs + 1 ? 'warn' : ''}>{formatDuration(footSecs)} of footage{footSecs && secs > footSecs + 1 ? ' — narration runs longer; footage will be held/extended' : ''}</span>}
        </div>
        {visualScene ? (
          <VisualEditor key={`${scene.id}-${scene.visual!.kind}`} scene={scene} kinds={kinds} caps={caps} media={s.assets.filter((a) => a.status === 'ready' && a.assetId)} drawingStyle={s.brief.drawingStyle} onChange={(visual) => onChange({ visual })} />
        ) : (
        <div className="ps-footage">
          {scene.footage.map((f, i) => (
            <div key={i} className="ps-win">
              <Thumb src={mediaUrl(f.assetId, 'thumb')} seed={f.assetId} className="ps-win-thumb" />
              <div className="ps-win-meta">
                <select className="input ps-win-asset" value={f.assetId} onChange={(e) => setWin(i, { assetId: e.target.value })} aria-label="Source recording">
                  {!ready.some((a) => a.assetId === f.assetId) && <option value={f.assetId}>{assetName(f.assetId)}</option>}
                  {ready.map((a) => (
                    <option key={a.assetId} value={a.assetId}>{a.name}</option>
                  ))}
                </select>
                <div className="ps-win-range">
                  <input type="number" className="input" min={0} step={0.1} value={Number(f.start.toFixed(1))} onChange={(e) => setWin(i, { start: Math.max(0, Number(e.target.value)) })} aria-label="Start (seconds)" />
                  <span className="muted">→</span>
                  <input type="number" className="input" min={0} step={0.1} value={Number(f.end.toFixed(1))} onChange={(e) => setWin(i, { end: Math.max(0, Number(e.target.value)) })} aria-label="End (seconds)" />
                  <span className={clsx('ps-win-label', !(f.end > f.start) && 'bad')}>{formatTime(f.start)} – {formatTime(f.end)}</span>
                </div>
              </div>
              <button className={clsx('btn ghost sm', picking === i && 'on')} onClick={() => setPicking(picking === i ? undefined : i)} aria-expanded={picking === i} aria-label={`Pick footage window ${i + 1} on the video`} title="Scrub the recording and set the start and end there">Pick on video</button>
              <button className="btn ghost sm icon" onClick={() => onChange({ footage: scene.footage.filter((_, j) => j !== i) })} aria-label="Remove footage window"><X size={13} /></button>
              {picking === i && (
                <FootagePicker assetId={f.assetId} name={assetName(f.assetId)} duration={s.assets.find((a) => a.assetId === f.assetId)?.duration} start={f.start} end={f.end} onChange={(w) => setWin(i, w)} />
              )}
            </div>
          ))}
          {ready.length > 0 && scene.footage.length < PRODUCE_LIMITS.footagePerScene && (
            <button
              className="ps-win-add"
              onClick={() => {
                const last = scene.footage[scene.footage.length - 1]
                const assetId = last?.assetId ?? ready[0].assetId!
                const start = last?.end ?? 0
                onChange({ footage: [...scene.footage, { assetId, start, end: start + 5 }] })
              }}
            >
              <Plus size={13} /> Add footage
            </button>
          )}
        </div>
        )}
      </div>
      <button className="ps-scene-insert" onClick={onAddAfter} aria-label={`Add scene after scene ${index + 1}`} title="Add a scene here"><Plus size={13} /></button>
    </div>
  )
}

/** The brief changed, after the script was written, in ways only the writer reads: rewrite, or keep the script. */
function StaleScript({ s, onRewrite }: { s: WizardState; onRewrite: () => void }) {
  const patch = useWizard((st) => st.patch)
  const [sure, setSure] = useState(false)
  const stale = staleBriefFields(s)
  if (!stale.length) return null
  return (
    <div className="ps-alert info" role="status" style={{ marginBottom: 14 }}>
      <AlertTriangle size={15} style={{ flex: 'none', marginTop: 2 }} />
      <div style={{ flex: 1 }}>
        <strong>The brief changed after this script was written</strong> ({stale.join(', ')}). Assembly uses the voice, look and title as they are now, but this narration was written for the earlier brief.
        <div className="row" style={{ gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
          {sure ? (
            <>
              <span>Replace this script and its edits?</span>
              <button className="btn sm primary" onClick={onRewrite}>Yes, rewrite</button>
              <button className="btn sm ghost" onClick={() => setSure(false)}>Cancel</button>
            </>
          ) : (
            <>
              <button className="btn sm primary" onClick={() => setSure(true)}><RefreshCw size={13} /> Rewrite the script</button>
              <button className="btn sm" onClick={() => patch((st) => ({ scriptBrief: st.brief }))}>Keep this script</button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

/** What a scene of this video can show, and what this space's keys can make. */
function useSceneKinds(s: WizardState) {
  const idea = isIdea(s)
  const workspaceId = s.workspaceId
  const caps = useAsync(() => (idea && workspaceId ? api.produceCapabilities(workspaceId) : Promise.resolve(undefined)), [idea, workspaceId])
  // a website is never the writer's: the person picks it for a scene and gives the address (part 6c)
  const kinds: Array<Exclude<VisualKind, 'footage'>> = [...ALL_KINDS.filter((k) => kindStatus(k, caps.data).available), ...(idea && readyAssetIds(s).length ? (['media'] as const) : []), ...(caps.data?.kinds?.includes('website') ? (['website'] as const) : [])]
  return { caps, kinds }
}

/** The rough cut, with this file's scene editor and costs in it. */
function RoughStepHere({ s, onRough }: { s: WizardState; onRough: (opts?: { renarrate?: string[] }) => void }) {
  const patch = useWizard((st) => st.patch)
  const voices = useVoices(s.workspaceId)
  const { caps, kinds } = useSceneKinds(s)
  return (
    <RoughStep
      s={s}
      onRough={onRough}
      card={(sc, i) => (
        <SceneCard
          scene={sc}
          index={i}
          total={s.scenes.length}
          s={s}
          kinds={kinds}
          caps={caps.data}
          voices={voices}
          onRenarrate={() => onRough({ renarrate: [sc.id] })}
          onChange={(p) => patch((st) => ({ scenes: updateScene(st.scenes, sc.id, p) }))}
          onMove={(to) => patch((st) => ({ scenes: moveScene(st.scenes, i, to) }))}
          onDelete={() => patch((st) => ({ scenes: removeScene(st.scenes, sc.id) }))}
          onAddAfter={() => patch((st) => (st.scenes.length < PRODUCE_LIMITS.scenes ? { scenes: insertScene(st.scenes, i + 1, newScene(undefined, sc, true)) } : {}))}
          dragProps={{ draggable: false }}
        />
      )}
    />
  )
}

/** What Make it will cost, beside the button: AI drawings and AI clips not made yet. */
function MakeCost({ s, workspaceId }: { s: WizardState; workspaceId: string }) {
  const { caps } = useSceneKinds(s)
  const clips = aiClipEstimate(s.scenes, caps.data, s.brief.motion === 'full', !!s.brief.longShots)
  return (
    <span className="ps-make-cost">
      <DrawnCost scenes={s.scenes} drawingStyle={s.brief.drawingStyle} workspaceId={workspaceId} compact />
      {clips && (
        <span className="muted" role="note" style={{ fontSize: '0.7812rem', textAlign: 'right' }}>
          {clips.clips} AI clip{clips.clips === 1 ? '' : 's'}{clips.cost !== undefined ? `: roughly ${money(clips.cost)}` : ', billed per second'}
        </span>
      )}
    </span>
  )
}

function ReviewStep({ s, onRewrite, onRenarrate }: { s: WizardState; onRewrite: () => void; onRenarrate: (sceneId: string) => void }) {
  const patch = useWizard((st) => st.patch)
  const voices = useVoices(s.workspaceId)
  const [dragFrom, setDragFrom] = useState<number>()
  const [over, setOver] = useState<number>()
  const set = (scenes: ScriptScene[]) => patch({ scenes })
  const firstAsset = readyAssetIds(s)[0]
  const idea = isIdea(s)
  const { caps, kinds } = useSceneKinds(s)
  const totalWords = s.scenes.reduce((t, sc) => t + sceneWords(sc.narration), 0)
  const totalSecs = s.scenes.reduce((t, sc) => t + Math.max(narrationSeconds(sc.narration), sc.footage.reduce((a, f) => a + Math.max(0, f.end - f.start), 0)), 0)
  const clipCost = idea ? aiClipEstimate(s.scenes, caps.data, s.brief.motion === 'full', !!s.brief.longShots) : undefined
  return (
    <div className="ps-wz-body">
      <div className="ps-wz-intro row" style={{ alignItems: 'flex-end' }}>
        <div style={{ flex: 1 }}>
          <h2>Review the script</h2>
          <p>{idea ? 'Edit anything — titles, on-screen headlines, narration and what each scene shows. Drag to reorder.' : 'Edit anything — titles, on-screen headlines, narration and the footage each scene uses. Drag to reorder.'}</p>
        </div>
        <div className="ps-script-stats">
          <div><strong>{s.scenes.length}</strong><span>scenes</span></div>
          <div><strong>{totalWords}</strong><span>words</span></div>
          <div><strong>{formatDuration(totalSecs)}</strong><span>est. length</span></div>
          {clipCost && (
            <div title={`${clipCost.clips} AI clip${clipCost.clips === 1 ? '' : 's'} to make, about ${clipCost.seconds} s of video${clipCost.cost !== undefined ? `, billed per second to your ${caps.data?.video?.provider === 'fal' ? 'fal.ai' : 'Google'} account` : ''}`}>
              <strong>{clipCost.cost !== undefined ? `≈ ${money(clipCost.cost)}` : clipCost.clips}</strong>
              <span>{clipCost.cost !== undefined ? `${clipCost.clips} AI clip${clipCost.clips === 1 ? '' : 's'}` : `AI clip${clipCost.clips === 1 ? '' : 's'}`}</span>
            </div>
          )}
        </div>
        {s.projectId && (
          <ScriptVersionsButton
            projectId={s.projectId}
            onRestore={(v) => {
              patch((st) => ({ brief: v.brief ? { ...st.brief, ...v.brief } : st.brief, scenes: v.scenes }))
              toast('That version of the script is back. The one you had is kept in Versions too.')
            }}
          />
        )}
      </div>
      {s.run.message && s.run.phase === 'script' && s.run.status === 'done' && (
        <div className="ps-alert info" style={{ marginBottom: 14 }}><Sparkles size={15} /> {s.run.message}</div>
      )}
      {s.notesSuggestion && <RuleSuggestionCard suggestion={s.notesSuggestion} workspaceId={s.workspaceId} onDone={() => patch({ notesSuggestion: undefined })} />}
      <StaleScript s={s} onRewrite={onRewrite} />
      <div className="ps-scenes">
        {s.scenes.map((sc, i) => (
          <div key={sc.id} className={clsx('ps-scene-wrap', over === i && dragFrom !== undefined && dragFrom !== i && 'drop', dragFrom === i && 'dragging')}>
            <SceneCard
              scene={sc}
              index={i}
              total={s.scenes.length}
              s={s}
              kinds={kinds}
              caps={caps.data}
              voices={voices}
              onRenarrate={() => onRenarrate(sc.id)}
              onChange={(p) => patch((st) => ({ scenes: updateScene(st.scenes, sc.id, p) }))}
              onMove={(to) => set(moveScene(s.scenes, i, to))}
              onDelete={() => set(removeScene(s.scenes, sc.id))}
              onAddAfter={() => s.scenes.length < PRODUCE_LIMITS.scenes && set(insertScene(s.scenes, i + 1, newScene(sc.footage[sc.footage.length - 1]?.assetId ?? firstAsset, sc, idea)))}
              dragProps={{
                draggable: true,
                onDragStart: (e) => {
                  const t = e.target as HTMLElement
                  if (/INPUT|TEXTAREA|SELECT|BUTTON/.test(t.tagName)) return e.preventDefault()
                  setDragFrom(i)
                  e.dataTransfer.effectAllowed = 'move'
                },
                onDragOver: (e) => {
                  if (dragFrom === undefined) return
                  e.preventDefault()
                  setOver(i)
                },
                onDrop: (e) => {
                  e.preventDefault()
                  if (dragFrom !== undefined) set(moveScene(s.scenes, dragFrom, i))
                  setDragFrom(undefined)
                  setOver(undefined)
                },
                onDragEnd: () => {
                  setDragFrom(undefined)
                  setOver(undefined)
                },
              }}
            />
          </div>
        ))}
      </div>
      <button className="ps-add-scene" disabled={s.scenes.length >= PRODUCE_LIMITS.scenes} onClick={() => set(insertScene(s.scenes, s.scenes.length, newScene(firstAsset, s.scenes[s.scenes.length - 1], idea)))}>
        <Plus size={16} /> {s.scenes.length >= PRODUCE_LIMITS.scenes ? `At most ${PRODUCE_LIMITS.scenes} scenes in a video` : 'Add scene'}
      </button>
    </div>
  )
}

// ---------------- ⑤ assemble ----------------
function AssembleStep({ s, onRun }: { s: WizardState; onRun: (opts?: { replace?: boolean; intoCopy?: boolean; renarrate?: string[] }) => void }) {
  const navigate = useNavigate()
  const whisper = useSystem((st) => st.info?.capabilities?.transcribe)
  const r = s.run
  const done = r.status === 'done' && r.phase === 'assemble'
  const assembleOpts = { drawingStyle: s.brief.drawingStyle, renarrate: r.renarrate, whisper, music: !!musicStyleFor(s.brief.music, s.brief.tone), narration: videoParts(s.brief).narration }
  // assembled before (this session or a saved one): another assembly can go into a copy, leaving this video as it is
  const assembledBefore = assembledOnce(s)
  if (r.confirm === 'edited' && r.status !== 'running') {
    // re-assembling replaces the whole timeline: the person decides what happens to their edits
    const again = r.renarrate?.length ? { renarrate: r.renarrate } : {}
    return (
      <div className="ps-wz-body ps-gen">
        <div className="ps-gen-orb" aria-hidden><AlertTriangle size={32} /></div>
        <h2>This video was edited since it was assembled</h2>
        <p className="ps-gen-line" role="alert">{r.message} Assemble into a copy to keep this one as it is.</p>
        <div className="row" style={{ justifyContent: 'center', marginTop: 20, flexWrap: 'wrap' }}>
          <button className="btn primary" onClick={() => onRun({ intoCopy: true, ...again })}><Copy size={15} /> Assemble into a copy</button>
          <button className="btn" onClick={() => onRun({ replace: true, ...again })}><RotateCcw size={15} /> Replace the timeline</button>
          <button className="btn ghost" onClick={() => useWizard.getState().patch({ step: 'review', run: { status: 'idle' } })}>Back to script</button>
        </div>
      </div>
    )
  }
  // edited after the last assembly: the video doesn't have those changes yet
  const behind = done && !!s.assembledFrom && s.assembledFrom !== draftKey(s)
  return (
    <div className="ps-wz-body ps-gen">
      <div className={clsx('ps-gen-orb', done && 'done')} aria-hidden>
        {done ? <Check size={36} strokeWidth={3} /> : <Clapperboard size={32} />}
      </div>
      <h2>{done ? 'Your video is ready' : r.status === 'error' ? 'Assembly failed' : r.status === 'running' ? 'Assembling your video' : 'Assemble the video'}</h2>
      {behind && (
        <div className="ps-alert info" role="status" style={{ textAlign: 'left', maxWidth: 560, margin: '0 auto 10px', alignItems: 'center' }}>
          <span style={{ flex: 1 }}>You changed the brief or script after this was assembled; the video doesn’t have those changes yet.</span>
          {staleBriefFields(s).length ? (
            <button className="btn sm" onClick={() => useWizard.getState().patch({ step: 'review' })}>Review the script</button>
          ) : (
            <button className="btn sm" onClick={() => onRun()}>Assemble again</button>
          )}
        </div>
      )}
      <p className="ps-gen-line" aria-live="polite">
        {done
          ? assembleLine(s, true)
          : r.status === 'error'
            ? r.error
            : r.status === 'running'
              ? r.message
              : r.interrupted
                ? (r.jobId && r.message) || 'Assembly was interrupted — resume to finish.'
                : assembleLine(s, false)}
      </p>
      {done && !!r.message && r.message !== 'Your video is ready' && (
        <div className="ps-alert info" role="status" style={{ marginBottom: 14 }}><Copy size={15} style={{ flex: 'none' }} /> {r.message}</div>
      )}
      {done && !!s.assembleNotes?.length && (
        <div className="ps-alert info" style={{ textAlign: 'left', maxWidth: 560, margin: '0 auto 8px' }}>
          <div>
            <strong>Worth knowing about this video:</strong>
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>
              {s.assembleNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </div>
        </div>
      )}
      {r.status === 'running' && (
        <div style={{ width: '100%', maxWidth: 440, margin: '4px auto 20px' }}>
          <Progress value={r.progress ?? -1} />
          <div className="muted" style={{ textAlign: 'center', fontSize: '0.75rem', marginTop: 8 }}>{r.progress && r.progress > 0 ? `${Math.round(r.progress * 100)}%` : 'Starting…'}</div>
        </div>
      )}
      {!done && r.status !== 'error' && (
        <TimeEstimate
          total={estimateAssemble(s.scenes, assembleOpts)}
          left={r.status === 'running' ? assembleRemaining(s.scenes, assembleOpts, r.progress) : undefined}
          running={r.status === 'running'}
          progress={r.progress}
        />
      )}
      {!done && r.status !== 'error' && r.status !== 'running' && <DrawnCost scenes={s.scenes} drawingStyle={s.brief.drawingStyle} workspaceId={s.workspaceId} />}
      <div className="row" style={{ justifyContent: 'center', flexWrap: 'wrap', marginTop: 20 }}>
        {done ? (
          <>
            <button className="btn primary ps-open-editor" onClick={() => navigate(`/edit/${s.projectId}`)}>
              <Clapperboard size={16} /> Open in editor
            </button>
            <button className="btn" onClick={() => navigate(`/edit/${s.projectId}?check=timeline`)} title="Opens it in the editor and checks it: scenes that stand in with text for a clip that wasn’t made, flashes, cuts inside words, captions, text off the frame">
              <ListChecks size={15} /> Open and check it
            </button>
            <button className="btn" onClick={() => useWizard.getState().patch({ step: 'review' })}>Back to script</button>
            <button className="btn ghost" onClick={() => onRun({ intoCopy: true })} title="Assemble again into a new project, leaving this video as it is"><Copy size={15} /> Assemble into a copy</button>
          </>
        ) : r.status === 'running' ? (
          <button className="btn" onClick={cancelRun}><Square size={13} /> Stop</button>
        ) : (
          <>
            <button className="btn primary" onClick={() => onRun(r.renarrate?.length && !r.interrupted ? { renarrate: r.renarrate } : {})}>
              {r.status === 'error' ? <><RotateCcw size={15} /> Try again</> : <><Clapperboard size={15} /> {r.interrupted ? 'Resume' : 'Assemble video'}</>}
            </button>
            {assembledBefore && !r.interrupted && (
              <button className="btn" onClick={() => onRun({ intoCopy: true })} title="Assemble into a new project, leaving the assembled video as it is"><Copy size={15} /> Assemble into a copy</button>
            )}
            {r.status === 'error' && <TellUs className="btn" ask={problemOfRun(s, 'ai.produce.assemble')} what="this video" />}
          </>
        )}
      </div>
    </div>
  )
}

/** Brief and script edits are saved to the project as they're typed. */
function DraftStatus({ s }: { s: WizardState }) {
  if (!s.projectId || !s.draft) return null
  const d = s.draft
  if (d.state === 'error') {
    return (
      <span className="ps-draft err" role="status">
        <AlertTriangle size={13} /> Not saved: {d.error}
        <button className="btn ghost sm" onClick={() => void saveDraft()}>Retry</button>
      </span>
    )
  }
  return (
    <span className="ps-draft" role="status" aria-live="polite">
      {d.state === 'saved' ? <><Check size={13} /> Saved</> : 'Saving…'}
    </span>
  )
}

/** The person switched spaces while this video belongs to another: go back to it, or start a new one here. */
function SpaceMismatch({ s }: { s: WizardState }) {
  const navigate = useNavigate()
  const here = useSession((st) => st.workspaceId)
  const workspaces = useSession((st) => st.workspaces)
  if (!workspaceMismatch(s, here)) return null
  const own = workspaces.find((w) => w.id === s.workspaceId)
  const cur = workspaces.find((w) => w.id === here)
  return (
    <div className="ps-alert info ps-space-mismatch" role="alert">
      <AlertTriangle size={15} style={{ flex: 'none', marginTop: 2 }} />
      <span style={{ flex: 1 }}>
        {own ? (
          <>This video belongs to <strong>{own.name}</strong>, and you switched to <strong>{cur?.name ?? 'another space'}</strong>. Recordings you add here still go to {own.name}.</>
        ) : (
          <>This video belongs to a space you’re no longer in.</>
        )}
      </span>
      {own && <button className="btn sm" onClick={() => useSession.getState().setWorkspace(own.id)}>Switch back to {own.name}</button>}
      {s.run.status !== 'running' && (
        <button
          className="btn sm ghost"
          onClick={() => {
            // a draft with no project yet exists only in this tab
            if (unsavedDraft(s) && !window.confirm('This video isn’t saved to a project yet, so starting a new one discards it. Start a new video?')) return
            useWizard.getState().replace(initialState())
            navigate('/producer/new')
          }}
        >
          Start a new video in {cur?.name ?? 'this space'}
        </button>
      )}
    </div>
  )
}

/** Said on entry, not after steps 1 and 2: this space has no AI (its own key or the server's) to write the script. */
function AiUnavailable({ ai, workspaceId }: { ai: SystemInfo['ai']; workspaceId: string }) {
  const desktop = useIsDesktop()
  const ws = useSession((st) => st.workspaces.find((w) => w.id === workspaceId))
  const owner = desktop || ws?.role === 'owner'
  return (
    <div className="ps-alert ps-ai-missing" role="alert">
      <AlertTriangle size={15} style={{ flex: 'none', marginTop: 2 }} />
      <div style={{ flex: 1 }}>
        <strong>Producer AI can’t write a script here yet: no AI is set up{ws && !desktop ? ` for ${ws.name}` : ''}.</strong> {ai.detail}
        <div style={{ marginTop: 4 }}>
          {owner
            ? 'Add an AI key in Settings → AI. Everything you add here meanwhile is kept.'
            : `Only an owner of ${ws?.name ?? 'this space'} can set up AI: ask them to add a key in Settings → AI.`}
        </div>
      </div>
      <Link className="btn sm" to="/settings#ai">Settings → AI</Link>
    </div>
  )
}

// ---------------- page ----------------
export default function ProducerWizard() {
  usePageTitle('Producer AI')
  const { projectId } = useParams()
  const navigate = useNavigate()
  const sessionWorkspaceId = useSession((s) => s.workspaceId)
  const s = useWizard((st) => st.s)
  // the video's own space: a switch elsewhere mid-wizard doesn't move its uploads, pickers or looks
  const workspaceId = wizardWorkspace(s, sessionWorkspaceId)
  const patch = useWizard((st) => st.patch)
  const replace = useWizard((st) => st.replace)
  const [loading, setLoading] = useState(false)
  const [loadError, setLoadError] = useState<string>()
  const [confirmReset, setConfirmReset] = useState(false)
  const [confirmRegen, setConfirmRegen] = useState(false)
  const templates = useAsync(() => (workspaceId ? api.templates(workspaceId) : Promise.resolve([] as TemplateSummary[])), [workspaceId])
  // checked on entry: the video's space's own AI key, or else the server's (a failed check doesn't block anything)
  const sys = useAsync(() => (workspaceId ? sysFetch<SystemInfo>('GET', `/system?workspaceId=${encodeURIComponent(workspaceId)}`) : Promise.resolve(undefined)), [workspaceId])
  const noAi = sys.data && !sys.data.ai.available ? sys.data.ai : undefined

  // The step is in the URL (?step=), so the browser's Back goes back a step instead of leaving the wizard. Moves made
  // here add a history entry; the wizard moving on its own (a script finished, a saved video loaded) replaces it.
  const [search, setSearch] = useSearchParams()
  const urlStep = stepFromSearch(search)
  const seenStep = useRef(urlStep)
  const setUrlStep = (step: StepId, replaceEntry: boolean) =>
    setSearch(
      (p) => {
        const n = new URLSearchParams(p)
        if (step === 'upload') n.delete('step')
        else n.set('step', step)
        return n
      },
      { replace: replaceEntry },
    )
  const go = (step: StepId) => {
    patch({ step })
    if (step !== urlStep) setUrlStep(step, false)
  }
  useEffect(() => {
    if (seenStep.current === urlStep) return
    // Back or Forward: show that step when it can be shown now, else put the URL back
    const cur = useWizard.getState().s
    seenStep.current = urlStep
    if (urlStep === cur.step) return
    if (canShowStep(cur, urlStep)) patch({ step: urlStep })
    else {
      seenStep.current = cur.step
      setUrlStep(cur.step, true)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [urlStep])
  useEffect(() => {
    if (seenStep.current === s.step) return
    seenStep.current = s.step
    setUrlStep(s.step, true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s.step])

  // the new project's address keeps the step, so it isn't read as Back to the first one
  const onProjectCreated = (id: string) => navigate(`/producer/${id}?step=${useWizard.getState().s.step}`, { replace: true })

  // Load / resume wizard state for this URL.
  useEffect(() => {
    const cur = useWizard.getState().s
    setLoadError(undefined)
    if (projectId) {
      if (cur.projectId === projectId) return
      const saved = ssGet<WizardState>(storageKey(projectId))
      if (saved && saved.brief) {
        replace(sanitizeForResume(saved))
        resumeProcessingAssets()
        void resumeDraft()
        // a script or video that was being made when the tab went away kept going: follow it, or show how it ended;
        // and one being made by a job this tab never knew of (another tab or device) is followed too
        const following = { workspaceId: saved.workspaceId ?? sessionWorkspaceId, onProject: onProjectCreated }
        if (!resumeRun(following)) void followActiveJob(following)
        return
      }
      setLoading(true)
      api
        .project(projectId)
        .then((res) => {
          if (res.summary.kind !== 'producer' && !res.project.ai) {
            navigate(`/edit/${projectId}`, { replace: true })
            return
          }
          const loaded = stateFromProject(res)
          markDraftSaved(loaded)
          replace(loaded)
          // the project says nothing of a job at work on it right now: ask, so it is shown and not started twice
          void followActiveJob({ workspaceId: loaded.workspaceId ?? sessionWorkspaceId, onProject: onProjectCreated })
        })
        .catch((e) => setLoadError(e instanceof Error ? e.message : String(e)))
        .finally(() => setLoading(false))
      return
    }
    const h = takeProducerHandoff()
    if (h && (h.prompt || h.files.length)) {
      const fresh = initialState({ prompt: h.prompt, aspect: h.aspect })
      replace(handoffSource(h) === 'idea' ? { ...fresh, brief: { ...fresh.brief, source: 'idea', idea: h.prompt } } : fresh)
      const here = useSession.getState().workspaceId
      if (h.files.length && here) void uploadToWizard(here, h.files)
      return
    }
    // a quick start names only where the video comes from: a draft keeps everything else, and one with a script its source
    const startOn = (st: WizardState): WizardState => (h?.source && !st.scenes.length && !st.projectId ? { ...st, brief: { ...st.brief, source: h.source } } : st)
    if (!cur.projectId && (cur.assets.length || cur.brief.title)) {
      if (h?.source) replace(startOn(cur))
      return // in-memory draft
    }
    const draft = ssGet<WizardState>(storageKey())
    replace(startOn(draft && draft.brief ? sanitizeForResume(draft) : initialState()))
    resumeProcessingAssets()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId])

  // Brand defaults (voice) and first template look for fresh briefs.
  useEffect(() => {
    if (!workspaceId || s.projectId) return
    let alive = true
    api
      .brand(workspaceId)
      .then((b) => {
        if (alive && b.voice && useWizard.getState().s.brief.voice === 'af_heart' && !useWizard.getState().s.projectId) patch((st) => ({ brief: { ...st.brief, voice: b.voice! } }))
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspaceId])
  useEffect(() => {
    const first = templates.data?.find((t) => t.builtIn)
    if (first && !useWizard.getState().s.brief.template) patch((st) => ({ brief: { ...st.brief, template: first.id } }))
  }, [templates.data, patch])

  const adv = useMemo(() => canAdvance(s), [s])
  const idx = stepsFor(s).findIndex((x) => x.id === s.step)

  const generate = () => workspaceId && void runGenerate(workspaceId, onProjectCreated)
  const assemble = (opts: { replace?: boolean; intoCopy?: boolean; renarrate?: string[] } = {}) => void runAssemble({ ...opts, onProject: onProjectCreated })
  const rough = (opts: { renarrate?: string[] } = {}) => void runRough({ ...opts, onProject: onProjectCreated })
  // whether the rough cut on show is this script's as it stands
  const roughSeen = useRough((st) => (st.projectId === s.projectId ? st.view : undefined))
  const changes = useMemo(() => (roughSeen ? roughChanges(roughSeen.rough, s.brief, s.scenes) : undefined), [roughSeen, s.brief, s.scenes])
  const rewrite = () => {
    setConfirmRegen(false)
    patch({ step: 'generate', scenes: [], run: { status: 'idle' } })
    generate()
  }

  const scripted = s.scenes.length > 0 && (isIdea(s) || readyAssetIds(s).every((id) => s.transcribed.includes(id)))
  // writing the script is the step that needs the AI
  const needsWriter = s.step === 'brief' && !scripted && !!noAi

  function make() {
    go('assemble')
    assemble()
  }
  function next() {
    if (!adv.ok) return
    if (s.step === 'upload') {
      if (isIdea(s) && !s.brief.title.trim()) patch((st) => ({ brief: { ...st.brief, title: briefTitleFromPrompt(st.brief.idea ?? '') } }))
      // a tone nobody has chosen yet follows the idea (once per idea: a tone picked by hand afterwards stays)
      if (isIdea(s))
        patch((st) => {
          const idea = (st.brief.idea ?? '').trim()
          if (!idea || st.toneFor === idea) return {}
          return st.brief.tone === DEFAULT_TONE && !st.scenes.length ? { toneFor: idea, brief: { ...st.brief, tone: toneForIdea(idea) } } : { toneFor: idea }
        })
      go('brief')
    } else if (s.step === 'brief') {
      // Script already exists and nothing new to transcribe → go straight to review.
      if (scripted) go('review')
      else if (!needsWriter) {
        go('generate')
        generate()
      }
    } else if (s.step === 'generate') go('review')
    else if (s.step === 'review' && isIdea(s)) {
      go('rough')
      if (!changes || !roughIsCurrent(changes)) rough()
    } else if (s.step === 'review' || s.step === 'rough') make()
  }
  function back() {
    if (s.run.status === 'running') return
    const prev: Partial<Record<StepId, StepId>> = { brief: 'upload', generate: 'brief', review: 'brief', rough: 'review', assemble: 'review' }
    const p = prev[s.step]
    if (p) go(p)
  }

  if (loading) {
    return (
      <div className="ps-page narrow">
        <div className="skeleton" style={{ height: 64, borderRadius: 14 }} />
        <div className="skeleton" style={{ height: 380, borderRadius: 18, marginTop: 20 }} />
      </div>
    )
  }
  if (loadError) {
    return (
      <div className="ps-page narrow">
        <div className="ps-alert" role="alert">Couldn’t open this Producer project: {loadError}</div>
        <button className="btn" style={{ marginTop: 14 }} onClick={() => navigate('/producer/new')}>Start a new one</button>
      </div>
    )
  }
  if (!workspaceId) return null

  const primaryLabel = s.step === 'upload' ? 'Continue to brief' : s.step === 'brief' ? (scripted ? 'Back to script' : 'Write the script') : s.step === 'review' ? (isIdea(s) ? 'See a rough cut' : 'Assemble video') : s.step === 'rough' ? 'Make it' : null

  return (
    <div className="ps-page narrow ps-wizard">
      <div className="ps-wz-head">
        <div>
          <span className="eyebrow" style={{ color: 'var(--accent)' }}><Sparkles size={11} style={{ verticalAlign: -1 }} /> Producer AI</span>
          <h1>{s.brief.title || (isIdea(s) ? 'New video from an idea' : 'New video')}</h1>
        </div>
        <span className="spacer" />
        <DraftStatus s={s} />
        {s.projectId && (
          <button className="btn ghost sm" onClick={() => navigate('/library')} title="Your work is saved"><FolderOpen size={14} /> Saved in Library</button>
        )}
        {confirmReset ? (
          <span className="row" style={{ gap: 6 }}>
            <span className="muted" style={{ fontSize: '0.75rem' }}>Start a new video?</span>
            <button
              className="btn sm"
              onClick={() => {
                setConfirmReset(false)
                replace(initialState())
                navigate('/producer/new')
              }}
            >
              Yes, start over
            </button>
            <button className="btn ghost sm" onClick={() => setConfirmReset(false)}>Cancel</button>
          </span>
        ) : (
          (s.assets.length > 0 || s.projectId || !!s.brief.idea) && s.run.status !== 'running' && (
            <button className="btn ghost sm" onClick={() => setConfirmReset(true)}><RotateCcw size={14} /> Start over</button>
          )
        )}
      </div>
      <SpaceMismatch s={s} />
      {noAi && <AiUnavailable ai={noAi} workspaceId={workspaceId} />}
      <Stepper s={s} onJump={go} />

      <div className="ps-wz-card">
        {s.step === 'upload' && <StartStep s={s} workspaceId={workspaceId} />}
        {s.step === 'brief' && <BriefStep s={s} templates={templates.data ?? []} tplLoading={templates.loading} />}
        {s.step === 'generate' && <GenerateStep s={s} onRun={generate} />}
        {s.step === 'review' && <ReviewStep s={s} onRewrite={rewrite} onRenarrate={(id) => (s.roughed ? rough({ renarrate: [id] }) : assemble({ renarrate: [id] }))} />}
        {s.step === 'rough' && <RoughStepHere s={s} onRough={rough} />}
        {s.step === 'assemble' && <AssembleStep s={s} onRun={assemble} />}

        {(primaryLabel || idx > 0) && s.step !== 'assemble' && !((s.step === 'generate' || s.step === 'rough') && s.run.status === 'running') && (
          <div className="ps-wz-foot">
            {idx > 0 && s.step !== 'generate' ? (
              <button className="btn ghost" onClick={back} disabled={s.run.status === 'running'}><ArrowLeft size={15} /> Back</button>
            ) : s.step === 'generate' && s.run.status !== 'running' ? (
              <button className="btn ghost" onClick={back}><ArrowLeft size={15} /> Edit brief</button>
            ) : (
              <span />
            )}
            <span className="spacer" />
            {!adv.ok && adv.reason && primaryLabel ? (
              <span className="muted" style={{ fontSize: '0.7812rem' }}>{adv.reason}</span>
            ) : needsWriter ? (
              <span className="muted" style={{ fontSize: '0.7812rem' }}>Needs AI: see above</span>
            ) : null}
            {s.step === 'review' &&
              (confirmRegen ? (
                <span className="row" style={{ gap: 6 }}>
                  <span className="muted" style={{ fontSize: '0.7812rem' }}>Replace this script?</span>
                  <button className="btn" onClick={rewrite}>
                    Yes, rewrite
                  </button>
                  <button className="btn ghost" onClick={() => setConfirmRegen(false)}>Keep</button>
                </span>
              ) : (
                <button className="btn" onClick={() => setConfirmRegen(true)} title="Discard these edits and write a fresh script">
                  <RefreshCw size={14} /> Regenerate
                </button>
              ))}
            {s.step === 'review' && adv.ok && <DrawnCost scenes={s.scenes} drawingStyle={s.brief.drawingStyle} workspaceId={s.workspaceId ?? workspaceId} compact />}
            {s.step === 'review' && isIdea(s) && (
              <button className="btn" disabled={!adv.ok} onClick={make} title="Make the video now, without watching a rough cut first">Assemble video</button>
            )}
            {s.step === 'rough' && changes && !roughIsCurrent(changes) && (
              <>
                <span className="muted" role="status" style={{ fontSize: '0.7812rem' }}>{roughChangesLine(changes)}</span>
                <button className="btn" disabled={!adv.ok} onClick={() => rough()}><RefreshCw size={14} /> Update the rough cut</button>
              </>
            )}
            {s.step === 'rough' && adv.ok && <MakeCost s={s} workspaceId={s.workspaceId ?? workspaceId} />}
            {primaryLabel && (
              <button className="btn primary" disabled={!adv.ok || needsWriter} onClick={next}>
                {primaryLabel} <ArrowRight size={15} />
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
