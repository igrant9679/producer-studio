// Make shorts' Send all to Publisher (roadmap step 12b): after Export all with Write their posts, every short that has
// its words goes to Publisher, one at a time, each a post that waits for approval there. Shown only when the space is
// connected; what couldn't go is said per short.
import type { ExportPublished } from '@producer/core'
import { ExternalLink, Send } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { api, waitForJob } from '../../lib/api'
import { toast } from '../../lib/toast'
import { type ExportAllItem } from '../exportAll'
import { useSystem } from '../system'
import { Spinner, useAsync, useEditGate } from '../ui'
import './publisher.css'

/** The shorts that can go: exported, with their words written. */
export const sendable = (items: ExportAllItem[]) => items.filter((x) => x.state === 'done' && x.posted && x.result?.exportId)

/** One line for the whole send. */
export function sendAllSummary(sent: number, failed: Array<{ name: string; why: string }>, total: number): string {
  const parts = [sent === total ? (total === 1 ? 'Sent to Publisher.' : `All ${total} sent to Publisher.`) : `${sent} of ${total} sent to Publisher.`]
  if (sent) parts.push(sent === 1 ? 'It waits there for approval.' : 'They wait there for approval.')
  for (const f of failed) parts.push(`${f.name}: ${f.why}`)
  return parts.join(' ')
}

export function SendAllToPublisher({ workspaceId, items }: { workspaceId: string; items: ExportAllItem[] }) {
  const desktop = useSystem((s) => s.info?.mode === 'desktop')
  const gate = useEditGate()
  const link = useAsync(() => (desktop ? Promise.resolve(undefined) : api.publisherLink(workspaceId)), [workspaceId, desktop])
  const [busy, setBusy] = useState<string>()
  const [line, setLine] = useState<string>()
  const [approvals, setApprovals] = useState<string>()
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => void (alive.current = false)
  }, [])
  const ready = sendable(items)
  if (desktop || !link.data?.link || !ready.length) return null

  async function go() {
    let sent = 0
    const failed: Array<{ name: string; why: string }> = []
    let last: ExportPublished | undefined
    for (const x of ready) {
      if (!alive.current) return
      setBusy(`Sending ${x.name}`)
      try {
        const job = await api.sendToPublisher(x.result!.exportId)
        const done = await waitForJob<{ published: ExportPublished }>(job.id, undefined, 1500, { patienceMs: 420_000 })
        if (done.status !== 'done' || !done.result) throw new Error(done.error || 'Publisher didn’t take it.')
        last = done.result.published
        sent++
      } catch (e) {
        failed.push({ name: x.name, why: e instanceof Error ? e.message : String(e) })
      }
    }
    if (!alive.current) return
    const words = sendAllSummary(sent, failed, ready.length)
    setBusy(undefined)
    setLine(words)
    if (last) setApprovals(new URL(last.url).origin + '/social/approvals')
    toast(words)
  }

  return (
    <div className="ps-pub-sent" role="status">
      {line ? (
        <>
          <span>{line}</span>
          {approvals && (
            <a className="btn sm ghost" href={approvals} target="_blank" rel="noreferrer">
              <ExternalLink size={13} /> Open Publisher’s Approvals
            </a>
          )}
        </>
      ) : (
        <button className="btn" onClick={() => void go()} disabled={!!busy || !gate.canEdit} data-tip={gate.tip ?? 'Each short with its words becomes a post in Publisher that waits for approval there'}>
          {busy ? <Spinner size={14} /> : <Send size={14} />} {busy ?? (ready.length === 1 ? 'Send it to Publisher' : `Send all ${ready.length} to Publisher`)}
        </button>
      )}
    </div>
  )
}
