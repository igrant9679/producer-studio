// Help → Report a problem, and "Tell us" beside a failed job (roadmap step 42). The person writes what happened; the
// window shows everything else that will be sent, and sends exactly that (core/problem.ts). Their recordings and words
// aren't in it, and the project can only be opened if they tick it.
import { PROBLEM_LIMITS, QUEUE_URL, browserName, pagePattern, problemLines, problemText, projectOfPage, type ProblemReport } from '@producer/core'
import { Copy, MessageCircleWarning, Send } from 'lucide-react'
import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { api } from '../../lib/api'
import { appBuild } from '../../lib/crash'
import { currentWorkspace, useSession } from '../../lib/session'
import { toast } from '../../lib/toast'
import { useSystem } from '../system'
import { Modal, Spinner } from '../ui'
import { copyText } from '../util'
import { type ProblemAsk, reportProblem, useProblem } from './problemStore'
import './problem.css'

export function ProblemHost() {
  const ask = useProblem((s) => s.ask)
  const user = useSession((s) => s.user)
  return ask && user ? <ReportProblem ask={ask} onClose={() => useProblem.setState({ ask: null })} /> : null
}

/** "Tell us", beside a failed job. Nothing for somebody who isn't signed in (the demo). */
export function TellUs({ ask, className = 'btn ghost sm', what }: { ask: ProblemAsk; className?: string; what?: string }) {
  const user = useSession((s) => s.user)
  if (!user) return null
  return (
    <button
      type="button"
      className={className}
      onClick={(e) => {
        e.stopPropagation()
        reportProblem(ask)
      }}
      aria-label={what ? `Tell us about ${what}` : undefined}
      title="Tell the Producer team it isn’t working"
    >
      <MessageCircleWarning size={13} /> Tell us
    </button>
  )
}

function ReportProblem({ ask, onClose }: { ask: ProblemAsk; onClose: () => void }) {
  const loc = useLocation()
  const user = useSession((s) => s.user)
  const ws = useSession(currentWorkspace)
  const info = useSystem((s) => s.info)
  const account = useSystem((s) => s.sync?.account)
  const text = useProblem((s) => s.draft)
  const [share, setShare] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string>()
  const desktop = info?.mode === 'desktop'
  const projectId = ask.projectId ?? projectOfPage(loc.pathname)
  // whoever may change the project may show it to somebody; on a desktop it has to be on the website as well
  const canShare = !!projectId && !!ws && ws.role !== 'viewer' && (!desktop || !!account)
  const build = appBuild().replace(/\.js$/, '')
  const report: ProblemReport = {
    text: text.trim(),
    page: pagePattern(loc.pathname),
    version: `${info?.version ?? 'unknown version'}${build ? ` (${build})` : ''}`,
    app: desktop ? 'desktop' : 'web',
    browser: browserName(navigator.userAgent),
    ...(ws ? { workspaceId: ws.id, space: ws.name.slice(0, PROBLEM_LIMITS.shown) } : {}),
    ...(ask.job ? { job: { ...ask.job, what: ask.job.what.slice(0, PROBLEM_LIMITS.what), ...(ask.job.error ? { error: ask.job.error.slice(0, PROBLEM_LIMITS.error) } : {}) } } : {}),
    ...(canShare && share ? { openProjectId: projectId } : {}),
  }
  const answerTo = desktop ? account : user?.email

  async function send() {
    if (!report.text || busy) return
    setBusy(true)
    setError(undefined)
    try {
      const r = await api.reportProblem(report)
      useProblem.setState({ draft: '' })
      onClose()
      toast(`Sent. We’ll answer by email at ${r.answerTo}.${r.project === false ? ' The project itself couldn’t be shared.' : ''}`)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
      setBusy(false)
    }
  }

  return (
    <Modal
      title={ask.job ? 'Tell us what happened' : 'Report a problem'}
      subtitle="It goes to the people who run Producer Studio, and nobody else sees it."
      onClose={onClose}
      width={600}
      initialFocus="textarea"
      footer={
        <>
          {error && (
            <button className="btn" onClick={() => void copyText(problemText(report)).then((ok) => toast(ok ? 'Report copied' : 'Couldn’t copy it'))}>
              <Copy size={14} /> Copy the report
            </button>
          )}
          <button className="btn ghost" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => void send()} disabled={!report.text || busy}>
            {busy ? <Spinner size={14} /> : <Send size={14} />} Send
          </button>
        </>
      }
    >
      <label className="label" htmlFor="ps-problem-text">What happened?</label>
      <textarea
        id="ps-problem-text"
        className="input"
        rows={5}
        maxLength={PROBLEM_LIMITS.text}
        value={text}
        onChange={(e) => useProblem.setState({ draft: e.target.value })}
        placeholder="What you were doing, what you expected, and what you got instead"
      />
      {canShare && (
        <label className="ps-problem-share">
          <input type="checkbox" checked={share} onChange={(e) => setShare(e.target.checked)} />
          <span>
            Let the Producer team open this project
            <span className="muted">They can watch it, not change it, until they’ve answered you or for {PROBLEM_LIMITS.openDays} days at most. Nothing else in your space.</span>
          </span>
        </label>
      )}
      <div className="ps-problem-sent">
        <div className="eyebrow">Sent with it</div>
        <dl>
          {problemLines(report).map((l) => (
            <div key={l.label}>
              <dt>{l.label}</dt>
              <dd>{l.text}</dd>
            </div>
          ))}
          <div>
            <dt>From</dt>
            <dd>{user?.name}{answerTo ? `, ${answerTo}` : ''}</dd>
          </div>
        </dl>
        <p className="muted">{report.openProjectId ? 'And this project, to watch.' : 'Your recordings, scripts and what you typed elsewhere are not sent.'}</p>
      </div>
      {error && <div className="ps-alert" role="alert" style={{ marginTop: 12 }}>{error}</div>}
      <p className="muted ps-problem-idea">
        An idea, or something you’d like changed? <a href={QUEUE_URL} target="_blank" rel="noreferrer">Post it in the queue</a>, where every member can see it and each request gets a decision.
      </p>
    </Modal>
  )
}
