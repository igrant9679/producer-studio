// New video → Edit my recording (Edit my recording, part 1c; plans/edit-my-recording.md on the reports branch). A
// recording of someone talking, uploaded or picked from the library, becomes a project the recording's own size with
// the recording on it, and the editor opens on the four steps (the cut, the sound, the look, captions):
// /edit/:id?recording=<assetId> (EditorPage puts it on the timeline and opens "Clean up this recording").
import type { AssetRecord } from '@producer/core'
import clsx from 'clsx'
import { Check, Circle, Library, Upload } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, mediaUrl } from '../lib/api'
import { useSession } from '../lib/session'
import { toastError } from '../lib/toast'
import { keepZoomsFor, type WaitingZoom } from '../editor/cursorZoomActions'
import { recorderDeps } from '../lib/recorder'
import { onboardingApi } from '../lib/studioApi'
import { RecordNow } from './RecordNow'
import { uploadFiles, waitForAssetReady } from './stores'
import { Modal, Progress, Spinner, Thumb, useAsync, useFilePicker } from './ui'
import { formatDuration } from './util'
import './edit-recording.css'

/** The project's canvas: the recording's own size (even numbers), else 1920 × 1080. */
export function canvasFor(a: Pick<AssetRecord['asset'], 'width' | 'height'>): { width: number; height: number } {
  const even = (n: number) => Math.max(2, Math.round(n / 2) * 2)
  return a.width && a.height ? { width: even(a.width), height: even(a.height) } : { width: 1920, height: 1080 }
}

export const nameOf = (file: string) => file.replace(/\.[a-z0-9]{2,5}$/i, '').trim().slice(0, 120) || 'My recording'

type Stage = { step: 'pick' } | { step: 'library' } | { step: 'record' } | { step: 'working'; message: string; progress?: number }

