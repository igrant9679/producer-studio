// The free trial in view (roadmap step 31b): one line on Home and Usage, "Free trial: 9 days and $6.40 of AI left".
// Near the end, or once its AI is used or its 14 days are over, it says what happens next, with the way to an own key
// (/ai-key, step 43) and the membership beside it. The words are core's (trialLine), the same ones the notices mail.
import { trialLine, type TrialInfo } from '@producer/core'
import clsx from 'clsx'
import { Hourglass, KeyRound, Sparkles } from 'lucide-react'
import { Link } from 'react-router-dom'
import { useSession } from '../../lib/session'
import './trial-line.css'

/** The current space's trial (from the list of spaces), or the one given (Usage's, fresher). */
export function TrialLine({ trial }: { trial?: TrialInfo }) {
  const fromSpace = useSession((s) => s.workspaces.find((w) => w.id === s.workspaceId)?.trial)
  const owner = useSession((s) => s.workspaces.find((w) => w.id === s.workspaceId)?.role === 'owner')
  const t = trial ?? fromSpace
  if (!t) return null
  const line = trialLine(t)
  return (
    <section className={clsx('ps-trial', `ps-trial-${line.stage}`)} aria-label="Free trial">
      <Hourglass size={16} aria-hidden="true" className="ps-trial-icon" />
      <div className="ps-trial-text">
        <strong>{line.text}</strong>
        {line.next && <span>{line.next}</span>}
      </div>
      {line.next && (
        <div className="ps-trial-actions">
          <Link className="btn sm" to="/ai-key">
            <KeyRound size={14} /> Set up your AI key
          </Link>
          {owner && (
            <Link className="btn sm ghost" to="/space">
              <Sparkles size={14} /> Membership
            </Link>
          )}
        </div>
      )}
    </section>
  )
}
