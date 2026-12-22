// Operator → Demo videos (roadmap step 38): five short videos of Producer doing its main jobs, made by the server
// pressing Producer's own buttons. Make one, or all; watch and download each with its poster and pictures; choose which
// ones the first screen of a new space links to. Three of them need a recording of somebody talking, who agrees to be
// in an advertisement: chosen here, with the words to say. Nothing goes on the website from here.
import { DEMO_TALK, demoBlocked, type DemoRow, type DemosView } from '@producer/core'
import { CheckCircle2, Clapperboard, Download, ExternalLink, RefreshCw, Square, Upload, XCircle } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { opsApi } from '../../lib/opsApi'
import { toast, toastError } from '../../lib/toast'
import { uploadFiles, waitForAssetReady } from '../stores'
import { Progress, Spinner } from '../ui'
import { formatBytes, relativeTime } from '../util'
import './demos.css'

const money = (usd: number) => `$${usd.toFixed(2)}`
const file = (id: string, name: string, download = false, at = 0) => `/api/operator/demos/${id}/${name}?v=${at}${download ? '&download=1' : ''}`

export function DemoVideos() {
  const [v, setV] = useState<DemosView>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.demos().then((x) => { setV(x); setError(undefined) }, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => void load(), [])
  // while one is made, look again every few seconds
  useEffect(() => {
    if (!v?.running) return
    const t = setTimeout(() => void load(), 4000)
    return () => clearTimeout(t)
  }, [v])
  async function act(f: () => Promise<DemosView>, said?: string) {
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
  if (error && !v) return <div className="ps-alert" role="alert">Couldn’t load the demo videos: {error}</div>
  if (!v) return <Spinner size={18} />
  const ready = v.demos.filter((d) => !demoBlocked(d, v))
  const due = ready.filter((d) => !d.made || d.changed)
  const running = v.running
  const total = (ds: DemoRow[]) => money(ds.reduce((n, d) => n + d.usd, 0))
  return (
    <section aria-labelledby="ps-demos-title">
      <div className="row" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div style={{ flex: 1, minWidth: 280 }}>
          <h2 id="ps-demos-title" className="ps-h2">Demo videos</h2>
          <p className="muted">
            Producer makes these itself: it does each job in its own space, pressing its own buttons, records the screen and cuts the video. Nothing goes on the website from here: download the ones you like and
            put them there.
          </p>
          <p className="muted">{money(v.monthUsd)} of this month’s {money(v.capUsd)} for their AI is spent.</p>
        </div>
        {running ? (
          <button className="btn" disabled={busy} onClick={() => void act(opsApi.stopDemos)}><Square size={13} /> Stop</button>
        ) : (
          <button className="btn primary" disabled={busy || !v.enabled || !due.length} onClick={() => void act(() => opsApi.makeDemos(due.map((d) => d.id)))}>
            <Clapperboard size={15} /> {due.length === v.demos.length ? 'Make all five' : due.length ? `Make the ${due.length === 1 ? 'one' : due.length} that ${due.length === 1 ? 'needs' : 'need'} it` : 'All made'}
            {due.length > 0 && ` (about ${total(due)})`}
          </button>
        )}
      </div>
      {v.off && <div className="ps-alert" role="note">{v.off}</div>}
      {running && (
        <div className="card ps-demo-running" role="status">
          <span className="row" style={{ gap: 8 }}><Spinner size={14} /> <strong>{v.demos.find((d) => d.id === running.id)?.title}</strong> {running.doing}…</span>
          <Progress value={-1} />
          <span className="muted">Started {relativeTime(running.since)}.{running.waiting.length > 0 && ` ${running.waiting.length} more after it.`} You can leave this page.</span>
        </div>
      )}
      {v.enabled && <TheRecording v={v} busy={busy || !!running} act={act} />}
      <ul className="ps-demos">
        {v.demos.map((d) => <Demo key={d.id} d={d} v={v} busy={busy} act={act} />)}
      </ul>
    </section>
  )
}

type Act = (f: () => Promise<DemosView>, said?: string) => Promise<void>

/** The recording three of the demos use, and the words to say in it. */
function TheRecording({ v, busy, act }: { v: DemosView; busy: boolean; act: Act }) {
  const [agreed, setAgreed] = useState(false)
  const [doing, setDoing] = useState<string>()
  const input = useRef<HTMLInputElement>(null)
  async function use(f: File | undefined) {
    if (!f || !v.spaceId) return
    setDoing('Uploading')
    try {
      const [rec] = await uploadFiles(v.spaceId, [f], { onProgress: (p) => setDoing(`Uploading, ${Math.round(p * 100)}%`) })
      if (!rec) throw new Error('The upload stopped. Try again.')
      setDoing('Getting it ready')
      if (rec.status !== 'ready') await waitForAssetReady(rec.asset.id)
      await act(() => opsApi.demoRecording(rec.asset.id), 'The demos will use this recording')
    } catch (e) {
      toastError(e)
    } finally {
      setDoing(undefined)
      setAgreed(false)
      if (input.current) input.current.value = ''
    }
  }
  return (
    <div className="card ps-demo-rec">
      <h3>The recording</h3>
      <p>
        {v.recording ? (
          <><CheckCircle2 size={14} aria-hidden style={{ color: 'var(--green)' }} /> <strong>{v.recording.name}</strong>, {v.recording.seconds} seconds.</>
        ) : (
          'Three of them need about two minutes of you talking to a camera, filmed wide, sitting a little to one side (graphics go beside you), with a few natural stumbles left in.'
        )}
      </p>
      <details>
        <summary>What to say</summary>
        <p className="muted">Square brackets are things to do, not to say. Your own words are fine: keep a few lines said twice, a pause, and a list of three.</p>
        <ol>{DEMO_TALK.map((t) => <li key={t}>{t}</li>)}</ol>
      </details>
      <label className="ps-demo-agree">
        <input type="checkbox" checked={agreed} disabled={busy || !!doing} onChange={(e) => setAgreed(e.target.checked)} />
        The person in it agrees to be shown in an advertisement for Producer
      </label>
      <input ref={input} type="file" accept="video/*" hidden aria-label="The recording’s file" onChange={(e) => void use(e.target.files?.[0])} />
      <button className="btn" disabled={!agreed || busy || !!doing} onClick={() => input.current?.click()}>
        {doing ? <Spinner size={13} /> : <Upload size={14} />} {doing ? `${doing}…` : v.recording ? 'Use another recording' : 'Choose the recording'}
      </button>
    </div>
  )
}

function Demo({ d, v, busy, act }: { d: DemoRow; v: DemosView; busy: boolean; act: Act }) {
  const m = d.made
  const blocked = demoBlocked(d, v)
  const bad = m?.checks.filter((c) => !c.ok) ?? []
  const make = () => void act(() => opsApi.makeDemos([d.id]))
  return (
    <li className="card">
      {m ? (
        <video key={m.at} controls preload="none" poster={file(d.id, 'poster', false, m.at)} src={file(d.id, 'video', false, m.at)} aria-label={`Demo: ${d.title}`} />
      ) : (
        <div className="ps-demo-none"><Clapperboard size={26} aria-hidden /><span>Not made yet</span></div>
      )}
      <div className="ps-demo-text">
        <h3>{d.title}</h3>
        <p>{d.line}</p>
        {m && (
          <p className="muted">
            {Math.round(m.seconds)} seconds, {formatBytes(m.bytes)}. Made {relativeTime(m.at)}{m.usd > 0 ? ` for ${money(m.usd)}` : ''}.
          </p>
        )}
        {m && d.changed && <p className="ps-demo-old"><RefreshCw size={13} aria-hidden /> The screens it shows have changed since. Make it again.</p>}
        {bad.map((c) => <p key={c.what} className="ps-demo-bad"><XCircle size={13} aria-hidden /> Not so: {c.what.toLowerCase()}{c.detail ? ` (${c.detail})` : ''}</p>)}
        {d.failed && (
          <p className="ps-demo-bad" role="alert">
            <XCircle size={13} aria-hidden /> The last try stopped{d.failed.part ? ` at “${d.failed.part}”` : ''}, {relativeTime(d.failed.at)}: {d.failed.error}{' '}
            {d.failed.pictured && <a href={file(d.id, 'stopped', false, d.failed.at)} target="_blank" rel="noreferrer">See the screen where it stopped</a>}
          </p>
        )}
        <div className="row ps-demo-do">
          <button className="btn sm" disabled={busy || !v.enabled || !!v.running || !!blocked} title={blocked ?? undefined} onClick={make}>
            {m ? <RefreshCw size={13} /> : <Clapperboard size={13} />} {m ? 'Make it again' : 'Make it'} (about {money(d.usd)})
          </button>
          {m && (
            <>
              <a className="btn sm" href={file(d.id, 'video', true, m.at)} download><Download size={13} /> Video</a>
              <a className="btn sm" href={file(d.id, 'poster', true, m.at)} download><Download size={13} /> Poster</a>
              <Link className="btn sm" to={`/edit/${m.projectId}`}><ExternalLink size={13} /> Open the project</Link>
            </>
          )}
        </div>
        {blocked && <p className="muted">{blocked}</p>}
        {m && m.stills.length > 0 && (
          <details>
            <summary>{m.stills.length} pictures of its screens, for the listings</summary>
            <div className="ps-demo-stills">
              {m.stills.map((s) => (
                <a key={s.id} href={file(d.id, s.id, true, m.at)} download title={`Save the picture “${s.name}”`}>
                  <img src={file(d.id, s.id, false, m.at)} alt={`${d.title}: ${s.name}`} loading="lazy" />
                </a>
              ))}
            </div>
          </details>
        )}
        {m && (
          <label className="ps-demo-agree">
            <input type="checkbox" checked={!!m.shown} disabled={busy} onChange={(e) => void act(() => opsApi.showDemo(d.id, e.target.checked), e.target.checked ? 'New spaces now see it on their first screen' : 'Taken off the first screen')} />
            Show it on Producer’s first screen
          </label>
        )}
      </div>
    </li>
  )
}
