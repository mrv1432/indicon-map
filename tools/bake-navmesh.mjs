// Bakes src/assets/navmesh.bin with Recast, the same navmesh library Unity uses.
// Usage: npm run bake
import fs from 'node:fs'
import { init, exportNavMesh, NavMeshQuery, getNavMeshPositionsAndIndices } from 'recast-navigation'
import { generateSoloNavMesh } from 'recast-navigation/generators'

await init()
const here = (p) => new URL(p, import.meta.url)
const { road, walls } = JSON.parse(fs.readFileSync(here('./walkable.json')))

// Recast only marks faces that wind upwards, so turn every road triangle to face up.
for (let i = 0; i < road.length; i += 9) {
  const [ax, , az, bx, , bz, cx, , cz] = road.slice(i, i + 9)
  if ((bz - az) * (cx - ax) - (bx - ax) * (cz - az) < 0) {
    for (let k = 0; k < 3; k++) [road[i + 3 + k], road[i + 6 + k]] = [road[i + 6 + k], road[i + 3 + k]]
  }
}
const pos = [...road, ...walls]
const index = Array.from({ length: pos.length / 3 }, (_, i) => i)

// Cell counts, not model units: 1 unit is about 8.6 m, so a cell is about 0.35 m.
const cs = 0.04, ch = 0.02
const { success, navMesh, error } = generateSoloNavMesh(pos, index, {
  cs, ch,
  walkableSlopeAngle: 40,
  walkableHeight: 11,   // 1.9 m of headroom
  walkableClimb: 2,
  walkableRadius: 2,    // keep about 0.7 m from edges and walls
  maxEdgeLen: 0,
  maxSimplificationError: 1.1,
  minRegionArea: 60,
  mergeRegionArea: 400,
  maxVertsPerPoly: 6,
})
if (!success) throw new Error(error)
const bin = exportNavMesh(navMesh)
fs.writeFileSync(here('../src/assets/navmesh.bin'), bin)
const [, idx] = getNavMeshPositionsAndIndices(navMesh)
console.log(`navmesh.bin ${(bin.length / 1024).toFixed(1)} KB, ${idx.length / 3} triangles`)

// Every place must be reachable from the main gate, or the bake has a hole in it.
const query = new NavMeshQuery(navMesh)
const ext = { halfExtents: { x: 2.5, y: 2, z: 2.5 } }
const places = JSON.parse(fs.readFileSync(here('../data/places.json'))).filter((p) => p.door)
const at = (p) => ({ x: p.door[0], y: 0.055, z: -p.door[1] })
let bad = 0
for (const p of places) {
  const snap = query.findClosestPoint(at(p), ext)
  const off = Math.hypot(snap.point.x - p.door[0], snap.point.z + p.door[1])
  const r = query.computePath(at(places[0]), at(p), ext)
  const end = r.path.at(-1) ?? { x: 1e9, z: 0 }
  const miss = Math.hypot(end.x - snap.point.x, end.z - snap.point.z)
  const len = r.path.slice(1).reduce((s, q, i) => s + Math.hypot(q.x - r.path[i].x, q.z - r.path[i].z), 0)
  const ok = r.success && miss < 0.2 && snap.success
  if (!ok) bad++
  console.log(ok ? 'ok  ' : 'FAIL', p.id.padEnd(16), `door to mesh ${(off * 8.6).toFixed(1)} m`, `walk ${(len * 8.6).toFixed(0)} m`, `${r.path.length} pts`)
}
if (bad) { console.error(`${bad} place(s) unreachable`); process.exit(1) }
