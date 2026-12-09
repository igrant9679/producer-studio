// Our entry for the physics bundle ("Cut-outs, websites, physics and maths", part 6b): matter.js (2D) and cannon-es
// (3D), both MIT, with a recorder. A drawing's frames are drawn in any order, so a simulation cannot run frame by frame:
// world2d / world3d run the whole of it once, at a fixed step, when the page first needs it, record every body's pose at
// every step, and then answer any time with the recorded pose (interpolated between steps). The same scene gives the
// same motion every time. Bundled by scripts/build-physics.mjs into physics.js (window.__psPhysics).
import Matter from 'matter-js'
import * as CANNON from 'cannon-es'

export { Matter, CANNON }

const MAX_BODIES = 300
const MAX_SECONDS = 60
const RATE = 60 // steps a second, recorded at each (between two, a pose is interpolated)

const num = (v, d) => (Number.isFinite(+v) && v !== null && v !== '' ? +v : d)
const when = (what, at) => {
  if (!Number.isFinite(at)) throw new Error(`${what}: the time must be a number of seconds (env.wordAt gives undefined when the word isn't said, so add ?? a time)`)
  return Math.max(0, at)
}

// the schedule shared by both worlds: what happens at which second, run in time order (same time: the order given)
function schedule() {
  const list = []
  return {
    add(at, fn) { list.push({ at, fn, i: list.length }) },
    sorted() { return list.sort((a, b) => a.at - b.at || a.i - b.i) },
  }
}

// where a recorded track is at time t: the index of the step before and how far towards the next
function sample(t, n) {
  const f = Math.min(n - 1, Math.max(0, (Number.isFinite(t) ? t : 0) * RATE))
  const i = Math.min(n - 2, Math.floor(f))
  return i < 0 ? [0, 0] : [i, f - i]
}

/**
 * A 2D world in the frame's pixels. build(w) adds bodies; opts: { W, H, seconds, gravity (1 = things fall the frame's
 * height in about a second; 0 = none; [gx, gy] for a direction), palette }.
 */
