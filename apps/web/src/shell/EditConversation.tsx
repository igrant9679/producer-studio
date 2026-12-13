// Create new → Edit a conversation (roadmap step 16; plans/conversations.md on the reports branch). One recording with
// everybody in it, or a recording from each person's camera (and a sound recorder, if there was one), uploaded or
// picked from the library, becomes a project and the editor opens on the questions: /edit/:id?conversation=<assetId>,
// or ?cameras=<id>,<id>… (EditorPage; editor/Conversation.tsx does the rest).
import type { AssetRecord } from '@producer/core'
import clsx from 'clsx'
import { Check, Library, Upload, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { api, mediaUrl } from '../lib/api'
import { useSession } from '../lib/session'
import { toast, toastError } from '../lib/toast'
import { canvasFor, nameOf } from './EditRecording'
import { uploadFiles, waitForAssetReady } from './stores'
import { Modal, Spinner, Thumb, useAsync, useFilePicker } from './ui'
import { formatDuration } from './util'
import './edit-recording.css'

/** The most recordings of one conversation (the server's limit). */
export const CAMERAS = 6

export function EditConversationModal({ onClose }: { onClose: () => void }) {
  const navigate = useNavigate()
  const workspaceId = useSession((s) => s.workspaceId)
  const [recs, setRecs] = useState<AssetRecord[]>([])
  const [working, setWorking] = useState('')
  const [library, setLibrary] = useState(false)
  const [over, setOver] = useState(false)
  const add = (more: AssetRecord[]) => {
    const all = [...recs, ...more.filter((m) => !recs.some((r) => r.asset.id === m.asset.id))]
    if (all.length > CAMERAS) toast(`At most ${CAMERAS} recordings of one conversation`)
    setRecs(all.slice(0, CAMERAS))
  }
  const upload = async (files: File[]) => {
    const usable = files.filter((f) => /^(video|audio)\//.test(f.type))
    if (!workspaceId || !usable.length) return
    setWorking(usable.length === 1 ? 'Uploading your recording' : `Uploading ${usable.length} recordings`)
    try {
      add(await uploadFiles(workspaceId, usable))
    } finally {
      setWorking('')
    }
  }
  const open = async () => {
    if (!workspaceId) return
    try {
      setWorking(recs.length === 1 ? 'Getting your recording ready' : 'Getting your recordings ready')
      const ready: AssetRecord[] = []
      for (const r of recs) {
        const x = r.status === 'ready' ? r : await waitForAssetReady(r.asset.id)
        if (x.status === 'error') throw new Error(`${r.asset.name}: ${x.error ?? 'it couldn’t be read'}`)
        ready.push(x)
      }
      setWorking('Making the project')
      const first = ready.find((r) => r.asset.kind === 'video')!
      const res = await api.createProject({ workspaceId, name: nameOf(first.asset.name), ...canvasFor(first.asset) })
      onClose()
      const ids = ready.map((r) => encodeURIComponent(r.asset.id))
      navigate(`/edit/${res.summary.id}?${ids.length === 1 ? `conversation=${ids[0]}` : `cameras=${ids.join(',')}`}`)
    } catch (e) {
      toastError(e)
      setWorking('')
    }
  }
  const pick = useFilePicker('video/*,audio/*', true, (files) => void upload(files))
  if (library && workspaceId)
    return (
      <PickRecordings
        workspaceId={workspaceId}
        have={recs.map((r) => r.asset.id)}
        onClose={() => setLibrary(false)}
        onPick={(more) => {
          add(more)
          setLibrary(false)
        }}
      />
    )
  const hasVideo = recs.some((r) => r.asset.kind === 'video')
  return (
    <Modal
      title="Edit a conversation"
      subtitle="An interview or a podcast. Producer works out who speaks when, you name each person once, and it cuts to whoever is talking."
      onClose={onClose}
      width={560}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" disabled={!hasVideo || !!working} onClick={() => void open()}>{recs.length > 1 ? `Continue with ${recs.length} recordings` : 'Continue'}</button>
        </>
      }
    >
      {working ? (
        <div role="status" style={{ padding: '18px 0' }}>
          <p><Spinner /> {working}…</p>
          <p className="muted" style={{ fontSize: 13 }}>A long recording takes a little while.</p>
        </div>
      ) : (
        <>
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
              void upload(Array.from(e.dataTransfer.files))
            }}
          >
            <div className="ps-er-drop-icon"><Upload size={26} /></div>
            <strong>{recs.length ? 'Add another camera' : 'Drop your recording here'}</strong>
            <span className="muted">One video with everybody in it, or one from each camera. A separate sound recording can come too.</span>
            <div className="row" style={{ marginTop: 10 }}>
              <button className="btn primary" onClick={pick}><Upload size={15} /> Choose files</button>
              <button className="btn" onClick={() => setLibrary(true)}><Library size={15} /> From library</button>
            </div>
          </div>
          {recs.length > 0 && (
            <ul className="ps-ec-list" aria-label="Recordings">
              {recs.map((r) => (
                <li key={r.asset.id}>
                  <span className="ps-ec-name">{r.asset.name}</span>
                  <span className="muted">{r.asset.kind === 'audio' ? 'sound' : r.asset.duration ? formatDuration(r.asset.duration) : ''}</span>
                  <button className="btn sm ghost icon" aria-label={`Leave out ${r.asset.name}`} onClick={() => setRecs(recs.filter((x) => x !== r))}><X size={14} /></button>
                </li>
              ))}
            </ul>
          )}
          {recs.length > 0 && !hasVideo && <p className="muted">Add at least one video.</p>}
        </>
      )}
    </Modal>
  )
}

