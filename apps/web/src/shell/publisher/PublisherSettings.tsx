// Settings → Publisher (roadmap step 12b): connect this space to MeYouSocial Publisher with its address and a write
// token made there (Settings → API tokens). The token is kept encrypted and never shown again; Check asks Publisher.
import { publisherOrigin, publisherTokenProblem, type PublisherLinkView } from '@producer/core'
import { AlertTriangle, CheckCircle2, RefreshCw, Unlink } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { currentWorkspace, useSession } from '../../lib/session'
import { toast, toastError } from '../../lib/toast'
import { ConfirmDialog, Spinner, useAsync } from '../ui'
import { relativeTime } from '../util'
import './publisher.css'

function Status({ link }: { link: PublisherLinkView }) {
  if (link.checkError)
    return (
      <p className="ps-pub-status bad" role="status">
        <AlertTriangle size={14} /> {link.checkError}
      </p>
    )
  if (!link.checkedAt) return <p className="ps-pub-status">Not checked yet.</p>
  return (
    <p className="ps-pub-status ok" role="status">
      <CheckCircle2 size={14} /> Working: posts go to {link.workspace ? `“${link.workspace}”` : 'its workspace'}
      {link.accounts != null ? `, ${link.accounts === 1 ? '1 connected account' : `${link.accounts} connected accounts`}` : ''}. Checked {relativeTime(link.checkedAt)}.
    </p>
  )
}

export function PublisherSettings() {
  const ws = useSession((s) => s.workspaceId)
  const owner = useSession((s) => currentWorkspace(s)?.role === 'owner')
  const { data, loading, setData } = useAsync(() => (ws ? api.publisherLink(ws) : Promise.resolve(undefined)), [ws])
  const link = data?.link ?? null
  const [editing, setEditing] = useState(false)
  const [url, setUrl] = useState('')
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState<'save' | 'check' | 'remove'>()
  const [confirm, setConfirm] = useState(false)
  const origin = url.trim() ? publisherOrigin(url) : undefined
  const urlProblem = origin && 'error' in origin ? origin.error : undefined
  const tokenProblem = token.trim() ? publisherTokenProblem(token) : null

  async function run(kind: 'save' | 'check' | 'remove') {
    if (!ws) return
    setBusy(kind)
    try {
      if (kind === 'save') {
        const r = await api.savePublisherLink(ws, { url: url.trim(), token: token.trim() })
        setData({ link: r.link })
        setEditing(false)
        setToken('')
        toast(r.link.checkError ? 'Saved, but the check failed — see below' : 'Connected to Publisher')
      } else if (kind === 'check') setData({ link: (await api.checkPublisherLink(ws)).link })
      else {
        await api.removePublisherLink(ws)
        setData({ link: null })
        toast('Disconnected from Publisher')
      }
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(undefined)
    }
  }

  if (loading && !data) return <Spinner size={16} />
  const form = (
    <form
      className="ps-pub-form"
      onSubmit={(e) => {
        e.preventDefault()
        void run('save')
      }}
    >
      <label className="label" htmlFor="pub-url">Publisher’s address</label>
      <input id="pub-url" className="input" placeholder="https://myspublisher.app" value={url} onChange={(e) => setUrl(e.target.value)} autoComplete="off" />
      {urlProblem && <p className="ps-pub-hint bad">{urlProblem}</p>}
      <label className="label" htmlFor="pub-token">Write token</label>
      <input id="pub-token" className="input" type="password" placeholder="mys_…" value={token} onChange={(e) => setToken(e.target.value)} autoComplete="off" />
      {tokenProblem ? <p className="ps-pub-hint bad">{tokenProblem}</p> : <p className="ps-pub-hint">In Publisher: Settings → API tokens → a token with read and write. It is kept encrypted and never shown again.</p>}
      <div className="ps-pub-row">
        {link && (
          <button type="button" className="btn sm" onClick={() => (setEditing(false), setToken(''))}>
            Cancel
          </button>
        )}
        <button type="submit" className="btn sm primary" disabled={!!busy || !url.trim() || !token.trim() || !!urlProblem || !!tokenProblem}>
          {busy === 'save' && <Spinner size={12} />} Connect
        </button>
      </div>
    </form>
  )

  if (!link)
    return owner ? (
      <>
        <p className="ps-pub-lead">Send a finished export to Publisher as a social post with its words for each network. It waits there for a person to approve it before anything is posted.</p>
        {form}
      </>
    ) : (
      <p className="ps-pub-lead">This space isn’t connected to Publisher. A space owner connects it here.</p>
    )
  return (
    <div className="ps-pub">
      <div className="ps-set-row" style={{ borderTop: 0, marginTop: 0, paddingTop: 0 }}>
        <div>
          <strong>{link.url}</strong>
          <span>Token {link.tokenHint}</span>
        </div>
        {owner && !editing && (
          <div className="ps-pub-row">
            <button className="btn sm" disabled={!!busy} onClick={() => void run('check')}>
              {busy === 'check' ? <Spinner size={12} /> : <RefreshCw size={13} />} Check
            </button>
            <button className="btn sm" onClick={() => (setEditing(true), setUrl(link.url))}>
              Change
            </button>
            <button className="btn sm" disabled={!!busy} onClick={() => setConfirm(true)}>
              <Unlink size={13} /> Disconnect
            </button>
          </div>
        )}
      </div>
      <Status link={link} />
      {editing && form}
      {confirm && (
        <ConfirmDialog
          title="Disconnect from Publisher?"
          body="Send to Publisher stops working in this space until it is connected again. Posts already sent stay in Publisher."
          confirmLabel="Disconnect"
          onClose={() => setConfirm(false)}
          onConfirm={() => (setConfirm(false), void run('remove'))}
        />
      )}
    </div>
  )
}
