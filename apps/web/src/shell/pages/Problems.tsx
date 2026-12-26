// Operator → Problems (roadmap step 42): what members said isn't working, the ones waiting for an answer first. The
// answer is an email from the operator's own mail; here it is marked answered, which also ends "you may open it".
import type { Problem, ProblemProject } from '@producer/core'
import { problemLines, problemTitle } from '@producer/core'
import { Check, CircleCheck, Film, Mail, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toastError } from '../../lib/toast'
import { RoughPlayer } from '../producer/RoughPlayer'
import '../producer/producer.css'
import '../problem/problem.css'
import { EmptyState, Modal, Spinner } from '../ui'
import { relativeTime } from '../util'

const answerLink = (p: Problem) => `mailto:${encodeURIComponent(p.from.email).replace(/%40/g, '@')}?subject=${encodeURIComponent(`Producer Studio: ${problemTitle(p.text)}`)}`
const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long' })

export function Problems() {
  const [items, setItems] = useState<Problem[]>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState<string>()
  const [shown, setShown] = useState<ProblemProject>()
  useEffect(() => {
    let alive = true
    opsApi.problems().then((x) => alive && setItems(x), (e) => alive && setError(e instanceof Error ? e.message : String(e)))
    return () => {
      alive = false
    }
  }, [])
  async function during(p: Problem, work: () => Promise<void>) {
    setBusy(p.id)
    try {
      await work()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(undefined)
    }
  }
  const mark = (p: Problem) =>
    during(p, async () => {
      const next = await opsApi.problemAnswered(p.id, !p.answeredAt)
      setItems((cur) => cur?.map((x) => (x.id === p.id ? next : x)))
    })
  const open = (p: Problem) => during(p, async () => setShown(await opsApi.problemProject(p.id)))
  return (
    <>
      <p className="muted" style={{ margin: '0 0 12px' }}>
        What members said isn’t working, from Help → Report a problem and Tell us beside a failed job. Answer by email, then mark it answered. Each is kept for 90 days after the answer.
      </p>
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !items ? (
        <Spinner size={18} />
      ) : !items.length ? (
        <EmptyState icon={<CircleCheck size={24} />} title="Nobody has reported a problem" body="When a member does, it shows here and in the operators’ mailbox." />
      ) : (
        <ul className="ps-activity" aria-label="Problems, the ones to answer first">
          {items.map((p) => (
            <li key={p.id} className="ps-activity-item" style={p.answeredAt ? { opacity: 0.65 } : undefined}>
              <div className="ps-activity-text">
                <strong>{p.from.name}</strong>{' '}
                <span className="muted">
                  · {p.from.email}
                  {p.from.confirmed ? '' : ' (not confirmed)'}
                  {p.answeredAt ? ` · answered ${relativeTime(p.answeredAt)}` : ''}
                  {p.emailed ? '' : ' · not emailed to you'}
                </span>
                <p className="ps-problem-words">{p.text}</p>
                {problemLines(p).map((l) => (
                  <span key={l.label} className="ps-audit-meta">{l.label}: {l.text}</span>
                ))}
                {p.job?.id && <span className="ps-audit-meta">Job: <span className="mono">{p.job.id}</span> (search for it in Jobs)</span>}
                <div className="row" style={{ marginTop: 10, gap: 8, flexWrap: 'wrap' }}>
                  <a className="btn sm primary" href={answerLink(p)}><Mail size={14} /> Answer by email</a>
                  {p.openUntil && (
                    <button className="btn sm" disabled={busy === p.id} onClick={() => void open(p)} title={`They let you open it until you mark this answered, or ${day(p.openUntil)}. The space’s owners see each opening in their audit log.`}>
                      <Film size={14} /> Open the project
                    </button>
                  )}
                  <button className="btn sm" disabled={busy === p.id} onClick={() => void mark(p)}>
                    {p.answeredAt ? <RotateCcw size={14} /> : <Check size={14} />} {p.answeredAt ? 'Not answered' : 'Mark as answered'}
                  </button>
                </div>
              </div>
              <time dateTime={new Date(p.at).toISOString()} style={{ alignSelf: 'flex-start' }}>{relativeTime(p.at)}</time>
            </li>
          ))}
        </ul>
      )}
      {shown && (
        <Modal title={shown.name} subtitle="To watch, as the member shared it. Nothing here can change it." onClose={() => setShown(undefined)} width={820}>
          <RoughPlayer project={shown.project} label="Place in the video" />
          <p className="muted" style={{ margin: '12px 0 0' }}>{parts(shown)}</p>
        </Modal>
      )}
    </>
  )
}

/** "1920×1080 at 30 fps. Video: 4 items; Captions: 31 items." */
export function parts({ project }: ProblemProject): string {
  const tracks = project.tracks.filter((t) => t.items.length)
  return `${project.width}×${project.height} at ${project.fps} fps. ${tracks.length ? `${tracks.map((t) => `${t.name}: ${t.items.length} ${t.items.length === 1 ? 'item' : 'items'}`).join('; ')}.` : 'Its timeline is empty.'}`
}
