import programme from '../data/programme.json'
import places from '../data/places.json'

export { places }
export const placeById = Object.fromEntries(places.map((p) => [p.id, p]))
export const syncedOn = programme.syncedOn

const BUILDINGS = {
  'Dr Abdul Kalam Digital Library': 'library',
  'Leo Muthu Stadium': 'stadium',
  'D Block': 'd-block',
  'G Block': 'library', // how the official programme lists Newton hall's part of the library
}
const key = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '')
const tidyFloor = (f) => f.replace(/GATE (\d+)\s*-\s*Ground floor/i, 'Gate $1, ground floor')

export const halls = {}
export const sessions = programme.sessions.map((s, i) => {
  const online = s.hall === 'Online'
  const wholeBuilding = BUILDINGS[s.hall]
  let hall = null
  if (!online && !wholeBuilding) {
    const id = key(s.hall).replace(/hall$/, '')
    hall = halls[id] ??= {
      id,
      name: s.hall.replace(/\bhall\b/, 'Hall'),
      place: BUILDINGS[s.building],
      floor: tidyFloor(s.floor),
      level: /ground/i.test(s.floor) ? 0 : parseInt(s.floor, 10),
      alias: placeById[BUILDINGS[s.building]]?.name === s.building ? null : s.building,
    }
    if (!hall.place) console.warn('No building on the map for', s.building)
  }
  return { ...s, i, online, hall, place: hall?.place ?? wholeBuilding ?? null }
})

// A destination is a hall or a place; both resolve to a place on the map.
export function target(id) {
  if (halls[id]) return { id, hall: halls[id], place: placeById[halls[id].place], name: halls[id].name }
  if (placeById[id]) return { id, hall: null, place: placeById[id], name: placeById[id].name }
  return null
}

export function inside(t) {
  if (!t.hall) return null
  const { name, floor } = t.hall
  if (t.place.id === 'library') return { icon: 'lift', text: `Take the lift to the ${floor}, then ${name}` }
  if (t.place.id === 'stadium') return { icon: 'door', text: `Follow the signs to ${floor}: ${name}` }
  return { icon: 'stairs', text: `Go up to the ${floor}, then ${name}` }
}

export const DAYS = [
  { day: '2026-12-18', name: 'Fri 18' },
  { day: '2026-12-19', name: 'Sat 19' },
  { day: '2026-12-20', name: 'Sun 20' },
]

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
