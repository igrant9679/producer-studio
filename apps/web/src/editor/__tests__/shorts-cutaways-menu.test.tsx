// Step 9c: Make shorts opened from a recording's right-click menu takes the edit's cutaways over that recording with it.
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { addAsset, addItem, createProject, createTrack, createVideoItem, type Asset, type Project } from '@producer/core'
import { afterEach, beforeAll, describe, expect, it } from 'vitest'
import { useMakeShorts } from '../../shell/MakeShorts'
import { useEditor } from '../store'
import { Timeline } from '../Timeline'

const S = () => useEditor.getState()
const video = (id: string, duration = 10): Asset => ({ id, kind: 'video', name: `${id}.mp4`, src: `/api/media/${id}/source`, duration, width: 1920, height: 1080, hasAudio: true })

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver
  globalThis.PointerEvent ??= class extends MouseEvent {} as unknown as typeof PointerEvent
})
afterEach(() => {
  cleanup()
  useMakeShorts.setState({ assetId: null, cutaways: undefined })
})

function edit(): Project {
  let p = createProject({ id: 'p1' })
  p = addAsset(addAsset(p, video('a', 60)), video('stock'))
  p = addItem(p, createVideoItem(p.assets.a, 0, { id: 'va', in: 5, duration: 40 }))
  const t = createTrack('overlay', { name: 'Graphics 1' })
  t.items.push(createVideoItem(p.assets.stock, 12, { id: 'cut', name: 'Cutaway · boats', in: 0.5, duration: 4, volume: 0 }))
  return { ...p, tracks: [...p.tracks, t] }
}

describe('Make shorts from the clip menu (step 9c)', () => {
  it('takes the cutaways over the recording, by where they are in its file', () => {
    S().load({ project: edit(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
    render(<Timeline />)
    fireEvent.contextMenu(document.querySelector('.tl-clip[data-item="va"]')!, { clientX: 100, clientY: 100 })
    fireEvent.click(screen.getByText('Make shorts from this recording…'))
    const st = useMakeShorts.getState()
    expect(st.assetId).toBe('a')
    expect(st.cutaways).toEqual([{ asset: S().project.assets.stock, at: 17, duration: 4, in: 0.5, name: 'Cutaway · boats' }])
  })
})
