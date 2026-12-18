// Operator → Ended memberships (roadmap step 29, the owner's answer of 17 Dec 2026: "Read-only, deletion asked"). A
// space whose membership was cancelled or expired is read-only for 30 days; after them it is listed here, and a person
// deletes each one (typing its name), the same way its owner would. Nothing is deleted on its own.
import type { EndedMembership, EndedMemberships } from '@producer/core'
import { Trash2 } from 'lucide-react'
import { useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toast, toastError } from '../../lib/toast'
import { ConfirmDialog, EmptyState, Spinner } from '../ui'
import { formatBytes } from '../util'

const day = (t: number) => new Date(t).toLocaleDateString('en-US', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
const STATUS: Record<string, string> = { cancelled: 'Cancelled', expired: 'Ended' }

function Row({ m, onDelete }: { m: EndedMembership; onDelete?: () => void }) {
  return (
    <tr>
      <td>{m.name}</td>
      <td>
        {m.plan} · {STATUS[m.status] ?? m.status}
      </td>
      <td>{m.owners.join(', ') || m.email || '–'}</td>
      <td>{day(m.endedAt)}</td>
      <td>{day(m.until)}</td>
      <td>{formatBytes(m.bytes)}</td>
      {onDelete && (
        <td>
          <button className="btn sm danger" onClick={onDelete} aria-label={`Delete “${m.name}”`}>
            <Trash2 size={13} /> Delete…
          </button>
        </td>
      )}
    </tr>
  )
}

function Table({ label, rows, onDelete }: { label: string; rows: EndedMembership[]; onDelete?: (m: EndedMembership) => void }) {
  return (
    <div className="ps-table-wrap">
      <table className="ps-table" aria-label={label}>
        <thead>
          <tr>
            <th scope="col">Space</th>
            <th scope="col">Membership</th>
            <th scope="col">Owners</th>
            <th scope="col">Ended</th>
            <th scope="col">Read-only until</th>
            <th scope="col">Size</th>
            {onDelete && <th scope="col" aria-label="Delete" />}
          </tr>
        </thead>
        <tbody>
          {rows.map((m) => (
            <Row key={m.workspaceId} m={m} onDelete={onDelete ? () => onDelete(m) : undefined} />
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function EndedSpaces() {
  const [data, setData] = useState<EndedMemberships>()
  const [error, setError] = useState<string>()
  const [asking, setAsking] = useState<EndedMembership>()
  const [typed, setTyped] = useState('')
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.memberships().then(setData, (e) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => void load(), [])

  async function remove() {
    if (!asking) return
    setBusy(true)
    try {
      await opsApi.deleteEnded(asking.workspaceId, typed)
      toast(`Deleted “${asking.name}”`)
      setAsking(undefined)
      setTyped('')
      await load()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  if (error) return <div className="ps-alert" role="alert">{error}</div>
  if (!data) return <Spinner size={18} />
  return (
    <>
      <p className="muted">
        A space whose membership was cancelled or ran out can only be opened, watched, exported and downloaded for 30 days. After that it waits here until a
        person deletes it: nothing is deleted on its own. Renewing on the membership website makes it a working space again.
      </p>
      <h2 style={{ fontSize: '1rem', marginTop: 16 }}>Waiting to be deleted</h2>
      {data.toDelete.length ? (
        <Table label="Spaces waiting to be deleted" rows={data.toDelete} onDelete={(m) => (setAsking(m), setTyped(''))} />
      ) : (
        <EmptyState icon={<Trash2 size={20} />} title="Nothing waiting" body="No space has been past its 30 read-only days." />
      )}
      <h2 style={{ fontSize: '1rem', marginTop: 24 }}>Read-only now</h2>
      {data.readOnly.length ? <Table label="Spaces read-only now" rows={data.readOnly} /> : <p className="muted">None.</p>}
      {asking && (
        <ConfirmDialog
          title={`Delete “${asking.name}”?`}
          body={`Its projects, media (${formatBytes(asking.bytes)}), exports, share links and AI keys go for good. Its membership ended on ${day(asking.endedAt)}.${asking.personal ? ' It is its owner’s personal space: their account stays, with a new, empty personal space.' : ''} Type the space’s name to delete it.`}
          confirmLabel="Delete for good"
          busy={busy}
          disabled={typed.trim() !== asking.name.trim()}
          onConfirm={() => void remove()}
          onClose={() => setAsking(undefined)}
        >
          <label className="field" style={{ marginTop: 8 }}>
            <span>Space name</span>
            <input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" />
          </label>
        </ConfirmDialog>
      )}
    </>
  )
}
