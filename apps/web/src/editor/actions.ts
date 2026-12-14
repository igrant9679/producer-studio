// Editing commands shared by the toolbar, context menu, canvas toolbar and keyboard shortcuts.
import type { AnimProp, Asset, Item, Project, TrackKind, TransitionType, VisualItem } from '@producer/core'
import {
  addAsset,
  addItem,
  assetIdsOf,
  clone,
  createAudioItem,
  createImageItem,
  createTextItem,
  createVideoItem,
  deleteItems,
  duplicateItems,
  findItem,
  freezeAtEnd,
  freezeFrame,
  insertTrack,
  isEditable,
  isLinkedGroup,
  itemEnd,
  linkItems,
  mainTrack,
  pasteItems,
  projectDuration,
  sampleKeyframes,
  isMaskProp,
  readMaskProp,
  writeMaskProp,
  separateAudio,
  separateAudioRefusal,
  setKeyframe,
  splitAt,
  unlinkItems,
  updateItem,
  withLinked,
  TRANSITIONS,
} from '@producer/core'
import { toast } from '../lib/toast'
import { useEditor } from './store'

const S = () => useEditor.getState()

export function selectedItems(p: Project = S().project, ids = S().selection): Item[] {
  const out: Item[] = []
  for (const id of ids) {
    const f = findItem(p, id)
    if (f) out.push(f.item)
  }
  return out
}

export function primarySelected(): Item | undefined {
  const s = S()
  return s.selection.length ? findItem(s.project, s.selection[s.selection.length - 1])?.item : undefined
}

export const LOCKED_NOTE = 'This clip is on a locked track. Unlock the track to edit it.'

/** Ids from `ids` that can be edited; says so when a lock leaves none. */
function editableIds(ids: string[], p = S().project): string[] {
  const ok = ids.filter((id) => isEditable(p, id))
  if (ids.length && !ok.length) toast(LOCKED_NOTE)
  return ok
}

export function split() {
  const { project, playhead, selection } = S()
  let ids: string[]
  if (selection.length) ids = selectedItems().filter((i) => i.start < playhead && itemEnd(i) > playhead).map((i) => i.id)
  else ids = (mainTrack(project)?.items ?? []).filter((i) => i.start < playhead && itemEnd(i) > playhead).map((i) => i.id)
  if (!ids.length) {
    toast(selection.length ? 'Move the playhead over the selected clip to split it' : 'Nothing under the playhead to split')
    return
  }
  ids = editableIds(ids)
  if (!ids.length) return
  S().commit(splitAt(project, playhead, ids), 'Split')
}

export function remove(ripple = false) {
  const { project, selection } = S()
  if (!selection.length || !editableIds(selection).length) return
  // a clip goes with the clips linked to it (its separated audio)
  const ids = withLinked(project, selection)
  let p = project
  if (ripple) {
    // ripple on non-main tracks too; core packs main anyway
    p = deleteItems(project, ids, { ripple: true })
  } else {
    // non-ripple delete on the main track still packs (magnetic)
    p = deleteItems(project, ids)
  }
  S().commit(p, ripple ? 'Ripple delete' : 'Delete', { selection: [] })
}

/** The clipboard keeps the clips' media records too, so they paste into another project whole. */
function toClipboard(items: Item[]) {
  const s = S()
  const assets: Record<string, Asset> = {}
  for (const id of items.flatMap(assetIdsOf)) {
    const a = s.project.assets[id] ?? s.media[id]
    if (a) assets[id] = a
  }
  s.set({ clipboard: clone(items), clipboardMedia: { workspaceId: s.workspaceId, assets: clone(assets) } })
}

/** The selection with the clips linked to it: copies keep a video and its separated audio together. */
const selectedGroups = () => selectedItems(S().project, withLinked(S().project, S().selection))

export function copy() {
  const items = selectedGroups()
  if (!items.length) return
  toClipboard(items)
  toast(`Copied ${items.length} item${items.length > 1 ? 's' : ''}`)
}

export function cut() {
  const items = selectedGroups()
  if (!items.length || !editableIds(items.map((i) => i.id)).length) return
  toClipboard(items)
  remove(false)
}

