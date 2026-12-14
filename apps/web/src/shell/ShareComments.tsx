// Comments on the share page (E-22), when the link allows them: visitors read the team's threads, jump to their
// moments, and leave their own at the video's current time (optionally on a point of the frame) with their name.
import type { ReviewComment } from '@producer/core'
import { COMMENT_MAX, COMMENT_NAME_MAX, threadsOf } from '@producer/core'
import { MapPin, MessageSquare } from 'lucide-react'
import { useEffect, useId, useMemo, useState, type RefObject } from 'react'
import { create } from 'zustand'
import { shareApi } from '../lib/collabApi'
import { clock, CommentPins, CommentThreadView } from './components/CommentThreads'
import { Spinner } from './ui'

interface ShareCommentState {
  list: ReviewComment[]
  picking: boolean
  point?: { x: number; y: number }
  /** The visitor's name, for notes and for their answer (ShareDecision.tsx). */
  name: string
  /** SharedPage.video: what is on the page, sent with every note and answer. */
  video?: string
  /** Notes left on this visit. */
  left: number
  set: (p: Partial<ShareCommentState>) => void
}

/** Shared by the list under the video and the pins over it. */
export const useShareComments = create<ShareCommentState>((set) => ({ list: [], picking: false, name: '', left: 0, set: (p) => set(p) }))

const NAME_KEY = 'ps.share.name'

const readName = () => {
  try {
    return localStorage.getItem(NAME_KEY) ?? ''
  } catch {
    return ''
  }
}

/** Kept in this browser for the next video they're sent. */
export function keepName(name: string) {
  try {
    localStorage.setItem(NAME_KEY, name.trim())
  } catch {
    /* this visit only */
  }
}

/** A page opens: whose name, and nothing left over from another link. */
/** The link shows a newer version than this page does: nothing more can be said about the old one here. */
export const isNewVersion = (e: unknown) => !!((e as { body?: { details?: { newVersion?: boolean } } })?.body?.details?.newVersion)

export function ShareError({ error }: { error: unknown }) {
  if (!error) return null
  return (
    <div className="ps-field-err" role="alert">
      {error instanceof Error ? error.message : String(error)}
      {isNewVersion(error) && <> <button type="button" className="btn sm" onClick={() => location.reload()}>Load the new version</button></>}
    </div>
  )
}

export function startShareNotes() {
  useShareComments.setState({ list: [], point: undefined, picking: false, left: 0, video: undefined, name: readName() })
}

export async function loadShareComments(token: string, key?: string) {
  const list = await shareApi.comments(token, key)
  useShareComments.setState({ list })
}

/** One name for the notes and the answer, wherever on the page it is typed. */
export function ShareName() {
  const id = useId()
  const name = useShareComments((s) => s.name)
  return (
    <div className="ps-cm-compose-row">
      <label className="label" htmlFor={id} style={{ margin: 0 }}>Your name</label>
      <input id={id} className="input ps-inline-input" value={name} maxLength={COMMENT_NAME_MAX} autoComplete="name" onChange={(e) => useShareComments.setState({ name: e.target.value })} onBlur={() => name.trim() && keepName(name)} style={{ maxWidth: 220 }} />
    </div>
  )
}

/** The video's current time, kept up to date. */
function useVideoTime(video: RefObject<HTMLVideoElement>): number {
  const [t, setT] = useState(0)
  useEffect(() => {
    const v = video.current
    if (!v) return
    const on = () => setT(v.currentTime || 0)
    v.addEventListener('timeupdate', on)
    v.addEventListener('seeked', on)
    return () => {
      v.removeEventListener('timeupdate', on)
      v.removeEventListener('seeked', on)
    }
  }, [video])
  return t
}

export function ShareCommentPins({ video }: { video: RefObject<HTMLVideoElement> }) {
  const list = useShareComments((s) => s.list)
  const picking = useShareComments((s) => s.picking)
  const point = useShareComments((s) => s.point)
  const time = useVideoTime(video)
  const threads = useMemo(() => threadsOf(list), [list])
  return <CommentPins threads={threads} time={time} picking={picking} point={point} onPick={(p) => useShareComments.getState().set({ point: p, picking: false })} />
}

