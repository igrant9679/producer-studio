// The colours and type a built scene or graphic is drawn in: a look's palette with the brand kit's colours and fonts
// over it. Shared by the server (videos built from an idea) and the editor (graphics over footage), so both draw the
// same thing.
import type { BrandKitDoc } from './api'
import { defaultTextStyle } from './presets'
import type { TextStyle } from './types'

export interface Palette {
  canvas: string
  accent: string
  ink: string
  headlineFont: string
  bodyFont: string
  labelFont: string
}

/** The house look (Studio Dark): what a space with no brand colours gets. */
export const HOUSE_PALETTE: Palette = { canvas: '#0b1830', accent: '#ff5a5f', ink: '#f3f5fa', headlineFont: 'Montserrat', bodyFont: 'Inter', labelFont: 'IBM Plex Mono' }

/** A palette from a brand kit (colours: [canvas, accent, ink, ...]) over `base`; fonts as the kit names them. */
export function brandPalette(kit: Pick<BrandKitDoc, 'colors' | 'fonts'> | null | undefined, base: Palette = HOUSE_PALETTE): Palette {
  const c = kit?.colors ?? []
  return {
    canvas: c[0] ?? base.canvas,
    accent: c[1] ?? base.accent,
    ink: c[2] ?? base.ink,
    headlineFont: kit?.fonts?.headline || base.headlineFont,
    bodyFont: kit?.fonts?.body || base.bodyFont,
    labelFont: base.labelFont,
  }
}

/** Readable text colour on top of `bg` (white, or `dark` when bg is light). */
export function onColor(bg: string, dark = '#111111'): string {
  const h = bg.replace('#', '')
  const f = h.length === 3 ? h.split('').map((c) => c + c).join('') : h.slice(0, 6)
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(f.slice(i, i + 2), 16) / 255)
  const lum = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return lum > 0.6 ? dark : '#ffffff'
}

const weightFor = (font: string, w: number) => (font === 'Bebas Neue' || font === 'DM Serif Display' ? 400 : w)

export function headlineStyle(pal: Palette, width: number, size: number, over: Partial<TextStyle> = {}): TextStyle {
  return defaultTextStyle({ fontFamily: pal.headlineFont, fontSize: size, fontWeight: weightFor(pal.headlineFont, 900), color: pal.ink, letterSpacing: -1, lineHeight: 1.05, boxWidth: Math.round(width * 0.8), ...over })
}

export function labelStyle(pal: Palette, width: number, size: number, over: Partial<TextStyle> = {}): TextStyle {
  return defaultTextStyle({ fontFamily: pal.labelFont, fontSize: size, fontWeight: 600, color: pal.accent, uppercase: true, letterSpacing: Math.round(size * 0.18), boxWidth: Math.round(width * 0.8), ...over })
}
