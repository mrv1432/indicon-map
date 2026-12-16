import programme from '../data/programme.json'
import base from '../data/places.json'
import { seed, floorName, placesWith, venueIn } from './content.js'

// Every place on campus, with its points where the organisers have put them.
export let places = base, placeById = {}

// Venues and events come from the dashboard. Until they arrive, use the last copy seen on this phone,
// or the one built into the site, so the map also opens without a connection.
export let halls = {}, sessions = [], DAYS = []
let rev = -1
const KEPT = 'indicon-content'

function apply(c) {
  rev = c.rev
  places = placesWith(base, c.places)
  placeById = Object.fromEntries(places.map((p) => [p.id, p]))
  halls = {}
  for (const raw of c.venues) {
    const inBuilding = placeById[raw.place], v = venueIn(raw, inBuilding)
    if (!inBuilding && !v.pos) continue
    // A venue in the open air is its own place on the map.
    const place = inBuilding ?? { id: v.id, name: v.name, note: 'Open air', door: v.pos, top: [...v.pos, 0.6], open: true }
    const floor = inBuilding ? [v.note, floorName(v.level)].filter(Boolean).join(', ') : v.note || 'open air'
    halls[v.id] = { ...v, place, floor, storey: floorName(v.level), level: v.level }
  }
  sessions = c.sessions.map((s) => ({ ...s, online: s.venue === 'online', hall: halls[s.venue] ?? null, place: halls[s.venue]?.place ?? placeById[s.venue] ?? null }))
    .sort((a, b) => (a.day + a.from + a.track.padStart(4)).localeCompare(b.day + b.from + b.track.padStart(4), 'en', { numeric: true }))
  DAYS = [...new Set(sessions.map((x) => x.day))].sort().map((day) => ({ day, name: new Date(day).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', timeZone: 'UTC' }).replace(',', '') }))
}
{
  const built = seed(programme)
  let kept = null
  try { kept = JSON.parse(localStorage.getItem(KEPT)) } catch { /* private mode or damaged copy */ }
  try { apply(kept?.rev > 0 ? kept : built) } catch { apply(built) }
}

// Resolves true when there is something new to show.
export async function refresh() {
  const r = await fetch('/api/content')
  if (!r.ok) throw new Error(`content ${r.status}`)
  const c = await r.json()
  if (c.rev === rev) return false
  apply(c)
  try { localStorage.setItem(KEPT, JSON.stringify(c)) } catch { /* nothing to keep it in */ }
  return true
}

// A destination is a hall or a place; both resolve to a place on the map.
export function target(id) {
  if (Object.hasOwn(halls, id)) return { id, hall: halls[id], place: halls[id].place, name: halls[id].name }
  if (Object.hasOwn(placeById, id)) return { id, hall: null, place: placeById[id], name: placeById[id].name }
  return null
}

export function inside(t) {
  if (!t.hall || t.place.open) return null
  const { name, floor, storey, level, note } = t.hall
  if (!level) return { icon: 'door', text: note ? `Follow the signs to ${floor}: ${name}` : `${name} is on the ground floor` }
  const then = note ? `, ${note}, then ${name}` : `, then ${name}`
  return t.place.lift ? { icon: 'lift', text: `Take the lift to the ${storey}${then}` } : { icon: 'stairs', text: `Go up to the ${storey}${then}` }
}

// Campus time is India time whatever the phone is set to. ?now=2026-12-18T10:00 is for rehearsals.
const fake = new URLSearchParams(location.search).get('now')
export function now() {
  if (fake) return { day: fake.slice(0, 10), hm: fake.slice(11, 16) }
  const s = new Date().toLocaleString('sv-SE', { timeZone: 'Asia/Kolkata' })
  return { day: s.slice(0, 10), hm: s.slice(11, 16) }
}

export function status(s, n = now()) {
  const t = `${n.day} ${n.hm}`
  return t >= `${s.day} ${s.to}` ? 'past' : t >= `${s.day} ${s.from}` ? 'now' : 'next'
}
