// Names spelled right (roadmap step 22): Settings → Names. The space's names, products and words of its own: the right
// spelling and what each tends to be heard as. The editor offers them where a transcript may have them wrong (Transcript
// → Names); any editor can change the list.
import { HEARD_MAX, NAMES_MAX, SPACE_NAME_MAX, nameProblem, type SpaceName } from '@producer/core'
import { Pencil, Plus, Trash2, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { namesApi, useSpaceNames } from '../../lib/namesApi'
import { useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { ConfirmDialog, Spinner } from '../ui'
import { relativeTime } from '../util'
import '../rules/rules.css'
import './names.css'

/** "tragedy, chat gtp" → ["tragedy", "chat gtp"]. */
export const heardWords = (s: string) =>
  s
    .split(/[,;\n]/)
    .map((x) => x.trim().replace(/\s+/g, ' '))
    .filter(Boolean)

function NameRow({ name, canEdit, onDelete }: { name: SpaceName; canEdit: boolean; onDelete: (n: SpaceName) => void }) {
  const ws = useSession((s) => s.workspaceId)
  const put = useSpaceNames((s) => s.put)
  const [editing, setEditing] = useState(false)
  const [right, setRight] = useState(name.right)
  const [heard, setHeard] = useState(name.heardAs.join(', '))
  const [busy, setBusy] = useState(false)
  const problem = editing ? nameProblem(right, heardWords(heard)) : null

  async function save(body: { right?: string; heardAs?: string[] }) {
    if (!ws) return
    setBusy(true)
    try {
      const r = await namesApi.update(ws, name.id, body)
      put(ws, (all) => all.map((x) => (x.id === name.id ? { ...x, ...r.name } : x)))
      setEditing(false)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }

  if (editing)
    return (
      <li className="ps-rule editing">
        <label className="label" htmlFor={`name-${name.id}`}>Spelled</label>
        <input id={`name-${name.id}`} className="input" maxLength={SPACE_NAME_MAX} value={right} onChange={(e) => setRight(e.target.value)} />
        <label className="label" htmlFor={`name-${name.id}-heard`} style={{ marginTop: 10 }}>Heard as <span className="muted">(commas between)</span></label>
        <input id={`name-${name.id}-heard`} className="input" value={heard} onChange={(e) => setHeard(e.target.value)} placeholder="tragedy, chat GTP" />
        {problem && right.trim().length >= 2 && <p className="ps-rule-like">{problem}</p>}
        <div className="ps-rule-row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn sm" onClick={() => (setEditing(false), setRight(name.right), setHeard(name.heardAs.join(', ')))}>Cancel</button>
          <button className="btn sm primary" disabled={busy || !!problem} onClick={() => void save({ right: right.trim(), heardAs: heardWords(heard) })}>
            {busy && <Spinner size={12} />} Save
          </button>
        </div>
      </li>
    )
  return (
    <li className="ps-rule">
      <div className="ps-rule-main">
        <p className="ps-rule-text ps-name-right">{name.right}</p>
        <span className="ps-rule-meta">
          {name.heardAs.length ? (
            <span className="ps-name-heard">
              heard as{' '}
              {name.heardAs.map((h) => (
                <span key={h} className="ps-name-chip">
                  {h}
                  {canEdit && (
                    <button type="button" aria-label={`Forget “${h}” for ${name.right}`} data-tip="Forget this one" disabled={busy} onClick={() => void save({ heardAs: name.heardAs.filter((x) => x !== h) })}>
                      <X size={10} />
                    </button>
                  )}
                </span>
              ))}
            </span>
          ) : (
            'found by its spelling and its sound'
          )}
          {' · '}added by {name.createdByName ?? 'someone'} {relativeTime(name.createdAt)}
        </span>
      </div>
      {canEdit && (
        <div className="ps-rule-actions">
          <button className="btn sm ghost icon" aria-label={`Edit: ${name.right}`} data-tip="Edit" onClick={() => setEditing(true)}>
            <Pencil size={13} />
          </button>
          <button className="btn sm ghost icon" aria-label={`Delete: ${name.right}`} data-tip="Delete" onClick={() => onDelete(name)}>
            <Trash2 size={13} />
          </button>
        </div>
      )}
    </li>
  )
}

export function NamesSettings() {
  const ws = useSession((s) => s.workspaceId)
  const { list, loading, error, load, put } = useSpaceNames()
  const [right, setRight] = useState('')
  const [heard, setHeard] = useState('')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<SpaceName>()
  const [delBusy, setDelBusy] = useState(false)
  useEffect(() => void load(ws), [ws, load])
  const names = list?.names ?? []
  const problem = right.trim().length >= 2 ? nameProblem(right, heardWords(heard)) : null

  async function add() {
    if (!ws || problem || right.trim().length < 2) return
    setBusy(true)
    try {
      const r = await namesApi.add(ws, { right: right.trim(), heardAs: heardWords(heard) })
      put(ws, (all) => (r.added ? [...all, r.name] : all.map((x) => (x.id === r.name.id ? { ...x, ...r.name } : x))).sort((a, b) => a.right.localeCompare(b.right, 'en', { sensitivity: 'base' })))
      setRight('')
      setHeard('')
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  async function remove() {
    if (!ws || !deleting) return
    setDelBusy(true)
    try {
      await namesApi.remove(ws, deleting.id)
      put(ws, (all) => all.filter((x) => x.id !== deleting.id))
      setDeleting(undefined)
    } catch (e) {
      toastError(e)
    } finally {
      setDelBusy(false)
    }
  }

  if (!ws) return <p className="muted">Open a space to see its names.</p>
  if (loading && !list) return <div className="skeleton" style={{ height: 100, borderRadius: 12 }} />
  if (error && !list)
    return (
      <div className="ps-alert">
        Couldn’t load the names. <button className="btn sm" onClick={() => void load(ws, true)}>Try again</button>
      </div>
    )
  const canEdit = !!list?.canEdit
  return (
    <div className="ps-rules">
      {names.length ? (
        <ul className="ps-rule-list">
          {names.map((n) => (
            <NameRow key={n.id} name={n} canEdit={canEdit} onDelete={setDeleting} />
          ))}
        </ul>
      ) : (
        <p className="muted ps-rules-empty">
          No names yet. Add the people, products and words your recordings use. When you correct a word in a transcript, Producer offers to add it here.
        </p>
      )}
      <p className="muted ps-rules-use">
        {names.length} of {NAMES_MAX} names. A transcript is checked against them in the editor (Transcript → Names); nothing is changed until you choose. The AI that writes posts, titles and graphics is given the spellings too.
      </p>
      {canEdit && names.length < NAMES_MAX && (
        <form
          className="ps-rule-add"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <div className="ps-name-add">
            <div>
              <label className="label" htmlFor="name-new">A name, product or word</label>
              <input id="name-new" className="input" maxLength={SPACE_NAME_MAX} value={right} onChange={(e) => setRight(e.target.value)} placeholder="ChatGPT" />
            </div>
            <div>
              <label className="label" htmlFor="name-new-heard">Heard as <span className="muted">(optional, commas between)</span></label>
              <input id="name-new-heard" className="input" value={heard} onChange={(e) => setHeard(e.target.value)} placeholder="tragedy, chat GTP" />
            </div>
          </div>
          {problem && <p className="ps-rule-like">{problem}</p>}
          <p className="muted ps-name-hint">
            Without “heard as”, Producer finds it spelled another way or sounding alike, but never in place of an everyday word: if “Claude” comes out as “cloud”, add “cloud” here (up to {HEARD_MAX}).
          </p>
          <div className="ps-rule-row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn primary sm" disabled={busy || !!problem || right.trim().length < 2}>
              {busy ? <Spinner size={12} /> : <Plus size={13} />} Add
            </button>
          </div>
        </form>
      )}
      {deleting && (
        <ConfirmDialog title="Delete this name?" body={`“${deleting.right}” won’t be looked for in transcripts any more. Words already changed stay as they are.`} confirmLabel="Delete" busy={delBusy} onConfirm={() => void remove()} onClose={() => setDeleting(undefined)} />
      )}
    </div>
  )
}