/** `start: 'record'` opens straight on the recorder (Home's Record yourself, step 28: the way in on a phone). */
export function EditRecordingModal({ onClose, start }: { onClose: () => void; /** 'sample': the one-minute sample recording (step 31a). */ start?: 'record' | 'sample' }) {
  const navigate = useNavigate()
  const workspaceId = useSession((s) => s.workspaceId)
  const [stage, setStage] = useState<Stage>(start === 'record' ? { step: 'record' } : start === 'sample' ? { step: 'working', message: 'Adding the sample recording' } : { step: 'pick' })
  const [over, setOver] = useState(false)
  const open = async (rec: AssetRecord) => {
    if (!workspaceId) return
    try {
      let ready = rec
      if (ready.status !== 'ready') {
        setStage({ step: 'working', message: 'Getting your recording ready' })
        ready = await waitForAssetReady(rec.asset.id)
      }
      if (ready.status === 'error') throw new Error(ready.error ?? 'The recording couldn’t be read')
      setStage({ step: 'working', message: 'Making the project' })
      const res = await api.createProject({ workspaceId, name: nameOf(ready.asset.name), ...canvasFor(ready.asset) })
      onClose()
      navigate(`/edit/${res.summary.id}?recording=${encodeURIComponent(ready.asset.id)}`)
    } catch (e) {
      toastError(e)
      setStage({ step: 'pick' })
    }
  }
  const upload = async (file: File, extra?: { zoom?: WaitingZoom }, recorded = false) => {
    if (!workspaceId) return false
    setStage({ step: 'working', message: 'Uploading your recording', progress: 0 })
    // step 28: its progress, and a lost connection said plainly (it carries on by itself)
    const [rec] = await uploadFiles(workspaceId, [file], {
      onProgress: (f) => setStage((s) => (s.step === 'working' && s.message.startsWith('Uploading') ? { ...s, progress: f } : s)),
      onWaiting: (w) =>
        setStage((s) => (s.step === 'working' && (s.message.startsWith('Uploading') || s.message.startsWith('Waiting')) ? { ...s, message: w ? 'Waiting for a connection. The upload carries on by itself when you’re back online' : 'Uploading your recording' } : s)),
    })
    if (!rec) {
      // a recording stays on this device until it is up: back to the recorder, where Use this recording carries on
      // with the parts already sent (step 28)
      if (recorded) toastError(new Error('The upload stopped. Your recording is kept on this device: use it again to carry on from where it stopped.'))
      setStage(recorded ? { step: 'record' } : { step: 'pick' })
      return false
    }
    if (extra?.zoom) keepZoomsFor(rec.asset.id, extra.zoom)
    await open(rec)
    return true
  }
  const pick = useFilePicker('video/*', false, (files) => files[0] && void upload(files[0]))
  // the sample recording: added to the Library (once), then opened like any other
  const sampleAsked = useRef(false)
  useEffect(() => {
    if (start !== 'sample' || !workspaceId || sampleAsked.current) return
    sampleAsked.current = true
    onboardingApi.sampleRecording(workspaceId).then(open, (e) => {
      toastError(e)
      setStage({ step: 'pick' })
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [start, workspaceId])
  if (stage.step === 'record' && workspaceId) return <RecordNow workspaceId={workspaceId} onBack={() => setStage({ step: 'pick' })} onUse={(f, x) => upload(f, x, true)} />
  if (stage.step === 'library' && workspaceId) return <PickRecording workspaceId={workspaceId} onClose={() => setStage({ step: 'pick' })} onPick={(rec) => void open(rec)} />
  return (
    <Modal
      title="Edit my recording"
      subtitle="A recording of you talking, with your own voice and face. Producer cuts the mistakes and pauses, polishes the voice, gives it a look and adds captions; you say yes at each step."
      onClose={onClose}
      width={560}
      footer={<button className="btn ghost" onClick={onClose}>Cancel</button>}
    >
      {stage.step === 'working' ? (
        <div role="status" style={{ padding: '18px 0' }}>
          <p><Spinner /> {stage.message}…</p>
          {stage.progress !== undefined && <Progress value={stage.progress} />}
          <p className="muted" style={{ fontSize: 13 }}>The editor opens on the recording when it is ready. A long recording takes a little while.</p>
        </div>
      ) : (
        <div
          className={clsx('ps-er-drop', over && 'over')}
          onDragOver={(e) => {
            e.preventDefault()
            setOver(true)
          }}
          onDragLeave={() => setOver(false)}
          onDrop={(e) => {
            e.preventDefault()
            setOver(false)
            const f = Array.from(e.dataTransfer.files).find((x) => x.type.startsWith('video/'))
            if (f) void upload(f)
          }}
        >
          <div className="ps-er-drop-icon"><Upload size={26} /></div>
          <strong>Drop your recording here</strong>
          <span className="muted">One video: MP4, MOV or WebM</span>
          <div className="row" style={{ marginTop: 10 }}>
            <button className="btn primary" onClick={pick}><Upload size={15} /> Choose a video</button>
            <button className="btn" onClick={() => setStage({ step: 'library' })}><Library size={15} /> From library</button>
            {recorderDeps.available() && <button className="btn" onClick={() => setStage({ step: 'record' })}><Circle size={13} fill="currentColor" color="#e5484d" /> Record now</button>}
          </div>
        </div>
      )}
    </Modal>
  )
}

export function PickRecording({ workspaceId, onClose, onPick, action = 'Edit this recording' }: { workspaceId: string; onClose: () => void; onPick: (rec: AssetRecord) => void; action?: string }) {
  const { data, loading, error, reload } = useAsync(() => api.assets(workspaceId, 'video'), [workspaceId])
  const [sel, setSel] = useState<string | null>(null)
  const list = (data ?? []).filter((a) => a.asset.kind === 'video' && a.status !== 'error')
  const chosen = list.find((a) => a.asset.id === sel)
  return (
    <Modal
      title="Choose your recording"
      subtitle="A video you’ve already uploaded to this space."
      onClose={onClose}
      width={760}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Back</button>
          <button className="btn primary" disabled={!chosen} onClick={() => chosen && onPick(chosen)}>{action}</button>
        </>
      }
    >
      {error ? (
        <div className="ps-alert" role="alert">Couldn’t load this space’s videos. <button className="btn sm" onClick={reload}>Retry</button></div>
      ) : loading ? (
        <div className="ps-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '16/9' }} />)}
        </div>
      ) : !list.length ? (
        <div className="muted" style={{ padding: 30, textAlign: 'center' }}>No videos in this space yet. Go back and upload one.</div>
      ) : (
        <div className="ps-grid" role="radiogroup" aria-label="Recording" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>
          {list.map((a) => (
            <button key={a.asset.id} role="radio" aria-checked={sel === a.asset.id} className={clsx('ps-er-pick', sel === a.asset.id && 'on')} onClick={() => setSel(a.asset.id)} onDoubleClick={() => onPick(a)}>
              <Thumb src={mediaUrl(a.asset.id, 'thumb')} seed={a.asset.id}>
                {a.asset.duration ? <span className="ps-thumb-badge">{formatDuration(a.asset.duration)}</span> : null}
                {sel === a.asset.id && <span className="ps-er-pick-check"><Check size={14} strokeWidth={3} /></span>}
              </Thumb>
              <span className="ps-er-pick-name">{a.asset.name}</span>
            </button>
          ))}
        </div>
      )}
    </Modal>
  )
}
