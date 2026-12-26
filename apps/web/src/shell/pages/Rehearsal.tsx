// Operator → Nightly rehearsal (roadmap step 26): every night the server runs Producer's main jobs on three public-domain
// recordings in its own space and checks what came out (apps/server/src/rehearsal/). A line per night, each step's
// checks, time and AI cost, the month's AI against its limit, Run now and Stop. A failed last night leads the page
// (RehearsalBanner). Since step 32: the night's turns, its sheet of frames, and Run now with a chosen turn.
import { REHEARSAL_STEP_TITLES, REHEARSAL_TURNS, exportMadeLine, nightLine, turnsLine, type RehearsalNight, type RehearsalStep, type RehearsalTurnId, type RehearsalView, type TurnSchedule } from '@producer/core'
import { CheckCircle2, CircleSlash, FlaskConical, XCircle } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toastError } from '../../lib/toast'
import { EmptyState, Spinner } from '../ui'
import { took } from './LiveSite'

const money = (usd: number) => (usd < 0.005 ? '$0.00' : `$${usd.toFixed(2)}`)
const dayName = (day: string) => new Date(`${day}T12:00:00Z`).toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' })
const STATUS_WORD: Record<RehearsalNight['status'], string> = { running: 'Running', passed: 'Passed', failed: 'Failed', stopped: 'Stopped', skipped: 'Not run' }

