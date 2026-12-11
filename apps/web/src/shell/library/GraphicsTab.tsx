// "Memory", part 4b: the space's graphics library on the Library page (Library → Graphics): every graphic put on over
// footage, kept once; rename or remove one (an owner, or whoever kept it). Videos that use a graphic keep it when it
// is removed here. The editor's media panel lists the same graphics to put on (editor/LibraryGraphics.tsx).
import { BEAT_KIND_NAMES, graphicSummary, rankSaved, searchSaved, type Palette, type SavedGraphic, websiteLabel } from '@producer/core'
import { Pencil, Shapes, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { graphicsApi } from '../../lib/graphicsApi'
import { currentWorkspace, useSession } from '../../lib/session'
import { toastError } from '../../lib/toast'
import { CardSkeletons, ConfirmDialog, EmptyState, useAsync } from '../ui'
import { relativeTime } from '../util'
import './graphics-library.css'

/** A saved graphic at a glance: a picture's still, or the card's words on the brand's colours. */
export function SavedGraphicThumb({ saved, pal }: { saved: SavedGraphic; pal?: Palette | null }) {
  const g = saved.graphic
  if (g.kind === 'picture')
    return <div className="ps-gfx-thumb pic">{saved.picture?.still ? <img src={saved.picture.still} alt="" /> : <span>No still</span>}</div>
  const main = g.kind === 'stat' ? g.value : g.kind === 'term' ? g.text : g.kind === 'compare' ? `${g.left.title} / ${g.right.title}` : g.kind === 'website' ? websiteLabel(g.url) : g.kind === 'cutaway' ? g.search : (g.title ?? BEAT_KIND_NAMES[g.kind])
  const sub = g.kind === 'stat' ? g.label : g.kind === 'term' ? (g.sub ?? '') : g.kind === 'list' ? g.items.slice(0, 3).join(' · ') : g.kind === 'bars' || g.kind === 'timeline' ? g.items.slice(0, 3).map((i) => i.label).join(' · ') : ''
  return (
    <div className="ps-gfx-thumb" style={pal ? { background: pal.canvas, color: pal.ink, borderColor: pal.accent } : undefined}>
      <b style={pal ? { color: pal.accent } : undefined}>{main}</b>
      {sub && <span>{sub}</span>}
    </div>
  )
}

/** Who kept it, from which video, how often it has been used. */
export function savedDetail(s: SavedGraphic): string {
  return [`${BEAT_KIND_NAMES[s.graphic.kind]}`, s.from?.projectName ? `from ${s.from.projectName}` : '', s.createdByName ? `kept by ${s.createdByName}` : '', `used ${s.uses === 1 ? 'once' : `${s.uses} times`}`, `last ${relativeTime(s.lastUsedAt)}`].filter(Boolean).join(' · ')
}

function GraphicCard({ saved, mayChange, onRenamed, onRemove }: { saved: SavedGraphic; mayChange: boolean; onRenamed: (name: string) => void; onRemove: () => void }) {
  const ws = useSession((s) => s.workspaceId)
  const [editing, setEditing] = useState(false)
  const [name, setName] = useState(saved.name)
  async function rename() {
    if (!ws || !name.trim()) return
    try {
      onRenamed((await graphicsApi.rename(ws, saved.id, name)).name)
      setEditing(false)
    } catch (e) {
      toastError(e)
    }
  }
  const gone = saved.graphic.kind === 'picture' && !saved.picture?.asset
  return (
    <li className="ps-gfx-card">
      <SavedGraphicThumb saved={saved} />
      <div className="ps-gfx-meta">
        {editing ? (
          <form
            className="ps-gfx-rename"
            onSubmit={(e) => {
              e.preventDefault()
              void rename()
            }}
          >
            <input className="input" aria-label="The graphic’s name" value={name} maxLength={80} autoFocus onChange={(e) => setName(e.target.value)} />
            <button className="btn sm primary" type="submit">Save</button>
            <button className="btn sm" type="button" onClick={() => (setEditing(false), setName(saved.name))}>Cancel</button>
          </form>
        ) : (
          <b className="ps-gfx-name">{saved.name}</b>
        )}
        <span className="muted">{savedDetail(saved)}</span>
        {saved.name !== graphicSummary(saved.graphic) && <span className="muted ps-gfx-words">{graphicSummary(saved.graphic)}</span>}
        {gone && <span className="ps-gfx-gone">Its animation is gone from the space, so it isn’t offered.</span>}
      </div>
      {mayChange && !editing && (
        <div className="ps-gfx-actions">
          <button className="btn sm ghost icon" aria-label={`Rename: ${saved.name}`} onClick={() => setEditing(true)}>
            <Pencil size={14} />
          </button>
          <button className="btn sm ghost icon" aria-label={`Remove: ${saved.name}`} onClick={onRemove}>
            <Trash2 size={14} />
          </button>
        </div>
      )}
    </li>
  )
}

export function GraphicsTab({ q }: { q: string }) {
  const ws = useSession((s) => s.workspaceId)
  const me = useSession((s) => s.user?.id)
  const role = useSession((s) => currentWorkspace(s)?.role)
  const { data, loading, setData } = useAsync(() => (ws ? graphicsApi.list(ws) : Promise.resolve({ graphics: [], canAdd: false })), [ws])
  const [removing, setRemoving] = useState<SavedGraphic | null>(null)
  const [busy, setBusy] = useState(false)
  if (loading && !data) return <CardSkeletons />
  const all = rankSaved(data?.graphics ?? [])
  const shown = searchSaved(all, q)
  async function remove() {
    if (!ws || !removing) return
    setBusy(true)
    try {
      await graphicsApi.remove(ws, removing.id)
      setData((d) => ({ canAdd: d?.canAdd ?? false, graphics: (d?.graphics ?? []).filter((g) => g.id !== removing.id) }))
      setRemoving(null)
    } catch (e) {
      toastError(e)
    } finally {
      setBusy(false)
    }
  }
  if (!all.length)
    return <EmptyState icon={<Shapes size={22} />} title="No graphics yet" body="Every graphic you put over your footage (Add graphics, from a clip’s right-click menu) is kept here, and offered first the next time a video needs one like it." />
  return (
    <>
      <p className="muted ps-gfx-intro">
        {all.length} {all.length === 1 ? 'graphic' : 'graphics'} put on over footage in this space, most used first. Each is offered first when a video needs one like it; a picture is reused for free, a card is drawn in your brand’s current colours. Removing one here leaves the videos that use it as they are.
      </p>
      {!shown.length ? (
        <p className="muted">No graphic matches “{q}”.</p>
      ) : (
        <ul className="ps-gfx-grid" aria-label="The space’s graphics">
          {shown.map((g) => (
            <GraphicCard
              key={g.id}
              saved={g}
              mayChange={role === 'owner' || (g.createdBy === me && role === 'editor')}
              onRenamed={(name) => setData((d) => ({ canAdd: d?.canAdd ?? false, graphics: (d?.graphics ?? []).map((x) => (x.id === g.id ? { ...x, name } : x)) }))}
              onRemove={() => setRemoving(g)}
            />
          ))}
        </ul>
      )}
      {removing && <ConfirmDialog title="Remove this graphic from the library?" body={`“${removing.name}” won’t be offered again. Videos that use it keep it.`} confirmLabel="Remove" busy={busy} onConfirm={() => void remove()} onClose={() => setRemoving(null)} />}
    </>
  )
}
