// Settings → Agents (roadmap step 13a): keys that let an AI app a person already uses (Claude, or any other that speaks
// MCP) read and edit this space as them. The key is shown once, with how to connect; the list says what each may do and
// when it was last used. Anyone makes their own; owners see and remove everyone's.
import { AGENT_ACCESS, AGENT_KEY_NAME_MAX, claudeCodeCommand, type AgentAccess, type AgentKeyView } from '@producer/core'
import { AlertTriangle, Bot, Copy, Plus, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { api } from '../../lib/api'
import { currentWorkspace, useSession } from '../../lib/session'
import { toast, toastError } from '../../lib/toast'
import { ConfirmDialog, Modal, Spinner, TabPanel, Tabs, useAsync } from '../ui'
import { copyText, relativeTime } from '../util'
import './agents.css'

const accessName = (a: AgentAccess) => AGENT_ACCESS.find((x) => x.id === a)!.name

/** "Read and edit · made by Ada 3 days ago · last used 5 minutes ago by Claude" */
export function keyLine(k: AgentKeyView): string {
  return [
    accessName(k.access),
    `made ${k.mine ? '' : `by ${k.by.name} `}${relativeTime(k.createdAt)}`,
    k.lastUsedAt ? `last used ${relativeTime(k.lastUsedAt)}${k.lastApp ? ` by ${k.lastApp}` : ''}` : 'not used yet',
  ].join(' · ')
}

function Copyable({ label, text }: { label: string; text: string }) {
  return (
    <div className="ps-agent-copy">
      <span>{label}</span>
      <code>{text}</code>
      <button type="button" className="btn sm" aria-label={`Copy ${label}`} onClick={() => void copyText(text).then((ok) => toast(ok ? 'Copied' : 'Couldn’t copy: select it and copy it yourself'))}>
        <Copy size={13} /> Copy
      </button>
    </div>
  )
}

type App = 'claude' | 'code' | 'other'

/** The key, once, and what to do with it. */
function NewKey({ secret, url, name, onClose }: { secret: string; url: string; name: string; onClose: () => void }) {
  const [app, setApp] = useState<App>('claude')
  return (
    <Modal title={`“${name}” is ready`} subtitle="Connect your AI app now: the key is shown only this once. Anyone who has it can do what it allows, so treat it like a password." onClose={onClose} width={640} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
      <Copyable label="Key" text={secret} />
      <Copyable label="Address" text={url} />
      <Tabs
        id="agent-app"
        className="ps-seg"
        label="Your AI app"
        value={app}
        onChange={setApp}
        tabs={[
          { id: 'claude', label: 'Claude' },
          { id: 'code', label: 'Claude Code' },
          { id: 'other', label: 'Another app' },
        ]}
        style={{ margin: '16px 0 10px' }}
      />
      <TabPanel tabs="agent-app" value={app}>
        {app === 'claude' && (
          <ol className="ps-agent-steps">
            <li>On claude.ai or in the Claude app, open <b>Connectors</b>, then <b>Add</b> → <b>Add custom connector</b>.</li>
            <li>Paste the address, call it Producer Studio and press <b>Continue</b>.</li>
            <li>If it offers <b>API key</b>, choose <b>No sign-in</b>. Open <b>Request headers</b>, pick <b>authorization</b>, and as its value type <code>Bearer</code>, a space, then paste the key.</li>
            <li>Press <b>Add</b>. Then ask it, for example: “List my Producer projects.”</li>
          </ol>
        )}
        {app === 'code' && (
          <>
            <p className="ps-agent-steps">Run this once in a terminal:</p>
            <Copyable label="Command" text={claudeCodeCommand(url, secret)} />
          </>
        )}
        {app === 'other' && (
          <p className="ps-agent-steps">
            Any app that speaks MCP over HTTP and lets you set a header: give it the address, and the header <code>Authorization: Bearer</code> followed by the key. ChatGPT connects only by signing in, which isn’t here yet.
          </p>
        )}
      </TabPanel>
    </Modal>
  )
}

export function AgentSettings() {
  const ws = useSession((s) => s.workspaceId)
  const space = useSession((s) => currentWorkspace(s)?.name)
  const { data, loading, error, reload } = useAsync(() => (ws ? api.agentKeys(ws) : Promise.resolve(undefined)), [ws])
  const [making, setMaking] = useState(false)
  const [name, setName] = useState('')
  const [access, setAccess] = useState<AgentAccess>()
  const [busy, setBusy] = useState(false)
  const [made, setMade] = useState<{ secret: string; name: string }>()
  const [removing, setRemoving] = useState<AgentKeyView>()

  if (loading && !data) return <Spinner size={16} />
  if (error || !data || !ws)
    return (
      <div className="ps-alert">
        Couldn’t load the keys. <button className="btn sm" onClick={reload}>Retry</button>
      </div>
    )
  const may = AGENT_ACCESS.filter((a) => data.mayGive.includes(a.id))
  const picked = access && data.mayGive.includes(access) ? access : may[0].id

  async function make() {
    setBusy(true)
    try {
      const r = await api.makeAgentKey(ws!, { name: name.trim(), access: picked })
      setMade({ secret: r.secret, name: r.key.name })
      setMaking(false)
      setName('')
      reload()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  async function remove(k: AgentKeyView) {
    setBusy(true)
    try {
      await api.removeAgentKey(ws!, k.id)
      toast(`Removed “${k.name}”`)
      setRemoving(undefined)
      reload()
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="ps-agents">
      <p className="ps-agent-lead">
        Connect Claude, or another AI app you already use, to {space ? <b>{space}</b> : 'this space'}, then ask it to find your recordings, read what is said, cut and caption projects, make shorts, export them and write the posts. Every change to a project shows in the editor and in version history, where you can go back. A video it sends to Publisher still waits for approval there. It can’t delete projects or media, invite people, change settings or spend this space’s AI.
      </p>
      {data.keys.length > 0 && (
        <ul className="ps-agent-keys">
          {data.keys.map((k) => (
            <li key={k.id}>
              <span className="ps-set-icon"><Bot size={17} /></span>
              <div>
                <strong>{k.name} <small>{k.hint}</small></strong>
                <span>{keyLine(k)}</span>
                {k.problem && <span className="bad"><AlertTriangle size={13} /> {k.problem}</span>}
              </div>
              <button className="btn ghost sm" aria-label={`Remove ${k.name}`} onClick={() => setRemoving(k)}><Trash2 size={14} /> Remove</button>
            </li>
          ))}
        </ul>
      )}
      {making ? (
        <form
          className="ps-agent-form"
          onSubmit={(e) => {
            e.preventDefault()
            void make()
          }}
        >
          <label className="label" htmlFor="agent-name">Name</label>
          <input id="agent-name" className="input" autoFocus maxLength={AGENT_KEY_NAME_MAX} placeholder="Claude on my laptop" value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          <p className="ps-agent-hint">Version history says which key made a change, by this name.</p>
          <fieldset>
            <legend className="label">What it may do</legend>
            {may.map((a) => (
              <label key={a.id} className="ps-agent-access">
                <input type="radio" name="agent-access" checked={picked === a.id} onChange={() => setAccess(a.id)} />
                <span><strong>{a.name}</strong>{a.hint}</span>
              </label>
            ))}
          </fieldset>
          {may.length === 1 && <p className="ps-agent-hint">You can only view this space, so your key only reads.</p>}
          <div className="ps-agent-row">
            <button type="button" className="btn sm" onClick={() => setMaking(false)}>Cancel</button>
            <button type="submit" className="btn sm primary" disabled={busy || !name.trim()}>{busy && <Spinner size={12} />} Make the key</button>
          </div>
        </form>
      ) : (
        <button className="btn" onClick={() => setMaking(true)}><Plus size={14} /> Connect an AI app</button>
      )}
      {made && <NewKey secret={made.secret} name={made.name} url={data.url} onClose={() => setMade(undefined)} />}
      {removing && (
        <ConfirmDialog
          title={`Remove “${removing.name}”?`}
          body={`The app using it${removing.mine ? '' : ` (${removing.by.name}’s)`} stops working with this space at once. What it already did stays.`}
          confirmLabel="Remove"
          busy={busy}
          onClose={() => setRemoving(undefined)}
          onConfirm={() => void remove(removing)}
        />
      )}
    </div>
  )
}
