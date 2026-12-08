// The camera moves of the named shots (core/shots.ts), as they run in the drawing sandbox: plain JavaScript put into
// every drawing page (media/drawing.ts) and run in Node by the tests, so the code tested is the code that draws.
// The Blender harness (blender/harness.py, shot_pose) has the same table in Python; a test holds the two equal.
//
// A shot is a pose that changes from its start to its end: how far the camera is (dist, times its usual distance),
// how far round the subject (yaw, radians), how much higher (lift, metres) and how far to the side (side, metres).
// Each is eased between its two values; `amount` scales how far it strays from the usual camera (1 = as designed).
// The 3D stage (s.shot), the Blender harness (env.shot) and the 2D camera (env.camera2d) turn the pose into a camera.

export const SHOT_JS = String.raw`
const SHOT_EASE = {
  inOut: (k) => (k < 0.5 ? 4 * k * k * k : 1 - Math.pow(-2 * k + 2, 3) / 2),
  out: (k) => 1 - Math.pow(1 - k, 3),
};
// [from, to] for each part of the pose; parts left out stay at the usual camera (dist 1, the others 0)
const SHOT_POSES = {
  'push-in': { dist: [1, 0.62], lift: [0, -0.2], ease: 'inOut' },
  'pull-back': { dist: [0.55, 1.05], lift: [-0.2, 0.2], ease: 'inOut' },
  'orbit': { dist: [0.85, 0.85], yaw: [-0.6, 0.6], ease: 'inOut' },
  'build-up': { dist: [1.1, 0.9], side: [0.8, 0], lift: [0.3, 0], ease: 'inOut' },
  'count-up': { dist: [1, 0.9], ease: 'inOut' },
  'side-by-side': { dist: [1.05, 1.05], side: [-0.25, 0.25], ease: 'inOut' },
  'follow-path': { dist: [0.75, 0.75], yaw: [0.35, 0.35], lift: [0.3, 0.3], ease: 'inOut' },
  'hero': { dist: [0.9, 0.72], yaw: [-0.35, 0], lift: [-1.4, 0.1], ease: 'out' },
};
const SHOT_NAMES = Object.keys(SHOT_POSES);
const shotPoseOf = (name) => {
  const p = SHOT_POSES[name];
  if (!p) throw new Error('unknown shot "' + name + '": use one of ' + SHOT_NAMES.join(', '));
  return p;
};
// how far through the shot a time is, 0..1 (before the start: 0, after the end: 1)
const shotK = (t, start, end) => (end > start ? Math.min(1, Math.max(0, (t - start) / (end - start))) : t >= start ? 1 : 0);
// the eased progress of a shot at k
const shotEase = (name, k) => SHOT_EASE[shotPoseOf(name).ease](Math.min(1, Math.max(0, k)));
const shotPose = (name, k, amount = 1) => {
  const p = shotPoseOf(name);
  const e = shotEase(name, k);
  const a = Number.isFinite(amount) ? amount : 1;
  const part = (key, rest) => { const r = p[key]; return r ? rest + (r[0] + (r[1] - r[0]) * e - rest) * a : rest; };
  return { dist: part('dist', 1), yaw: part('yaw', 0), lift: part('lift', 0), side: part('side', 0) };
};
// a point along a line through points ([x, y] or [x, y, z]), by its length: 0 the first point, 1 the last
const alongPath = (points, k) => {
  const pts = (points || []).filter((p) => p && p.length >= 2);
  if (!pts.length) return undefined;
  if (pts.length === 1) return pts[0].slice();
  const seg = [];
  let total = 0;
  for (let i = 1; i < pts.length; i++) { const d = Math.hypot(...pts[i].map((v, j) => v - (pts[i - 1][j] || 0))); seg.push(d); total += d; }
  let left = Math.min(1, Math.max(0, k)) * total;
  for (let i = 0; i < seg.length; i++) {
    if (left <= seg[i] || i === seg.length - 1) {
      const f = seg[i] > 0 ? Math.min(1, left / seg[i]) : 1;
      return pts[i + 1].map((v, j) => (pts[i][j] || 0) + (v - (pts[i][j] || 0)) * f);
    }
    left -= seg[i];
  }
  return pts[pts.length - 1].slice();
};
// The 2D camera: a scale and an offset for the canvas (screen = point * scale + [x, y]) that never shows past the
// frame's edge. o: { start, end, focus: [x, y] (what the camera keeps in view), amount, path: [[x, y], ...] }.
const makeCamera2d = (W, H, duration) => (t, name, o = {}) => {
  const start = Number.isFinite(o.start) ? o.start : 0;
  const end = Number.isFinite(o.end) ? o.end : duration;
  const k = shotK(t, start, end);
  const pose = shotPose(name, k, o.amount);
  const fromPath = o.path ? alongPath(o.path, shotEase(name, k)) : undefined;
  const raw = fromPath || o.focus || [W / 2, H * 0.55];
  const fx = Math.min(W * 0.9, Math.max(W * 0.1, Number(raw[0]) || W / 2));
  const fy = Math.min(H * 0.9, Math.max(H * 0.1, Number(raw[1]) || H * 0.55));
  let sx = -pose.yaw * W * 0.12 + pose.side * W * 0.04;
  let sy = pose.lift * H * 0.04;
  // following a path: the camera keeps the point being drawn toward the middle
  if (fromPath) { sx += (W / 2 - fx) * 0.35; sy += (H * 0.55 - fy) * 0.35; }
  const want = Math.max(1, 1 + (1 / Math.max(0.2, pose.dist) - 1) * 0.35);
  const need = 1 + Math.max(0, sx / fx, -sx / (W - fx), sy / fy, -sy / (H - fy));
  const scale = Math.min(1.6, Math.max(want, need));
  // what that scale can cover: an offset past it would show the edge, so it is held to it
  sx = Math.min(fx * (scale - 1), Math.max(-(W - fx) * (scale - 1), sx));
  sy = Math.min(fy * (scale - 1), Math.max(-(H - fy) * (scale - 1), sy));
  const x = fx * (1 - scale) + sx;
  const y = fy * (1 - scale) + sy;
  return {
    scale, x, y, focus: [fx, fy],
    apply: (ctx) => ctx.setTransform(scale, 0, 0, scale, x, y),
    point: (p) => ({ x: p[0] * scale + x, y: p[1] * scale + y }),
  };
};
`

/** What a test (or Node) gets from SHOT_JS: the same functions the page has. */
export interface ShotCameraJs {
  SHOT_NAMES: string[]
  shotK: (t: number, start: number, end: number) => number
  shotPose: (name: string, k: number, amount?: number) => { dist: number; yaw: number; lift: number; side: number }
  alongPath: (points: number[][], k: number) => number[] | undefined
  makeCamera2d: (W: number, H: number, duration: number) => (t: number, name: string, o?: { start?: number; end?: number; focus?: [number, number]; amount?: number; path?: number[][] }) => { scale: number; x: number; y: number; focus: [number, number] }
}

/** SHOT_JS run in this process (tests). */
export function loadShotCamera(): ShotCameraJs {
  return new Function(`${SHOT_JS}\nreturn { SHOT_NAMES, shotK, shotPose, alongPath, makeCamera2d };`)() as ShotCameraJs
}