export function world2d(build, opts) {
  const o = opts || {}
  const W = num(o.W, 1920), H = num(o.H, 1080)
  // the world is always 1080 units high, whatever the frame's size, so the motion is the same at any size
  const u = H / 1080
  const seconds = Math.min(MAX_SECONDS, Math.max(0.1, num(o.seconds, 5)))
  const pal = o.palette || { ink: '#111111', accent: '#ff5500' }
  const engine = Matter.Engine.create({ enableSleeping: true, positionIterations: 10, velocityIterations: 8 })
  const g = Array.isArray(o.gravity) ? [num(o.gravity[0], 0), num(o.gravity[1], 1)] : [0, num(o.gravity, 1)]
  engine.gravity.x = g[0]
  engine.gravity.y = g[1]
  engine.gravity.scale = 0.002
  const plan = schedule()
  const bodies = [], links = []
  const S = (v) => num(v, 0) / u // frame pixels → world units

  const make = (kind, body, shape, b) => {
    if (bodies.length >= MAX_BODIES) throw new Error(`physics: at most ${MAX_BODIES} bodies in one world`)
    const q = b || {}
    if (q.bounce != null) body.restitution = Math.min(1, Math.max(0, num(q.bounce, 0.3)))
    else body.restitution = 0.3
    body.friction = Math.max(0, num(q.friction, 0.3))
    body.frictionAir = Math.max(0, num(q.air, 0.01))
    if (q.density != null) Matter.Body.setDensity(body, Math.max(1e-5, num(q.density, 0.001) * 0.001))
    // the outline at angle 0, in frame pixels round the centre (for trace)
    const verts = body.vertices.map((v) => [(v.x - body.position.x) * u, (v.y - body.position.y) * u])
    if (q.angle) Matter.Body.setAngle(body, num(q.angle, 0))
    if (q.static) Matter.Body.setStatic(body, true)
    const B = { kind, ...shape, verts, color: q.color, label: q.label, data: q.data, body, from: 0, track: null }
    B.at = (t) => {
      const n = B.track.length / 3
      const [i, k] = sample(t, n), a = i * 3, c = Math.min(n - 1, i + 1) * 3, tr = B.track
      return { x: tr[a] + (tr[c] - tr[a]) * k, y: tr[a + 1] + (tr[c + 1] - tr[a + 1]) * k, angle: tr[a + 2] + (tr[c + 2] - tr[a + 2]) * k, shown: (Number.isFinite(t) ? t : 0) >= B.from - 1e-9 }
    }
    // the outline at the origin (the drawing translates and rotates to the pose first)
    B.trace = (ctx) => {
      if (kind === 'ball') ctx.arc(0, 0, B.r, 0, Math.PI * 2)
      else if (kind === 'box') ctx.rect(-B.w / 2, -B.h / 2, B.w, B.h)
      else { ctx.moveTo(verts[0][0], verts[0][1]); for (let i = 1; i < verts.length; i++) ctx.lineTo(verts[i][0], verts[i][1]); ctx.closePath() }
    }
    Matter.Composite.add(engine.world, body)
    bodies.push(B)
    return B
  }
  const w = {
    W, H, Matter, engine,
    box: (x, y, bw, bh, b) => make('box', Matter.Bodies.rectangle(S(x), S(y), Math.max(1, S(bw)), Math.max(1, S(bh))), { w: num(bw, 1), h: num(bh, 1) }, b),
    ball: (x, y, r, b) => make('ball', Matter.Bodies.circle(S(x), S(y), Math.max(0.5, S(r)), { slop: 0.05 }, 40), { r: num(r, 1) }, b),
    poly: (x, y, sides, r, b) => make('poly', Matter.Bodies.polygon(S(x), S(y), Math.max(3, Math.min(24, Math.round(num(sides, 5)))), Math.max(0.5, S(r))), { r: num(r, 1), sides: Math.round(num(sides, 5)) }, b),
    // the floor: its top at y (the frame's bottom by default), far wider than the frame. Its bounce is 0, so what
    // lands on it bounces by its own (two bodies bounce by the larger of their two)
    ground: (y, b) => w.box(W / 2, num(y, H) + H / 2, W * 4, H, { bounce: 0, ...(b || {}), static: true }),
    // walls just outside the frame's sides, so nothing leaves sideways
    walls: (b) => [w.box(-H / 2, H / 2, H, H * 6, { bounce: 0, ...(b || {}), static: true }), w.box(W + H / 2, H / 2, H, H * 6, { bounce: 0, ...(b || {}), static: true })],
    // held still where it is (shown) until at, then let go
    drop: (B, at) => {
      const s = when('drop', at)
      if (s <= 0) return B
      Matter.Body.setStatic(B.body, true)
      plan.add(s, () => { Matter.Body.setStatic(B.body, false); Matter.Sleeping.set(B.body, false) })
      return B
    },
    // not there (and not shown) until at, then appears where it was made and moves
    spawn: (B, at) => {
      const s = when('spawn', at)
      if (s <= 0) return B
      Matter.Composite.remove(engine.world, B.body)
      B.from = s
      plan.add(s, () => Matter.Composite.add(engine.world, B.body))
      return B
    },
    // set its velocity at a time: vx, vy in frame pixels a second, spin in turns a second
    push: (B, at, vx, vy, spin) => {
      plan.add(when('push', at), () => {
        Matter.Sleeping.set(B.body, false)
        Matter.Body.setVelocity(B.body, { x: S(vx) / 60, y: S(vy) / 60 })
        if (spin) Matter.Body.setAngularVelocity(B.body, (num(spin, 0) * Math.PI * 2) / 60)
      })
      return B
    },
    // a rod or spring between two bodies' centres (stiffness 1 = a rod; below it, a spring)
    link: (A, B, l) => {
      const q = l || {}
      const c = Matter.Constraint.create({ bodyA: A.body, bodyB: B.body, stiffness: Math.min(1, Math.max(0.0001, num(q.stiffness, 1))), damping: num(q.damping, 0.02), ...(q.length != null ? { length: S(q.length) } : {}) })
      Matter.Composite.add(engine.world, c)
      const L = { a: A, b: B, point: null, stiffness: c.stiffness }
      links.push(L)
      return L
    },
    // a body hung from a fixed point by a rod (a pendulum) or a spring
    pin: (B, x, y, l) => {
      const q = l || {}
      const c = Matter.Constraint.create({ pointA: { x: S(x), y: S(y) }, bodyB: B.body, stiffness: Math.min(1, Math.max(0.0001, num(q.stiffness, 1))), damping: num(q.damping, 0.02), ...(q.length != null ? { length: S(q.length) } : {}) })
      Matter.Composite.add(engine.world, c)
      const L = { a: null, b: B, point: { x: num(x, 0), y: num(y, 0) }, stiffness: c.stiffness }
      links.push(L)
      return L
    },
    // anything else at a time: fn(w) runs then (change the gravity, let go of a pin…)
    at: (at, fn) => { plan.add(when('at', at), () => fn(w)); return w },
    gravity: (gx, gy) => { engine.gravity.x = num(gx, 0); engine.gravity.y = num(gy, 1) },
  }
  if (typeof build === 'function') build(w)

  const n = Math.ceil(seconds * RATE) + 1
  for (const B of bodies) B.track = new Float32Array(n * 3)
  const events = plan.sorted()
  let e = 0
  const record = (i) => {
    for (const B of bodies) {
      const p = B.body.position, a = i * 3
      B.track[a] = p.x * u; B.track[a + 1] = p.y * u; B.track[a + 2] = B.body.angle
    }
  }
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    while (e < events.length && events[e].at <= t + 1e-9) events[e++].fn()
    record(i)
    if (i < n - 1) Matter.Engine.update(engine, 1000 / RATE)
  }

  const world = {
    bodies, links, seconds, W, H,
    at: (t) => bodies.map((B) => B.at(t)),
    // draws every body shown at t, and the links; paint(ctx, body, pose) draws one body itself, the canvas already moved
    // and turned to its pose (body.trace(ctx) adds its outline); without it each is filled in its colour, outlined in ink
    draw(ctx, t, paint, d) {
      const q = d || {}
      const ink = q.ink || pal.ink, lw = num(q.width, 4) * u
      if (q.links !== false && links.length && lw > 0) {
        ctx.save(); ctx.strokeStyle = ink; ctx.lineWidth = lw; ctx.lineCap = 'round'
        for (const L of links) {
          const b = L.b.at(t)
          if (!b.shown) continue
          const a = L.a ? L.a.at(t) : L.point
          ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke()
        }
        ctx.restore()
      }
      for (const B of bodies) {
        const p = B.at(t)
        if (!p.shown || (B.body.isStatic && q.statics === false)) continue
        ctx.save()
        ctx.translate(p.x, p.y); ctx.rotate(p.angle)
        if (typeof paint === 'function') paint(ctx, B, p)
        else {
          ctx.beginPath(); B.trace(ctx)
          ctx.fillStyle = B.color || pal.accent; ctx.fill()
          if (lw > 0) { ctx.strokeStyle = ink; ctx.lineWidth = lw; ctx.lineJoin = 'round'; ctx.stroke() }
        }
        ctx.restore()
      }
    },
  }
  return world
}