/** The last finished night, when it failed: shown at the top of the Operator page, whichever tab is open. */
export function RehearsalBanner({ onOpen }: { onOpen: () => void }) {
  const [night, setNight] = useState<RehearsalNight>()
  useEffect(() => {
    let alive = true
    opsApi
      .rehearsal()
      .then((v) => {
        const last = v.nights.find((n) => n.status !== 'running')
        if (alive && last?.status === 'failed') setNight(last)
      })
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (!night) return null
  return (
    <div className="ps-alert" role="alert" style={{ marginBottom: 16, alignItems: 'center' }}>
      <XCircle size={16} aria-hidden />
      <div style={{ flex: 1 }}>
        <strong>The nightly rehearsal failed on {dayName(night.day)}.</strong> {nightLine(night)}
      </div>
      <button className="btn sm" onClick={onOpen}>
        See what failed
      </button>
    </div>
  )
}

function StepIcon({ s }: { s: RehearsalStep['status'] }) {
  if (s === 'passed') return <CheckCircle2 size={15} aria-label="Passed" style={{ color: 'var(--success-text, #1f8a4c)' }} />
  if (s === 'failed') return <XCircle size={15} aria-label="Failed" style={{ color: 'var(--danger-text)' }} />
  return <CircleSlash size={15} aria-label="Not run" className="muted" />
}

/** The night's sheet of frames: six of each video it exported, a row each (kept a week, with what the night made). */
function Sheet({ night }: { night: RehearsalNight }) {
  const [gone, setGone] = useState(false)
  const sheet = night.steps.find((s) => s.sheet)?.sheet
  if (!sheet || gone) return null
  return (
    <figure style={{ margin: '10px 0 0' }}>
      <a href={sheet.url} target="_blank" rel="noreferrer">
        <img src={sheet.url} alt={`Six frames from each video made on ${dayName(night.day)}`} onError={() => setGone(true)} style={{ maxWidth: '100%', borderRadius: 6, display: 'block' }} />
      </a>
      <figcaption className="ps-audit-meta">Top to bottom: {sheet.rows.join(' · ')}</figcaption>
    </figure>
  )
}

function Steps({ night }: { night: RehearsalNight }) {
  if (!night.steps.length) return <p className="muted" style={{ margin: '6px 0 0' }}>No step ran.</p>
  return (
    <div className="ps-table-wrap" style={{ marginTop: 8 }}>
      <table className="ps-table" aria-label={`The steps on ${dayName(night.day)}`}>
        <thead>
          <tr>
            <th scope="col">Step</th>
            <th scope="col">What was checked</th>
            <th scope="col">Took</th>
            <th scope="col">AI</th>
          </tr>
        </thead>
        <tbody>
          {night.steps.map((s) => (
            <tr key={s.id}>
              <th scope="row" style={{ fontWeight: 500, textTransform: 'none', letterSpacing: 0, background: 'none', color: 'inherit', font: 'inherit', verticalAlign: 'top' }}>
                <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <StepIcon s={s.status} /> {REHEARSAL_STEP_TITLES[s.id]}
                </span>
                {s.tries ? <div className="ps-audit-meta">tried {s.tries} times: members’ jobs came first</div> : null}
              </th>
              <td>
                {s.error && <div style={{ color: s.status === 'failed' ? 'var(--danger-text)' : undefined }}>{s.error}</div>}
                {s.checks.length > 0 && (
                  <ul style={{ margin: 0, paddingLeft: 18 }}>
                    {s.checks.map((c, i) => (
                      <li key={i} style={{ color: c.ok ? undefined : 'var(--danger-text)' }}>
                        {c.ok ? '' : 'Failed: '}
                        {c.what}
                        {c.detail ? <span className="muted"> · {c.detail}</span> : null}
                      </li>
                    ))}
                  </ul>
                )}
                {s.jobs.length > 0 && (
                  <div className="ps-audit-meta">
                    {s.jobs.map((j) => `${j.what ?? j.kind} ${took(j.ms)}${j.status !== 'done' ? ` (${j.status})` : j.made ? ` (${exportMadeLine(j.made)})` : ''}`).join(' · ')}
                  </div>
                )}
              </td>
              <td>{s.status === 'skipped' ? '–' : took(s.ms)}</td>
              <td>{s.status === 'skipped' ? '–' : money(s.usd)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function Score({ night }: { night: RehearsalNight }) {
  const sc = night.score
  if (!sc) return null
  const parts: string[] = []
  if (sc.takes) parts.push(`retakes put in: ${sc.takes.once} of ${sc.takes.planted} said once and whole, ${sc.takes.twice} still twice, ${sc.takes.damaged} cut into`)
  if (sc.shortsAgree != null) parts.push(`shorts picked twice: ${Math.round(sc.shortsAgree * 100)}% the same`)
  if (sc.heard != null) parts.push(`${Math.round(sc.heard * 100)}% of the words heard`)
  if (!parts.length) return null
  return <div className="ps-audit-meta">How well: {parts.join(' · ')}</div>
}

export function Rehearsal() {
  const [v, setV] = useState<RehearsalView>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<string>()
  const [busy, setBusy] = useState(false)
  const [turn, setTurn] = useState<RehearsalTurnId | ''>('')

  const load = useCallback(() => {
    opsApi
      .rehearsal()
      .then((x) => {
        setV(x)
        setError(undefined)
        setOpen((o) => o ?? x.nights.find((n) => n.status === 'failed' || n.status === 'running')?.id)
      })
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  }, [])
  useEffect(load, [load])
  // while a night runs, its steps come in
  useEffect(() => {
    if (!v?.running) return
    const t = setInterval(load, 15_000)
    return () => clearInterval(t)
  }, [v?.running, load])

  const act = async (f: () => Promise<unknown>) => {
    setBusy(true)
    try {
      await f()
      load()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <div className="ps-alert" role="alert">Couldn’t load the rehearsal: {error}</div>
  if (!v) return <Spinner size={18} />
  const hour = `${String(v.hourUtc).padStart(2, '0')}:00 UTC`
  return (
    <>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        Every night from {hour}, when no member’s job is running, the server runs Producer’s jobs on three short public-domain recordings, in its own space, and code checks what came out. What needs no AI runs every night: uploading, hearing what is said, a short cut and captioned by code, exports, the finish check, a trial member’s first minutes and a sheet of frames. What uses the server’s AI runs in turns, a turn or two a night within the night’s share of the month’s limit: cleaning up a recording (with its words to post and quote card), shorts, graphics and the graphics library, a video from an idea, each drawing style, maths, physics, a website, named shots and 3D finishes, rules and the AI’s look. The main jobs come round every four to seven days, the rest every ten to twenty (a drawn scene costs the most), half as often while the code they check hasn’t changed, and the next night when it has. If a member’s job starts, the rehearsal stops its job and tries again when the server is quiet. Five weeks of nights are kept, and a week of what they made.
      </p>
      {!v.enabled && <div className="ps-alert info" style={{ marginBottom: 12 }}>Not running on this server: {v.off}</div>}
      <div className="row" style={{ gap: 10, alignItems: 'center', flexWrap: 'wrap', marginBottom: 16 }}>
        <span>
          AI this month: <strong>{money(v.monthUsd)}</strong> of {money(v.capUsd)}
          {v.monthUsd >= v.capUsd ? <span className="muted"> · spent: no more nights this month</span> : v.runsOut !== undefined ? <span className="muted"> · {runsOutLine(v.runsOut)}</span> : null}
        </span>
        <span style={{ flex: 1 }} />
        {v.running ? (
          <button className="btn" disabled={busy} onClick={() => void act(() => opsApi.stopRehearsal())}>
            Stop it
          </button>
        ) : (
          <>
            <label className="row" style={{ gap: 6, alignItems: 'center' }}>
              <span className="muted">Turn</span>
              <select className="input" value={turn} disabled={busy || !v.enabled} onChange={(e) => setTurn(e.target.value as RehearsalTurnId | '')} aria-label="Which turn to run">
                <option value="">The ones due</option>
                {REHEARSAL_TURNS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title}
                  </option>
                ))}
              </select>
            </label>
            <button className="btn primary" disabled={busy || !v.enabled} onClick={() => void act(() => opsApi.rehearse(turn ? [turn] : []))}>
              Run now
            </button>
          </>
        )}
      </div>
      {v.turns?.length ? <TurnTable turns={v.turns} /> : null}
      {v.spaceId && <p className="muted" style={{ margin: '0 0 12px' }}>What each night made is in the space called “Nightly rehearsal” in your spaces: you are one of its owners.</p>}
      {!v.nights.length ? (
        <EmptyState icon={<FlaskConical size={24} />} title="No night yet" body={v.enabled ? `The first runs after ${hour}, or now with Run now.` : 'Nothing runs while it is off on this server.'} />
      ) : (
        <ul className="ps-list" aria-label="Nights, newest first" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
          {v.nights.map((n) => {
            const bad = n.status === 'failed'
            return (
              <li key={n.id} style={{ borderBottom: '1px solid var(--line)', padding: '10px 0' }}>
                <div className="row" style={{ gap: 10, alignItems: 'baseline', flexWrap: 'wrap' }}>
                  <strong style={{ color: bad ? 'var(--danger-text)' : undefined }}>{STATUS_WORD[n.status]}</strong>
                  <span>{dayName(n.day)}</span>
                  {n.startedBy && n.startedBy !== 'schedule' && <span className="muted">· run by an operator</span>}
                  <span style={{ flex: 1 }} />
                  {n.steps.length > 0 && (
                    <button className="ps-link" aria-expanded={open === n.id} onClick={() => setOpen(open === n.id ? undefined : n.id)}>
                      {open === n.id ? 'Hide the steps' : bad ? 'See what failed' : 'See the steps'}
                    </button>
                  )}
                </div>
                <div style={{ marginTop: 2 }}>{nightLine(n)}</div>
                {n.plan && <div className="ps-audit-meta">{turnsLine(n.plan)}</div>}
                <Score night={n} />
                {open === n.id && (
                  <>
                    <Sheet night={n} />
                    <Steps night={n} />
                  </>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

// ---- the turns' timetable and the month's money (step 36d) ----

const dayWords = (day: string) => new Date(`${day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })

/** "lasts the month" or "at this rate it runs out on 24 December". */
export function runsOutLine(day: string | null): string {
  return day ? `at this rate it runs out on ${dayWords(day)}` : 'at this rate it lasts the month'
}

/** When a turn is next due, in words. */
export function dueWords(t: TurnSchedule): string {
  if (t.changed) return 'next night: its code changed'
  if (!t.lastDay) return 'next night: not run yet'
  if (t.dueIn <= 0) return 'due now'
  return t.dueIn === 1 ? 'in 1 day' : `in ${t.dueIn} days`
}

/** Every turn: when it last ran, what it cost, how often it comes round and when it is next due. */
export function TurnTable({ turns }: { turns: TurnSchedule[] }) {
  return (
    <details style={{ margin: '0 0 12px' }}>
      <summary>The turns: when each last ran, what it cost and when it is next due</summary>
      <p className="muted" style={{ margin: '8px 0' }}>
        A turn whose code hasn’t changed since it last passed comes round half as often (at most every 30 days); one whose code changed in a deploy comes the next night.
      </p>
      <div className="ps-table-wrap">
      <table className="ps-table" aria-label="The turns">
        <thead>
          <tr>
            <th scope="col">Turn</th>
            <th scope="col">Last ran</th>
            <th scope="col">Cost</th>
            <th scope="col">Every</th>
            <th scope="col">Next</th>
          </tr>
        </thead>
        <tbody>
          {turns.map((t) => (
            <tr key={t.id}>
              <td>{t.title}</td>
              <td>{t.lastDay ? dayWords(t.lastDay) : '–'}</td>
              <td>{t.estimate ? `about ${money(t.usd)}` : money(t.usd)}</td>
              <td>{t.every} days</td>
              <td>{dueWords(t)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </details>
  )
}
