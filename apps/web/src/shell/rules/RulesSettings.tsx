// "Memory", part 4a: Settings → Rules for the AI. Each rule in plain words, where it applies, who saved it, when and
// from where; a switch to turn it off, edit and delete (an owner, or whoever saved it). Up to 30 a space, and the ones
// that are on within 2,000 characters together; a new rule like one already there is pointed out.
import { RULE_AREA_NAMES, RULE_MAX, RULE_SOURCE_NAMES, RULE_TEXT_MAX, RULES_CHARS_MAX, rulesChars, similarRule, type RuleWhere, type SpaceRule } from '@producer/core'
import { BookmarkPlus, Pencil, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { rulesApi } from '../../lib/rulesApi'
import { currentWorkspace, useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { ConfirmDialog, Spinner, useAsync } from '../ui'
import { relativeTime } from '../util'
import { RuleWhereChoice } from './SaveRule'
import { RuleSuggestions } from './SuggestRule'
import './rules.css'

function fromWords(r: SpaceRule): string {
  if (!r.from) return ''
  const where = RULE_SOURCE_NAMES[r.from.source] ?? ''
  return r.from.projectName ? `from ${where}, in ${r.from.projectName}` : `from ${where}`
}

function RuleRow({ rule, mayChange, onChange, onDelete, all }: { rule: SpaceRule; mayChange: boolean; onChange: (r: SpaceRule) => void; onDelete: (r: SpaceRule) => void; all: SpaceRule[] }) {
  const ws = useSession((s) => s.workspaceId)
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(rule.text)
  const [where, setWhere] = useState<RuleWhere>(rule.where)
  const [busy, setBusy] = useState(false)
  const like = editing && text.trim().length > 3 ? similarRule(all, text, rule.id) : undefined

  async function patch(body: { text?: string; where?: RuleWhere; on?: boolean }) {
    if (!ws) return
    setBusy(true)
    try {
      onChange((await rulesApi.update(ws, rule.id, body)).rule)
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
        <label className="label" htmlFor={`rule-${rule.id}`}>The rule</label>
        <textarea id={`rule-${rule.id}`} className="input" rows={2} maxLength={RULE_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} />
        {like && <p className="ps-rule-like">This looks like another rule: “{like.text}”</p>}
        <div className="label" style={{ marginTop: 10 }}>Where it applies</div>
        <RuleWhereChoice value={where} onChange={setWhere} idPrefix={`rule-${rule.id}-where`} />
        <div className="ps-rule-row" style={{ justifyContent: 'flex-end' }}>
          <button className="btn sm" onClick={() => (setEditing(false), setText(rule.text), setWhere(rule.where))}>Cancel</button>
          <button className="btn sm primary" disabled={busy || text.trim().length < 2} onClick={() => void patch({ text: text.trim(), where })}>
            {busy && <Spinner size={12} />} Save
          </button>
        </div>
      </li>
    )
  return (
    <li className={rule.on ? 'ps-rule' : 'ps-rule off'}>
      <div className="ps-rule-main">
        <p className="ps-rule-text">{rule.text}</p>
        <span className="ps-rule-meta">
          <span className="ps-rule-area">{RULE_AREA_NAMES[rule.where]}</span>
          {' · '}saved by {rule.createdByName ?? 'someone'} {relativeTime(rule.createdAt)}
          {rule.from && ` ${fromWords(rule)}`}
          {!rule.on && ' · off'}
        </span>
      </div>
      <div className="ps-rule-actions">
        <button
          type="button"
          role="switch"
          aria-checked={rule.on}
          aria-label={`On: ${rule.text}`}
          className={rule.on ? 'ps-toggle on' : 'ps-toggle'}
          disabled={!mayChange || busy}
          data-tip={mayChange ? (rule.on ? 'Turn it off: kept here, sent to no AI' : 'Turn it on') : 'Only an owner, or whoever saved it, can change it'}
          onClick={() => void patch({ on: !rule.on })}
        >
          <i />
        </button>
        {mayChange && (
          <>
            <button className="btn sm ghost icon" aria-label={`Edit: ${rule.text}`} data-tip="Edit" onClick={() => setEditing(true)}>
              <Pencil size={13} />
            </button>
            <button className="btn sm ghost icon" aria-label={`Delete: ${rule.text}`} data-tip="Delete" onClick={() => onDelete(rule)}>
              <Trash2 size={13} />
            </button>
          </>
        )}
      </div>
    </li>
  )
}

export function RulesSettings() {
  const ws = useSession((s) => s.workspaceId)
  const space = useSession(currentWorkspace)
  const me = useSession((s) => s.user?.id)
  const { data, loading, error, reload, setData } = useAsync(() => (ws ? rulesApi.list(ws) : Promise.resolve(undefined)), [ws])
  const [text, setText] = useState('')
  const [where, setWhere] = useState<RuleWhere>('everywhere')
  const [busy, setBusy] = useState(false)
  const [deleting, setDeleting] = useState<SpaceRule>()
  const [delBusy, setDelBusy] = useState(false)
  const rules = data?.rules ?? []
  const like = text.trim().length > 3 ? similarRule(rules, text) : undefined
  const owner = space?.role === 'owner'
  const used = rulesChars(rules)

  const put = (r: SpaceRule) => setData((d) => ({ rules: (d?.rules ?? []).map((x) => (x.id === r.id ? { ...x, ...r } : x)), canAdd: d?.canAdd ?? false }))

  async function add() {
    if (!ws || text.trim().length < 2) return
    setBusy(true)
    try {
      const r = await rulesApi.add(ws, { text: text.trim(), where, from: { source: 'settings' } })
      setData((d) => ({ rules: [...(d?.rules ?? []), r.rule], canAdd: d?.canAdd ?? true }))
      setText('')
      setWhere('everywhere')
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
      await rulesApi.remove(ws, deleting.id)
      setData((d) => ({ rules: (d?.rules ?? []).filter((x) => x.id !== deleting.id), canAdd: d?.canAdd ?? false }))
      setDeleting(undefined)
    } catch (e) {
      toastError(e)
    } finally {
      setDelBusy(false)
    }
  }

  if (!ws) return <p className="muted">Open a space to see its rules.</p>
  if (loading && !data) return <div className="skeleton" style={{ height: 120, borderRadius: 12 }} />
  if (error && !data)
    return (
      <div className="ps-alert">
        Couldn’t load the rules. <button className="btn sm" onClick={reload}>Try again</button>
      </div>
    )
  return (
    <div className="ps-rules">
      {data?.canAdd && <RuleSuggestions onSaved={(r) => setData((d) => ({ rules: [...(d?.rules ?? []), r], canAdd: d?.canAdd ?? true }))} />}
      {rules.length ? (
        <ul className="ps-rule-list">
          {rules.map((r) => (
            <RuleRow key={r.id} rule={r} all={rules} mayChange={!!data?.canAdd && (owner || r.createdBy === me)} onChange={put} onDelete={setDeleting} />
          ))}
        </ul>
      ) : (
        <p className="muted ps-rules-empty">
          No rules yet. When you tell the AI what to change (“no jargon”, “our product is always written Data 360”), press <b>Save as a rule</b> beside it, or add one here.
        </p>
      )}
      <p className="muted ps-rules-use">
        {rules.length} of {RULE_MAX} rules · the ones that are on use {used.toLocaleString('en')} of {RULES_CHARS_MAX.toLocaleString('en')} characters. Your own words in a request win over a rule.
      </p>
      {data?.canAdd && rules.length < RULE_MAX && (
        <form
          className="ps-rule-add"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <label className="label" htmlFor="rule-new">Add a rule</label>
          <textarea id="rule-new" className="input" rows={2} maxLength={RULE_TEXT_MAX} value={text} onChange={(e) => setText(e.target.value)} placeholder="Always write the product as “Data 360” on screen." />
          {like && <p className="ps-rule-like">This looks like a rule the space already has: “{like.text}”</p>}
          <div className="label" style={{ marginTop: 10 }}>Where it applies</div>
          <RuleWhereChoice value={where} onChange={setWhere} idPrefix="rule-new-where" />
          <div className="ps-rule-row" style={{ justifyContent: 'flex-end' }}>
            <button className="btn primary sm" disabled={busy || text.trim().length < 2}>
              {busy ? <Spinner size={12} /> : <BookmarkPlus size={13} />} Add the rule
            </button>
          </div>
        </form>
      )}
      {deleting && (
        <ConfirmDialog title="Delete this rule?" body={`“${deleting.text}” — no AI in this space will follow it any more. To keep it but stop it for now, turn it off instead.`} confirmLabel="Delete" busy={delBusy} onConfirm={() => void remove()} onClose={() => setDeleting(undefined)} />
      )}
    </div>
  )
}