export function paste() {
  const { clipboard, clipboardMedia, project, playhead, workspaceId } = S()
  if (!clipboard.length) return
  // media lives in its space: a clip copied in another space can't be loaded or exported from this one
  const foreign = clipboardMedia.workspaceId !== workspaceId
  const items = foreign ? clipboard.filter((i) => assetIdsOf(i).every((id) => project.assets[id])) : clipboard
  if (items.length < clipboard.length) toast("Clips copied in another space can't be pasted here: add their media to this space first")
  if (!items.length) return
  const { project: p, newIds } = pasteItems(project, items, playhead, foreign ? {} : clipboardMedia.assets)
  S().commit(p, 'Paste', { selection: newIds })
}

export function duplicate() {
  const { selection, project } = S()
  const ids = editableIds(withLinked(project, selection))
  if (!ids.length) return
  const { project: p, newIds } = duplicateItems(project, ids)
  S().commit(p, 'Duplicate', { selection: newIds })
}

/** Whether Ctrl+L unlinks: the selection is one clip of a group, or clips of one group. */
export function selectionLinked(p: Project = S().project, ids = S().selection): boolean {
  return ids.length === 1 ? !!findItem(p, ids[0])?.item.linkId : isLinkedGroup(p, ids)
}

/**
 * Attach (Ctrl+L): link the selected clips so they split, trim, move and delete together, e.g. a video and audio
 * recorded apart. With one linked group selected (or one clip of it) it unlinks instead.
 */
export function toggleLink() {
  const { project, selection } = S()
  const ids = editableIds(selection)
  if (!ids.length) return
  if (selectionLinked(project, ids)) return unlink()
  if (ids.length < 2) return toast('Select two or more clips to link, such as a video and its audio')
  S().commit(linkItems(project, ids), 'Link clips')
  toast(`Linked ${ids.length} clips: they now move, trim, split and delete together`)
}

export function unlink() {
  const { project, selection } = S()
  const ids = editableIds(selection).filter((id) => findItem(project, id)?.item.linkId)
  if (!ids.length) return toast('These clips are not linked')
  // unlinking one clip of a group unlinks the whole group, so each part can move on its own
  S().commit(unlinkItems(project, withLinked(project, ids)), 'Unlink clips')
}

export function selectAll() {
  const p = S().project
  S().select(p.tracks.flatMap((t) => (t.locked ? [] : t.items.map((i) => i.id))))
}

export function separate() {
  const vids = selectedItems().filter((i) => i.type === 'video')
  if (!vids.length) return toast('Select a video clip to separate its audio')
  if (!editableIds(vids.map((v) => v.id)).length) return
  let p = S().project
  for (const v of vids) p = separateAudio(p, v.id)
  if (p === S().project) return toast(SEPARATE_REFUSED[separateAudioRefusal(p, vids[0].id) ?? ''] ?? SEPARATE_REFUSED['no-audio'])
  S().commit(p, 'Separate audio')
}

const SEPARATE_REFUSED: Record<string, string> = {
  'no-audio': 'This clip has no audio to separate',
  freeze: 'A freeze frame has no sound to separate',
  reversed: 'A reversed clip plays silent, so there is no sound to separate',
  separated: "This clip's audio is already on its own track",
}

const underAt = (i: Item, t: number) => i.type === 'video' && i.start <= t && itemEnd(i) > t

/** Hold the frame under the playhead (for the freeze length), on the selected (else the main-track) clip. */
export function freeze() {
  const { playhead, project } = S()
  const v = selectedItems().find((i) => underAt(i, playhead)) ?? (mainTrack(project)?.items ?? []).find((i) => underAt(i, playhead))
  holdFrame(v, playhead)
}

/**
 * Freeze from a clip's context menu: the clip right-clicked, at the playhead when it's over that clip, else at the
 * point clicked (`at`).
 */
export function freezeClip(itemId: string, at: number) {
  const { playhead, project } = S()
  const v = findItem(project, itemId)?.item
  if (v?.type !== 'video') return holdFrame(undefined, playhead)
  holdFrame(v, underAt(v, playhead) ? playhead : Math.max(v.start, Math.min(at, itemEnd(v) - 1 / project.fps)))
}

function holdFrame(v: Item | undefined, t: number) {
  if (!v) return toast('Put the playhead over a video clip to freeze a frame')
  if (!editableIds([v.id]).length) return
  S().commit(freezeFrame(S().project, v.id, t, S().freezeSec), 'Freeze frame')
}

