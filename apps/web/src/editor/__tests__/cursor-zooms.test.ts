// Record now in the desktop app (step 10c): the mouse's path handed from Record now to the editor, put on the recording
// once as one undoable edit.
import { addAsset, addItem, createProject, createVideoItem, type Asset, type VideoItem } from '@producer/core'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { api } from '../../lib/api'
import { startRecordingEdit } from '../RecordingCleanup'
import { keepZoomsFor, putWaitingZooms, takeZoomsFor } from '../cursorZoomActions'
import { useEditor } from '../store'

const S = () => useEditor.getState()
const scr: Asset = { id: 'scr', kind: 'video', name: 'Recording.webm', src: '/api/media/scr/source', duration: 20, width: 1920, height: 1080, hasAudio: true }
const rest = (from: number, to: number) => Array.from({ length: Math.round((to - from) * 10) + 1 }, (_, i) => ({ t: from + i / 10, x: 0.6, y: 0.4 }))

function load() {
  let p = createProject({ id: 'p1', width: 1920, height: 1080 })
  p = addAsset(p, scr)
  p = addItem(p, createVideoItem(p.assets.scr, 0, { id: 'v' }))
  S().load({ project: p, version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
}
afterEach(() => {
  sessionStorage.clear()
  vi.restoreAllMocks()
})

describe('zooms handed to the editor (step 10c)', () => {
  it('puts them on the recording once, as one edit Undo takes off', () => {
    load()
    keepZoomsFor('scr', { samples: rest(3, 7), duration: 20 })
    expect(putWaitingZooms('scr')).toBe(1)
    const v = S().project.tracks[0].items[0] as VideoItem
    expect(v.keyframes.scale?.some((k) => k.value > 1.5)).toBe(true)
    expect(S().history.past.at(-1)!.label).toBe('Zoom to where I was working')
    // used once: a reload doesn't put them on again
    expect(putWaitingZooms('scr')).toBe(0)
    S().undo()
    expect((S().project.tracks[0].items[0] as VideoItem).keyframes.scale).toBeUndefined()
  })

  it('Edit my recording puts them on when it opens on the recording', async () => {
    load()
    vi.spyOn(api, 'asset').mockResolvedValue({ asset: scr, status: 'ready' } as never)
    keepZoomsFor('scr', { samples: rest(3, 7), duration: 20 })
    await startRecordingEdit('scr').catch(() => undefined)
    expect(S().history.past.map((h) => h.label)).toContain('Zoom to where I was working')
  })

  it('nothing waiting, nowhere settled, or something unreadable: nothing happens', () => {
    load()
    expect(putWaitingZooms('scr')).toBe(0)
    keepZoomsFor('scr', { samples: [{ t: 1, x: 0.5, y: 0.5 }], duration: 20 })
    expect(putWaitingZooms('scr')).toBe(0)
    expect(S().history.past).toHaveLength(0)
    sessionStorage.setItem('producer.zoom.scr', '{oops')
    expect(takeZoomsFor('scr')).toBeNull()
  })
})
