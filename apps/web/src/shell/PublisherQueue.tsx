// Coming up in Publisher (roadmap step 24c): what is really scheduled there, and what waits for approval, in place
// of the made-up scheduling calendar the Exports page had. Read only: posts are planned and approved in Publisher.
import type { PublisherQueue as Queue, PublisherQueueItem } from '@producer/core'
import { CalendarClock, ExternalLink, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { api } from '../lib/api'
import { Spinner } from './ui'

const NETWORK_NAMES: Record<string, string> = {
  instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', linkedin: 'LinkedIn', twitter: 'X', bluesky: 'Bluesky',
  tiktok: 'TikTok', youtube: 'YouTube', pinterest: 'Pinterest', reddit: 'Reddit', googlebusiness: 'Google Business',
  telegram: 'Telegram', snapchat: 'Snapchat', whatsapp: 'WhatsApp', discord: 'Discord',
}
export const networkName = (n: string) => NETWORK_NAMES[n] ?? n

/** The day a post goes out, in Publisher's time zone (that is where it is planned), as a heading. */
export function dayOf(at: number, timeZone: string, now = Date.now()): string {
  const key = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t)
  if (key(at) === key(now)) return 'Today'
  if (key(at) === key(now + 86_400_000)) return 'Tomorrow'
  return new Intl.DateTimeFormat(undefined, { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(at)
}
const timeOf = (at: number, timeZone: string) => new Intl.DateTimeFormat(undefined, { timeZone, hour: 'numeric', minute: '2-digit' }).format(at)

const isDesktop = () => !!(window as unknown as { producerDesktop?: unknown }).producerDesktop

export function PublisherQueue({ workspaceId, exportNames }: { workspaceId: string; exportNames: Record<string, string> }) {
  const [q, setQ] = useState<Queue | null | undefined>(undefined)
  const [busy, setBusy] = useState(false)
  async function load(fresh = false) {
    setBusy(true)
    try {
      setQ(await api.publisherQueue(workspaceId, fresh))
    } catch (e) {
      setQ({ connected: true, error: e instanceof Error ? e.message : String(e) })
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    setQ(undefined)
    void load()
  }, [workspaceId]) // eslint-disable-line react-hooks/exhaustive-deps

  if (q === undefined) return <section className="ps-section ps-q" aria-busy="true"><div className="ps-q-head"><CalendarClock size={16} /><h2>Coming up in Publisher</h2><Spinner size={14} /></div></section>
  if (!q || !q.connected) {
    if (isDesktop()) return null
    return (
      <section className="ps-section ps-q" aria-labelledby="q-title">
        <div className="ps-q-head"><CalendarClock size={16} /><h2 id="q-title">Coming up in Publisher</h2></div>
        <p className="ps-q-muted">Publisher plans and posts what you send it, and this shows what is coming up there. A space owner connects it in <Link to="/settings#publisher">Settings → Publisher</Link>.</p>
      </section>
    )
  }
  const head = (
    <div className="ps-q-head">
      <CalendarClock size={16} />
      <h2 id="q-title">Coming up in Publisher</h2>
      {'days' in q && <span className="ps-q-muted">The next {q.days} days, in {q.timeZone.replace(/_/g, ' ')} time</span>}
      <span className="spacer" />
      <button type="button" className="btn ghost sm" onClick={() => void load(true)} disabled={busy} aria-label="Ask Publisher again">{busy ? <Spinner size={12} /> : <RotateCcw size={13} />} Refresh</button>
      {'calendar' in q && <a className="btn sm" href={q.calendar} target="_blank" rel="noreferrer"><ExternalLink size={13} /> Publisher’s calendar</a>}
    </div>
  )
  if ('error' in q) return <section className="ps-section ps-q" aria-labelledby="q-title">{head}<p className="ps-alert warn" role="alert">{q.error}</p></section>

  const days: Array<{ day: string; items: PublisherQueueItem[] }> = []
  for (const p of q.scheduled) {
    const day = dayOf(p.at!, q.timeZone)
    const last = days[days.length - 1]
    if (last?.day === day) last.items.push(p)
    else days.push({ day, items: [p] })
  }
  const row = (p: PublisherQueueItem, when: string | null) => (
    <li key={p.id} className="ps-q-row">
      {when && <span className="ps-q-time">{when}</span>}
      <span className="ps-q-words">
        {p.words || <em className="ps-q-muted">No words</em>}
        <span className="ps-q-nets">
          {p.networks.map((n) => <span key={n} className="ps-q-net">{networkName(n)}</span>)}
          {p.exportId && <span className="ps-q-from">From Producer{exportNames[p.exportId] ? `: ${exportNames[p.exportId]}` : ''}</span>}
        </span>
      </span>
      <a className="btn ghost sm" href={p.url} target="_blank" rel="noreferrer" aria-label={`Open in Publisher: ${p.words || p.id}`}><ExternalLink size={13} /> Open</a>
    </li>
  )
  return (
    <section className="ps-section ps-q" aria-labelledby="q-title">
      {head}
      {!q.scheduled.length && !q.waiting.length && <p className="ps-q-muted">Nothing is scheduled in Publisher for the next {q.days} days, and nothing waits for approval there.</p>}
      {days.map((d) => (
        <div key={d.day} className="ps-q-day">
          <h3>{d.day}</h3>
          <ul>{d.items.map((p) => row(p, timeOf(p.at!, q.timeZone)))}</ul>
        </div>
      ))}
      {!!q.waiting.length && (
        <div className="ps-q-day">
          <h3>Waiting for approval in Publisher ({q.waiting.length})</h3>
          <ul>{q.waiting.map((p) => row(p, p.state === 'changes' ? 'Changes asked for' : p.at ? `${dayOf(p.at, q.timeZone)}, ${timeOf(p.at, q.timeZone)}` : 'No time yet'))}</ul>
        </div>
      )}
    </section>
  )
}
