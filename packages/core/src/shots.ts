// Named shots for AI-drawn scenes ("Motion-graphics breadth", part 5a). A shot is how the camera tells a scene: "Push
// in", "Orbit", "Build up". The script writer picks one for each drawn scene (the person can change it); the drawing
// AI gets the shot's direction and calls a ready-made camera move in the sandbox (env.camera2d, the 3D stage's
// s.shot, the Blender harness's env.shot) instead of writing the camera by hand. The directions and the camera moves
// live on the server (ai/drawn.ts, media/shotCamera.ts, blender/harness.py); this is what both sides share.
import { type DrawingStyleId, drawingStyleOf, is3dDrawingStyle, isBlenderStyle, isLottieStyle } from './drawingStyles'
import type { ScriptScene } from './types'

/** How a drawing style is drawn, as far as a shot is concerned: canvas 2D, the 3D stage, Blender, or Lottie. */
export type DrawingFamily = '2d' | '3d' | 'blender' | 'lottie'

export const SHOTS = [
  { id: 'push-in', label: 'Push in', about: 'The camera closes in slowly on the subject as it is named', families: ['2d', '3d', 'blender'] },
  { id: 'pull-back', label: 'Pull back', about: 'Starts close on a detail, then pulls back to show the whole', families: ['2d', '3d', 'blender'] },
  { id: 'orbit', label: 'Orbit', about: 'The camera circles the object to show it from around', families: ['2d', '3d', 'blender'] },
  { id: 'build-up', label: 'Build up', about: 'Parts arrive one by one on their words and come together into the whole', families: ['2d', '3d', 'blender', 'lottie'] },
  { id: 'count-up', label: 'Count up', about: 'A number or bars grow to their value; the key figure lands big', families: ['2d', '3d', 'blender', 'lottie'] },
  { id: 'side-by-side', label: 'Side by side', about: 'Two things compared on a split frame; the one that wins is lit up', families: ['2d', '3d', 'blender', 'lottie'] },
  { id: 'follow-path', label: 'Follow the path', about: 'A line draws along a route or process and the camera travels with it', families: ['2d', '3d', 'blender', 'lottie'] },
  { id: 'hero', label: 'Hero', about: 'The subject lands in the middle with a sweep of light: for a product or a big moment', families: ['2d', '3d', 'blender', 'lottie'] },
] as const satisfies ReadonlyArray<{ id: string; label: string; about: string; families: readonly DrawingFamily[] }>

export type ShotId = (typeof SHOTS)[number]['id']
export type Shot = (typeof SHOTS)[number]

export const SHOT_IDS = SHOTS.map((s) => s.id) as [ShotId, ...ShotId[]]

export function drawingFamily(style: unknown): DrawingFamily {
  const id: DrawingStyleId = drawingStyleOf(style)
  if (isBlenderStyle(id)) return 'blender'
  if (isLottieStyle(id)) return 'lottie'
  if (is3dDrawingStyle(id)) return '3d'
  return '2d'
}

/** A known shot id, or undefined (an old, mistyped or 'auto' value: the drawing AI chooses). */
export function shotOf(v: unknown): ShotId | undefined {
  return SHOTS.some((s) => s.id === v) ? (v as ShotId) : undefined
}

/** The shots a drawing style can use. */
export function shotsFor(style: unknown): Shot[] {
  const f = drawingFamily(style)
  return SHOTS.filter((s) => (s.families as readonly DrawingFamily[]).includes(f))
}

/** The shot a scene is drawn with in this style: a known shot the style can use, else undefined (the AI chooses). */
export function shotFor(shot: unknown, style: unknown): ShotId | undefined {
  const id = shotOf(shot)
  return id && shotsFor(style).some((s) => s.id === id) ? id : undefined
}

export const shotLabel = (id: unknown): string | undefined => SHOTS.find((s) => s.id === id)?.label

/**
 * The writer's shots, kept where the style can use them and varied: a drawn scene right after another drawn with the
 * same shot is left to the drawing AI instead (the same move twice in a row reads as a repeat). Returns new scenes;
 * the others are unchanged.
 */
export function varyShots(scenes: ScriptScene[], style: unknown): ScriptScene[] {
  let prev: ShotId | undefined
  return scenes.map((s) => {
    const v = s.visual
    if (v?.kind !== 'drawn') {
      prev = undefined
      return s
    }
    const shot = shotFor(v.shot, style)
    const keep = shot && shot !== prev ? shot : undefined
    prev = keep
    if (keep === v.shot) return s
    const { shot: _drop, ...rest } = v
    return { ...s, visual: keep ? { ...rest, shot: keep } : rest }
  })
}
