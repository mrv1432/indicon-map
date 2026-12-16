// The shape of the editable data, shared by the map, the dashboard and the server.
// venue   { id, name, place: building id or null for open air, level, pos: [x, y] or null, note }
// session { id, day, from, to, venue: venue id, building id or 'online', track, kind, title, chairs }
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

export function floorName(level) {
  if (!level) return 'ground floor'
  const n = level % 100, end = n > 10 && n < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][level % 10] ?? 'th'
  return `${level}${end} floor`
}
