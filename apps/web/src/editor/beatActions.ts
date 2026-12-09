// Reveals on the beat (part 5c), from the editor: the music clip's switch and "Retime to the music" in its menu. Both
// move only the reveals Producer placed that nobody has moved since (core/onBeat.ts retimeReveals).
import { type AudioItem, type Item, type Project, findItem, isMusicClip, musicBeats, retimeReveals, revealCount, revealsOnBeat } from '@producer/core'
import { toast } from '../lib/toast'
import { useEditor } from './store'

const S = () => useEditor.getState()

/** A music clip in a project with reveals Producer placed: its panel shows the switch, its menu the Retime. */
export function beatClip(p: Project, item: Item): item is AudioItem {
  const f = findItem(p, item.id)
  return !!f && isMusicClip(p, f.track, f.item) && revealCount(p) > 0
}

const parts = (n: number) => `${n} part${n === 1 ? '' : 's'}`

/** Move Producer's reveals onto the music's beat again (after the music was changed or moved). */
export function retimeToMusic() {
  const p = S().project
  const beats = musicBeats(p)
  if (!beats.length) return toast('No beat found in the music: its waveform may still be processing')
  const r = retimeReveals(p, beats)
  if (!r.moved) return toast('Every reveal is already on the beat (parts you moved by hand stay where you put them)')
  S().commit(r.project, 'Retime to the music')
  toast(`${parts(r.moved)} moved onto the beat. Parts you moved by hand stay where you put them.`)
}

/** The music clip's switch: reveals on the beat, or back on the words alone. The brief keeps it for the next assembly. */
export function setRevealsOnBeat(on: boolean) {
  const p = S().project
  if (revealsOnBeat(p) === on) return
  const { onBeat: _o, ...rest } = p
  let next: Project = on ? rest : { ...rest, onBeat: false }
  if (next.ai?.brief) {
    const { onBeat: _b, ...brief } = next.ai.brief
    next = { ...next, ai: { ...next.ai, brief: on ? brief : { ...brief, onBeat: false } } }
  }
  const r = retimeReveals(next, on ? musicBeats(next) : null)
  S().commit({ ...r.project, updatedAt: Date.now() }, on ? 'Time reveals to the music' : 'Reveals on the words')
  if (r.moved) toast(on ? `${parts(r.moved)} moved onto the beat` : `${parts(r.moved)} back on their words`)
}