/**
 * A 3D world in metres (y up, the stage's ground at y = 0). build(w) adds bodies; opts: { seconds, gravity (1 = the
 * Earth's; 0 = none) }.
 */
export function world3d(build, opts) {
  const o = opts || {}
  const seconds = Math.min(MAX_SECONDS, Math.max(0.1, num(o.seconds, 5)))
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82 * num(o.gravity, 1), 0) })
  world.allowSleep = true
  world.broadphase = new CANNON.SAPBroadphase(world)
  world.solver.iterations = 12
  world.defaultContactMaterial.restitution = 0.3
  world.defaultContactMaterial.friction = 0.4
  const plan = schedule()
  const bodies = []
  const v3 = (p, d) => (Array.isArray(p) ? new CANNON.Vec3(num(p[0], d[0]), num(p[1], d[1]), num(p[2], d[2])) : new CANNON.Vec3(d[0], d[1], d[2]))
  // two bodies' bounce (and friction) together is the product of their two; the ground's are 1, so what lands on it
  // bounces by its own (a ball of bounce 0.6 bounces 0.6 on the ground, 0.36 on another like it)
  const material = (q) => {
    const m = new CANNON.Material()
    m.restitution = Math.min(1, Math.max(0, num(q.bounce, 0.3)))
    m.friction = Math.max(0, num(q.friction, 0.4))
    return m
  }
  const make = (kind, shape, size, pos, b) => {
    if (bodies.length >= MAX_BODIES) throw new Error(`physics3d: at most ${MAX_BODIES} bodies in one world`)
    const q = b || {}
    const body = new CANNON.Body({ mass: q.static ? 0 : Math.max(0.001, num(q.mass, 1)), material: material(q), linearDamping: num(q.air, 0.01), angularDamping: num(q.air, 0.01) * 2 })
    body.addShape(shape)
    body.position.copy(pos)
    if (Array.isArray(q.rotation)) body.quaternion.setFromEuler(num(q.rotation[0], 0), num(q.rotation[1], 0), num(q.rotation[2], 0))
    body.sleepSpeedLimit = 0.05
    body.sleepTimeLimit = 0.5
    world.addBody(body)
    const B = { kind, ...size, color: q.color, label: q.label, data: q.data, body, from: 0, track: null }
    B.at = (t) => {
      const n = B.track.length / 7
      const [i, k] = sample(t, n), a = i * 7, c = Math.min(n - 1, i + 1) * 7, tr = B.track
      const L = (j) => tr[a + j] + (tr[c + j] - tr[a + j]) * k
      // the turn between two steps: the shorter way round, normalised
      const s = tr[a + 3] * tr[c + 3] + tr[a + 4] * tr[c + 4] + tr[a + 5] * tr[c + 5] + tr[a + 6] * tr[c + 6] < 0 ? -1 : 1
      let qx = tr[a + 3] + (s * tr[c + 3] - tr[a + 3]) * k, qy = tr[a + 4] + (s * tr[c + 4] - tr[a + 4]) * k
      let qz = tr[a + 5] + (s * tr[c + 5] - tr[a + 5]) * k, qw = tr[a + 6] + (s * tr[c + 6] - tr[a + 6]) * k
      const len = Math.hypot(qx, qy, qz, qw) || 1
      qx /= len; qy /= len; qz /= len; qw /= len
      return { x: L(0), y: L(1), z: L(2), q: [qx, qy, qz, qw], shown: (Number.isFinite(t) ? t : 0) >= B.from - 1e-9 }
    }
    // poses a three.js object (a mesh or a group) for time t: its position, its turn, and hidden before it appears
    B.apply = (obj, t) => {
      const p = B.at(t)
      obj.position.set(p.x, p.y, p.z)
      obj.quaternion.set(p.q[0], p.q[1], p.q[2], p.q[3])
      obj.visible = p.shown
      return obj
    }
    bodies.push(B)
    return B
  }
  const w = {
    CANNON, world,
    // a box: its full size [x, y, z] in metres, at [x, y, z]
    box: (size, pos, b) => {
      const s = v3(size, [1, 1, 1])
      return make('box', new CANNON.Box(new CANNON.Vec3(Math.max(0.005, s.x / 2), Math.max(0.005, s.y / 2), Math.max(0.005, s.z / 2))), { size: [s.x, s.y, s.z] }, v3(pos, [0, 0.5, 0]), b)
    },
    ball: (r, pos, b) => make('ball', new CANNON.Sphere(Math.max(0.005, num(r, 0.5))), { r: num(r, 0.5) }, v3(pos, [0, 1, 0]), b),
    // a cylinder standing up (along y), like three's CylinderGeometry(r, r, height)
    cylinder: (r, height, pos, b) => make('cylinder', new CANNON.Cylinder(Math.max(0.005, num(r, 0.5)), Math.max(0.005, num(r, 0.5)), Math.max(0.005, num(height, 1)), 20), { r: num(r, 0.5), height: num(height, 1) }, v3(pos, [0, 1, 0]), b),
    // the floor: a flat plane at height y (0, the stage's ground, by default)
    ground: (y, b) => {
      const B = make('ground', new CANNON.Plane(), {}, new CANNON.Vec3(0, num(y, 0), 0), { bounce: 1, friction: 1, ...(b || {}), static: true })
      B.body.quaternion.setFromEuler(-Math.PI / 2, 0, 0)
      return B
    },
    drop: (B, at) => {
      const s = when('drop', at)
      if (s <= 0) return B
      B.body.type = CANNON.Body.KINEMATIC
      plan.add(s, () => { B.body.type = CANNON.Body.DYNAMIC; B.body.velocity.set(0, 0, 0); B.body.angularVelocity.set(0, 0, 0); B.body.wakeUp() })
      return B
    },
    spawn: (B, at) => {
      const s = when('spawn', at)
      if (s <= 0) return B
      world.removeBody(B.body)
      B.from = s
      plan.add(s, () => world.addBody(B.body))
      return B
    },
    // set its velocity at a time: v [x, y, z] in metres a second, spin [x, y, z] in turns a second
    push: (B, at, v, spin) => {
      plan.add(when('push', at), () => {
        B.body.wakeUp()
        const p = v3(v, [0, 0, 0])
        B.body.velocity.set(p.x, p.y, p.z)
        if (Array.isArray(spin)) { const r = v3(spin, [0, 0, 0]); B.body.angularVelocity.set(r.x * Math.PI * 2, r.y * Math.PI * 2, r.z * Math.PI * 2) }
      })
      return B
    },
    at: (at, fn) => { plan.add(when('at', at), () => fn(w)); return w },
    gravity: (k) => { world.gravity.set(0, -9.82 * num(k, 1), 0) },
  }
  if (typeof build === 'function') build(w)

  const n = Math.ceil(seconds * RATE) + 1
  for (const B of bodies) B.track = new Float32Array(n * 7)
  const events = plan.sorted()
  let e = 0
  for (let i = 0; i < n; i++) {
    const t = i / RATE
    while (e < events.length && events[e].at <= t + 1e-9) events[e++].fn()
    for (const B of bodies) {
      const p = B.body.position, q = B.body.quaternion, a = i * 7
      B.track[a] = p.x; B.track[a + 1] = p.y; B.track[a + 2] = p.z
      B.track[a + 3] = q.x; B.track[a + 4] = q.y; B.track[a + 5] = q.z; B.track[a + 6] = q.w
    }
    if (i < n - 1) world.step(1 / RATE)
  }
  return { bodies, seconds, at: (t) => bodies.map((B) => B.at(t)), apply: (B, obj, t) => B.apply(obj, t) }
}
