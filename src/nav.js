// Routing on the baked navmesh (Detour, the query half of Recast) and turn-by-turn text.
import { init, importNavMesh, NavMeshQuery } from '@recast-navigation/core'
import navmeshUrl from './assets/navmesh.bin?url'
import { METRES } from './geo.js'

const PACE = 75 // metres a minute, the figure the official programme page uses
const NEAR = { x: 6, y: 3, z: 6 }
const ANY = { x: 70, y: 3, z: 70 }
let query

export async function loadNav() {
  const [, buf] = await Promise.all([
    init(),
    fetch(navmeshUrl).then((r) => { if (!r.ok) throw new Error('navmesh'); return r.arrayBuffer() }),
  ])
  query = new NavMeshQuery(importNavMesh(new Uint8Array(buf)).navMesh)
}

const v3 = ([x, y]) => ({ x, y: 0.055, z: -y })
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1])

export function snap(p) {
  for (const halfExtents of [NEAR, ANY]) {
    const r = query.findClosestPoint(v3(p), { halfExtents })
    if (r.success && r.polyRef) return [r.point.x, -r.point.z]
  }
  return p
}

export const minutes = (m) => Math.max(1, Math.round(m / PACE))

export function route(from, to) {
  const a = snap(from), b = snap(to)
  const r = query.computePath(v3(a), v3(b), { halfExtents: { x: 0.5, y: 1, z: 0.5 } })
  if (!r.success || !r.path.length) return null
  const pts = r.path.map((p) => [p.x, -p.z]).filter((p, i, all) => !i || dist(p, all[i - 1]) > 0.02)
  if (pts.length === 1) pts.push([pts[0][0] + 0.01, pts[0][1]])
  if (dist(pts.at(-1), b) > 0.5) return null
  const cum = [0]
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist(pts[i], pts[i - 1]))
  return { pts, cum, length: cum.at(-1), metres: cum.at(-1) * METRES }
}

export function along(r, s) {
  s = Math.max(0, Math.min(r.length, s))
  let i = 1
  while (i < r.cum.length - 1 && r.cum[i] < s) i++
  const t = (s - r.cum[i - 1]) / (r.cum[i] - r.cum[i - 1] || 1)
  const [a, b] = [r.pts[i - 1], r.pts[i]]
  return { p: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] }
}

// Closest point on the route, leaning towards where the walker already was.
export function project(r, p, s0 = 0) {
  let best = { d: Infinity, s: 0, cost: Infinity }
  for (let i = 1; i < r.pts.length; i++) {
    const [a, b] = [r.pts[i - 1], r.pts[i]], vx = b[0] - a[0], vy = b[1] - a[1]
    const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * vx + (p[1] - a[1]) * vy) / (vx * vx + vy * vy || 1)))
    const d = dist(p, [a[0] + vx * t, a[1] + vy * t]), s = r.cum[i - 1] + t * (r.cum[i] - r.cum[i - 1])
    const cost = d + Math.abs(s - s0) * 0.08
    if (cost < best.cost) best = { d, s, cost }
  }
  return best
}

// Average direction over a short stretch, so small kinks in the path do not read as turns.
export function heading(r, s0, s1) {
  const a = along(r, s0).p, b = along(r, s1).p
  return Math.atan2(b[1] - a[1], b[0] - a[0])
}

const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a))

// Is p within a building's walls, give or take pad (both in model units)?
export const within = (p, place, pad = 0) => (place.boxes || []).some(([cx, cy, hx, hy, deg]) => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), x = p[0] - cx, y = p[1] - cy
  return Math.abs(x * c + y * s) < hx + pad && Math.abs(-x * s + y * c) < hy + pad
})

export function landmark(p, places, skip = [], bd = 4.2) {
  let best = null
  for (const q of places) {
    if (skip.includes(q.id) || !q.door) continue
    let d = dist(p, q.door)
    for (const [cx, cy, hx, hy, deg] of q.boxes || []) {
      const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180)
      const u = (p[0] - cx) * c + (p[1] - cy) * s, v = -(p[0] - cx) * s + (p[1] - cy) * c
      d = Math.min(d, Math.hypot(Math.max(0, Math.abs(u) - hx), Math.max(0, Math.abs(v) - hy)))
    }
    if (d < bd) { bd = d; best = q }
  }
  return best
}

// leaving is the building the walk starts inside, if any.
export function steps(r, { places, from, leaving, to, inside }) {
  const L = 1.3 // look 11 m each way when judging a turn
  const turns = []
  for (let i = 1; i < r.pts.length - 1; i++) {
    const s = r.cum[i]
    if (s < 0.5 || r.length - s < 0.5) continue
    const a = wrap(heading(r, s, s + L) - heading(r, s - L, s))
    const last = turns.at(-1)
    if (last && s - last.s < 1.9) {
      const whole = wrap(heading(r, s, s + L) - heading(r, last.s0 - L, last.s0))
      if (Math.abs(whole) > Math.abs(last.a)) Object.assign(last, { a: whole, s })
      continue
    }
    if (Math.abs(a) > 0.55) turns.push({ s, s0: s, a })
  }
  const real = turns.filter((t) => Math.abs(t.a) > 0.55)
  const first = landmark(along(r, real[0]?.s ?? r.length).p, places, [from?.id, leaving?.id, to.id])
  const goal = first && real.length ? first : to
  const out = [{
    s: 0, icon: 'up',
    text: leaving ? `Leave ${the(leaving)} towards ${the(goal)}` : `Walk towards ${the(goal)}`,
  }]
  let prev = first?.id
  for (const t of real) {
    const side = t.a > 0 ? 'left' : 'right', m = Math.abs(t.a)
    const near = landmark(along(r, t.s).p, places, [to.id])
    const verb = m < 0.9 ? `Bear ${side}` : m > 2.4 ? 'Turn back' : `Turn ${side}`
    const ahead = r.length - t.s < 3
    out.push({
      s: t.s, icon: m < 0.9 ? `bear-${side}` : side,
      text: verb + (near && (near.id !== prev || out.length < 2) ? ` at ${the(near)}` : near ? ` after ${the(near)}` : ahead ? ` to ${the(to)}` : ''),
    })
    prev = near?.id
  }
  out.push({ s: r.length, icon: 'flag', text: `Arrive at ${the(to)}` })
  if (inside) out.push({ s: r.length, icon: inside.icon, text: inside.text, indoors: true })
  out.forEach((o, i) => { o.metres = ((out[i + 1]?.s ?? r.length) - o.s) * METRES })
  return out
}

// "the Main gate", but "A Block" and "Leo Muthu Stadium" take no article.
export function the(p) {
  const n = p.short || p.name
  if (/^(Main gate|Bus parking)$/.test(n)) return `the ${n.toLowerCase()}`
  return /(Library|canteen|courts?|block|ground)$/i.test(n) && !/^[A-G] Block$/.test(n) ? `the ${n}` : n
}
