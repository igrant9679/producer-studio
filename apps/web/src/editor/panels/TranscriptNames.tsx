// Names spelled right (roadmap step 22), in the transcript panel. "Correct" writes selected words as they should be
// (in the transcript and in captions made from it) and offers to add the name to the space's list, heard as what was
// written. "Names" lists where the transcript may have one of the space's names wrong, with the words around it, each
// ticked to change or set aside; nothing changes until the person presses Change. Captions, shorts, posts and dubbing
// all read the transcript, so they all get the right spelling.
import { type NameChange, type NameFind, type Project, type Transcript, findNames, nameLetters, notNames, renameCaptions, renameInTranscript, wordSpot } from '@producer/core'
import { Check, Play, SpellCheck, X } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { api } from '../../lib/api'
import { everydayWords, namesApi, useSpaceNames } from '../../lib/namesApi'
import { useSession } from '../../lib/session'
import { toast, toastError } from '../../lib/toast'
import { useEditor } from '../store'

/** A changed transcript: on the media record (every project that uses it), outside undo. */
export function saveTranscript(assetId: string, tr: Transcript) {
  useEditor.getState().updateMedia({ id: assetId, transcript: tr })
  if (!useEditor.getState().demo) api.setTranscript(assetId, tr).catch(toastError)
}

/** Make the changes in one asset's transcript and in the captions made from it (captions: one undo step). */
export function applyNameChanges(assetId: string, changes: NameChange[], label: string) {
  const p = useEditor.getState().project
  const tr = p.assets[assetId]?.transcript
  if (!tr || !changes.length) return
  const tracks = renameCaptions(p, assetId, changes)
  saveTranscript(assetId, renameInTranscript(tr, changes))
  if (tracks !== p.tracks) useEditor.getState().commit({ ...useEditor.getState().project, tracks }, label)
}

/** The space's names, read once per space (none in the demo or with no space). */
export function useNames() {
  const ws = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const { list, load } = useSpaceNames()
  // a space this person is signed in to (not the demo, not a shared link)
  const mine = useSession((s) => !!ws && s.workspaces.some((w) => w.id === ws))
  const space = demo || !mine ? undefined : ws ?? undefined
  useEffect(() => void load(space), [space, load])
  return { ws: space, names: space && useSpaceNames.getState().ws === space ? list?.names ?? [] : [], canEdit: !!list?.canEdit && !!space }
}

/** The everyday words, once loaded (finding by sound waits for them; a name heard as listed doesn't). */
function useEveryday(): ((w: string) => boolean) | null {
  const [fn, setFn] = useState<((w: string) => boolean) | null>(null)
  useEffect(() => {
    let live = true
    everydayWords().then((f) => live && setFn(() => f)).catch(() => undefined)
    return () => void (live = false)
  }, [])
  return fn
}

export interface PickedWords {
  assetId: string
  /** The words as written, and their source starts. */
  text: string
  starts: number[]
}

/** Selected words, if they are next to each other in one recording's transcript (a stretch to correct). */
export function correctable(p: Project, picked: Array<{ assetId: string; srcStart: number; w: string }>): (PickedWords & { change: Omit<NameChange, 'right'> }) | null {
  if (!picked.length || picked.length > 6 || new Set(picked.map((w) => w.assetId)).size > 1) return null
  const tr = p.assets[picked[0].assetId]?.transcript
  if (!tr) return null
  const sorted = [...picked].sort((a, b) => a.srcStart - b.srcStart)
  const a = wordSpot(tr, sorted[0].srcStart)
  const b = wordSpot(tr, sorted[sorted.length - 1].srcStart)
  if (!a || !b || a.seg !== b.seg || b.i - a.i + 1 !== sorted.length) return null
  return { assetId: sorted[0].assetId, text: sorted.map((w) => w.w).join(' '), starts: sorted.map((w) => w.srcStart), change: { seg: a.seg, from: a.i, to: b.i } }
}

