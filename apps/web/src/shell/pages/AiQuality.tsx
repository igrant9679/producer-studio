// Operator → AI quality (roadmap step 44): how good what the AI makes is, measured on real recordings. Each part has a
// pass mark set beforehand. Code answers what it can; the rest are questions with a rule, shown beside what was really
// said, answered here. One recording at a time, each with its cost, within one limit for the whole of it.
import { SCORE_PARTS, SCORE_TRIAL, currentRuns, partScores, sameScoring, scoreBlocked, scoreEstimate, scoreLine, type PartScore, type ScoreItem, type ScoreOnly, type ScoreRun, type ScoreView } from '@producer/core'
import { CheckCircle2, CircleHelp, Gauge, Square, Upload, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toast, toastError } from '../../lib/toast'
import { uploadFiles, waitForAssetReady } from '../stores'
import { Progress, Spinner } from '../ui'
import { relativeTime } from '../util'
import './aiQuality.css'

const money = (usd: number) => `$${usd.toFixed(2)}`
const RESULT: Record<PartScore['result'], string> = { good: 'Good enough', weak: 'Weak', waiting: 'Waiting for answers', none: 'Not scored yet' }
const partOf = (id: string) => SCORE_PARTS.find((p) => p.id === id)!

export function AiQuality() {
  const [v, setV] = useState<ScoreView>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.score().then((x) => { setV(x); setError(undefined) }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => void load(), [])
  // while one is scored, look again every few seconds
  useEffect(() => {
    if (!v?.running) return
    const t = setTimeout(() => void load(), 4000)
    return () => clearTimeout(t)
  }, [v])
  const act: Act = async (f, said) => {
    setBusy(true)
    try {
      setV(await f())
      if (said) toast(said)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  if (error && !v) return <div className="ps-alert" role="alert">Couldn’t load the scores: {error}</div>
  if (!v) return <Spinner size={18} />
  const waiting = v.runs.flatMap((run) => run.items.filter((i) => i.ok === null).map((item) => ({ run, item })))
  return (
    <section aria-labelledby="ps-score-title" className="ps-score">
      <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          <h2 id="ps-score-title" className="ps-h2">How good is the AI?</h2>
          <p className="muted">
            The nightly rehearsal checks that things work. This checks that what they make is good, on real recordings. Code answers what it can; the rest are questions for you, each with a rule.
          </p>
          <p className="muted">{money(v.spentUsd)} of the {money(v.limitUsd)} for all of it is spent.</p>
        </div>
        {v.running && <button className="btn" disabled={busy} onClick={() => void act(opsApi.stopScore)}><Square size={13} /> Stop</button>}
      </div>
      {v.off && <div className="ps-alert" role="note">{v.off}</div>}
      {v.running && (
        <div className="card ps-score-running" role="status">
          <span className="row" style={{ gap: 8 }}><Spinner size={14} /> <strong>{v.running.name}</strong> {v.running.doing}…</span>
          <Progress value={-1} />
          <span className="muted">Started {relativeTime(v.running.since)}. You can leave this page.</span>
        </div>
      )}
      <Parts runs={currentRuns(v.runs)} />
      {waiting.length > 0 && (
        <div className="ps-score-ask">
          <h3>{waiting.length === 1 ? '1 question for you' : `${waiting.length} questions for you`}</h3>
          <Question key={`${waiting[0]!.run.id}/${waiting[0]!.item.id}`} {...waiting[0]!} busy={busy} act={act} />
        </div>
      )}
      {v.enabled && <Recordings v={v} busy={busy} act={act} />}
      {v.runs.map((r) => <Run key={r.id} r={r} busy={busy} act={act} />)}
    </section>
  )
}

type Act = (f: () => Promise<ScoreView>, said?: string) => Promise<void>

function Parts({ runs }: { runs: ScoreRun[] }) {
  if (!runs.length) return null
  return (
    <div className="card ps-score-parts">
      <p><strong>{scoreLine(runs)}</strong></p>
      <div className="ps-score-scroll">
        <table>
          <thead><tr><th scope="col">Part</th><th scope="col">What is measured</th><th scope="col">Right</th><th scope="col">Needed</th><th scope="col">Result</th></tr></thead>
          <tbody>
            {partScores(runs).map((p) => (
              <tr key={p.part}>
                <th scope="row">{partOf(p.part).title}</th>
                <td>{partOf(p.part).measure}</td>
                <td>{p.answered ? `${p.right} of ${p.answered}` : '–'}{p.waiting > 0 && <span className="muted"> ({p.waiting} waiting)</span>}</td>
                <td>{Math.round(p.pass * 100)}%</td>
                <td className={`ps-score-${p.result}`}>{RESULT[p.result]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** The recordings: Producer's three, and the operator's own. */
function Recordings({ v, busy, act }: { v: ScoreView; busy: boolean; act: Act }) {
  const [doing, setDoing] = useState<string>()
  const [only, setOnly] = useState<ScoreOnly>()
  const [trial, setTrial] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  async function add(f: File | undefined) {
    if (!f || !v.spaceId) return
    setDoing('Uploading')
    try {
      const [rec] = await uploadFiles(v.spaceId, [f], { onProgress: (p) => setDoing(`Uploading, ${Math.round(p * 100)}%`) })
      if (!rec) throw new Error('The upload stopped. Try again.')
      setDoing('Getting it ready')
      if (rec.status !== 'ready') await waitForAssetReady(rec.asset.id)
      await act(opsApi.score, 'Your recording can be scored now')
    } catch (e) {
      toastError(e)
    } finally {
      setDoing(undefined)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <div className="card ps-score-recs">
      <h3>The recordings</h3>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <label>Score <select className="input" value={only ?? 'all'} onChange={(e) => setOnly(e.target.value === 'all' ? undefined : (e.target.value as ScoreOnly))}>
          <option value="all">everything</option>
          <option value="words">the words only, no drawings</option>
          <option value="drawn">the drawn scene only</option>
        </select></label>
        <label>with <select className="input" value={trial ? 'trial' : 'now'} onChange={(e) => setTrial(e.target.value === 'trial')}>
          <option value="now">the AI Producer uses</option>
          <option value="trial">{SCORE_TRIAL.name}, to try it</option>
        </select></label>
      </div>
      <ul>
        {v.materials.map((m) => {
          const usd = only ? scoreEstimate(m.seconds, m.own, only) : m.usd
          const run = v.runs.find((r) => sameScoring(r, { material: m.id, only, ...(trial ? { trial: SCORE_TRIAL.model } : {}) }))
          const blocked = scoreBlocked({ ...m, usd }, v)
          return (
            <li key={m.id}>
              <div>
                <strong>{m.name}</strong> <span className="muted">{m.own ? 'Yours, ' : ''}{m.seconds} seconds{run ? `. Scored ${relativeTime(run.at)} for ${money(run.usd)}` : ''}</span>
                {blocked && <p className="muted">{blocked}</p>}
              </div>
              <button className="btn sm" disabled={busy || !!v.running || !!blocked || (only === 'drawn' && m.own)} onClick={() => void act(() => opsApi.runScore(m.id, { ...(only ? { only } : {}), ...(trial ? { trial } : {}) }))} aria-label={`Score ${m.name}`}>
                <Gauge size={13} /> {run ? 'Score it again' : 'Score it'} (about {money(usd)})
              </button>
            </li>
          )
        })}
      </ul>
      <p className="muted">Your own recordings make the scores worth more: a few minutes of somebody talking, as you would really use Producer.</p>
      <input ref={input} type="file" accept="video/*" hidden aria-label="Your recording’s file" onChange={(e) => void add(e.target.files?.[0])} />
      <button className="btn sm" disabled={!!doing} onClick={() => input.current?.click()}>{doing ? <Spinner size={13} /> : <Upload size={13} />} {doing ? `${doing}…` : 'Add your own recording'}</button>
    </div>
  )
}

/** One question: what the AI made, what was said, the rule, and yes or no. */
function Question({ run, item, busy, act }: { run: ScoreRun; item: ScoreItem; busy: boolean; act: Act }) {
  const [note, setNote] = useState(item.note ?? '')
  const answer = (ok: boolean) => void act(() => opsApi.answerScore(run.id, item.id, ok, note))
  return (
    <div className="card ps-score-q">
      <p className="muted">{partOf(item.part).title}, {run.name}</p>
      <h4>{item.what}</h4>
      <p><strong>The rule:</strong> {partOf(item.part).rule}</p>
      <Evidence run={run} item={item} />
      <label>A remark, if you like
        <input className="input" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
      </label>
      <div className="row" style={{ gap: 8 }}>
        <button className="btn" disabled={busy} onClick={() => answer(true)}><CheckCircle2 size={14} /> Yes</button>
        <button className="btn" disabled={busy} onClick={() => answer(false)}><XCircle size={14} /> No</button>
      </div>
    </div>
  )
}

function Evidence({ run, item }: { run: ScoreRun; item: ScoreItem }) {
  return (
    <div className="ps-score-evidence">
      {item.picture && <img src={`/api/operator/score/${run.id}/${item.id}/picture`} alt={item.part === 'drawn' ? 'Six frames of the scene' : 'What was drawn'} loading="lazy" />}
      {item.made && <div><h5>What the AI made</h5><p>{item.made}</p></div>}
      {item.said && <div><h5>What was said</h5><p>{item.said}</p></div>}
      {item.detail && <p className="muted">{item.detail}</p>}
    </div>
  )
}

function Run({ r, busy, act }: { r: ScoreRun; busy: boolean; act: Act }) {
  return (
    <details className="card ps-score-run">
      <summary>
        <strong>{r.name}</strong> <span className="muted">{r.only === 'words' ? 'words only, ' : r.only ? 'drawn scene only, ' : ''}{r.trial ? `tried on ${r.trial === SCORE_TRIAL.model ? SCORE_TRIAL.name : r.trial}, not in the totals, ` : ''}{relativeTime(r.at)}, {money(r.usd)}, {Math.max(1, Math.round(r.ms / 60_000))} min</span>
      </summary>
      {r.stopped && <p className="ps-score-bad" role="note"><XCircle size={13} aria-hidden /> It stopped before the end: {r.stopped}</p>}
      {r.failed.map((f) => <p key={f.part + f.error} className="ps-score-bad"><XCircle size={13} aria-hidden /> {partOf(f.part).title} couldn’t be scored: {f.error}</p>)}
      {r.shortsAgree != null && <p>Two pickings of shorts agreed on {Math.round(r.shortsAgree * 100)}% of the time chosen.</p>}
      {!!r.models?.length && <p className="muted">Made with {r.models.join(' and ')}.</p>}
      <ul>
        {r.items.map((i) => (
          <li key={i.id}>
            {i.ok === null ? <CircleHelp size={14} aria-label="Waiting" /> : i.ok ? <CheckCircle2 size={14} aria-label="Yes" className="ps-score-good" /> : <XCircle size={14} aria-label="No" className="ps-score-weak" />}
            <details>
              <summary>{i.what} <span className="muted">{i.by === 'code' ? 'checked by code' : i.ok === null ? 'a question' : 'answered by a person'}</span></summary>
              <Evidence run={r} item={i} />
              {i.note && <p>“{i.note}”</p>}
              {i.by === 'person' && i.ok !== null && <button className="btn sm" disabled={busy} onClick={() => void act(() => opsApi.answerScore(r.id, i.id, null))}>Ask me again</button>}
            </details>
          </li>
        ))}
      </ul>
    </details>
  )
}
