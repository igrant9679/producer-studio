// Punch-in zooms (roadmap step 7, part 7c) on a recording already on the timeline: a clip's right-click menu →
// Punch-in zooms…, one choice for every piece of that recording (a short's whole clip, or Edit my recording's cut).
// The zooms are ordinary scale and y keyframes; choosing again replaces them, None takes them off, Undo puts back.
import { PUNCH_STYLES, type PunchStyle, applyPunchIns, editable, findItem, jumpCuts, punchMoments, punchStyleOf } from '@producer/core'
import { useId, useMemo, useState } from 'react'
import { create } from 'zustand'
import { toast } from '../lib/toast'
import { LOCKED_NOTE, demoBlocked } from './actions'
import { EditorDialog } from './Dialogs'
import { useEditor } from './store'
import './recording.css'

export const usePunchIns = create<{ itemId: string | null }>(() => ({ itemId: null }))

export function openPunchIns(itemId: string) {
  if (demoBlocked('Punch-in zooms')) return
  const f = findItem(useEditor.getState().project, itemId)
  if (!f || f.item.type !== 'video') return
  if (!editable(f)) return toast(LOCKED_NOTE)
  usePunchIns.setState({ itemId })
}
const close = () => usePunchIns.setState({ itemId: null })

export function PunchInsHost() {
  const itemId = usePunchIns((s) => s.itemId)
  return itemId ? <PunchInsDialog itemId={itemId} /> : null
}

function PunchInsDialog({ itemId }: { itemId: string }) {
  const name = useId()
  const project = useEditor((s) => s.project)
  const item = findItem(project, itemId)?.item
  const assetId = item?.type === 'video' ? item.assetId : null
  const found = useMemo(() => (assetId ? { now: punchStyleOf(project, assetId), cuts: jumpCuts(project, assetId).length, moments: punchMoments(project, assetId).length } : null), [project, assetId])
  const [style, setStyle] = useState<PunchStyle>(() => (found && found.now !== 'own' && found.now !== 'none' ? found.now : 'smooth'))
  if (!assetId || !found) return null
  const apply = () => {
    const s = useEditor.getState()
    const after = applyPunchIns(s.project, assetId, { style })
    if (after === s.project) return close()
    s.commit(after, 'Punch-in zooms')
    toast(style === 'none' ? 'Punch-in zooms taken off. Undo puts them back.' : `${PUNCH_STYLES.find((x) => x.style === style)!.label} punch-in zooms put on. Undo takes them off.`)
    close()
  }
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
  return (
    <EditorDialog title="Punch-in zooms" onClose={close} className="ed-cleanup" style={{ maxWidth: 480 }}>
      <form
        className="ed-cleanup-body"
        onSubmit={(e) => {
          e.preventDefault()
          apply()
        }}
      >
        <p>
          This recording has {plural(found.cuts, 'jump cut', 'jump cuts')} and {plural(found.moments, 'key moment', 'key moments')} (a number, a list or a comparison) on the timeline. Every
          piece of it gets the same style, zoomed around your face.
        </p>
        {found.now === 'own' && <p className="ed-cleanup-note">These clips have zooms of their own. Choosing a style replaces them.</p>}
        <fieldset className="ed-punch-styles">
          <legend>Style</legend>
          {PUNCH_STYLES.map((x) => (
            <label key={x.style}>
              <input type="radio" name={name} value={x.style} checked={style === x.style} onChange={() => setStyle(x.style)} />
              <span>
                <b>{x.label}</b>
                {found.now === x.style && <span className="muted"> (now)</span>}
                <br />
                <span className="muted">{x.hint}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <footer>
          <button type="button" className="btn sm" onClick={close}>
            Cancel
          </button>
          <button type="submit" className="btn sm primary" data-autofocus>
            {style === 'none' ? 'Take them off' : 'Put them on'}
          </button>
        </footer>
      </form>
    </EditorDialog>
  )
}