function PickRecordings({ workspaceId, have, onClose, onPick }: { workspaceId: string; have: string[]; onClose: () => void; onPick: (recs: AssetRecord[]) => void }) {
  const { data, loading, error, reload } = useAsync(() => api.assets(workspaceId), [workspaceId])
  const [sel, setSel] = useState<string[]>([])
  const list = (data ?? []).filter((a) => (a.asset.kind === 'video' || (a.asset.kind === 'audio' && a.origin === 'upload')) && a.status !== 'error' && !have.includes(a.asset.id))
  const room = CAMERAS - have.length
  const toggle = (id: string) => setSel((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < room ? [...s, id] : s))
  return (
    <Modal
      title="Choose your recordings"
      subtitle="One with everybody in it, or every camera’s."
      onClose={onClose}
      width={760}
      footer={
        <>
          <button className="btn ghost" onClick={onClose}>Back</button>
          <button className="btn primary" disabled={!sel.length} onClick={() => onPick(sel.map((id) => list.find((a) => a.asset.id === id)!))}>{sel.length > 1 ? `Add ${sel.length} recordings` : 'Add this recording'}</button>
        </>
      }
    >
      {error ? (
        <div className="ps-alert" role="alert">Couldn’t load this space’s recordings. <button className="btn sm" onClick={reload}>Retry</button></div>
      ) : loading ? (
        <div className="ps-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))' }}>
          {Array.from({ length: 6 }, (_, i) => <div key={i} className="skeleton" style={{ aspectRatio: '16/9' }} />)}
        </div>
      ) : !list.length ? (
        <div className="muted" style={{ padding: 30, textAlign: 'center' }}>No {have.length ? 'other ' : ''}recordings in this space yet. Go back and upload one.</div>
      ) : (
        <div className="ps-grid" role="group" aria-label="Recordings" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 14 }}>
          {list.map((a) => {
            const on = sel.includes(a.asset.id)
            return (
              <button key={a.asset.id} role="checkbox" aria-checked={on} className={clsx('ps-er-pick', on && 'on')} onClick={() => toggle(a.asset.id)}>
                <Thumb src={a.asset.kind === 'video' ? mediaUrl(a.asset.id, 'thumb') : undefined} seed={a.asset.id}>
                  {a.asset.duration ? <span className="ps-thumb-badge">{formatDuration(a.asset.duration)}</span> : null}
                  {on && <span className="ps-er-pick-check"><Check size={14} strokeWidth={3} /></span>}
                </Thumb>
                <span className="ps-er-pick-name">{a.asset.name}{a.asset.kind === 'audio' ? ' (sound)' : ''}</span>
              </button>
            )
          })}
        </div>
      )}
    </Modal>
  )
}
