// "Memory", part 4c: rules suggested from corrections. Where a person corrects the AI (the rewrite box, Voice Studio's
// writer, a brief's notes, a kind of graphic turned off in Add graphics) the correction is kept; when it comes back, a
// card offers it as a rule. Nothing is saved until Save is pressed; "Not now" means it is never offered again. The
// rules page lists every suggestion waiting.
import { RULE_AREA_NAMES, suggestionWhy, type RuleFrom, type RuleSuggestion, type SpaceRule } from '@producer/core'
import { BookmarkPlus, Lightbulb } from 'lucide-react'
import { useEffect, useState } from 'react'
import { rulesApi } from '../../lib/rulesApi'
export { noteCorrection } from '../../lib/rulesApi'
import { toastError } from '../../lib/toast'
import { SaveRuleModal, useCanSaveRules } from './SaveRule'
import './rules.css'

/** The card: why ("You've asked for this twice, in “Launch”."), the rule as offered, Save as a rule… and Not now. */
export function RuleSuggestionCard({ suggestion: s, workspaceId, onDone, compact }: { suggestion: RuleSuggestion; workspaceId?: string; onDone: (how: 'saved' | 'dismissed', rule?: SpaceRule) => void; compact?: boolean }) {
  const ws = useCanSaveRules(workspaceId)
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState<SpaceRule>()
  if (!ws) return null
  async function notNow() {
    if (!ws) return
    setBusy(true)
    try {
      await rulesApi.dismiss(ws, s.ids)
      onDone('dismissed')
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  const from: RuleFrom = { source: 'suggestion', ...(s.projects[0] ? { projectName: s.projects[0] } : {}) }
  return (
    <div className={compact ? 'ps-rule-suggest compact' : 'ps-rule-suggest'} role="status" aria-label="A rule suggested from your corrections">
      <Lightbulb size={15} className="ps-rule-suggest-icon" aria-hidden />
      <div className="ps-rule-suggest-main">
        <p className="ps-rule-suggest-why">
          {suggestionWhy(s)} Save it as a rule, so every AI in the space does it without being asked?
        </p>
        <p className="ps-rule-suggest-text">
          “{s.text}”{s.where !== 'everywhere' && <span className="muted"> ({RULE_AREA_NAMES[s.where].toLowerCase()})</span>}
        </p>
        <div className="ps-rule-suggest-actions">
          <button type="button" className="btn sm primary" onClick={() => setOpen(true)} disabled={busy}>
            <BookmarkPlus size={13} /> Save as a rule…
          </button>
          <button type="button" className="btn sm ghost" onClick={() => void notNow()} disabled={busy} data-tip="This one won’t be suggested again">
            Not now
          </button>
        </div>
      </div>
      {open && (
        <SaveRuleModal
          text={s.text}
          where={s.where}
          from={from}
          workspaceId={ws}
          corrections={s.ids}
          onClose={() => {
            setOpen(false)
            // saved: the box said so; the card goes once it is closed
            if (saved) onDone('saved', saved)
          }}
          onSaved={setSaved}
        />
      )}
    </div>
  )
}

/** Settings → Rules for the AI: the suggestions waiting, newest first (nothing when there are none). */
export function RuleSuggestions({ onSaved }: { onSaved?: (r: SpaceRule) => void }) {
  const ws = useCanSaveRules()
  const [list, setList] = useState<RuleSuggestion[]>([])
  useEffect(() => {
    if (!ws) return
    let alive = true
    rulesApi.suggestions(ws).then(
      (r) => alive && setList(r.suggestions),
      () => undefined,
    )
    return () => {
      alive = false
    }
  }, [ws])
  if (!ws || !list.length) return null
  return (
    <section className="ps-rule-suggestions" aria-label="Suggested from your corrections">
      <div className="label">Suggested from your corrections</div>
      {list.map((s) => (
        <RuleSuggestionCard
          key={s.id}
          suggestion={s}
          workspaceId={ws}
          onDone={(how, rule) => {
            setList((l) => l.filter((x) => x.id !== s.id))
            if (how === 'saved' && rule) onSaved?.(rule)
          }}
        />
      ))}
    </section>
  )
}
