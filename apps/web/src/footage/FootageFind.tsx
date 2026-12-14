// Find it in your footage (roadmap step 17): the moments of a space's clips whose picture shows what was typed, or where
// it is said. One list for the Library's media and the editor's media panel; what a moment opens or adds is theirs.
import { type FootageMoment, type FootageSearch, footageGaps, momentClock } from '@producer/core'
import clsx from 'clsx'
import { AudioLines, Loader2, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { api, mediaUrl } from '../lib/api'
import { toast, toastError } from '../lib/toast'
import './footage.css'

const DELAY_MS = 450
/** The shortest search worth looking for. */
export const FOOTAGE_MIN = 2

export interface FootageResults {
  found?: FootageSearch
  busy: boolean
  failed: boolean
}

/** Search a space's footage as someone types: after a pause, the search before given up. */
export function useFootageSearch(workspaceId: string | null | undefined, q: string): FootageResults {
  const term = q.trim()
  const [s, setS] = useState<FootageResults & { for?: string }>({ busy: false, failed: false })
  const key = workspaceId && term.length >= FOOTAGE_MIN ? `${workspaceId}:${term}` : undefined
  useEffect(() => {
    if (!key) return setS({ busy: false, failed: false })
    const ctl = new AbortController()
    setS((x) => ({ ...x, busy: true, failed: false }))
    const t = setTimeout(() => {
      api
        .searchFootage(workspaceId!, term, { signal: ctl.signal })
        .then((found) => !ctl.signal.aborted && setS({ found, busy: false, failed: false, for: key }))
        .catch(() => !ctl.signal.aborted && setS({ busy: false, failed: true, for: key }))
    }, DELAY_MS)
    return () => {
      clearTimeout(t)
      ctl.abort()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  // what was found for other words (or another space) isn't shown as if it were for these
  return key && s.for === key ? { found: s.found, busy: s.busy, failed: s.failed } : { busy: !!key, failed: false }
}

/** A moment's picture: the clip's thumbnail until its own frame has loaded. */
function MomentPicture({ m }: { m: FootageMoment }) {
  const [on, setOn] = useState(false)
  const [bad, setBad] = useState(false)
  const a = m.asset.asset
  if (a.kind === 'audio')
    return (
      <span className="ft-thumb">
        <span className="sound"><AudioLines size={22} /></span>
        <span className="ft-time">{momentClock(m.at)}</span>
      </span>
    )
  return (
    <span className="ft-thumb">
      {!bad && <img src={mediaUrl(a.id, 'thumb')} alt="" loading="lazy" onError={() => setBad(true)} />}
      {a.kind === 'video' && m.at > 0 && <video className={clsx(on && 'on')} src={`${mediaUrl(a.id, 'proxy')}#t=${m.at}`} muted playsInline preload="metadata" tabIndex={-1} aria-hidden onLoadedData={() => setOn(true)} />}
      {a.kind === 'video' && <span className="ft-time">{momentClock(m.at)}</span>}
    </span>
  )
}

const momentName = (m: FootageMoment) => `${m.asset.asset.name}${m.asset.asset.kind === 'image' ? '' : ` at ${momentClock(m.at)}`}`

export function FootageList({ r, q, narrow, names, onOpen, onAdd, canListen }: {
  r: FootageResults
  q: string
  /** The editor's side panel. */
  narrow?: boolean
  /** Clips found by name too (the Library's grid shows those already). */
  names?: boolean
  onOpen: (m: FootageMoment) => void
  onAdd?: (m: FootageMoment) => void
  /** May ask for clips to be transcribed. */
  canListen?: boolean
}) {
  const [asked, setAsked] = useState(0)
  const term = q.trim()
  const { found } = r
  const of = (why: FootageMoment['why']) => (found?.moments ?? []).filter((m) => m.why === why)
  const seen = of('seen')
  const said = of('said')
  const named = names ? of('named') : []
  const n = seen.length + said.length + named.length
  const gaps = found ? footageGaps(found) : ''

  async function listen() {
    const ids = found?.unheardIds ?? []
    setAsked(ids.length)
    try {
      for (const id of ids) await api.transcribe(id)
      toast(`Writing down what is said in ${ids.length === 1 ? 'a clip' : `${ids.length} clips`}. Search again when it’s done.`)
    } catch (e) {
      setAsked(0)
      toastError(e, 'Couldn’t start listening')
    }
  }

  const group = (title: string, list: FootageMoment[]) =>
    list.length > 0 && (
      <>
        <div className="ft-sub">{title}</div>
        <div className="ft-grid">
          {list.map((m) => (
            <div key={`${m.why}-${m.asset.asset.id}-${m.at}`} className="ft-card">
              <button type="button" className="ft-open" onClick={() => onOpen(m)} aria-label={`Watch ${momentName(m)}`} title={m.asset.asset.name}>
                <MomentPicture m={m} />
                <span className="ft-name">{m.asset.asset.name}</span>
                {m.snippet && <span className="ft-said">“{m.snippet}”</span>}
              </button>
              {onAdd && (
                <button type="button" className="ft-add" onClick={() => onAdd(m)} aria-label={`Add ${momentName(m)} at the playhead`} title="Add this shot at the playhead">
                  <Plus size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
      </>
    )

  return (
    <section className={clsx('ft', narrow && 'narrow')} aria-label="In your footage">
      <div className="ft-head">
        <h3>In your footage</h3>
        <span className="muted" role="status" style={{ fontSize: '0.75rem' }}>
          {r.busy ? (
            <><Loader2 size={12} className="spin" /> Looking…</>
          ) : r.failed ? (
            'The footage search isn’t available right now.'
          ) : n ? (
            `${n} ${n === 1 ? 'moment' : 'moments'}`
          ) : found ? (
            `Nothing shows or says “${term}”.`
          ) : null}
        </span>
      </div>
      {group('What it shows', seen)}
      {group('What is said', said)}
      {group('By name', named)}
      {gaps && !r.busy && (
        <p className="ft-note">
          <span>{gaps}</span>
          {canListen && !!found?.unheardIds.length && (
            <button type="button" className="btn sm" disabled={asked > 0} onClick={() => void listen()}>
              {asked ? 'Listening…' : found.unheardIds.length === 1 ? 'Listen to it' : `Listen to ${found.unheard > found.unheardIds.length ? `${found.unheardIds.length} of them` : 'them'}`}
            </button>
          )}
        </p>
      )}
    </section>
  )
}
