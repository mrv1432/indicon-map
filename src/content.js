// The shape of the editable data, shared by the map, the dashboard and the server.
// venue   { id, name, place: building id or null for open air, level, pos: [x, y] or null, note }
// session { id, day, from, to, venue: venue id, building id or 'online', track, kind, title, chairs }
// places  { place id: { top: [x, y, height], door: [x, y], shaft: [x, y] } }, only the points someone has moved;
//         removed: true takes a place off the map; a place added in the dashboard also has name, note and food
const BUILDINGS = {
  'Dr Abdul Kalam Digital Library': 'library',
  'Leo Muthu Stadium': 'stadium',
  'D Block': 'd-block',
  'G Block': 'library', // how the official page lists Newton hall; it is in the Digital Library
}
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')

// First version of the data, from the official programme page. After that the dashboard is in charge.
export function seed(programme) {
  const venues = {}
  const sessions = programme.sessions.map((s, i) => {
    let venue = s.hall === 'Online' ? 'online' : BUILDINGS[s.hall]
    if (!venue) {
      venue = key(s.hall).replace(/hall$/, '')
      venues[venue] ??= {
        id: venue, name: s.hall.replace(/\bhall\b/, 'Hall'), place: BUILDINGS[s.building] ?? null,
        level: /ground/i.test(s.floor) ? 0 : parseInt(s.floor, 10) || 0, pos: null,
        note: s.floor.match(/GATE \d+/i)?.[0].replace(/gate/i, 'Gate') ?? '',
      }
    }
    return { id: `s${i + 1}`, day: s.day, from: s.from, to: s.to, venue, track: s.track, kind: s.kind, title: s.title, chairs: s.chairs }
  })
  return { rev: 0, updatedAt: programme.syncedOn, venues: Object.values(venues), sessions }
}

// Is p within a building's walls, give or take pad (both in model units)?
export const within = (p, place, pad = 0) => (place.boxes || []).some(([cx, cy, hx, hy, deg]) => {
  const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180), x = p[0] - cx, y = p[1] - cy
  return Math.abs(x * c + y * s) < hx + pad && Math.abs(-x * s + y * c) < hy + pad
})

// The building at p. The place's own building comes first, also for a pin standing just beside it.
const BESIDE = 1.5
export const buildingAt = (places, p, own) => own && within(p, own) ? own : places.find((q) => within(p, q)) ?? (own && within(p, own, BESIDE) ? own : null)

// A place with the points people have moved. Its pin decides which building it is: dropped on another
// building it takes over that outline, floors and entrance; dropped on open ground it has no building.
const BUILDING = ['boxes', 'levels', 'shaft', 'view', 'plates', 'lift']
export function placeWith(places, p, e) {
  if (!e) return p
  const out = { ...p }
  if (e.top) {
    out.top = e.top
    const b = buildingAt(places, e.top, p)
    if (b !== p) {
      for (const k of BUILDING) { delete out[k]; if (b?.[k] !== undefined) out[k] = b[k] }
      out.door = b ? b.door : e.top.slice(0, 2)
    }
  }
  if (e.door) out.door = e.door
  if (e.shaft && within(e.shaft, out, 0.3)) out.shaft = e.shaft
  return out
}
// What a place is before anyone moved it. Added ones start as a bare pin.
export const placeBase = (places, id, e) => places.find((p) => p.id === id)
  ?? { id, name: e.name, note: e.note || (e.food ? 'Food' : 'On campus'), words: '', ...(e.food ? { food: true } : {}), added: true, top: e.top, door: e.top.slice(0, 2) }
export const placesWith = (places, edits = {}) => [...places.map((p) => p.id), ...Object.keys(edits).filter((id) => edits[id]?.name && !places.some((p) => p.id === id))]
  .filter((id) => !edits[id]?.removed).map((id) => placeWith(places, placeBase(places, id, edits[id]), edits[id]))
export const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').slice(0, 30)

// A venue as it fits its building today, in case the building's pin has moved since.
export function venueIn(v, place) {
  if (!place?.levels) return v
  return { ...v, level: Math.min(v.level, place.levels.length - 2), pos: v.pos && within(v.pos, place, 0.3) ? v.pos : null }
}

export function floorName(level) {
  if (!level) return 'ground floor'
  const n = level % 100, end = n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][level % 10] ?? 'th'
  return `${level}${end} floor`
}