const bare = (s: string) => s.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '')

/** "Correct": the selected words as they should be written, and whether to add the name to the space's list. */
export function CorrectWords({ picked, onDone }: { picked: PickedWords & { change: Omit<NameChange, 'right'> }; onDone: () => void }) {
  const { ws, names, canEdit } = useNames()
  const heard = bare(picked.text)
  const [right, setRight] = useState(heard)
  const [add, setAdd] = useState(true)
  const [busy, setBusy] = useState(false)
  const same = nameLetters(right) === nameLetters(heard)
  const known = names.find((n) => nameLetters(n.right) === nameLetters(right))
  const listed = known?.heardAs.some((h) => nameLetters(h) === nameLetters(heard))
  // the list learns what it was heard as; a change of case or spacing is found without it
  const offer = canEdit && right.trim().length >= 2 && !listed

  async function save() {
    const to = right.trim().replace(/\s+/g, ' ')
    if (!to || to === heard) return onDone()
    applyNameChanges(picked.assetId, [{ ...picked.change, right: to }], 'Correct words')
    toast(`Corrected to “${to}”`)
    if (offer && add && ws) {
      setBusy(true)
      try {
        const r = await namesApi.add(ws, { right: to, heardAs: same ? [] : [heard] })
        useSpaceNames.getState().put(ws, (all) => (r.added ? [...all, r.name] : all.map((x) => (x.id === r.name.id ? { ...x, ...r.name } : x))))
        toast(r.added ? `Added “${to}” to this space’s names` : `“${to}” will be looked for as “${heard}” too`)
      } catch (e) {
        toastError(e)
      } finally {
        setBusy(false)
      }
    }
    onDone()
  }

  return (
    <form
      className="tr-correct"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <label className="muted" htmlFor="tr-correct-to">Correct “{heard}” to</label>
      <div className="row" style={{ gap: 6 }}>
        <input id="tr-correct-to" className="ed-input" autoFocus value={right} maxLength={60} onChange={(e) => setRight(e.target.value)} onKeyDown={(e) => e.key === 'Escape' && (e.stopPropagation(), onDone())} />
        <button className="btn sm primary" disabled={busy || !right.trim() || right.trim() === heard}>
          <Check size={13} /> Correct
        </button>
        <button type="button" className="btn sm ghost icon" aria-label="Cancel" onClick={onDone}>
          <X size={13} />
        </button>
      </div>
      {offer && (
        <label className="tr-correct-add">
          <input type="checkbox" checked={add} onChange={(e) => setAdd(e.target.checked)} />{' '}
          {known ? (same ? `“${known.right}” is on this space’s names` : `Look for “${known.right}” heard as “${heard}” in every recording`) : same ? `Add “${right.trim()}” to this space’s names` : `Add “${right.trim()}” to this space’s names, heard as “${heard}”`}
        </label>
      )}
    </form>
  )
}

interface Found extends NameFind {
  assetId: string
  key: string
  before: string
  after: string
}

/** Where the recordings' transcripts may have one of the space's names wrong. */
export function useNameFinds(project: Project, assetIds: string[]): Found[] {
  const { names } = useNames()
  const everyday = useEveryday()
  const records = assetIds.map((id) => project.assets[id]?.transcript)
  return useMemo(() => {
    if (!names.length) return []
    const out: Found[] = []
    // until the everyday words are here, nothing is found by sound
    const common = everyday ?? (() => true)
    for (const id of assetIds) {
      const tr = project.assets[id]?.transcript
      if (!tr) continue
      for (const f of findNames(tr, names, common)) {
        if (!everyday && f.how === 'sound') continue
        const ws = tr.segments[f.seg].words
        out.push({ ...f, assetId: id, key: `${id}:${f.seg}:${f.from}`, before: ws.slice(Math.max(0, f.from - 4), f.from).map((w) => w.w).join(' '), after: ws.slice(f.to + 1, f.to + 5).map((w) => w.w).join(' ') })
      }
    }
    return out
  }, [names, everyday, assetIds.join('|'), ...records]) // eslint-disable-line react-hooks/exhaustive-deps
}

