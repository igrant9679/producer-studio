// Record now in the desktop app (roadmap step 10, part 10c): the plain parts of capture.ts (no Electron), so they can
// be tested: where the mouse is as a share of a screen, and the order the screens and windows are offered in.

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** A point on the desktop as a share of a screen's bounds (0..1 across and down), or null when it is off that screen. */
export function cursorShare(point: { x: number; y: number }, b: Box): { x: number; y: number } | null {
  if (!(b.width > 0 && b.height > 0)) return null
  const x = (point.x - b.x) / b.width
  const y = (point.y - b.y) / b.height
  if (x < 0 || x > 1 || y < 0 || y > 1) return null
  return { x: Math.round(x * 10000) / 10000, y: Math.round(y * 10000) / 10000 }
}

/** What a source is, from its id ("screen:1:0", "window:1234:0"). */
export const sourceKind = (id: string): 'screen' | 'window' => (id.startsWith('screen:') ? 'screen' : 'window')

/** Screens first, then windows by name; the app's own windows left out. */
export function sourceList(list: Array<{ id: string; name: string }>, own: string[]): Array<{ id: string; name: string }> {
  const mine = new Set(own)
  return list
    .filter((s) => sourceKind(s.id) === 'screen' || (!mine.has(s.id) && s.name.trim()))
    .sort((a, b) => (sourceKind(a.id) === sourceKind(b.id) ? (sourceKind(a.id) === 'screen' ? 0 : a.name.localeCompare(b.name)) : sourceKind(a.id) === 'screen' ? -1 : 1))
}
