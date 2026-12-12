// /connect (roadmap step 13c): an AI app asks a signed-in person to let it into one of their spaces. The page says what
// the app calls itself and where it will send them back to, they pick the space and whether it may edit, and Allow or
// Don't allow sends them back with the answer. Nothing is given before Allow.
import { AGENT_ACCESS, type AgentAccess, type AgentConnectAsk } from '@producer/core'
import { AlertTriangle, Bot, Check, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { HttpError, api } from '../../lib/api'
import { useSession } from '../../lib/session'
import { Frame } from '../AccountAuthPages'
import { Spinner, useAsync } from '../ui'
import './agents.css'

/** Leaves for the app's address (tests watch it). */
export const leave = { to: (url: string) => window.location.assign(url) }

const why = (e: unknown, or: string) => (e instanceof HttpError ? e.body?.error || e.message : or)

export function ConnectPage() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const user = useSession((s) => s.user)
  const current = useSession((s) => s.workspaceId)
  const logout = useSession((s) => s.logout)
  const query = search.replace(/^\?/, '')
  const { data, error, loading, reload } = useAsync(() => api.agentAsk(query), [query])
  const [space, setSpace] = useState<string>()
  const [access, setAccess] = useState<AgentAccess>()
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string>()
  // coming back with the browser's Back button shows the page as it was left: let it be used again
  useEffect(() => {
    const back = () => setBusy(false)
    window.addEventListener('pageshow', back)
    return () => window.removeEventListener('pageshow', back)
  }, [])

  if (loading && !data) return <Frame eyebrow="Connect an app" title="One moment"><Spinner size={20} /></Frame>
  if (!data)
    return (
      <Frame eyebrow="Connect an app" title="This app can’t be connected">
        <p className="sub" role="alert">{why(error, 'Producer Studio couldn’t be reached. Check your connection and try again.')}</p>
        <div className="ps-connect-row">
          <button className="btn" onClick={reload}>Try again</button>
          <Link className="btn ghost" to="/">Go to Producer Studio</Link>
        </div>
      </Frame>
    )
  const { app } = data
  if (data.problem)
    return (
      <Frame eyebrow="Connect an app" title={`${app.name} can’t be connected`}>
        <p className="sub" role="alert">It asked in a way Producer can’t accept ({data.problem}). Nothing was shared with it.</p>
        <div className="ps-connect-row">
          <button className="btn primary" onClick={() => leave.to(data.no)}>Back to {app.host}</button>
          <Link className="btn ghost" to="/">Go to Producer Studio</Link>
        </div>
      </Frame>
    )
  const chosen = data.spaces.find((s) => s.id === space) ?? data.spaces.find((s) => s.id === current) ?? data.spaces[0]
  const may = AGENT_ACCESS.filter((a) => chosen?.mayGive.includes(a.id))
  const picked = access && chosen?.mayGive.includes(access) ? access : may[0]?.id

  async function allow() {
    if (!chosen || !picked) return
    setBusy(true)
    setErr(undefined)
    try {
      leave.to((await api.agentAllow({ query, workspaceId: chosen.id, access: picked })).to)
    } catch (e) {
      setErr(why(e, 'Producer Studio couldn’t be reached. Try again.'))
      setBusy(false)
    }
  }
  async function switchAccount() {
    await logout()
    navigate(`/login?next=${encodeURIComponent(`/connect${search}`)}`, { replace: true })
  }

  return (
    <Frame eyebrow="Connect an app" title={`Let ${app.name} into Producer Studio?`}>
      <p className="sub">
        <Bot size={15} aria-hidden /> It works as you, <b>{user?.email}</b>, in the one space you choose.{' '}
        <button type="button" className="ps-connect-link" onClick={() => void switchAccount()}>Use another account</button>
      </p>
      <From app={app} />
      {err && <div className="ps-alert" role="alert">{err}</div>}
      {!chosen ? (
        <div className="ps-alert" role="alert">You’re not in any space yet. <Link to="/">Open Producer Studio</Link> first, then connect again.</div>
      ) : (
        <form
          className="ps-agent-form"
          onSubmit={(e) => {
            e.preventDefault()
            void allow()
          }}
        >
          <label className="label" htmlFor="connect-space">Space</label>
          <select id="connect-space" className="input" value={chosen.id} onChange={(e) => setSpace(e.target.value)}>
            {data.spaces.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <fieldset>
            <legend className="label">What it may do</legend>
            {may.map((a) => (
              <label key={a.id} className="ps-agent-access">
                <input type="radio" name="connect-access" checked={picked === a.id} onChange={() => setAccess(a.id)} />
                <span><strong>{a.name}</strong>{a.hint}</span>
              </label>
            ))}
          </fieldset>
          {may.length === 1 && <p className="ps-agent-hint">{data.readOnly ? `${app.name} only asked to read.` : 'You can only view this space, so it can only read.'}</p>}
          <ul className="ps-connect-can">
            {picked === 'edit' && <li><Check size={14} aria-hidden /> Export, make links to share, and send to Publisher, when you ask it to</li>}
            <li className="no"><X size={14} aria-hidden /> Never: delete projects or media, invite people, change settings or spend the space’s AI</li>
          </ul>
          <div className="ps-connect-row">
            <button type="submit" className="btn primary" disabled={busy}>{busy && <Spinner />} Allow</button>
            <button type="button" className="btn ghost" disabled={busy} onClick={() => leave.to(data.no)}>Don’t allow</button>
          </div>
          <p className="ps-agent-hint">Disconnect it any time in Settings → Agents.</p>
        </form>
      )}
    </Frame>
  )
}

/** Where the person goes back to: the one thing about an app that it can't make up. */
function From({ app }: { app: AgentConnectAsk['app'] }) {
  return app.local ? (
    <p className="ps-connect-from warn"><AlertTriangle size={15} aria-hidden /> <span>It says it runs <b>on this computer</b>. Only allow it if you started this just now, from an app of your own.</span></p>
  ) : (
    <p className="ps-connect-from"><span>You’ll go back to <b>{app.host}</b>. Only allow it if that is where you came from.</span></p>
  )
}
