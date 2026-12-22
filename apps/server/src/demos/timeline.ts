// What a screen part of a demo looks like at each moment (roadmap step 38), worked out by code and kept apart from the
// browser. A walk (walks.ts) leaves a list of what it did: pictures of the screen as it changed, where the pointer went,
// what was pressed, what to look closer at, and where to linger. Waiting for a job is never in it. The list is laid out
// over the time the voice takes, and frameAt says what to draw for any second of it: which picture, how close, and where
// the pointer is. So the motion is smooth however slowly the server takes the pictures.

/** A part of the screen, in the screen's own pixels. */
export interface Box {
  x: number
  y: number
  width: number
  height: number
}
export type Act =
  /** The screen changed: one picture, or several one after another (typing, a list scrolling), `each` seconds apart. */
  | { kind: 'show'; pictures: number[]; each?: number }
  | { kind: 'move'; x: number; y: number }
  | { kind: 'press' }
  /** Look closer at a part of the screen (null: all of it again). */
  | { kind: 'zoom'; box: Box | null }
  /** Stay a while: the voice's time that nothing else takes is shared out by weight. */
  | { kind: 'hold'; weight: number }

export interface View {
  width: number
  height: number
}
interface Step {
  act: Act
  at: number
  seconds: number
}
export interface ScreenPlan {
  view: View
  steps: Step[]
  seconds: number
}
export interface Frame {
  picture: number
  /** The picture before it, still showing through by 1 − mix. */
  under?: number
  mix: number
  view: Box
  x: number
  y: number
  /** 0..1 through a press (its ring), or null. */
  press: number | null
}

const FADE = 0.2
const PRESS = 0.4
const ZOOM = 0.7
/** The least a hold may be: long enough to see what is there. */
const HOLD_MIN = 0.5
/** The closest a zoom goes: past this the picture softens and the reader is lost. */
export const ZOOM_MAX = 1.8

const ease = (k: number) => (k <= 0 ? 0 : k >= 1 ? 1 : k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2)
const mixOf = (a: number, b: number, k: number) => a + (b - a) * k

/** The box to show for a part of the screen: the screen's shape, with a margin, never past its edges. */
export function zoomBox(b: Box | null, view: View): Box {
  if (!b) return { x: 0, y: 0, width: view.width, height: view.height }
  const pad = 28
  const k = Math.min(ZOOM_MAX, Math.max(1, Math.min(view.width / (b.width + pad * 2), view.height / (b.height + pad * 2))))
  const width = view.width / k
  const height = view.height / k
  const at = (mid: number, size: number, all: number) => Math.max(0, Math.min(all - size, mid - size / 2))
  return { x: at(b.x + b.width / 2, width, view.width), y: at(b.y + b.height / 2, height, view.height), width, height }
}

/** The acts laid out over `want` seconds: what they need, and the rest shared among the holds. */
export function planScreen(acts: Act[], want: number, view: View): ScreenPlan {
  let x = view.width * 0.6
  let y = view.height * 0.62
  const fixed = acts.map((a) => {
    if (a.kind === 'show') return a.pictures.length > 1 ? a.pictures.length * (a.each ?? 0.08) : FADE
    if (a.kind === 'press') return PRESS
    if (a.kind === 'zoom') return ZOOM
    if (a.kind === 'hold') return 0
    const far = Math.hypot(a.x - x, a.y - y) / Math.hypot(view.width, view.height)
    x = a.x
    y = a.y
    return Math.round((0.4 + 0.6 * far) * 1000) / 1000
  })
  const holds = acts.reduce((n, a) => n + (a.kind === 'hold' ? a.weight : 0), 0)
  const spare = Math.max(0, want - fixed.reduce((a, b) => a + b, 0))
  let t = 0
  const steps = acts.map((act, i) => {
    const seconds = act.kind === 'hold' ? Math.max(HOLD_MIN, holds ? (spare * act.weight) / holds : 0) : fixed[i]!
    const s = { act, at: t, seconds }
    t += seconds
    return s
  })
  return { view, steps, seconds: Math.max(t, 0.5) }
}

/** What to draw at `t`. */
export function frameAt(plan: ScreenPlan, t: number): Frame {
  const { view } = plan
  let box = zoomBox(null, view)
  let picture = 0
  let under: number | undefined
  let mix = 1
  let x = view.width * 0.6
  let y = view.height * 0.62
  let press: number | null = null
  for (const { act, at, seconds } of plan.steps) {
    if (at > t) break
    const k = seconds > 0 ? Math.min(1, (t - at) / seconds) : 1
    const done = t >= at + seconds
    if (act.kind === 'show') {
      const n = act.pictures.length
      if (!n) continue
      if (n > 1) {
        picture = act.pictures[Math.min(n - 1, Math.floor(k * n))]!
        under = undefined
        mix = 1
      } else {
        under = done || act.pictures[0] === picture ? undefined : picture
        mix = under === undefined ? 1 : k
        picture = act.pictures[0]!
      }
    } else if (act.kind === 'move') {
      const e = ease(k)
      x = mixOf(x, act.x, e)
      y = mixOf(y, act.y, e)
    } else if (act.kind === 'press') press = done ? null : k
    else if (act.kind === 'zoom') {
      const to = zoomBox(act.box, view)
      const e = ease(k)
      box = { x: mixOf(box.x, to.x, e), y: mixOf(box.y, to.y, e), width: mixOf(box.width, to.width, e), height: mixOf(box.height, to.height, e) }
    }
  }
  return { picture, ...(under !== undefined ? { under } : {}), mix, view: box, x, y, press }
}