/** Hold the last frame of a clip after it: the one given, else the selected video, else the one under the playhead. */
export function freezeEnd(itemId?: string) {
  const { playhead, project } = S()
  const isClip = (i: Item | undefined): i is Item => i?.type === 'video' && i.freezeAt === undefined
  const fromId = itemId ? findItem(project, itemId)?.item : undefined
  const v = isClip(fromId) ? fromId : selectedItems().find(isClip) ?? (mainTrack(project)?.items ?? []).find((i) => isClip(i) && underAt(i, playhead))
  if (!v) return toast('Select a video clip to hold its last frame')
  if (!editableIds([v.id]).length) return
  S().commit(freezeAtEnd(S().project, v.id, S().freezeSec), 'Freeze last frame')
}

/**
 * The cuts a transition can go on: each visual clip that touches the next one on its track (the clip that owns the
 * cut is the first of the pair). `scope`: one track, the selected clips (a cut counts when either side is selected),
 * or the whole video.
 */
export function transitionCuts(project: Project, scope: { trackId: string } | { selected: string[] } | 'all'): string[] {
  const out: string[] = []
  for (const t of project.tracks) {
    if (t.kind !== 'video' && t.kind !== 'overlay') continue
    if (typeof scope === 'object' && 'trackId' in scope && t.id !== scope.trackId) continue
    t.items.forEach((it, i) => {
      const next = t.items[i + 1]
      if (!next || !('transform' in it) || !('transform' in next) || Math.abs(next.start - itemEnd(it)) > 0.05) return
      if (typeof scope === 'object' && 'selected' in scope && !scope.selected.includes(it.id) && !scope.selected.includes(next.id)) return
      out.push(it.id)
    })
  }
  return out
}

/** One transition on many cuts at once (tracker #10), as a single undo step. */
export function setTransitionOn(itemIds: string[], type: TransitionType, duration: number) {
  let p = S().project
  for (const id of itemIds) p = updateItem<VisualItem>(p, id, { transitionOut: { type, duration } })
  S().commit(p, `Transition on ${itemIds.length} cut${itemIds.length === 1 ? '' : 's'}`)
  toast(`${TRANSITIONS.find((t) => t.id === type)?.name ?? type} on ${itemIds.length} cut${itemIds.length === 1 ? '' : 's'}`)
}

export function setTransition(itemId: string, type: TransitionType | null, duration = 0.6) {
  const { project } = S()
  const f = findItem(project, itemId)
  // any visual clip takes one: text and shapes have no `transitionOut` until they get their first
  if (!f || !('transform' in f.item)) return
  const next = f.track.items[f.index + 1]
  if (type && (!next || Math.abs(next.start - itemEnd(f.item)) > 0.05)) {
    toast('Transitions go between two touching clips on the same track')
    return
  }
  S().commit(updateItem<VisualItem>(project, itemId, { transitionOut: type ? { type, duration } : undefined }), type ? 'Add transition' : 'Remove transition')
}

/** Nearest cut (item with an adjacent next clip) for applying a transition to the selection. */
export function transitionTargetFor(itemId: string): string | null {
  const f = findItem(S().project, itemId)
  if (!f) return null
  const next = f.track.items[f.index + 1]
  if (next && Math.abs(next.start - itemEnd(f.item)) < 0.05) return f.item.id
  const prev = f.track.items[f.index - 1]
  if (prev && Math.abs(itemEnd(prev) - f.item.start) < 0.05) return prev.id
  return null
}

// ---------- keyframe-aware property edits ----------

export function localTime(it: Item, playhead = S().playhead) {
  return Math.max(0, Math.min(it.duration, playhead - it.start))
}

type VisualProp = Exclude<AnimProp, 'volume'>

export function readProp(it: Item, prop: AnimProp, playhead = S().playhead): number {
  const lt = localTime(it, playhead)
  const kfs = 'keyframes' in it ? it.keyframes[prop] : undefined
  if (isMaskProp(prop)) return readMaskProp(it, prop, lt)
  let base = 0
  if (prop === 'volume') base = 'volume' in it ? it.volume : 1
  else if (prop === 'opacity') base = 'opacity' in it ? it.opacity : 1
  else if ('transform' in it) base = it.transform[prop as keyof typeof it.transform] as number
  return sampleKeyframes(kfs, lt, base)
}

