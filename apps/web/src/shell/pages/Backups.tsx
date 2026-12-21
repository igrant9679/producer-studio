// Backups you have seen work (roadmap step 37) on Operator → Storage: where the copies go, the last few with what each
// held, the restore checks with what each found, Back up now and Check a restore now. A failed copy or check, or none
// for too long, leads the Operator page whichever tab is open (BackupBanner).
import { backupLine, backupProblem, type BackupsView, type RestoreDrill } from '@producer/core'
import { CheckCircle2, DatabaseBackup, RotateCcw, XCircle } from 'lucide-react'
import { useEffect, useState } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toastError } from '../../lib/toast'
import { Spinner } from '../ui'
import { relativeTime } from '../util'

const when = (at: number) => new Date(at).toLocaleString('en-GB', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'

/** A failed copy or restore check, or none for too long: at the top of the Operator page. */
export function BackupBanner({ onOpen }: { onOpen: () => void }) {
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    opsApi
      .backups()
      .then((v) => alive && setProblem(backupProblem(v, Date.now())))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])
  if (!problem) return null
  return (
    <div className="ps-alert" role="alert" style={{ marginBottom: 16, alignItems: 'center' }}>
      <XCircle size={16} aria-hidden />
      <div style={{ flex: 1 }}>
        <strong>Backups need a look.</strong> {problem}
      </div>
      <button className="btn sm" onClick={onOpen}>
        See the backups
      </button>
    </div>
  )
}

function DrillLine({ d }: { d: RestoreDrill }) {
  return (
    <li style={{ padding: '6px 0' }}>
      <span className="row" style={{ gap: 6, alignItems: 'center' }}>
        {d.ok ? <CheckCircle2 size={14} aria-hidden style={{ color: 'var(--green)' }} /> : <XCircle size={14} aria-hidden style={{ color: 'var(--danger-text)' }} />}
        <strong>{d.ok ? 'Restored and checked' : 'Failed'}</strong>
        <span className="muted">
          {when(d.at)}
          {d.day ? ` · the copy of ${new Date(`${d.day}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' })}` : ''} · {Math.max(1, Math.round(d.ms / 1000))} s
        </span>
      </span>
      {d.error && <div className="muted">{d.error}</div>}
      {d.checks.length > 0 && (
        <ul className="ps-audit-meta" aria-label="What was checked">
          {d.checks.map((c) => (
            <li key={c.what}>
              {c.ok ? '✓' : '✗'} {c.what}
              {c.detail ? ` · ${c.detail}` : ''}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
}

/** Operator → Storage: the backups. */
export function Backups() {
  const [v, setV] = useState<BackupsView>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.backups().then(setV, (e: unknown) => setError(e instanceof Error ? e.message : String(e)))
  useEffect(() => void load(), [])
  // while one runs, look again every few seconds
  useEffect(() => {
    if (!v?.running) return
    const t = setTimeout(() => void load(), 4000)
    return () => clearTimeout(t)
  }, [v])
  async function start(kind: 'backup' | 'drill') {
    setBusy(true)
    try {
      setV(await opsApi.backup(kind))
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  if (error) return <div className="ps-alert" role="alert">Couldn’t load the backups: {error}</div>
  if (!v) return <Spinner size={18} />
  const hour = `${String(v.hourUtc).padStart(2, '0')}:00 UTC`
  return (
    <section aria-label="Backups" style={{ marginBottom: 24 }}>
      <h2 style={{ fontSize: '1rem', marginTop: 0 }}>Backups</h2>
      <p className="muted" style={{ margin: '0 0 8px' }}>
        Every night from {hour} the server copies its database and the list of every file in storage, and keeps {v.keepDays} days of copies. Once a week it restores the newest into a throwaway database, checks that every table’s rows, every project and every file it names are there, and deletes it.
      </p>
      {!v.enabled ? (
        <div className="ps-alert info">Not on this server: {v.off}</div>
      ) : (
        <>
          <p style={{ margin: '0 0 8px' }}>
            {v.where === 'second' ? (
              <>Copies go to the <strong>second place</strong> (BACKUP_S3_*), apart from the files they back up.</>
            ) : (
              <>
                Copies go to the <strong>server’s own storage</strong> (under backups/) until a second place is set up: they guard against losing the database, but not the storage account. Set BACKUP_S3_* on the server, with another provider.
              </>
            )}
          </p>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
            <button className="btn" disabled={busy || !!v.running} onClick={() => void start('backup')}>
              {v.running === 'backup' ? <Spinner size={13} /> : <DatabaseBackup size={14} />} Back up now
            </button>
            <button className="btn" disabled={busy || !!v.running || !v.runs.some((r) => r.ok)} onClick={() => void start('drill')}>
              {v.running === 'drill' ? <Spinner size={13} /> : <RotateCcw size={14} />} Check a restore now
            </button>
            {v.running && <span className="muted" role="status">{v.running === 'backup' ? 'Making a copy…' : 'Restoring the newest copy and checking it…'}</span>}
          </div>
          <h3 style={{ fontSize: '0.9rem' }}>Copies</h3>
          {!v.runs.length ? (
            <p className="muted">None yet: the first is made after {hour}, or now with Back up now.</p>
          ) : (
            <ul aria-label="Copies, newest first" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {v.runs.slice(0, 7).map((r) => (
                <li key={`${r.at}`} style={{ padding: '4px 0', color: r.ok ? undefined : 'var(--danger-text)' }}>
                  {backupLine(r)} <span className="muted">{relativeTime(r.at)}{r.by === 'schedule' ? '' : ' · made by hand'}</span>
                </li>
              ))}
            </ul>
          )}
          <h3 style={{ fontSize: '0.9rem' }}>Restore checks</h3>
          {!v.drills.length ? (
            <p className="muted">None yet: the first runs after the first copy, or now with Check a restore now.</p>
          ) : (
            <ul aria-label="Restore checks, newest first" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {v.drills.slice(0, 4).map((d) => (
                <DrillLine key={d.at} d={d} />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  )
}