const HOW: Record<NameFind['how'], string> = { listed: 'heard this way before', spelling: 'spelled another way', sound: 'sounds alike' }
const how = (f: NameFind) => (f.everyday ? `${HOW[f.how]}, but an everyday word too: listen first` : HOW[f.how])

/** The review: each find with the words around it, ticked to change; Change makes the ticked ones, nothing else. */
export function NamesReview({ finds, seek, onClose }: { finds: Found[]; seek: (assetId: string, srcStart: number) => boolean; onClose: () => void }) {
  // ticked: what can only be the name. An everyday word ("cloud" listed for Claude) or a sound-alike starts unticked:
  // the person listens and decides
  const [ticked, setTicked] = useState<Set<string>>(() => new Set(finds.filter((f) => f.how !== 'sound' && !f.everyday).map((f) => f.key)))
  const chosen = finds.filter((f) => ticked.has(f.key))

  function change() {
    const byAsset = new Map<string, Found[]>()
    for (const f of chosen) byAsset.set(f.assetId, [...(byAsset.get(f.assetId) ?? []), f])
    for (const [id, fs] of byAsset) applyNameChanges(id, fs.map((f) => ({ seg: f.seg, from: f.from, to: f.to, right: f.right })), 'Spell names right')
    toast(`Changed ${chosen.length} to the space’s spelling`)
    if (chosen.length === finds.length) onClose()
  }
  function notThis(f: Found) {
    const tr = useEditor.getState().project.assets[f.assetId]?.transcript
    if (tr) saveTranscript(f.assetId, notNames(tr, [f]))
  }

  return (
    <div className="tr-names" role="region" aria-label="Names that may be spelled wrong">
      <div className="row tr-names-head">
        <b><SpellCheck size={13} /> May be your names</b>
        <span className="muted">{finds.length} found · nothing changes until you press Change</span>
        <button type="button" className="btn sm ghost icon" aria-label="Close the names list" onClick={onClose} style={{ marginLeft: 'auto' }}>
          <X size={13} />
        </button>
      </div>
      <ul>
        {finds.map((f) => (
          <li key={f.key} className={ticked.has(f.key) ? 'on' : undefined}>
            <input
              type="checkbox"
              aria-label={`Change “${f.heard}” to ${f.right}`}
              checked={ticked.has(f.key)}
              onChange={() => setTicked((s) => {
                const n = new Set(s)
                if (n.has(f.key)) n.delete(f.key)
                else n.add(f.key)
                return n
              })}
            />
            <button type="button" className="btn sm ghost icon" aria-label={`Play “${f.heard}”`} data-tip="Listen" onClick={() => !seek(f.assetId, f.start) && toast('That part is cut from the clip')}>
              <Play size={12} />
            </button>
            <span className="tr-names-text">
              <span className="muted">{f.before && `…${f.before} `}</span>
              <del>{f.heard}</del> <ins>{f.right}</ins>
              <span className="muted">{f.after && ` ${f.after}…`}</span>
              <span className="tr-names-how">{how(f)}</span>
            </span>
            <button type="button" className="btn sm ghost" data-tip="It isn’t: don’t offer it again" onClick={() => notThis(f)}>
              Not this
            </button>
          </li>
        ))}
      </ul>
      <div className="row" style={{ justifyContent: 'flex-end', gap: 6 }}>
        <button type="button" className="btn sm" onClick={() => setTicked(new Set(ticked.size ? [] : finds.map((f) => f.key)))}>{ticked.size ? 'Untick all' : 'Tick all'}</button>
        <button type="button" className="btn sm primary" disabled={!chosen.length} onClick={change}>
          <Check size={13} /> Change {chosen.length || ''}
        </button>
      </div>
    </div>
  )
}
