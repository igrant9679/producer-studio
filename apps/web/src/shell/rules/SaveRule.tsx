// "Memory", part 4a: "Save as a rule" beside the places a person tells the AI what to do in their own words (the
// rewrite box, the assistant, the brief's notes, Voice Studio's writer), and the line "Followed this space's N rules"
// under a result. The box holds the words as typed, can have the AI word them as a rule, and says where it applies.
import { RULE_AREAS, RULE_AREA_NAMES, RULE_TEXT_MAX, similarRule, type RuleFrom, type RuleWhere, type SpaceRule } from '@producer/core'
import { BookmarkPlus, Check, ListChecks, Sparkles } from 'lucide-react'
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { rulesApi } from '../../lib/rulesApi'
import { canEdit, useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { Modal, Spinner } from '../ui'
import './rules.css'

const WHERES: RuleWhere[] = ['everywhere', ...RULE_AREAS]

/** Where a rule applies: everywhere (the default) or one area. */
export function RuleWhereChoice({ value, onChange, idPrefix }: { value: RuleWhere; onChange: (w: RuleWhere) => void; idPrefix: string }) {
  return (
    <div className="ps-rule-where" role="radiogroup" aria-label="Where it applies">
      {WHERES.map((w) => (
        <button key={w} type="button" id={`${idPrefix}-${w}`} role="radio" aria-checked={value === w} className={value === w ? 'chip active' : 'chip'} onClick={() => onChange(w)}>
          {RULE_AREA_NAMES[w]}
        </button>
      ))}
    </div>
  )
}

/** The box: the words, "Word it as a rule", where it applies, Save. */
export function SaveRuleModal({ text, from, where: initialWhere = 'everywhere', onClose, onSaved, workspaceId, corrections }: { text: string; from: RuleFrom; where?: RuleWhere; onClose: () => void; onSaved?: (r: SpaceRule) => void; workspaceId?: string; corrections?: string[] }) {
  const current = useSession((s) => s.workspaceId)
  const ws = workspaceId ?? current
  const [words, setWords] = useState(text.trim().slice(0, RULE_TEXT_MAX))
  const [where, setWhere] = useState<RuleWhere>(initialWhere)
  const [busy, setBusy] = useState<'' | 'word' | 'save'>('')
  const [saved, setSaved] = useState(false)
  const [rules, setRules] = useState<SpaceRule[]>([])
  useEffect(() => {
    if (ws) rulesApi.list(ws).then((r) => setRules(r.rules), () => undefined)
  }, [ws])
  const like = words.trim().length > 3 ? similarRule(rules, words) : undefined

  async function word() {
    if (!ws || !words.trim()) return
    setBusy('word')
    try {
      setWords((await rulesApi.word(ws, words)).text)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy('')
    }
  }
  async function save() {
    if (!ws || words.trim().length < 2) return
    setBusy('save')
    try {
      const r = await rulesApi.add(ws, { text: words.trim(), where, from, ...(corrections?.length ? { corrections } : {}) })
      setSaved(true)
      onSaved?.(r.rule)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy('')
    }
  }

  if (saved)
    return (
      <Modal title="Saved as a rule" onClose={onClose} width={460} footer={<button className="btn primary" onClick={onClose}>Done</button>}>
        <p className="ps-rule-saved">
          <Check size={16} /> Saved. Every AI in this space follows it from now on.
        </p>
        <p className="muted">
          See, change or turn off the space’s rules in <Link to="/settings#rules" onClick={onClose}>Settings → Rules for the AI</Link>.
        </p>
      </Modal>
    )
  return (
    <Modal
      title="Save as a rule"
      subtitle="Every AI in this space follows it from now on: the writer, the assistant, the script, the graphics, the cut of a recording, the drawings and the finish check."
      onClose={onClose}
      width={520}
      footer={
        <>
          <button className="btn" onClick={onClose}>Cancel</button>
          <button className="btn primary" onClick={() => void save()} disabled={!!busy || words.trim().length < 2}>
            {busy === 'save' ? <Spinner size={13} /> : <BookmarkPlus size={14} />} Save the rule
          </button>
        </>
      }
    >
      <label className="label" htmlFor="rule-words">The rule</label>
      <textarea id="rule-words" className="input" rows={3} maxLength={RULE_TEXT_MAX} value={words} onChange={(e) => setWords(e.target.value)} placeholder="Write short sentences without jargon." />
      <div className="ps-rule-row">
        <button type="button" className="btn sm" onClick={() => void word()} disabled={!!busy || !words.trim()} data-tip="Your space’s AI turns your words into one short rule (about a tenth of a cent)">
          {busy === 'word' ? <Spinner size={13} /> : <Sparkles size={13} />} Word it as a rule
        </button>
        <span className="muted ps-rule-count">{words.trim().length}/{RULE_TEXT_MAX}</span>
      </div>
      {like && (
        <p className="ps-rule-like" role="status">
          This looks like a rule the space already has: “{like.text}”
        </p>
      )}
      <div className="label" style={{ marginTop: 14 }}>Where it applies</div>
      <RuleWhereChoice value={where} onChange={setWhere} idPrefix="rule-where" />
    </Modal>
  )
}

/** Whether the signed-in person may save rules in a space (an editor or owner); the space open by default. */
export function useCanSaveRules(workspaceId?: string): string | undefined {
  return useSession((s) => {
    const id = workspaceId ?? s.workspaceId
    const w = s.workspaces.find((x) => x.id === id)
    return id && w && canEdit(w) ? id : undefined
  })
}

/** A small "Save as a rule" button that opens the box (hidden for viewers, who can't save rules). */
export function SaveRuleButton({ text, from, where, label = 'Save as a rule', className = 'btn sm ghost', workspaceId }: { text: string; from: RuleFrom; where?: RuleWhere; label?: string; className?: string; workspaceId?: string }) {
  const ws = useCanSaveRules(workspaceId)
  const [open, setOpen] = useState(false)
  if (!ws || !text.trim()) return null
  return (
    <>
      <button type="button" className={`${className} ps-save-rule`} onClick={() => setOpen(true)} data-tip="Keep this as a rule every AI in this space follows">
        <BookmarkPlus size={13} /> {label}
      </button>
      {open && <SaveRuleModal text={text} from={from} where={where} workspaceId={ws} onClose={() => setOpen(false)} />}
    </>
  )
}

/** "Followed this space's 4 rules", opening the list. Nothing when the AI had none. */
export function RulesFollowed({ n }: { n?: number }) {
  if (!n) return null
  return (
    <Link to="/settings#rules" className="ps-rules-followed" data-tip="See the space’s rules for the AI">
      <ListChecks size={12} /> Followed this space’s {n === 1 ? 'rule' : `${n} rules`}
    </Link>
  )
}
