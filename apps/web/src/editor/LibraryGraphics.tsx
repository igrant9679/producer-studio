// "Memory", part 4b: the space's saved graphics in the editor's media panel (Media → Graphics). Every graphic put on
// over footage is kept in the space's library (Add graphics); here one press puts one at the playhead, beside the
// speaker like the others: a card drawn in the brand's current colours, a picture as it was drawn (for free). Putting
// one on counts a use, so the most used come first here and in the graphics plan.
import { applyGraphics, libraryBeat, placeBeats, projectDuration, rankSaved, savedUsable, searchSaved, type SavedGraphic, type SpaceGraphicsList } from '@producer/core'
import { Plus, Search } from 'lucide-react'
import { useEffect, useState } from 'react'
import { graphicsApi } from '../lib/graphicsApi'
import { toast, toastError } from '../lib/toast'
import { SavedGraphicThumb, savedDetail } from '../shell/library/GraphicsTab'
import '../shell/library/graphics-library.css'
import { demoBlocked } from './actions'
import { keepInLibrary, usePalette } from './GraphicsOverFootage'
import { useEditor } from './store'

const S = () => useEditor.getState()

/** A saved graphic put on at the playhead, in one change (one undo takes it off), and counted as used. */
export async function putSavedOn(s: SavedGraphic, pal: NonNullable<ReturnType<typeof usePalette>>): Promise<boolean> {
  if (demoBlocked('The graphics library')) return false
  if (!savedUsable(s)) {
    toast('That picture’s animation is gone from the space')
    return false
  }
  const p = S().project
  const at = S().playhead
  const placed = placeBeats([libraryBeat(s, at)], [], Math.max(projectDuration(p), at + 15))
  if (!placed.length) return false
  const r = applyGraphics(p, placed, pal)
  S().commit(r.project, 'Graphic from the library')
  const said = await keepInLibrary(placed)
  if (said?.startsWith('They couldn’t')) toast(said)
  return true
}

export function LibraryGraphics() {
  const ws = useEditor((s) => s.workspaceId)
  const demo = useEditor((s) => s.demo)
  const pal = usePalette()
  const [list, setList] = useState<SpaceGraphicsList | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [q, setQ] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  useEffect(() => {
    if (demo || !ws) return
    let alive = true
    graphicsApi
      .list(ws)
      .then((l) => alive && setList(l))
      .catch((e) => alive && setError(e instanceof Error ? e.message : 'It failed'))
    return () => {
      alive = false
    }
  }, [ws, demo])
  if (demo || !ws) return <p className="muted">Sign in to keep the graphics you put on and use them again.</p>
  if (error) return <p role="alert">Couldn’t read the space’s graphics: {error}</p>
  if (!list) return <p className="muted" role="status">Getting the space’s graphics…</p>
  const usable = rankSaved(list.graphics.filter(savedUsable))
  const shown = searchSaved(usable, q)
  if (!usable.length)
    return <p className="muted">No graphics yet. Every graphic you put over your footage (Add graphics, from a clip’s right-click menu) is kept here for the next video.</p>
  async function put(s: SavedGraphic) {
    if (!pal) return
    setBusy(s.id)
    try {
      if (await putSavedOn(s, pal)) setList((l) => l && { ...l, graphics: l.graphics.map((g) => (g.id === s.id ? { ...g, uses: g.uses + 1, lastUsedAt: Date.now() } : g)) })
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(null)
    }
  }
  return (
    <>
      <p className="muted">Graphics put on in this space, most used first. Press + to put one at the playhead: a card in your brand’s colours, a picture as drawn, for free.</p>
      <div className="ed-libgfx-search" style={{ position: 'relative', marginTop: 8 }}>
        <Search size={13} style={{ position: 'absolute', left: 9, top: 9, color: 'var(--text-3)' }} />
        <input className="input" style={{ paddingLeft: 28 }} placeholder="Find a graphic" aria-label="Find a graphic" value={q} onChange={(e) => setQ(e.target.value)} />
      </div>
      {!shown.length ? (
        <p className="muted">No graphic matches “{q}”.</p>
      ) : (
        <ul className="ed-libgfx-list" aria-label="The space’s graphics">
          {shown.map((s) => (
            <li key={s.id}>
              <SavedGraphicThumb saved={s} pal={pal} />
              <div className="ps-gfx-meta">
                <b className="ps-gfx-name">{s.name}</b>
                <span className="muted">{savedDetail(s)}</span>
              </div>
              {list.canAdd && (
                <button type="button" className="btn sm icon" aria-label={`Put on at the playhead: ${s.name}`} disabled={!pal || busy === s.id} onClick={() => void put(s)}>
                  <Plus size={14} />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </>
  )
}
