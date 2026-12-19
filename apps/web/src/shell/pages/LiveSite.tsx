// Operator → Live site (roadmap step 25): what happens on the live site, a week at a time. Counts and times only, added
// up on the server from what it keeps anyway (core/liveSite.ts); no names, titles or files.
import type { JobKind, LiveCount, LiveSite as Live, LiveRow } from '@producer/core'
import { Activity } from 'lucide-react'
import { Fragment, useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { EmptyState, Spinner } from '../ui'
import { JOB_LABELS, relativeTime } from '../util'

const n = (x: number) => x.toLocaleString('en-US')
const plural = (x: number, one: string, many = `${one}s`) => `${n(x)} ${x === 1 ? one : many}`
const WEEK_NAMES = ['Last 7 days', '8 to 14 days ago', '15 to 21 days ago', '22 to 28 days ago']

/** none, 45 s, 3.2 min, 1.4 h */
export function took(ms: number | null): string {
  if (ms == null) return '–'
  if (ms < 100) return 'none'
  const s = ms / 1000
  if (s < 90) return `${s < 10 ? s.toFixed(1) : Math.round(s)} s`
  if (s < 5400) return `${(s / 60).toFixed(1)} min`
  return `${(s / 3600).toFixed(1)} h`
}

function hours(seconds: number) {
  if (!seconds) return '0 min'
  return seconds < 3600 ? `${Math.max(1, Math.round(seconds / 60))} min` : `${(seconds / 3600).toFixed(1)} h`
}

/** A row's name: a table cell's look, not a column heading's. */
const ROW_HEAD = { font: 'inherit', fontWeight: 500, textTransform: 'none', letterSpacing: 0, background: 'none', color: 'inherit' } as const

const label = (kind: string) => JOB_LABELS[kind as JobKind] ?? kind

function CountCell({ c }: { c: LiveCount }) {
  if (!c.started) return <td className="muted">–</td>
  const parts = [`${n(c.finished)} done`]
  if (c.failed) parts.push(`${n(c.failed)} failed`)
  if (c.stopped) parts.push(`${n(c.stopped)} stopped`)
  if (c.going) parts.push(`${n(c.going)} going`)
  return (
    <td>
      <strong>{n(c.started)}</strong> <span className="muted">· {plural(c.spaces, 'space')}</span>
      <div className="ps-audit-meta" style={{ color: c.failed ? 'var(--danger-text)' : undefined }}>{parts.join(' · ')}</div>
    </td>
  )
}

function JobRow({ row, open, onToggle }: { row: LiveRow; open: boolean; onToggle: () => void }) {
  const failed = row.failures.reduce((x, f) => x + f.count, 0)
  return (
    <>
      <tr>
        <th scope="row" style={ROW_HEAD}>
          {label(row.kind)}
          {failed > 0 && (
            <div>
              <button className="ps-link" aria-expanded={open} onClick={onToggle} style={{ fontSize: '0.75rem' }}>
                {open ? 'Hide' : 'Why'} {failed === 1 ? 'it failed' : `${n(failed)} failed`}
              </button>
            </div>
          )}
        </th>
        {row.weeks.map((c, i) => <CountCell key={i} c={c} />)}
      </tr>
      {open && (
        <tr>
          <td colSpan={5}>
            <ul aria-label={`Why ${label(row.kind)} failed`} style={{ margin: 0, paddingLeft: 18 }}>
              {row.failures.map((f) => (
                <li key={f.reason}>
                  {f.reason} <span className="muted">· {f.count === 1 ? 'once' : `${n(f.count)} times`} · last {relativeTime(f.last)}</span>
                </li>
              ))}
            </ul>
          </td>
        </tr>
      )}
    </>
  )
}

function WeekHead({ first }: { first: string }) {
  return (
    <thead>
      <tr>
        <th scope="col">{first}</th>
        {WEEK_NAMES.map((w) => <th key={w} scope="col">{w}</th>)}
      </tr>
    </thead>
  )
}

export function LiveSite() {
  const [s, setS] = useState<Live>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<string>()
  useEffect(() => {
    let alive = true
    opsApi.live().then((x) => alive && setS(x), (e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [])

  if (error) return <div className="ps-alert" role="alert">Couldn’t add up the live site: {error}</div>
  if (!s) return <Spinner size={18} />
  const anything = s.activeSpaces.some(Boolean) || s.uploads.some((u) => u.files) || s.funnel.spaces
  return (
    <>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        What people did on this server, a week at a time, added up from what it keeps anyway: jobs, uploads, exports and share links. It holds no names, titles, words or files, and spaces are counted, never listed. Finished jobs are kept {s.keptDays ? `${s.keptDays} days` : 'for ever'}, so four weeks are always here. With few spaces, one person’s habits are the whole figure: each one says how many spaces it comes from.
      </p>
      {!anything ? (
        <EmptyState icon={<Activity size={24} />} title="Nothing has happened yet" body="When people upload, edit and export, it adds up here." />
      ) : (
        <>
          <h2 className="ps-h2">What people did</h2>
          <p className="muted" style={{ margin: '0 0 8px' }}>
            Spaces that started anything: {s.activeSpaces.map((x, i) => `${n(x)} ${i === 0 ? 'in the last 7 days' : `(${WEEK_NAMES[i]!.toLowerCase()})`}`).join(', ')}.
          </p>
          <div className="ps-table-wrap">
            <table className="ps-table" aria-label="What people did, by week">
              <WeekHead first="Started" />
              <tbody>
                <tr>
                  <th scope="row" style={ROW_HEAD}>Uploads and recordings</th>
                  {s.uploads.map((u, i) =>
                    u.files ? (
                      <td key={i}>
                        <strong>{n(u.files)}</strong> <span className="muted">· {plural(u.spaces, 'space')}</span>
                        <div className="ps-audit-meta">{hours(u.seconds)} of video{u.unmeasured ? ` · ${n(u.unmeasured)} with no length` : ''}</div>
                      </td>
                    ) : (
                      <td key={i} className="muted">–</td>
                    ),
                  )}
                </tr>
                {s.groups.map((g) =>
                  g.rows.length ? (
                    <Fragment key={g.id}>
                      <tr>
                        <td colSpan={5} style={{ fontWeight: 600, paddingTop: 14 }}>{g.title}</td>
                      </tr>
                      {g.rows.map((r) => <JobRow key={r.kind} row={r} open={open === r.kind} onToggle={() => setOpen(open === r.kind ? undefined : r.kind)} />)}
                    </Fragment>
                  ) : null,
                )}
                <tr>
                  <td colSpan={5} style={{ fontWeight: 600, paddingTop: 14 }}>AI clips and agents</td>
                </tr>
                <tr>
                  <th scope="row" style={ROW_HEAD}>AI clips made</th>
                  {s.clips.map((c, i) => (c.clips ? <td key={i}><strong>{n(c.clips)}</strong> <span className="muted">· {plural(c.spaces, 'space')}</span></td> : <td key={i} className="muted">–</td>))}
                </tr>
                <tr>
                  <th scope="row" style={ROW_HEAD}>
                    Agent calls
                    <div className="ps-audit-meta">{plural(s.agents.connected, 'space')} with an AI app connected · counted since {new Date(`${s.agents.since}T12:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</div>
                  </th>
                  {s.agents.weeks.map((c, i) => (c.calls ? <td key={i}><strong>{n(c.calls)}</strong> <span className="muted">· {plural(c.spaces, 'space')}</span></td> : <td key={i} className="muted">–</td>))}
                </tr>
              </tbody>
            </table>
          </div>

          <h2 className="ps-h2" style={{ marginTop: 24 }}>How long things take on the server</h2>
          <p className="muted" style={{ margin: '0 0 8px' }}>Finished exports over the four weeks, by the length of the video. The middle time is the one half were quicker than.</p>
          <div className="ps-table-wrap">
            <table className="ps-table" aria-label="How long exports took">
              <thead>
                <tr>
                  <th scope="col">Video length</th>
                  <th scope="col">Exports</th>
                  <th scope="col">Middle time</th>
                  <th scope="col">Slowest</th>
                  <th scope="col">Middle, against the video</th>
                </tr>
              </thead>
              <tbody>
                {s.exportTimes.map((x) => (
                  <tr key={x.id}>
                    <td>{x.label}</td>
                    <td>{x.count ? n(x.count) : <span className="muted">none</span>}</td>
                    <td>{took(x.medianMs)}</td>
                    <td>{took(x.slowestMs)}</td>
                    <td>{x.medianRatio == null ? '–' : `${x.medianRatio < 10 ? x.medianRatio.toFixed(1) : Math.round(x.medianRatio)} × the video’s length`}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="ps-table-wrap" style={{ marginTop: 12 }}>
            <table className="ps-table" aria-label="How long jobs waited to start">
              <WeekHead first="Waiting to start" />
              <tbody>
                <tr>
                  <td>Middle wait</td>
                  {s.waits.map((w, i) => <td key={i}>{w.jobs ? took(w.medianMs) : <span className="muted">–</span>}</td>)}
                </tr>
                <tr>
                  <td>Slowest wait</td>
                  {s.waits.map((w, i) => <td key={i}>{w.jobs ? took(w.slowestMs) : <span className="muted">–</span>}</td>)}
                </tr>
                <tr>
                  <td>Waited over a minute</td>
                  {s.waits.map((w, i) => <td key={i}>{w.jobs ? `${n(w.overMinute)} of ${n(w.jobs)}` : <span className="muted">–</span>}</td>)}
                </tr>
              </tbody>
            </table>
          </div>

          <h2 className="ps-h2" style={{ marginTop: 24 }}>Where new spaces stop</h2>
          {s.funnel.spaces ? (
            <>
              <p className="muted" style={{ margin: '0 0 8px' }}>
                Of the {plural(s.funnel.spaces, 'space')} made in the last four weeks, how many did each. Each step is counted on its own: a video from an idea needs no upload. Here a video downloaded and posted by hand counts as exported, not shared; downloads are counted under Free trials.
              </p>
              <ul className="ps-activity" aria-label="Where new spaces stop">
                {s.funnel.steps.map((x) => (
                  <li key={x.id} className="ps-activity-item">
                    <span className="ps-activity-text">{x.label}</span>
                    <span>
                      <strong>{n(x.count)}</strong> <span className="muted">of {n(s.funnel.spaces)} ({Math.round((100 * x.count) / s.funnel.spaces)}%)</span>
                    </span>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">No space was made in the last four weeks.</p>
          )}

          <h2 className="ps-h2" style={{ marginTop: 24 }}>Free trials</h2>
          {s.trials?.started ? (
            <>
              <p className="muted" style={{ margin: '0 0 8px' }}>
                Of the {plural(s.trials.started, 'free trial')} begun in the last four weeks, how many reached each, and how long the first video took from the trial’s start (the middle one). The nightly rehearsal’s trial member isn’t counted.
              </p>
              <ul className="ps-activity" aria-label="Free trials">
                {(
                  [
                    ['Made a first video', s.trials.firstVideo],
                    ['Downloaded a video', s.trials.downloaded],
                    ['Shared or sent one', s.trials.sent],
                  ] as const
                ).map(([label, count]) => (
                  <li key={label} className="ps-activity-item">
                    <span className="ps-activity-text">{label}</span>
                    <span>
                      <strong>{n(count)}</strong> <span className="muted">of {n(s.trials.started)} ({Math.round((100 * count) / s.trials.started)}%)</span>
                    </span>
                  </li>
                ))}
                <li className="ps-activity-item">
                  <span className="ps-activity-text">Time to the first video</span>
                  <strong>{took(s.trials.medianToVideoMs)}</strong>
                </li>
              </ul>
            </>
          ) : (
            <p className="muted">No free trial began in the last four weeks.</p>
          )}
        </>
      )}
    </>
  )
}
