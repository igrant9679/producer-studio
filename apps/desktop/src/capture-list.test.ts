import { describe, expect, it } from 'vitest'
import { cursorShare, sourceKind, sourceList } from './capture-list'

describe('Record now in the desktop app (step 10c)', () => {
  it('says where the mouse is as a share of the chosen screen, and nothing when it is on another', () => {
    const second = { x: 1920, y: 0, width: 2560, height: 1440 }
    expect(cursorShare({ x: 1920 + 640, y: 360 }, second)).toEqual({ x: 0.25, y: 0.25 })
    expect(cursorShare({ x: 1920 + 2560, y: 1440 }, second)).toEqual({ x: 1, y: 1 })
    expect(cursorShare({ x: 100, y: 100 }, second)).toBeNull()
    expect(cursorShare({ x: 1920 + 10, y: -1 }, second)).toBeNull()
    expect(cursorShare({ x: 0, y: 0 }, { x: 0, y: 0, width: 0, height: 0 })).toBeNull()
    expect(cursorShare({ x: 1, y: 2 }, { x: 0, y: 0, width: 3, height: 3 })).toEqual({ x: 0.3333, y: 0.6667 })
  })

  it('offers the screens first, then windows by name, without the app’s own window or nameless ones', () => {
    const list = [
      { id: 'window:22:0', name: 'Spreadsheet' },
      { id: 'screen:1:0', name: 'Screen 2' },
      { id: 'window:9:0', name: 'Producer Studio' },
      { id: 'window:7:0', name: '  ' },
      { id: 'window:31:0', name: 'Browser' },
      { id: 'screen:0:0', name: 'Screen 1' },
    ]
    expect(sourceList(list, ['window:9:0']).map((s) => s.name)).toEqual(['Screen 2', 'Screen 1', 'Browser', 'Spreadsheet'])
    expect([sourceKind('screen:0:0'), sourceKind('window:5:1')]).toEqual(['screen', 'window'])
  })
})
