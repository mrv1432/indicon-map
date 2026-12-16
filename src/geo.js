// GPS <-> model space. The fit comes from tools/fit_geo.py (OpenStreetMap landmarks).
import geo from '../data/geo.json'

export const METRES = geo.metresPerUnit
export const GATE = geo.gate
const { lat0, lon0, kx, ky, affine: A, control } = geo

export function toModel(lat, lon) {
  const e = (lon - lon0) * kx, n = (lat - lat0) * ky
  let x = e * A[0][0] + n * A[1][0] + A[2][0]
  let y = e * A[0][1] + n * A[1][1] + A[2][1]
  // Nudge by the leftover error of nearby landmarks; the model is stylised, not surveyed.
  let sw = 0, sx = 0, sy = 0
  for (const [ce, cn, rx, ry] of control) {
    const w = 1 / ((ce - e) ** 2 + (cn - n) ** 2 + 3600)
    sw += w; sx += w * rx; sy += w * ry
  }
  return [x + sx / sw, y + sy / sw]
}

export const onCampus = ([x, y]) => x > -56 && x < 58 && y > -46 && y < 52

export function metresToGate(lat, lon) {
  return Math.hypot((lat - GATE[0]) * ky, (lon - GATE[1]) * kx)
}
