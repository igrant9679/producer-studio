// Results (roadmap step 19, Learn from results): how the videos sent to Publisher did, each beside its picture, against
// the usual of the same accounts; what the better ones have in common once there are enough; and what the AI that picks
// shorts is told of them. The rules are core/results.ts; the server asks Publisher and keeps its answer.
import { COMPARE_MIN, PATTERN_CHANCE, type NotCompared, type ResultAccount, type SpaceResults, type VideoResult, mainFigure, ratioLine, resultState } from '@producer/core'
import clsx from 'clsx'
import { ExternalLink, RefreshCw, Send, TrendingUp } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { networkName } from '../publisher/resultWords'
import { useIsDesktop } from '../system'
import { EmptyState, Spinner, Thumb, useAsync, useEditGate, usePageTitle } from '../ui'
import { formatDuration, relativeTime } from '../util'
import './results.css'

const nf = (n: number) => Math.round(n).toLocaleString('en-US')

/** Why a posted video isn't compared yet. */
export function whyNot(n: NotCompared): string | null {
  switch (n) {
    case 'early':
      return 'Compared once it has been out a week'
    case 'few':
      return `Compared once ${COMPARE_MIN} other videos on the same account have had a week`
    case 'no-numbers':
      return 'Publisher has no numbers from its first week'
    case 'old':
      return 'Out too long ago to compare with now'
    case 'not-posted':
      return null
  }
}

function Account({ a }: { a: ResultAccount }) {
  const name = networkName(a.network)
  const main = mainFigure(a.latest)
  const r = a.latest
  const parts = r
    ? [
        main && `${nf(main.value)} ${main.of}`,
        r.likes !== undefined && `${nf(r.likes)} likes`,
        r.comments !== undefined && `${nf(r.comments)} comments`,
        r.shares !== undefined && `${nf(r.shares)} shares`,
        r.saves !== undefined && `${nf(r.saves)} saves`,
      ].filter(Boolean)
    : []
  return (
    <li>
      <span className="ps-res-net">
        {a.link ? (
          <a href={a.link} target="_blank" rel="noreferrer" aria-label={`Open the post on ${name}`}>
            {name} <ExternalLink size={11} />
          </a>
        ) : (
          name
        )}
        {a.name && <span className="muted"> {a.name}</span>}
      </span>
      <span>{a.status === 'failed' ? 'Not posted: Publisher says why' : a.status !== 'posted' ? 'Not out yet' : parts.length ? parts.join(' · ') : 'Posted. No numbers yet: they take a day or so'}</span>
    </li>
  )
}

function Row({ v, now }: { v: VideoResult; now: number }) {
  const navigate = useNavigate()
  const r = v.results
  const ratio = v.compared && 'ratio' in v.compared ? v.compared.ratio : undefined
  const why = v.compared && 'not' in v.compared ? whyNot(v.compared.not) : null
  const posted = r?.accounts.map((a) => a.postedAt).filter((t): t is number => !!t)
  const when = posted?.length ? `out ${relativeTime(Math.min(...posted), now)}` : `sent ${relativeTime(v.sentAt, now)}`
  return (
    <li className="ps-res-row">
      <div className="ps-res-thumb">
        <Thumb src={`/api/media/${v.assetId}/thumb`} seed={v.projectId}>
          <span className="ps-thumb-badge">{formatDuration(v.seconds)}</span>
        </Thumb>
      </div>
      <div className="ps-res-main">
        <strong title={v.name}>{v.name}</strong>
        <span className="muted">
          <button type="button" className="ps-link" onClick={() => navigate(`/edit/${v.projectId}`)}>{v.projectName}</button> · {when}
        </span>
        {r && r.accounts.some((a) => a.status !== 'pending') ? (
          <ul className="ps-res-accounts">{r.accounts.map((a) => <Account key={`${a.network}:${a.account}`} a={a} />)}</ul>
        ) : (
          <span>{resultState(r, now)}{r?.state === 'scheduled' && r.scheduledAt && r.scheduledAt > now ? ` for ${new Date(r.scheduledAt).toLocaleString(undefined, { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })}` : ''}</span>
        )}
        {r?.missing && r.accounts.length > 0 && <span className="muted">No longer in Publisher: these are its last numbers.</span>}
      </div>
      <div className="ps-res-side">
        {ratio !== undefined ? <span className={clsx('ps-res-ratio', ratio >= 1.5 && 'well')}>{ratioLine(ratio)}</span> : why && <span className="muted">{why}</span>}
        <a className="btn sm ghost" href={v.url} target="_blank" rel="noreferrer" aria-label={`Open ${v.name} in Publisher`}><ExternalLink size={13} /> Publisher</a>
      </div>
    </li>
  )
}

function InCommon({ d }: { d: SpaceResults }) {
  const { have, need, patterns } = d.patterns
  return (
    <section className="ps-res-card" aria-labelledby="res-common">
      <h2 id="res-common">What your best ones have in common</h2>
      {have < need ? (
        <p>
          Too early to say: {have} of the {need} videos this needs {have === 1 ? 'has' : 'have'} a week of numbers to compare. With fewer, anything it said would mostly be luck.
        </p>
      ) : !patterns.length ? (
        <p>Nothing stands out among {have} videos. The differences there are could be luck, so none is claimed. This is looked at again as more go out.</p>
      ) : (
        <>
          <ul className="ps-res-patterns">
            {patterns.map((p) => (
              <li key={p.id}>
                <strong>{p.who}</strong> get {p.times}× what the others do <span className="muted">({p.count} against {p.others})</span>
              </li>
            ))}
          </ul>
          <p className="muted">From {have} videos. Luck alone would put something here for about 1 account in {Math.round(1 / PATTERN_CHANCE)}. It says what goes together, not why.</p>
        </>
      )}
    </section>
  )
}

