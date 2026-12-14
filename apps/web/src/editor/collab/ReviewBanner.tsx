// The review at the top of the Comments panel (roadmap step 18): what was answered on the share link, how far the notes
// are, and the next step: make the changes, export, show it to the same people again.
import { badgeText, notesProgress, notesRequest, reviewBadge, reviewLine, type CommentThread, type ReviewComment } from '@producer/core'
import { Check, CircleDashed, Copy, Eye, Sparkles, TriangleAlert } from 'lucide-react'
import { tipProps } from '../../lib/tooltip'
import { toast } from '../../lib/toast'
import { useIsDesktop } from '../../shell/system'
import { Spinner } from '../../shell/ui'
import { absoluteUrl, copyText, relativeTime } from '../../shell/util'
import { useAssistantAsk } from '../panels/assistantAsk'
import { useEditor } from '../store'
import { askAgain, openNotes, useReview } from './review'

const ICON = { waiting: <CircleDashed size={15} aria-hidden="true" />, changes: <TriangleAlert size={15} aria-hidden="true" />, approved: <Check size={15} aria-hidden="true" /> }

/** The notes left, put to the editor's assistant as a request to read and send. */
export function AskAssistant({ open }: { open: CommentThread[] }) {
  const readOnly = useEditor((s) => s.readOnly)
  if (readOnly || !open.some((t) => !t.cut)) return null
  const ask = () => {
    useAssistantAsk.setState({ text: notesRequest(open) })
    useEditor.setState({ activeLeftTab: 'ai', leftCollapsed: false })
  }
  return (
    <button type="button" className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={ask} {...tipProps('Ask the assistant', 'Writes the open notes into the AI assistant as a request. Read it, change it, and send it when you’re ready.')}>
      <Sparkles size={12} /> Ask the assistant
    </button>
  )
}

export function NotesProgress({ list }: { list: ReviewComment[] }) {
  const { total, done } = notesProgress(list)
  if (!total) return null
  return (
    <div className="ed-notes-progress">
      <div className="ed-notes-bar" role="progressbar" aria-label="Notes done" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
        <i style={{ width: `${(done / total) * 100}%` }} />
      </div>
      <span>{done} of {total} done</span>
    </div>
  )
}

export function ReviewBanner({ left }: { left: number }) {
  const { review, busy } = useReview()
  const desktop = useIsDesktop()
  const readOnly = useEditor((s) => s.readOnly)
  if (!review) return null
  const { state, newer, edited, people, links } = review
  const last = people.at(-1)
  const said = state === 'approved' ? people.filter((p) => p.note) : []
  const copy = async () => {
    const url = absoluteUrl(links[0].url)
    toast((await copyText(url)) ? 'Review link copied' : url)
  }
  return (
    <section className={`ed-review ${state}`} aria-label="Review">
      <div className="ed-review-line">
        {ICON[state]}
        <b>{reviewLine(review)}</b>
      </div>
      {last && state !== 'waiting' && <span className="muted">{relativeTime(last.at)}</span>}
      {said.map((p) => (
        <p key={p.id} className="ed-review-said">{p.name}: “{p.note}”</p>
      ))}
      {newer ? (
        <p>
          {state === 'approved' ? `There is a newer export, made ${relativeTime(newer.at)}. It isn’t the one that was approved.` : `There is a newer export, made ${relativeTime(newer.at)}. They haven’t seen it yet.`}{desktop && links.length > 0 && !readOnly ? ' Show it to them from the website.' : ''}
        </p>
      ) : state === 'approved' && edited ? (
        <p>The project has changed since that export, so what is here now hasn’t been approved.</p>
      ) : state === 'changes' ? (
        <p>{left ? 'Make the changes below and tick them off, then export again.' : 'Every note is done. Export again, then show it at the same link.'}</p>
      ) : null}
      {(links.length > 0 || (!readOnly && state === 'changes' && !newer && !left)) && (
        <div className="row" style={{ gap: 6, flexWrap: 'wrap' }}>
          {newer && links.length > 0 && !readOnly && !desktop && (
            <button type="button" className="btn sm primary" disabled={busy} onClick={() => void askAgain()} {...tipProps('Show the new version', 'The link they already have shows this export and asks again. Their notes stay on their moments.')}>
              {busy ? <Spinner size={12} /> : <Eye size={12} />} Show the new version
            </button>
          )}
          {!readOnly && state === 'changes' && !newer && !left && (
            <button type="button" className="btn sm primary" onClick={() => useEditor.setState({ exportOpen: true, playing: false })}>Export again</button>
          )}
          {links.length > 0 && (
            <button type="button" className="btn sm ghost" onClick={() => void copy()}>
              <Copy size={12} /> Copy the link
            </button>
          )}
        </div>
      )}
    </section>
  )
}

/** In the top bar: where the review stands, one click from its notes. */
export function ReviewChip() {
  const review = useReview((s) => s.review)
  if (!review) return null
  const b = reviewBadge(review)
  return (
    <button type="button" className={`ed-review-chip ${b.stale && b.state === 'approved' ? 'stale' : b.state}`} onClick={openNotes} {...tipProps(reviewLine(review), 'Open the notes.', undefined, 'bottom')} aria-label={`${badgeText(b)}: ${reviewLine(review)}`}>
      {ICON[b.state]} <span className="ed-top-lbl">{badgeText(b)}</span>
    </button>
  )
}
