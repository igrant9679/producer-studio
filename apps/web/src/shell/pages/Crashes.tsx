// Operator → Crashes (roadmap step 20b): the ways the app has broken in people's browsers, one line each.
import type { CrashGroup } from '@producer/core'
import { MESSAGE_LEFT_OUT } from '@producer/core'
import { Check, CircleCheck, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toastError } from '../../lib/toast'
import { EmptyState, Spinner } from '../ui'
import { relativeTime } from '../util'

const WHERE: Record<CrashGroup['where'], string> = {
  page: 'The page broke',
  editor: 'The editor broke',
  app: 'The whole app broke',
  background: 'Something failed behind the page',
}

const times = (n: number) => (n === 1 ? 'once' : `${n.toLocaleString('en-US')} times`)
const people = (n: number) => (n === 0 ? 'nobody signed in' : n === 1 ? '1 person' : `${n.toLocaleString('en-US')} people`)

export function Crashes() {
  const [items, setItems] = useState<CrashGroup[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<string>()
  const [busy, setBusy] = useState<string>()
  useEffect(() => {
    let alive = true
    opsApi.crashes().then((x) => alive && setItems(x), (e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [])
  async function mark(g: CrashGroup) {
    setBusy(g.id)
    try {
      const next = await opsApi.crashFixed(g.id, !g.fixedAt)
      setItems((cur) => cur?.map((x) => (x.id === g.id ? next : x)))
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(undefined)
    }
  }
  return (
    <>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        When a page breaks in somebody’s browser it is listed here: what went wrong and where in the code. It never holds what they typed, the names of their files or an address they were at. Each is kept for 90 days after the last time.
      </p>
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !items ? (
        <Spinner size={18} />
      ) : !items.length ? (
        <EmptyState icon={<CircleCheck size={24} />} title="No page has broken" body="When one does, it shows here." />
      ) : (
        <ul className="ps-activity" aria-label="Crashes, the ones to fix first">
          {items.map((g) => (
            <li key={g.id} className="ps-activity-item" style={g.fixedAt ? { opacity: 0.65 } : undefined}>
              <span className="ps-activity-text">
                <button className="ps-link" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? undefined : g.id)}>
                  {g.name}
                  {g.message === MESSAGE_LEFT_OUT ? '' : `: ${g.message}`}
                </button>{' '}
                <span className="muted">
                  · {times(g.times)} · {people(g.people)}
                  {g.fixedAt ? ' · marked fixed' : g.current ? '' : ' · only in an older version'}
                </span>
                <span className="ps-audit-meta">
                  {WHERE[g.where]} · {g.pages.join(', ')}
                  {g.place ? ` · ${g.place}` : ''}
                </span>
                {open === g.id && (
                  <div style={{ marginTop: 8 }}>
                    {g.message === MESSAGE_LEFT_OUT && <p className="muted" style={{ margin: '0 0 6px' }}>Its message was left out, because it could have held somebody’s text.</p>}
                    <p className="muted" style={{ margin: '0 0 6px' }}>Seen in {g.browsers.join(', ')}. First {relativeTime(g.firstAt)}.</p>
                    {g.trail.length > 0 && <pre className="mono" style={{ fontSize: '0.75rem', overflowX: 'auto', margin: '0 0 8px' }}>{g.trail.join('\n')}</pre>}
                    <button className="btn sm" disabled={busy === g.id} onClick={() => void mark(g)}>
                      {g.fixedAt ? <RotateCcw size={14} /> : <Check size={14} />} {g.fixedAt ? 'Not fixed' : 'Mark as fixed'}
                    </button>
                    {!g.fixedAt && <span className="muted" style={{ marginLeft: 8 }}>If the live version still breaks this way, it comes back.</span>}
                  </div>
                )}
              </span>
              <time dateTime={new Date(g.lastAt).toISOString()}>{relativeTime(g.lastAt)}</time>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