function Told({ d, onTell, busy }: { d: SpaceResults; onTell: (on: boolean) => void; busy: boolean }) {
  const gate = useEditGate()
  return (
    <section className="ps-res-card" aria-labelledby="res-told">
      <h2 id="res-told">Picking your next shorts</h2>
      <label className="ps-res-tell" data-tip={gate.tip}>
        <input type="checkbox" checked={d.tell} disabled={busy || !gate.canEdit} onChange={(e) => onTell(e.target.checked)} /> Tell the AI that picks shorts which videos did well
      </label>
      {!d.tell ? (
        <p className="muted">It picks from what is said in the recording alone.</p>
      ) : d.told.length ? (
        <>
          <p className="muted">It is given these openings as a hint, for when two moments are equally strong:</p>
          <ul className="ps-res-told">
            {d.told.map((t, i) => (
              <li key={i}>“{t.hook ?? t.opening}” <span className="muted">{t.ratio}× the usual</span></li>
            ))}
          </ul>
        </>
      ) : (
        <p className="muted">There is nothing to tell it yet: no video under two minutes has had half as much again as the usual.</p>
      )}
    </section>
  )
}

export default function ResultsPage() {
  usePageTitle('Results')
  const desktop = useIsDesktop()
  const ws = useSession((s) => s.workspaceId)
  const { data, error, reload, setData } = useAsync(async () => (ws && !desktop ? api.spaceResults(ws) : undefined), [ws, desktop])
  const [asking, setAsking] = useState(false)
  const [saving, setSaving] = useState(false)
  const [best, setBest] = useState(false)
  const current = useRef(ws)
  current.current = ws
  const ask = useCallback(async () => {
    if (!ws) return
    setAsking(true)
    try {
      const d = await api.refreshSpaceResults(ws)
      if (current.current === ws) setData(d)
    } catch (e) {
      toastError(e)
    } finally {
      if (current.current === ws) setAsking(false)
    }
  }, [ws, setData])
  // an old answer is shown at once, and asked for again once
  const asked = useRef<string>()
  useEffect(() => {
    if (!data?.stale || !ws || asked.current === ws) return
    asked.current = ws
    void ask()
  }, [data, ws, ask])

  async function tell(on: boolean) {
    if (!ws) return
    setSaving(true)
    try {
      const d = await api.tellResults(ws, on)
      if (current.current === ws) setData(d)
    } catch (e) {
      toastError(e)
    } finally {
      setSaving(false)
    }
  }

  const rows = useMemo(() => {
    const list = data?.videos ?? []
    if (!best) return list
    const score = (v: VideoResult) => (v.compared && 'ratio' in v.compared ? v.compared.ratio : -1)
    return [...list].sort((a, b) => score(b) - score(a) || b.sentAt - a.sentAt)
  }, [data, best])
  const now = Date.now()

  return (
    <div className="ps-page">
      <div className="ps-page-head">
        <div>
          <span className="eyebrow">Results</span>
          <h1>How your videos did</h1>
          <p>The videos you sent to Publisher, with what each account reports. A video is compared with your others on the same account, each by its first week.</p>
        </div>
        <span className="spacer" />
        {data?.connected && data.videos.length > 0 && (
          <div className="ps-res-asked">
            <button type="button" className="btn" onClick={() => void ask()} disabled={asking}>{asking ? <Spinner size={14} /> : <RefreshCw size={14} />} {asking ? 'Asking Publisher…' : 'Check now'}</button>
            {data.at && <span className="muted">Last checked {relativeTime(data.at, now)}</span>}
          </div>
        )}
      </div>
      {desktop ? (
        <EmptyState icon={<TrendingUp size={24} />} title="Results are on the website" body="Videos go to Publisher from Producer Studio on the web, so how they did is shown there." />
      ) : error ? (
        <div className="ps-alert">Couldn’t load the results. <button type="button" className="btn sm" onClick={reload}>Retry</button></div>
      ) : !data ? (
        <div className="ps-exports">{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 92, borderRadius: 12 }} />)}</div>
      ) : !data.videos.length ? (
        data.connected ? (
          <EmptyState icon={<Send size={24} />} title="Nothing sent to Publisher yet" body="On a finished export, open Ready to post and press Send to Publisher. Once the post is approved there and goes out, its numbers appear here." action={<Link className="btn primary" to="/exports">Go to Exports</Link>} />
        ) : (
          <EmptyState icon={<TrendingUp size={24} />} title="Connect this space to Publisher" body="Publisher posts your videos and reads how each one does. A space owner connects it in Settings; after that, every video you send there shows its numbers here." action={<Link className="btn primary" to="/settings#publisher">Settings → Publisher</Link>} />
        )
      ) : (
        <>
          {!data.connected && <p className="ps-alert info" role="status">This space isn’t connected to Publisher any more, so these numbers stay as they are. <Link to="/settings#publisher">Settings → Publisher</Link></p>}
          {data.error && <p className="ps-alert" role="status">Publisher didn’t answer last time: {data.error}</p>}
          <div className="ps-res-cards">
            <InCommon d={data} />
            <Told d={data} onTell={(on) => void tell(on)} busy={saving} />
          </div>
          <div className="ps-res-bar">
            <h2>Videos</h2>
            <span className="spacer" />
            <select className="input" value={best ? 'best' : 'new'} onChange={(e) => setBest(e.target.value === 'best')} aria-label="Order">
              <option value="new">Newest first</option>
              <option value="best">Best first</option>
            </select>
          </div>
          <ul className="ps-res-list" aria-label="Videos sent to Publisher">{rows.map((v) => <Row key={v.exportId} v={v} now={now} />)}</ul>
        </>
      )}
    </div>
  )
}