/** `named`: the name is asked for above, with the answer. */
export function ShareComments({ token, shareKey, video, named }: { token: string; shareKey?: string; video: RefObject<HTMLVideoElement>; named?: boolean }) {
  const id = useId()
  const list = useShareComments((s) => s.list)
  const point = useShareComments((s) => s.point)
  const picking = useShareComments((s) => s.picking)
  const set = useShareComments((s) => s.set)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<unknown>()
  const name = useShareComments((s) => s.name)
  const [text, setText] = useState('')
  const [pinned, setPinned] = useState(true)
  const [busy, setBusy] = useState(false)
  const time = useVideoTime(video)
  const threads = useMemo(() => threadsOf(list), [list])

  useEffect(() => {
    let alive = true
    loadShareComments(token, shareKey)
      .catch((e) => alive && setError(e))
      .finally(() => alive && setLoading(false))
    return () => {
      alive = false
    }
  }, [token, shareKey])

  const seek = (t: number) => {
    const v = video.current
    if (!v) return
    v.currentTime = t
    v.pause()
  }

  async function post(body: string, parentId?: string) {
    const who = name.trim()
    if (!who) throw new Error('Add your name first')
    keepName(who)
    const at = video.current?.currentTime ?? time
    const c = await shareApi.addComment(token, { body, name: who, ...(useShareComments.getState().video ? { video: useShareComments.getState().video } : {}), ...(parentId ? { parentId } : pinned ? { at, ...(point ?? {}) } : {}) }, shareKey)
    const now = useShareComments.getState()
    set({ list: [...now.list, c], ...(parentId ? {} : { point: undefined, left: now.left + 1 }) })
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault()
    if (!text.trim()) return
    setBusy(true)
    setError(undefined)
    try {
      await post(text.trim())
      setText('')
    } catch (e2) {
      setError(e2)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="ps-share-comments" aria-labelledby={`${id}-h`}>
      <h2 id={`${id}-h`}>
        <MessageSquare size={16} aria-hidden="true" /> {named ? 'Notes' : 'Comments'}
      </h2>
      <form className="ps-cm-compose" onSubmit={submit} aria-label="Add a comment">
        {!named && <ShareName />}
        <label className="ps-cm-sr" htmlFor={`${id}-body`}>Comment</label>
        <textarea id={`${id}-body`} className="input" rows={3} maxLength={COMMENT_MAX} placeholder="What should change here?" value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && (e.ctrlKey || e.metaKey) && void submit(e)} />
        <div className="ps-cm-compose-row">
          <label className="ps-share-check" style={{ margin: 0 }}>
            <input type="checkbox" checked={pinned} onChange={(e) => setPinned(e.target.checked)} /> At {clock(time)}
          </label>
          <button type="button" className="btn sm ghost" aria-pressed={picking || !!point} disabled={!pinned} onClick={() => set(point ? { point: undefined } : { picking: !picking })}>
            <MapPin size={12} /> {point ? 'Remove the point' : picking ? 'Click the video…' : 'Point at the frame'}
          </button>
          <span className="spacer" />
          <button type="submit" className="btn sm primary" disabled={busy || !text.trim() || !name.trim()}>{busy && <Spinner size={12} />} {named ? 'Add note' : 'Comment'}</button>
        </div>
        {named && !!text.trim() && !name.trim() && <p className="muted" style={{ margin: 0 }}>Add your name above first.</p>}
        <ShareError error={error} />
      </form>
      {loading ? (
        <Spinner size={18} />
      ) : threads.length ? (
        <ul className="ps-cm-list" aria-label="Comment threads">
          {threads.map((t) => (
            <CommentThreadView key={t.id} thread={t} active={t.at !== undefined && Math.abs(t.at - time) < 1} actions={{ onSeek: seek, onReply: (body) => post(body, t.id) }} />
          ))}
        </ul>
      ) : (
        <p className="muted">{named ? 'No notes yet.' : 'No comments yet.'} Pause where something should change and say what.</p>
      )}
    </section>
  )
}
