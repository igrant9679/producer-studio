// Platform safe zones: the part of a vertical frame a platform's own buttons, captions and bars leave clear. Drawn
// over the editor's canvas (editor/CanvasGuides.tsx) and checked by the finish check (finishCheck.ts) on an export
// for those platforms. Fractions of the frame's width and height.

export const SAFE_ZONES = [
  { id: 'tiktok', name: 'TikTok', top: 0.08, bottom: 0.2, left: 0.05, right: 0.14 },
  { id: 'reels', name: 'Instagram Reels', top: 0.11, bottom: 0.2, left: 0.05, right: 0.12 },
  { id: 'shorts', name: 'YouTube Shorts', top: 0.08, bottom: 0.22, left: 0.05, right: 0.16 },
] as const

export type SafeZoneId = (typeof SAFE_ZONES)[number]['id']

export interface SafeBox {
  left: number
  top: number
  right: number
  bottom: number
}

/** The part of a W × H frame a platform's overlay leaves clear. */
export function safeRect(id: SafeZoneId, W: number, H: number): SafeBox {
  const z = SAFE_ZONES.find((s) => s.id === id)!
  return { left: Math.round(W * z.left), top: Math.round(H * z.top), right: Math.round(W * (1 - z.right)), bottom: Math.round(H * (1 - z.bottom)) }
}

/** The part every one of the three platforms leaves clear (the "Shorts, Reels, TikTok" export preset). */
export function verticalSafeRect(W: number, H: number): SafeBox {
  const m = (k: 'top' | 'bottom' | 'left' | 'right') => Math.max(...SAFE_ZONES.map((z) => z[k]))
  return { left: Math.round(W * m('left')), top: Math.round(H * m('top')), right: Math.round(W * (1 - m('right'))), bottom: Math.round(H * (1 - m('bottom'))) }
}
