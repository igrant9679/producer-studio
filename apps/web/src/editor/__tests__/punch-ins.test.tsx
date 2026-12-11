// Punch-in zooms on a recording already on the timeline (roadmap step 7, part 7c): a clip's right-click menu →
// Punch-in zooms…, one style for every piece of that recording, one undo step; None takes them off.
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PUNCH, addAsset, addItem, createProject, createVideoItem, cutSourceRanges, type Asset, type Project, type Transcript, type TranscriptWord, type VideoItem } from '@producer/core'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { useToasts } from '../../lib/toast'
import { PunchInsHost, openPunchIns, usePunchIns } from '../PunchIns'
import { useEditor } from '../store'

const S = () => useEditor.getState()
/** Sentences of ten words; sentence 2 says a number. */
function talk(n: number): Transcript {
  const words: TranscriptWord[] = []
  let t = 0.5
  for (let s = 0; s < n; s++) {
    const own = s === 2 ? 'We grew 40 percent last year with one simple change.'.split(' ') : null
    for (let k = 0; k < 10; k++) {
      words.push({ w: own?.[k] ?? (k === 9 ? `end${s}.` : `s${s}w${k}`), start: Math.round(t * 1000) / 1000, end: Math.round((t + 0.3) * 1000) / 1000 })
      t += 0.35
    }
    t += 0.6
  }
  return { language: 'en', engine: 'test', segments: [{ start: words[0].start, end: words[words.length - 1].end, text: '', words }] }
}
function project(): Project {
  const asset: Asset = { id: 'a', kind: 'video', name: 'me.mp4', src: '/demo/me.mp4', duration: 25, width: 1920, height: 1080, hasAudio: true, transcript: talk(5) }
  let p = addAsset(createProject({ id: 'p1', width: 1080, height: 1920 }), asset)
  p = addItem(p, createVideoItem(asset, 0, { id: 'va', duration: 20, in: 0, fit: 'cover' }))
  return cutSourceRanges(p, 'va', [{ start: 4.5, end: 5 }, { start: 12.8, end: 13.2 }])
}
const pieces = () => S().project.tracks.flatMap((t) => t.items).filter((i) => i.type === 'video') as VideoItem[]
const toasts = () => useToasts.getState().toasts.map((t) => t.text)

beforeEach(() => {
  useToasts.setState({ toasts: [] })
  usePunchIns.setState({ itemId: null })
  S().load({ project: project(), version: 1, projectId: 'p1', demo: false, workspaceId: 'w1' })
})
afterEach(() => {
  act(() => usePunchIns.setState({ itemId: null }))
  cleanup()
})

describe('Punch-in zooms…', () => {
  it('says what it found, puts the chosen style on every piece as one undo step, and shows it as the current one', () => {
    render(<PunchInsHost />)
    act(() => openPunchIns(pieces()[1].id))
    const dialog = screen.getByRole('dialog', { name: 'Punch-in zooms' })
    expect(dialog.textContent).toContain('2 jump cuts and 1 key moment')
    expect((within(dialog).getByRole('radio', { name: /Smooth/ }) as HTMLInputElement).checked).toBe(true)
    fireEvent.click(within(dialog).getByRole('radio', { name: /Quick/ }))
    fireEvent.click(within(dialog).getByRole('button', { name: 'Put them on' }))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(pieces().map((i) => i.transform.scale)).toEqual([1, PUNCH.quick.cut, 1])
    expect(S().history.past.at(-1)?.label).toBe('Punch-in zooms')
    expect(toasts().at(-1)).toBe('Quick punch-in zooms put on. Undo takes them off.')
    // opened again: Quick is the current style
    act(() => openPunchIns(pieces()[0].id))
    const again = screen.getByRole('dialog', { name: 'Punch-in zooms' })
    expect((within(again).getByRole('radio', { name: /Quick/ }) as HTMLInputElement).checked).toBe(true)
    expect(within(again).getByRole('radio', { name: /Quick/ }).closest('label')!.textContent).toContain('(now)')
    act(() => S().undo())
    expect(pieces().every((i) => i.transform.scale === 1 && !i.keyframes.scale)).toBe(true)
  })

  it('None takes them off', () => {
    render(<PunchInsHost />)
    act(() => openPunchIns('va'))
    fireEvent.click(screen.getByRole('button', { name: 'Put them on' }))
    expect(pieces().some((i) => i.transform.scale > 1 || i.keyframes.scale)).toBe(true)
    act(() => openPunchIns('va'))
    fireEvent.click(screen.getByRole('radio', { name: /None/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Take them off' }))
    expect(pieces().every((i) => i.transform.scale === 1 && !i.keyframes.scale && !i.keyframes.y)).toBe(true)
    expect(toasts().at(-1)).toBe('Punch-in zooms taken off. Undo puts them back.')
  })

  it('a locked clip is refused with the usual note', () => {
    const p = structuredClone(S().project)
    p.tracks[0].locked = true
    S().load({ project: p, version: 2, projectId: 'p1', demo: false, workspaceId: 'w1' })
    render(<PunchInsHost />)
    act(() => openPunchIns('va'))
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(toasts().at(-1)).toMatch(/locked/i)
  })
})
