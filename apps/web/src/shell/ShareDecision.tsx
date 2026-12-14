// The answer on a share link that asks for one (roadmap step 18): Approve or Ask for changes, with a name and no
// account. Notes on moments are left in the comments below; what is written here goes with the answer.
import { DECISION_NOTE_MAX, peopleLine, samePerson, type ReviewVerdict, type SharedReview } from '@producer/core'
import { Check, MessageSquareWarning } from 'lucide-react'
import { useId, useState } from 'react'
import { shareApi } from '../lib/collabApi'
import { ShareError, ShareName, loadShareComments, useShareComments } from './ShareComments'
import { Spinner } from './ui'
import { relativeTime } from './util'

/** "Carla approved this 2 min ago", one line each way. */
function Answers({ review }: { review: SharedReview }) {
  const who = (v: ReviewVerdict) => review.people.filter((p) => p.verdict === v)
  const line = (v: ReviewVerdict, words: string) => {
    const l = who(v)
    return l.length ? <li key={v} className={v}>{peopleLine(l.map((p) => p.name))} {words} {relativeTime(Math.max(...l.map((p) => p.at)))}</li> : null
  }
  return (
    <ul className="ps-decide-answers" aria-label="Answers so far">
      {line('changes', 'asked for changes')}
      {line('approved', 'approved this')}
    </ul>
  )
}

export function ShareDecision({ token, shareKey, review: first }: { token: string; shareKey?: string; review: SharedReview }) {
  const id = useId()
  const name = useShareComments((s) => s.name)
  const video = useShareComments((s) => s.video)
  const myNotes = useShareComments((s) => s.left)
  const [review, setReview] = useState(first)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState<ReviewVerdict>()
  const [error, setError] = useState<unknown>()
  const [again, setAgain] = useState(false)
  const mine = name.trim() ? review.people.find((p) => samePerson(p.name, name)) : undefined

  async function answer(verdict: ReviewVerdict) {
    const who = name.trim()
    if (!who) return setError('Add your name first, so the team knows who answered.')
    setBusy(verdict)
    setError(undefined)
    try {
      setReview(await shareApi.decide(token, { verdict, name: who, ...(note.trim() ? { note: note.trim() } : {}), ...(video ? { video } : {}) }, shareKey))
      setNote('')
      setAgain(false)
      // what was written with "Ask for changes" is a note now
      if (verdict === 'changes' && note.trim()) void loadShareComments(token, shareKey).catch(() => undefined)
    } catch (e) {
      setError(e)
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <section className={`ps-decide${mine && !again ? ` ${mine.verdict}` : ''}`} aria-labelledby={`${id}-h`}>
      {mine && !again ? (
        <>
          <h2 id={`${id}-h`}>{mine.verdict === 'approved' ? <Check size={18} aria-hidden="true" /> : <MessageSquareWarning size={18} aria-hidden="true" />} {mine.verdict === 'approved' ? 'You approved this video' : 'You asked for changes'}</h2>
          <p role="status">{mine.verdict === 'approved' ? 'The team has your answer. There is nothing more to do.' : 'The team has your notes. You can still add more below. Keep this link: the team can show you a new version here.'}</p>
          {review.people.length > 1 && <Answers review={review} />}
          <div><button type="button" className="btn sm" onClick={() => setAgain(true)}>Change my answer</button></div>
        </>
      ) : (
        <>
          <h2 id={`${id}-h`}>Is this video ready?</h2>
          <p>Watch it, leave notes on the moments that need changing, then give your answer. You don’t need an account.</p>
          {review.people.length > 0 && <Answers review={review} />}
          <ShareName />
          <label className="label" htmlFor={`${id}-n`} style={{ margin: 0 }}>Anything about the whole video? <span className="muted">(optional)</span></label>
          <textarea id={`${id}-n`} className="input" rows={2} maxLength={DECISION_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} />
          <ShareError error={error} />
          <div className="ps-decide-btns">
            <button type="button" className="btn approve" disabled={!!busy} onClick={() => void answer('approved')}>{busy === 'approved' ? <Spinner size={13} /> : <Check size={15} />} Approve</button>
            <button type="button" className="btn" disabled={!!busy} onClick={() => void answer('changes')}>{busy === 'changes' ? <Spinner size={13} /> : <MessageSquareWarning size={15} />} Ask for changes</button>
            {myNotes > 0 && <span className="muted">You left {myNotes} note{myNotes === 1 ? '' : 's'}.</span>}
          </div>
        </>
      )}
    </section>
  )
}