/** Set a numeric prop; if it's keyframed, writes a keyframe at the playhead instead of the base value. */
export function writeProp(p: Project, itemId: string, prop: AnimProp, value: number, playhead = S().playhead): Project {
  const f = findItem(p, itemId)
  if (!f) return p
  const it = f.item
  const kfs = 'keyframes' in it ? it.keyframes[prop] : undefined
  if (kfs && kfs.length) return setKeyframe(p, itemId, prop, localTime(it, playhead), value)
  if (isMaskProp(prop)) return writeMaskProp(p, itemId, prop, value, localTime(it, playhead))
  if (prop === 'volume') return updateItem(p, itemId, { volume: value } as Partial<Item>)
  if (prop === 'opacity') return updateItem(p, itemId, { opacity: value } as Partial<Item>)
  if ('transform' in it) return updateItem(p, itemId, { transform: { ...it.transform, [prop as VisualProp]: value } } as Partial<Item>)
  return p
}

// ---------- adding media ----------

function withTrack(p0: Project, kind: TrackKind, aboveIndex?: number): { p: Project; trackId: string } {
  const p = clone(p0)
  const t = insertTrack(p, kind, aboveIndex)
  return { p, trackId: t.id }
}

/**
 * Add an asset at time `at`. Visuals go to the main track unless `overlay` (a new overlay track on top, or
 * directly above stacking index `overlay.above`); audio goes to a free audio track.
 */
export function addAssetAt(asset: Asset, at: number, opts: { trackId?: string; overlay?: boolean | { above: number }; /** Only this part of it: from `in`, for `duration`. */ in?: number; duration?: number; /** Without its sound. */ muted?: boolean } = {}): string | undefined {
  let p = S().project
  const part = opts.in !== undefined && opts.duration !== undefined ? { in: opts.in, duration: opts.duration } : {}
  if (!p.assets[asset.id]) p = addAsset(p, asset)
  let item: Item
  if (asset.kind === 'video') item = createVideoItem(asset, at, part)
  else if (asset.kind === 'image') item = createImageItem(asset, at, { duration: 4 })
  else item = createAudioItem(asset, at, part)
  let trackId = opts.trackId
  if (!trackId && opts.overlay && asset.kind !== 'audio') {
    const r = withTrack(p, 'overlay', typeof opts.overlay === 'object' ? opts.overlay.above : undefined)
    p = r.p
    trackId = r.trackId
  }
  if (!trackId && asset.kind === 'audio') {
    const free = p.tracks.find((t) => t.kind === 'audio' && !t.locked && !t.items.some((i) => i.start < at + item.duration && itemEnd(i) > at))
    trackId = free?.id
  }
  if (opts.muted && item.type === 'video') item.muted = true
  p = addItem(p, item, trackId)
  S().commit(p, `Add ${asset.kind}`, { selection: [item.id] })
  return item.id
}

export function addText(templateId: string, at = S().playhead, over: Partial<Item> = {}) {
  const item = createTextItem(at, templateId, over as never, S().project)
  const p = addItem(S().project, item)
  S().commit(p, 'Add text', { selection: [item.id] })
  S().set({ activeRightTab: '', playing: false })
  // show the text fully (past its in-animation) so it's visible and selectable on the canvas
  const inDur = item.animations.in?.duration ?? 0
  if (inDur > 0) S().setPlayhead(at + Math.min(inDur + 0.02, item.duration / 2))
  return item.id
}

export function totalDuration() {
  return projectDuration(S().project)
}

// ---------- transport ----------

export function seek(t: number) {
  const d = totalDuration()
  S().setPlayhead(Math.max(0, Math.min(t, d)))
}

export function stepFrames(n: number) {
  const { playhead, project } = S()
  const f = Math.round(playhead * project.fps) + n
  seek(f / project.fps)
}

export function togglePlay() {
  const s = S()
  if (!s.playing && s.playhead >= totalDuration() - 1 / s.project.fps) s.setPlayhead(0)
  s.setPlaying(!s.playing)
}

export function demoBlocked(what = 'AI and export'): boolean {
  if (S().demo) {
    toast(`Sign in to use ${what} — the demo runs offline.`)
    return true
  }
  return false
}

/**
 * Captions last at least one frame. Generated lines that start together can come out zero-length, and the server
 * refuses a zero-length item, which would fail every later save. Returns `p` itself when nothing is shorter.
 */
export function captionsAtLeastOneFrame(p: Project): Project {
  const frame = 1 / p.fps
  const short = (i: Item) => i.type === 'caption' && !(i.duration >= frame)
  if (!p.tracks.some((t) => t.items.some(short))) return p
  const next = clone(p)
  for (const t of next.tracks) for (const i of t.items) if (short(i)) i.duration = frame
  return next
}
