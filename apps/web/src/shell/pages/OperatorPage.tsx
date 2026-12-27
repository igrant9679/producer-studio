// The Operator page (P-10): support without database access, for accounts named in OPERATOR_EMAILS. People (find,
// disable or enable, send a reset), Jobs (inspect, requeue, cancel), Storage (per space, orphaned files) and the full
// audit log, and the Media library (the editor's music and clips, made with a space's keys). Everyone else sees a
// page that isn't there.
import { exportMadeLine } from '@producer/core'
import type { AuditEntry, LibraryItemStatus, LibraryKind, OperatorJob, OperatorUser, OperatorUserDetail, OrphanScan, PlatformAiProvider, PlatformAiSettings, StorageUsageRow } from '@producer/core'
import { Activity, BadgeCheck, Ban, Bot, Bug, Clapperboard, Copy, FlaskConical, Gauge, HardDrive, ListChecks, MessageCircleWarning, RotateCcw, Search, ShieldCheck, Sparkles, Trash2, UserCheck, UserX, Users, Video } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { opsApi } from '../../lib/opsApi'
import { toast, toastError } from '../../lib/toast'
import { useSession } from '../../lib/session'
import { ConfirmDialog, EmptyState, Spinner, TabPanel, Tabs, usePageTitle } from '../ui'
import { formatBytes, relativeTime } from '../util'
import { AuditList } from './AuditPage'
import { Crashes } from './Crashes'
import { Problems } from './Problems'
import { AiQuality } from './AiQuality'
import { DemoVideos } from './DemoVideos'
import { LiveSite } from './LiveSite'
import { Rehearsal, RehearsalBanner } from './Rehearsal'
import { BackupBanner, Backups } from './Backups'
import { Memberships } from './Memberships'
import './activity.css'

type Tab = 'people' | 'live' | 'rehearsal' | 'memberships' | 'problems' | 'jobs' | 'crashes' | 'storage' | 'library' | 'demos' | 'score' | 'ai' | 'audit'
const TABS: Array<{ id: Tab; label: string; icon: JSX.Element }> = [
  { id: 'people', label: 'People', icon: <Users size={15} /> },
  { id: 'live', label: 'Live site', icon: <Activity size={15} /> },
  { id: 'rehearsal', label: 'Nightly rehearsal', icon: <FlaskConical size={15} /> },
  { id: 'memberships', label: 'Memberships', icon: <BadgeCheck size={15} /> },
  { id: 'problems', label: 'Problems', icon: <MessageCircleWarning size={15} /> },
  { id: 'jobs', label: 'Jobs', icon: <ListChecks size={15} /> },
  { id: 'crashes', label: 'Crashes', icon: <Bug size={15} /> },
  { id: 'storage', label: 'Storage', icon: <HardDrive size={15} /> },
  { id: 'library', label: 'Media library', icon: <Clapperboard size={15} /> },
  { id: 'demos', label: 'Demo videos', icon: <Video size={15} /> },
  { id: 'score', label: 'AI quality', icon: <Gauge size={15} /> },
  { id: 'ai', label: 'AI', icon: <Bot size={15} /> },
  { id: 'audit', label: 'Audit log', icon: <ShieldCheck size={15} /> },
]

