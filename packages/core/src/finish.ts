// A 3D scene's finish ("Motion-graphics breadth", part 5b): how its picture is finished after it is drawn. Clean is
// the picture as drawn; Soft glow lets bright accents and glowing parts glow; Cinematic adds depth of field, the
// subject sharp and what is far in front or behind it softer. Each 3D style has its own (a product film is cinematic,
// a clay short glows softly, an isometric diagram stays sharp) and a person can choose another for a scene. The 3D
// stage (media/drawing.ts) and the Blender harness (blender/harness.py) turn the look's numbers into the passes.
import { drawingStyleOf, is3dDrawingStyle, isBlenderStyle } from './drawingStyles'

export const FINISHES = [
  { id: 'clean', label: 'Clean', about: 'Sharp all over, with no glow: the picture as it is drawn' },
  { id: 'soft', label: 'Soft glow', about: 'Bright accents and glowing parts glow softly; everything stays sharp' },
  { id: 'cinematic', label: 'Cinematic', about: 'A soft glow, and the subject in focus with what is far in front or behind it softer' },
] as const satisfies ReadonlyArray<{ id: string; label: string; about: string }>

export type FinishId = (typeof FINISHES)[number]['id']
export type Finish = (typeof FINISHES)[number]

export const FINISH_IDS = FINISHES.map((f) => f.id) as [FinishId, ...FinishId[]]

/**
 * What each finish does, from 0 (none) to 1 (the most it ever does): `glow` is how strongly bright parts glow, `focus`
 * how soft things away from the subject get. Clean is all zero, and a picture with neither is drawn exactly as before.
 */
export const FINISH_LOOK: Record<FinishId, { glow: number; focus: number }> = {
  clean: { glow: 0, focus: 0 },
  soft: { glow: 0.5, focus: 0 },
  cinematic: { glow: 0.6, focus: 0.6 },
}

/** Each style's own finish, used unless the person chose another. Only the 3D styles and Blender have one. */
const STYLE_FINISH: Record<string, FinishId> = { studio3d: 'cinematic', clay3d: 'soft', isometric3d: 'clean', chart3d: 'soft', blender: 'soft' }

/** Whether a drawing style is finished at all (the 3D stage and Blender; 2D and Lottie are flat drawings). */
export function hasFinish(style: unknown): boolean {
  const id = drawingStyleOf(style)
  return is3dDrawingStyle(id) || isBlenderStyle(id)
}

/** A known finish id, or undefined (none chosen, an old or mistyped value: the style's own). */
export function finishOf(v: unknown): FinishId | undefined {
  return FINISHES.some((f) => f.id === v) ? (v as FinishId) : undefined
}

/** The style's own finish (undefined for a style that has none). */
export function styleFinish(style: unknown): FinishId | undefined {
  return hasFinish(style) ? STYLE_FINISH[drawingStyleOf(style)] ?? 'clean' : undefined
}

/** The finish a scene is drawn with: the person's choice where the style has finishes, else the style's own. */
export function finishFor(finish: unknown, style: unknown): FinishId | undefined {
  if (!hasFinish(style)) return undefined
  return finishOf(finish) ?? styleFinish(style)
}

export const finishLabel = (id: unknown): string | undefined => FINISHES.find((f) => f.id === id)?.label
