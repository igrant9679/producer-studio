// "Is it Christina Cook?" (roadmap step 47b): a name the AI wrote that isn't on the space's list, asked about once,
// one at a time, before it goes on a graphic, a short or in a post. Yes, or the right spelling, goes on the list
// (Settings → Names), so it isn't asked again; a new spelling is put right in what is open. Only somebody who may
// change the list is asked. core/askNames.ts finds them.
import { type Respelling, SPACE_NAME_MAX, nameAnswer, nameProblem, unanswered } from '@producer/core'
import { SpellCheck } from 'lucide-react'
import { useEffect, useState } from 'react'
import { namesApi, useSpaceNames } from '../../lib/namesApi'
import { toast, toastError } from '../../lib/toast'
import './names.css'

export function NamesAsk({ ws, names, where, onSpell }: { ws: string | null | undefined; names: string[] | undefined; /** "on a graphic", "in this post". */ where: string; onSpell: (r: Respelling) => void }) {
  const { ws: read, list, load, put } = useSpaceNames()
  const [later, setLater] = useState<string[]>([])
  const any = !!names?.length
  useEffect(() => {
    if (any) void load(ws)
  }, [any, ws, load])
  if (!any || !ws || read !== ws || !list?.canEdit) return null
  const left = unanswered(names, list.names).filter((n) => !later.includes(n))
  if (!left.length) return null
  const name = left[0]!
  return (
    <Ask
      key={name}
      name={name}
      where={where}
      more={left.length - 1}
      onLater={() => setLater((l) => [...l, name])}
      onAnswer={async (typed) => {
        const a = nameAnswer(name, typed)
        const r = await namesApi.add(ws, a)
        put(ws, (all) => [...all.filter((x) => x.id !== r.name.id), r.name])
        if (a.right !== name) onSpell({ from: name, to: a.right })
        toast(a.right === name ? `Kept: ${name}` : `Put right: ${a.right}`)
      }}
    />
  )
}

function Ask({ name, where, more, onLater, onAnswer }: { name: string; where: string; more: number; onLater: () => void; onAnswer: (typed: string) => Promise<void> }) {
  const [typed, setTyped] = useState(name)
  const [busy, setBusy] = useState(false)
  const same = typed.trim() === name
  const problem = nameProblem(typed, [])
  const save = async () => {
    setBusy(true)
    try {
      await onAnswer(typed)
    } catch (e) {
      toastError(e)
      setBusy(false)
    }
  }
  return (
    <form
      className="ps-names-ask"
      aria-label="A name to check"
      onSubmit={(e) => {
        e.preventDefault()
        if (!busy && !problem) void save()
      }}
    >
      <p>
        <SpellCheck size={14} aria-hidden /> <strong>Is it “{name}”?</strong> It is {where}, and it isn’t on your space’s list of names. If it is spelled another way, write it here.
      </p>
      <div>
        <input className="input" value={typed} maxLength={SPACE_NAME_MAX} aria-label="How it is spelled" onChange={(e) => setTyped(e.target.value)} />
        <button type="submit" className="btn sm primary" disabled={busy || !!problem} title={problem ?? undefined}>{same ? 'Yes, that’s right' : 'Use this spelling'}</button>
        <button type="button" className="btn sm ghost" disabled={busy} onClick={onLater}>Not now</button>
        {more > 0 && <span className="muted">{more} more to check</span>}
      </div>
    </form>
  )
}