const msg = (e: unknown) => (e instanceof Error ? e.message : String(e))
const when = (t?: number) => (t ? relativeTime(t) : 'never')
const secs = (ms?: number) => (ms == null ? '–' : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`)

/** A space's last 7 days on a person's page: “3 jobs, 1 failed, 2 exports” or “nothing”. */
export function weekLine(w: { jobs: number; failed: number; exports: number }): string {
  if (!w.jobs && !w.exports) return 'nothing'
  const parts = [`${w.jobs} ${w.jobs === 1 ? 'job' : 'jobs'}`]
  if (w.failed) parts.push(`${w.failed} failed`)
  parts.push(`${w.exports} ${w.exports === 1 ? 'export' : 'exports'}`)
  return parts.join(', ')
}

function SearchBox({ label, placeholder, onSearch }: { label: string; placeholder: string; onSearch: (q: string) => void }) {
  const [q, setQ] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    onSearch(q.trim())
  }
  return (
    <form className="row" role="search" aria-label={label} onSubmit={submit} style={{ gap: 8, marginBottom: 14 }}>
      <input className="input" type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={placeholder} aria-label={label} style={{ flex: 1 }} />
      <button className="btn" type="submit"><Search size={14} /> Search</button>
    </form>
  )
}

function PersonDetail({ id, onChanged }: { id: string; onChanged: () => void }) {
  const [d, setD] = useState<OperatorUserDetail>()
  const [error, setError] = useState<string>()
  const [confirm, setConfirm] = useState(false)
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [link, setLink] = useState<string>()

  useEffect(() => {
    let alive = true
    setD(undefined)
    setLink(undefined)
    opsApi.user(id).then((x) => alive && setD(x), (e) => alive && setError(msg(e)))
    return () => {
      alive = false
    }
  }, [id])

  async function act(fn: () => Promise<OperatorUserDetail>, done: string) {
    setBusy(true)
    try {
      setD(await fn())
      toast(done)
      onChanged()
    } catch (e) {
      toastError(msg(e))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }

  async function reset(mode: 'mail' | 'link') {
    setBusy(true)
    try {
      const r = await opsApi.reset(id, mode)
      if (mode === 'link') setLink(r.url)
      else toast('A reset mail is on its way')
    } catch (e) {
      toastError(msg(e))
    } finally {
      setBusy(false)
    }
  }

  if (error) return <div className="ps-alert" role="alert">Couldn’t load this person: {error}</div>
  if (!d) return <Spinner size={18} />
  return (
    <section className="card" aria-label={`${d.name}, ${d.email}`} style={{ padding: 16, marginTop: 12 }}>
      <h2 style={{ margin: 0, fontSize: '1rem' }}>{d.name} <span className="muted">· {d.email}</span></h2>
      <p className="muted" style={{ margin: '6px 0 10px' }}>
        {d.disabledAt ? <strong>Disabled {when(d.disabledAt)}</strong> : 'Active'} · joined {when(d.createdAt)} · last sign-in {when(d.lastSignInAt)} · {d.emailVerified ? 'email confirmed' : 'email not confirmed'} · {d.sessions} sessions · {d.devices} desktop apps
      </p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
        {d.disabledAt ? (
          <button className="btn" disabled={busy} onClick={() => void act(() => opsApi.enable(id), 'Enabled again')}><UserCheck size={14} /> Enable</button>
        ) : (
          <button className="btn danger" disabled={busy} onClick={() => setConfirm(true)}><UserX size={14} /> Disable…</button>
        )}
        <button className="btn" disabled={busy || Boolean(d.disabledAt)} onClick={() => void reset('mail')}>Mail a password reset</button>
        <button className="btn" disabled={busy || Boolean(d.disabledAt)} onClick={() => void reset('link')}>Make a one-time reset link</button>
      </div>
      {link && (
        <div style={{ marginTop: 10 }}>
          <label className="muted" htmlFor="ps-op-reset-link">One-time reset link (shown once; it works for an hour):</label>
          <div className="row" style={{ gap: 8 }}>
            <input id="ps-op-reset-link" className="input" readOnly value={link} style={{ flex: 1 }} onFocus={(e) => e.currentTarget.select()} />
            <button className="btn" onClick={() => void navigator.clipboard?.writeText(link).then(() => toast('Copied'))} aria-label="Copy the reset link"><Copy size={14} /></button>
          </div>
        </div>
      )}
      <h3 style={{ fontSize: '0.875rem', marginTop: 16 }}>Spaces</h3>
      <ul aria-label="Spaces">
        {d.memberships.map((m) => <li key={m.workspaceId}>{m.name} <span className="muted">· {m.role}{m.personal ? ' · personal' : ''}{m.week ? ` · last 7 days: ${weekLine(m.week)}` : ''}</span></li>)}
      </ul>
      {d.deviceList.length > 0 && (
        <>
          <h3 style={{ fontSize: '0.875rem' }}>Desktop apps</h3>
          <ul aria-label="Desktop apps">{d.deviceList.map((x) => <li key={x.id}>{x.name} <span className="muted">· linked {when(x.createdAt)} · last seen {when(x.lastSeenAt)}</span></li>)}</ul>
        </>
      )}
      <h3 style={{ fontSize: '0.875rem' }}>Recent</h3>
      {d.recent.length ? <AuditList items={d.recent} label="Recent audit entries" /> : <p className="muted">Nothing recorded yet.</p>}
      {confirm && (
        <ConfirmDialog
          title={`Disable ${d.email}?`}
          body="They are signed out everywhere, their desktop apps are unlinked, and they can’t sign in until you enable the account again. Their spaces and work stay."
          confirmLabel="Disable"
          busy={busy}
          onConfirm={() => void act(() => opsApi.disable(id, reason.trim() || undefined), 'Disabled')}
          onClose={() => setConfirm(false)}
        >
          <label htmlFor="ps-op-reason" className="muted">Reason (kept in the audit log)</label>
          <textarea id="ps-op-reason" className="input" rows={2} value={reason} onChange={(e) => setReason(e.target.value)} style={{ width: '100%' }} />
        </ConfirmDialog>
      )}
    </section>
  )
}

function People() {
  const [list, setList] = useState<OperatorUser[]>()
  const [error, setError] = useState<string>()
  const [open, setOpen] = useState<string>()
  const [q, setQ] = useState('')
  const load = (query: string) => {
    setQ(query)
    setError(undefined)
    opsApi.users(query).then(setList, (e) => setError(msg(e)))
  }
  useEffect(() => load(''), [])
  return (
    <>
      <SearchBox label="Find a person" placeholder="Email, name or id" onSearch={load} />
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !list ? (
        <Spinner size={18} />
      ) : !list.length ? (
        <EmptyState icon={<Users size={24} />} title="Nobody matches" body={q ? `No account’s email or name contains “${q}”.` : undefined} />
      ) : (
        <ul className="ps-activity" aria-label="People">
          {list.map((u) => (
            <li key={u.id} className="ps-activity-item">
              <span className="ps-activity-text">
                <button className="ps-link" aria-expanded={open === u.id} onClick={() => setOpen(open === u.id ? undefined : u.id)}>{u.email}</button> <span className="muted">· {u.name}{u.disabledAt ? ' · disabled' : ''}</span>
                <span className="ps-audit-meta">{u.spaces} spaces · {u.sessions} sessions · {u.devices} apps · last sign-in {when(u.lastSignInAt)}</span>
                {open === u.id && <PersonDetail id={u.id} onChanged={() => load(q)} />}
              </span>
            </li>
          ))}
        </ul>
      )}
    </>
  )
}

function JobDetail({ id, onChanged }: { id: string; onChanged: (j: OperatorJob) => void }) {
  const [j, setJ] = useState<OperatorJob>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let alive = true
    opsApi.job(id).then((x) => alive && setJ(x), (e) => toastError(msg(e)))
    return () => {
      alive = false
    }
  }, [id])
  async function act(fn: () => Promise<OperatorJob>, done: string) {
    setBusy(true)
    try {
      const x = await fn()
      setJ(x)
      onChanged(x)
      toast(done)
    } catch (e) {
      toastError(msg(e))
    } finally {
      setBusy(false)
    }
  }
  if (!j) return <Spinner size={16} />
  const canRequeue = j.status === 'error' || j.status === 'cancelled' || j.status === 'running'
  const canCancel = j.status === 'queued' || j.status === 'running'
  return (
    <div className="card" style={{ padding: 12, marginTop: 8 }}>
      <p className="ps-audit-meta">
        waited {secs(j.waitMs)} · ran {secs(j.runMs)} · peak memory {j.peakRssBytes != null ? formatBytes(j.peakRssBytes) : '–'} · attempts {j.attempts}
        {j.lockedBy && <> · worker {j.lockedBy}</>}
        {j.made && <> · {exportMadeLine(j.made)}</>}
      </p>
      {j.error && <p><strong>People see:</strong> {j.error}</p>}
      {j.errorDetail && (
        <>
          <strong>Raw error</strong>
          <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', fontSize: '0.75rem', maxHeight: 240, overflow: 'auto' }} aria-label="Raw error">{j.errorDetail}</pre>
        </>
      )}
      {j.input && <details><summary>Input</summary><pre style={{ whiteSpace: 'pre-wrap', fontSize: '0.75rem' }}>{JSON.stringify(j.input, null, 2)}</pre></details>}
      <div className="row" style={{ gap: 8, marginTop: 8 }}>
        <button className="btn" disabled={busy || !canRequeue} onClick={() => void act(() => opsApi.requeue(j.id), 'Back in the queue')}><RotateCcw size={14} /> Requeue</button>
        <button className="btn danger" disabled={busy || !canCancel} onClick={() => void act(() => opsApi.cancelJob(j.id), 'Cancelled')}><Ban size={14} /> Cancel</button>
      </div>
    </div>
  )
}

function Jobs() {
  const [status, setStatus] = useState('')
  const [q, setQ] = useState('')
  const [items, setItems] = useState<OperatorJob[]>()
  const [next, setNext] = useState<string>()
  const [open, setOpen] = useState<string>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let alive = true
    setItems(undefined)
    setError(undefined)
    opsApi.jobs({ status: status || undefined, q: q || undefined }).then(
      (p) => {
        if (!alive) return
        setItems(p.items)
        setNext(p.nextCursor)
      },
      (e) => alive && setError(msg(e)),
    )
    return () => {
      alive = false
    }
  }, [status, q])
  async function more() {
    if (!next) return
    const p = await opsApi.jobs({ status: status || undefined, q: q || undefined, cursor: next })
    setItems((cur) => [...(cur ?? []), ...p.items])
    setNext(p.nextCursor)
  }
  return (
    <>
      <div className="row" style={{ gap: 8, alignItems: 'flex-start' }}>
        <label className="muted" htmlFor="ps-op-status" style={{ alignSelf: 'center' }}>Status</label>
        <select id="ps-op-status" className="input" value={status} onChange={(e) => setStatus(e.target.value)} style={{ width: 'auto' }}>
          <option value="">Any</option>
          {['queued', 'running', 'error', 'cancelled', 'done'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <div style={{ flex: 1 }}><SearchBox label="Find a job" placeholder="Job id, user id, or words in its error" onSearch={setQ} /></div>
      </div>
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !items ? (
        <Spinner size={18} />
      ) : !items.length ? (
        <EmptyState icon={<ListChecks size={24} />} title="No jobs match" />
      ) : (
        <ul className="ps-activity" aria-label="Jobs, newest first">
          {items.map((j) => (
            <li key={j.id} className="ps-activity-item">
              <span className="ps-activity-text">
                <button className="ps-link" aria-expanded={open === j.id} onClick={() => setOpen(open === j.id ? undefined : j.id)}>{j.kind}</button> <span className="muted">· {j.status} · {j.workspaceName ?? j.workspaceId} · {j.id}</span>
                {j.error && <span className="ps-audit-meta">{j.error}</span>}
                {open === j.id && <JobDetail id={j.id} onChanged={(x) => setItems((cur) => cur?.map((y) => (y.id === x.id ? { ...y, ...x } : y)))} />}
              </span>
              <time dateTime={new Date(j.createdAt).toISOString()}>{relativeTime(j.createdAt)}</time>
            </li>
          ))}
        </ul>
      )}
      {next && items && <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}><button className="btn" onClick={() => void more()}>Show older</button></div>}
    </>
  )
}

function Storage() {
  const [rows, setRows] = useState<StorageUsageRow[]>()
  const [error, setError] = useState<string>()
  const [scan, setScan] = useState<OrphanScan>()
  const [scanning, setScanning] = useState(false)
  const [confirm, setConfirm] = useState(false)
  const load = (q: string) => opsApi.storage(q).then(setRows, (e) => setError(msg(e)))
  useEffect(() => void load(''), [])
  async function dryRun() {
    setScanning(true)
    try {
      setScan(await opsApi.orphans())
    } catch (e) {
      toastError(msg(e))
    } finally {
      setScanning(false)
    }
  }
  async function remove() {
    if (!scan) return
    setScanning(true)
    try {
      const r = await opsApi.orphans(scan.scanId)
      setScan(undefined)
      toast(`Removed ${r.removed ?? 0} orphaned files (${formatBytes(r.bytes)})`)
    } catch (e) {
      toastError(msg(e))
    } finally {
      setScanning(false)
      setConfirm(false)
    }
  }
  return (
    <>
      <Backups />
      <h2 style={{ fontSize: '1rem' }}>Storage per space</h2>
      <SearchBox label="Find a space" placeholder="Space name or id" onSearch={(q) => void load(q)} />
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !rows ? (
        <Spinner size={18} />
      ) : (
        <div className="ps-table-wrap">
        <table className="ps-table" aria-label="Storage per space, largest first">
          <thead><tr><th scope="col">Space</th><th scope="col">Owner</th><th scope="col">Files</th><th scope="col">Size</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.workspaceId}><td>{r.name}{r.personal ? <span className="muted"> · personal</span> : null}</td><td>{r.owner ?? '–'}</td><td>{r.files}</td><td>{formatBytes(r.bytes)}</td></tr>
            ))}
          </tbody>
        </table>
        </div>
      )}
      <h2 style={{ fontSize: '1rem', marginTop: 24 }}>Orphaned files</h2>
      <p className="muted">Files whose space, clip, font or preview was deleted. Files changed in the last day are never listed. Look first, then remove.</p>
      <button className="btn" onClick={() => void dryRun()} disabled={scanning}>{scanning && !confirm ? <Spinner size={13} /> : <Search size={14} />} Look for orphaned files</button>
      {scan && (
        <div style={{ marginTop: 12 }} role="status">
          <p>{scan.count ? `${scan.count} orphaned files, ${formatBytes(scan.bytes)}, out of ${scan.scanned} looked at.` : `Nothing orphaned among ${scan.scanned} files.`}</p>
          {scan.count > 0 && (
            <>
              <ul aria-label="Orphaned files, largest first" className="ps-audit-meta">{scan.objects.map((o) => <li key={o.key}>{o.key} · {formatBytes(o.size)} · {o.reason}</li>)}</ul>
              <button className="btn danger" onClick={() => setConfirm(true)}><Trash2 size={14} /> Remove {scan.count} files…</button>
            </>
          )}
        </div>
      )}
      {confirm && scan && (
        <ConfirmDialog
          title={`Remove ${scan.count} orphaned files?`}
          body={`${formatBytes(scan.bytes)} go for good. Each file is checked again just before it goes; one that something uses again is kept.`}
          confirmLabel="Remove for good"
          busy={scanning}
          onConfirm={() => void remove()}
          onClose={() => setConfirm(false)}
        />
      )}
    </>
  )
}

const KIND_LABEL: Record<LibraryKind, string> = { music: 'Music', motion: 'Full motion', animation: 'Animations' }
const minSec = (s?: number) => (s == null ? '' : s >= 60 ? `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}` : `${Math.round(s)} s`)

/** What an item of the library is doing, in words. */
function itemState(s: LibraryItemStatus): { text: string; tone?: 'bad' | 'busy' } {
  if (s.ready) return { text: `Made · ${minSec(s.seconds)}${s.model ? ` · ${s.model}` : ''}` }
  const j = s.job
  if (!j) return { text: 'Not made yet' }
  if (j.status === 'queued') return { text: 'Waiting its turn', tone: 'busy' }
  if (j.status === 'running') return { text: `${Math.round(Math.max(0, j.progress) * 100)}% · ${j.message || 'Making it'}`, tone: 'busy' }
  if (j.status === 'error') return { text: `Failed: ${j.error || j.message || 'no reason given'}`, tone: 'bad' }
  if (j.status === 'cancelled') return { text: 'Stopped' }
  return { text: 'Not made yet' }
}

/**
 * The media library (21 Nov 2026): the editor's music and clip libraries, made once with the keys of a space this
 * operator owns (that space's AI credit pays), one item at a time, and shared by every space.
 */
function MediaLibrary() {
  const [items, setItems] = useState<LibraryItemStatus[]>()
  const [error, setError] = useState<string>()
  const workspaces = useSession((s) => s.workspaces)
  const spaces = useMemo(() => workspaces.filter((w) => w.role === 'owner'), [workspaces])
  const current = useSession((s) => s.workspaceId)
  const [space, setSpace] = useState<string>(() => (spaces.find((w) => w.id === current) ?? spaces[0])?.id ?? '')
  const [kinds, setKinds] = useState<LibraryKind[]>(['music', 'motion', 'animation'])
  const [confirm, setConfirm] = useState(false)
  const [busy, setBusy] = useState(false)
  const load = () => opsApi.library().then((r) => (setItems(r), setError(undefined)), (e) => setError(msg(e)))
  useEffect(() => void load(), [])
  const going = !!items?.some((s) => s.job && (s.job.status === 'queued' || s.job.status === 'running'))
  // while it is being made, the list follows along
  useEffect(() => {
    if (!going) return
    const t = window.setInterval(() => void load(), 10_000)
    return () => window.clearInterval(t)
  }, [going])
  const missing = (k: LibraryKind) => (items ?? []).filter((s) => s.kind === k && !s.ready)
  const todo = kinds.flatMap((k) => missing(k))
  const motionSeconds = kinds.includes('motion') ? missing('motion').length * 8 : 0
  const spend = [
    kinds.includes('music') && missing('music').length ? `${missing('music').length} songs with Google’s Lyria (one call per song)` : '',
    motionSeconds ? `${missing('motion').length} full-motion clips with Gemini video (${motionSeconds} s of AI video)` : '',
    kinds.includes('animation') && missing('animation').length ? `${missing('animation').length} animations drawn by the space’s animation AI (the 3D ones take longest)` : '',
  ].filter(Boolean)
  const spaceName = spaces.find((w) => w.id === space)?.name ?? 'the space'
  async function make() {
    setBusy(true)
    try {
      const r = await opsApi.makeLibrary(space, kinds)
      toast(r.going ? 'The library is already being made' : r.queued.length ? `Making ${r.queued.length} items, one at a time` : 'Everything chosen is made already')
      await load()
    } catch (e) {
      toastError(msg(e))
    } finally {
      setBusy(false)
      setConfirm(false)
    }
  }
  return (
    <>
      <p className="muted">
        The music and clips everyone finds in the editor (Audio → Music library, Media → Clip library). Each item is made once, with the AI keys of a space you own, and then shared by every space. Items already made are never made again.
      </p>
      {error ? (
        <div className="ps-alert" role="alert">{error}</div>
      ) : !items ? (
        <Spinner size={18} />
      ) : (
        <>
          <div className="row" style={{ gap: 18, flexWrap: 'wrap', margin: '6px 0 14px' }} role="status" aria-label="Made so far">
            {(['music', 'motion', 'animation'] as const).map((k) => {
              const all = items.filter((s) => s.kind === k)
              return (
                <span key={k}>
                  <strong>{KIND_LABEL[k]}</strong> {all.filter((s) => s.ready).length} of {all.length} made
                </span>
              )
            })}
          </div>
          {!spaces.length ? (
            <div className="ps-alert info">You don’t own a space, and the library is made with the keys of a space you own.</div>
          ) : (
            <div className="row" style={{ gap: 12, flexWrap: 'wrap', alignItems: 'flex-end' }}>
              <div style={{ minWidth: 220 }}>
                <label className="label" htmlFor="op-lib-space">
                  With the keys of
                </label>
                <select id="op-lib-space" className="input" value={space} onChange={(e) => setSpace(e.target.value)}>
                  {spaces.map((w) => (
                    <option key={w.id} value={w.id}>
                      {w.name}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset className="row" style={{ gap: 12, border: 0, padding: 0, margin: 0 }} aria-label="What to make">
                {(['music', 'motion', 'animation'] as const).map((k) => (
                  <label key={k} className="row" style={{ gap: 6 }}>
                    <input type="checkbox" checked={kinds.includes(k)} onChange={(e) => setKinds((cur) => (e.target.checked ? [...cur, k] : cur.filter((x) => x !== k)))} />
                    {KIND_LABEL[k]} ({missing(k).length} to make)
                  </label>
                ))}
              </fieldset>
              <button className="btn primary" disabled={busy || going || !todo.length || !space} onClick={() => setConfirm(true)}>
                {busy ? <Spinner size={13} /> : <Sparkles size={14} />} {going ? 'Being made…' : 'Make what’s missing…'}
              </button>
            </div>
          )}
          <div className="ps-table-wrap" style={{ marginTop: 16 }}>
            <table className="ps-table" aria-label="The media library">
              <thead>
                <tr>
                  <th scope="col">Item</th>
                  <th scope="col">Kind</th>
                  <th scope="col">State</th>
                </tr>
              </thead>
              <tbody>
                {items.map((s) => {
                  const st = itemState(s)
                  return (
                    <tr key={s.id}>
                      <td>{s.title}</td>
                      <td>{KIND_LABEL[s.kind]}</td>
                      <td className={st.tone === 'busy' ? 'muted' : undefined} style={st.tone === 'bad' ? { color: 'var(--danger)' } : undefined}>{st.text}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </>
      )}
      {confirm && (
        <ConfirmDialog
          title={`Make ${todo.length} items with ${spaceName}’s keys?`}
          body={`This spends ${spaceName}’s AI credit on: ${spend.join('; ')}. They are made one at a time (Jobs shows each one), so the server stays free for people’s own work.`}
          confirmLabel="Make them"
          busy={busy}
          onConfirm={() => void make()}
          onClose={() => setConfirm(false)}
        />
      )}
    </>
  )
}

/**
 * The server's AI for spaces that chose none (owner, 27 Nov 2026): the server's Claude or its shared OpenRouter key.
 * Members only either way. OpenRouter can be chosen once OPENROUTER_API_KEY is set on the server.
 */
function ServerAi() {
  const [s, setS] = useState<PlatformAiSettings>()
  const [error, setError] = useState<string>()
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    opsApi.aiDefault().then(setS, (e) => setError(msg(e)))
  }, [])
  const save = async (u: { defaultProvider?: PlatformAiProvider; openrouterModel?: string | null }) => {
    setBusy(true)
    try {
      setS(await opsApi.setAiDefault(u))
      toast('Saved')
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  if (error) return <div className="ps-alert">Couldn’t load the AI setting: {error}</div>
  if (!s) return <Spinner size={18} />
  return (
    <section className="card" aria-label="The server’s AI" style={{ padding: 16 }}>
      <h2 className="ps-h2" style={{ marginTop: 0 }}>The server’s AI</h2>
      <p className="muted" style={{ marginTop: 0 }}>
        What runs for spaces that chose no AI provider and have no key of their own. Either way it is the server’s AI: members only, billed to the server’s
        account. A space that picks OpenRouter in Settings → AI without a key of its own also uses the OpenRouter key.
      </p>
      <div role="radiogroup" aria-label="The server’s AI" style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
        <label className="row" style={{ gap: 8 }}>
          <input type="radio" name="server-ai" checked={s.defaultProvider === 'anthropic'} disabled={busy} onChange={() => void save({ defaultProvider: 'anthropic' })} />
          <span>
            <strong>Claude</strong> <span className="muted">· ANTHROPIC_API_KEY {s.anthropicKey ? 'is set' : 'isn’t set'}</span>
          </span>
        </label>
        <label className="row" style={{ gap: 8 }}>
          <input type="radio" name="server-ai" checked={s.defaultProvider === 'openrouter'} disabled={busy || !s.openrouterKey} onChange={() => void save({ defaultProvider: 'openrouter' })} />
          <span>
            <strong>OpenRouter</strong> <span className="muted">· {s.openrouterKey ? `OPENROUTER_API_KEY is set · ${s.openrouterModel}` : 'set OPENROUTER_API_KEY on the server (Railway → Variables) first'}</span>
          </span>
        </label>
      </div>
      {s.openrouterKey && (
        <form
          className="row"
          style={{ gap: 6 }}
          onSubmit={(e) => {
            e.preventDefault()
            const v = String(new FormData(e.currentTarget).get('model') ?? '').trim()
            void save({ openrouterModel: v || null })
          }}
        >
          <input name="model" className="input mono" aria-label="OpenRouter model for the server’s key" placeholder="vendor/model (empty: the newest Claude Sonnet)" defaultValue={s.openrouterModel} spellCheck={false} disabled={busy} />
          <button className="btn sm" type="submit" disabled={busy}>
            Save model
          </button>
        </form>
      )}
    </section>
  )
}

function Audit() {
  const [q, setQ] = useState('')
  const [items, setItems] = useState<AuditEntry[]>()
  const [next, setNext] = useState<string>()
  const [error, setError] = useState<string>()
  useEffect(() => {
    let alive = true
    setItems(undefined)
    opsApi.audit({ q: q || undefined }).then(
      (p) => {
        if (!alive) return
        setItems(p.items)
        setNext(p.nextCursor)
      },
      (e) => alive && setError(msg(e)),
    )
    return () => {
      alive = false
    }
  }, [q])
  async function more() {
    if (!next) return
    const p = await opsApi.audit({ q: q || undefined, cursor: next })
    setItems((cur) => [...(cur ?? []), ...p.items])
    setNext(p.nextCursor)
  }
  return (
    <>
      <SearchBox label="Search the audit log" placeholder="Email, kind (signin.failed), IP or a request reference" onSearch={setQ} />
      {error ? <div className="ps-alert" role="alert">{error}</div> : !items ? <Spinner size={18} /> : !items.length ? <EmptyState icon={<ShieldCheck size={24} />} title="Nothing matches" /> : <AuditList items={items} label="Audit log, newest first" />}
      {next && items && <div className="row" style={{ justifyContent: 'center', marginTop: 12 }}><button className="btn" onClick={() => void more()}>Show older</button></div>}
    </>
  )
}

export default function OperatorPage() {
  usePageTitle('Operator')
  const operator = useSession((s) => s.operator === true)
  // ?tab=rehearsal (the link in a failed night's email) opens that tab
  const [tab, setTab] = useState<Tab>(() => {
    const asked = new URLSearchParams(window.location.search).get('tab')
    return TABS.find((t) => t.id === asked)?.id ?? 'people'
  })
  if (!operator)
    return (
      <div className="ps-page narrow" style={{ paddingTop: 70 }}>
        <EmptyState icon={<ShieldCheck size={24} />} title="This page isn’t here" body="The Operator page is only for the people who run this server." />
      </div>
    )
  return (
    <div className="ps-page">
      <div className="ps-page-head">
        <div>
          <span className="eyebrow">Server</span>
          <h1>Operator</h1>
          <p>Find and help people, see what happens on the live site week by week, see last night’s rehearsal, see who is on a free trial and what the membership website has said, delete spaces whose membership ended a month ago, read and answer the problems members report, look after jobs and storage, see what has broken in people’s browsers, make the media library and the demo videos, choose the server’s AI, and read the audit log. Everything done here is written to the audit log.</p>
        </div>
      </div>
      {tab !== 'rehearsal' && <RehearsalBanner onOpen={() => setTab('rehearsal')} />}
      {tab !== 'storage' && <BackupBanner onOpen={() => setTab('storage')} />}
      <Tabs id="ps-operator" tabs={TABS} value={tab} onChange={setTab} label="Operator tools" />
      <TabPanel tabs="ps-operator" value={tab}>
        {tab === 'people' ? <People /> : tab === 'live' ? <LiveSite /> : tab === 'rehearsal' ? <Rehearsal /> : tab === 'memberships' ? <Memberships /> : tab === 'problems' ? <Problems /> : tab === 'jobs' ? <Jobs /> : tab === 'crashes' ? <Crashes /> : tab === 'storage' ? <Storage /> : tab === 'library' ? <MediaLibrary /> : tab === 'demos' ? <DemoVideos /> : tab === 'score' ? <AiQuality /> : tab === 'ai' ? <ServerAi /> : <Audit />}
      </TabPanel>
    </div>
  )
}
