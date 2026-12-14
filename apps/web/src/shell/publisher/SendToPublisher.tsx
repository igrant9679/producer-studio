// Ready to post's Send to Publisher (roadmap step 12b): the export goes to MeYouSocial Publisher as a social post
// that waits there for a person's approval. Once sent, the button opens the post instead.
import type { ExportPublished, PublisherSendView } from '@producer/core'
import { ExternalLink, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, waitForJob } from '../../lib/api'
import { toast, toastError } from '../../lib/toast'
import { Spinner } from '../ui'
import { resultFigures } from './resultWords'
import './publisher.css'

/** Why the button can't be pressed now, or null. */
export function sendBlocked(send: PublisherSendView, o: { dirty: boolean; canEdit: boolean }): string | null {
  if (!send.connected) return 'Connect this space to Publisher first: a space owner does it in Settings → Publisher.'
  if (send.problem) return send.problem
  if (!o.canEdit) return 'Viewers can’t send videos.'
  if (o.dirty) return 'Save your changes first, so Publisher gets the words as you left them.'
  return null
}

export function SendToPublisher({ exportId, send, dirty, canEdit, onSent }: { exportId: string; send: PublisherSendView; dirty: boolean; canEdit: boolean; onSent: (p: ExportPublished) => void }) {
  const [busy, setBusy] = useState(false)
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])

  if (send.published)
    return (
      <>
        <a className="btn ghost" href={send.published.url} target="_blank" rel="noreferrer" title="The post this video became in Publisher">
          <ExternalLink size={14} /> Open in Publisher
        </a>
        {send.results && <a className="ps-pub-result" href="/results" target="_blank" rel="noreferrer" title="How it did, beside your other videos">{resultFigures(send.results)}</a>}
      </>
    )
  const blocked = sendBlocked(send, { dirty, canEdit })
  async function go() {
    setBusy(true)
    try {
      const job = await api.sendToPublisher(exportId)
      const done = await waitForJob<{ published: ExportPublished }>(job.id, undefined, 1500, { patienceMs: 420_000 })
      if (done.status !== 'done' || !done.result) throw new Error(done.error || 'Publisher didn’t take the video. Try again in a minute.')
      onSent(done.result.published)
      toast(done.result.published.existing ? 'Publisher already had this video: its post is unchanged' : 'Sent to Publisher. The post waits there for approval.')
    } catch (e) {
      toastError(e)
    } finally {
      if (alive.current) setBusy(false)
    }
  }
  return (
    <button type="button" className="btn ghost" onClick={() => void go()} disabled={busy || !!blocked} data-tip={blocked ?? 'A social post in Publisher with these words, waiting there for approval'}>
      {busy ? <Spinner size={14} /> : <Send size={14} />} {busy ? 'Sending…' : 'Send to Publisher'}
    </button>
  )
}
