// The Locations tab: every place and venue on one 3D map, moved with arrows like in a 3D program.
// Changes are kept as a draft, can be undone step by step, and are saved together.
import base from '../../data/places.json'
import { placeWith, placesWith, placeBase, buildingAt, venueIn, floorName, slug, within } from '../content.js'
import { icon } from '../icons.js'
import { esc, cap, data, send, note, ask, applyPlaces } from './main.js'

const ABOUT = {
  top: 'The name on the map. The building it stands in is the one that lights up.',
  door: 'Where walking directions end.',
  shaft: 'Where the line inside the building goes up.',
}
let ws = null

// True when it is fine to leave the tab.
export async function leaveLocations() {
  if (!ws) return true
  if (count() && !await ask('Leave without saving?', 'The locations you moved go back to where they were.', 'Leave')) return false
  closeLocations()
  return true
}
export function closeLocations() {
  ws?.picker?.dispose()
  ws = null
  document.body.classList.remove('night')
}
addEventListener('beforeunload', (e) => { if (ws && count()) e.preventDefault() })
addEventListener('keydown', (e) => {
  if (ws && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.target.matches?.('input') && !document.querySelector('dialog[open]')) { e.preventDefault(); undo() }
})

const count = () => Object.keys(ws.draft.places).length + Object.keys(ws.draft.venues).length

// What the map looks like with the draft on top of what is saved.
const edits = (draft = ws.draft) => ({ ...data.places, ...draft.places })
const placesNow = () => placesWith(base, edits())
const venueNow = (id) => {
  const d = ws.draft.venues[id], old = data.venues.find((x) => x.id === id)
  if (d?.removed || (!old && !d)) return null
  const v = { id, ...old, ...d }
  return venueIn(v, placesNow().find((p) => p.id === v.place))
}
const venuesNow = () => [...new Set([...data.venues.map((x) => x.id), ...Object.keys(ws.draft.venues)])].map(venueNow).filter(Boolean)

export async function locationsView(main) {
  const me = ws = { draft: { places: {}, venues: {} }, kept: '', past: [], on: null, which: 'top', find: '', picker: null, main }
  ws.kept = JSON.stringify(ws.draft)
  main.className = 'space'
  main.innerHTML = `<section class="side"><div class="scroll"></div><footer><button type="button" class="second" id="undo">Undo</button><button type="button" class="primary" id="save"></button></footer></section><section class="stage" aria-label="3D map"></section>`
  main.querySelector('#undo').onclick = undo
  main.querySelector('#save').onclick = save
  main.querySelector('.scroll').onclick = (e) => {
    const b = e.target.closest('button'), d = b?.dataset
    if (!b) return
    if (d.loc) pick(d.loc)
    else if (d.aim) aim(d.aim)
    else if ('all' in d) { ws.on = null; panel(); ws.picker?.rest() }
    else if ('reset' in d) reset()
    else if ('add' in d) { ws.on = null; ws.picker?.rest(); ws.on = 'new'; panel() }
    else if ('remove' in d) remove()
    else if (d.back) putBack(d.back)
  }
  panel(); bar()
  try {
    const { Picker } = await import('./picker.js')
    if (ws !== me) return
    ws.picker = main.picker = new Picker(main.querySelector('.stage'), placesNow(), venueMoved, { onLabel: (id) => pick(`p/${id}`), onAim: aim, onPoint: pointMoved, onSettle: settled })
    if (ws.on) show()
    else ws.picker.rest()
    const { loadNav, route, snap } = await import('../nav.js')
    await loadNav()
    if (ws !== me) return
    // Whether visitors can walk from the main gate to p, and how far the last path ends from it.
    ws.reach = (p) => { const s = snap(p); return { ok: !!route(snap(placesNow().find((x) => x.id === 'main-gate').door), s), gap: Math.hypot(s[0] - p[0], s[1] - p[1]) } }
    panel()
  } catch (e) {
    console.error(e)
    if (ws === me && !ws.picker) main.querySelector('.stage').innerHTML = '<p class="loading">3D is not available in this browser, so locations cannot be moved here.</p>'
  }
}

/* ---------- the panel ---------- */

function panel() {
  const box = ws.main.querySelector('.scroll')
  if (!ws.on) return list(box)
  if (ws.on === 'new') return addForm(box)
  const [kind, id] = ws.on.split('/')
  box.innerHTML = `<button type="button" class="back" data-all>${icon('back')}All locations</button>${kind === 'p' ? placePanel(id) : venuePanel(id)}`
}

function placePanel(id) {
  const all = placesNow(), p = all.find((x) => x.id === id), at = buildingAt(all, p.top, p), e = edits()[id]
  const others = p.boxes ? all.filter((x) => x.id !== id && x.boxes === p.boxes && !x.added) : []
  const r = ws.which === 'door' || !p.boxes ? ws.reach?.(p.door) : null
  return `<h1>${esc(p.name)}</h1>
    <p class="state">${p.added && others.length ? `In ${esc(others[0].name)}.` : p.boxes ? `In a building with ${p.levels.length - 1 === 1 ? '1 floor' : `${p.levels.length - 1} floors`}. It glows while you move things in it.` : at ? '' : 'On open ground, not in a building.'}</p>
    ${others.length && !p.added ? `<p class="warn">${esc(others.map((x) => x.name).join(' and '))} ${others.length > 1 ? 'are' : 'is'} pinned to this building too. Move one of them if that is wrong.</p>` : ''}
    <h2>What do you want to move?</h2>
    <div class="points" role="group">${['top', 'door', ...(p.boxes ? ['shaft'] : [])].map((k) => `<button type="button" data-aim="${k}" aria-pressed="${k === ws.which}"><i class="${k}"></i><span><b>${{ top: 'Pin', door: 'Entrance', shaft: 'Lift or stairs' }[k]}</b><small>${ABOUT[k]}</small></span></button>`).join('')}</div>
    ${r && !r.ok ? '<p class="warn">Visitors cannot walk here from the main gate on this map. Move the entrance closer to a road or path.</p>' : r && r.gap > 3.5 ? `<p class="warn">The nearest path on the map is about ${Math.round(r.gap * 8.5 / 5) * 5} m from this entrance. Directions stop there.</p>` : ''}
    ${e && !p.added ? '<button type="button" class="link" data-reset>Put back to the original position</button>' : ''}
    ${removeButton(id === 'main-gate' ? 'Directions start at the main gate, so it cannot be removed.' : inUse(id))}`
}

function venuePanel(id) {
  const v = venueNow(id), p = placesNow().find((x) => x.id === v.place), n = data.sessions.filter((s) => s.venue === id).length
  return `<h1>${esc(v.name)}</h1><p class="state"><b>${p ? `${esc(p.name)}, ${floorName(v.level)}` : 'Open air'}</b><br>${v.pos ? 'Exact spot set' : 'Exact spot not set yet. Drag it or tap the floor to set it.'}</p>
    <p class="soft">${n ? `Its ${n === 1 ? 'event moves' : `${n} events move`} with it. ` : ''}${p ? 'Drag it out of the building to move it to another one, or to open air.' : 'Drag it onto a building to put it inside.'} Change its name in Venues.</p>${removeButton(inUse(id))}`
}

// Why a location cannot be removed yet, or nothing.
function inUse(id) {
  const vs = venuesNow().filter((v) => v.place === id), n = data.sessions.filter((s) => s.venue === id).length
  return vs.length ? `To remove it, first move or remove the venues in it: ${vs.map((v) => v.name).join(', ')}.` : n ? `To remove it, first move or delete its ${n === 1 ? 'event' : `${n} events`} in Events.` : ''
}
const removeButton = (why) => why ? `<p class="soft">${esc(why)}</p>` : '<button type="button" class="link bad" data-remove>Remove this location</button>'

/* ---------- adding and removing ---------- */

function addForm(box) {
  box.innerHTML = `<button type="button" class="back" data-all>${icon('back')}All locations</button><h1>Add a location</h1>
    <form class="add" novalidate><label>Name<input name="name" maxlength="60" placeholder="e.g. Registration desk"></label>
      <label>What is it?<select name="kind"><option value="place">Place: a desk, parking, a building…</option><option value="food">Food: a canteen or stall</option><option value="venue">Event venue: a hall or room on a floor</option></select></label>
      <label>Short description<input name="note" maxlength="60" placeholder="Optional, e.g. Badges and kits"></label>
      <p class="error" role="alert" hidden></p><button type="submit" class="primary">Put it on the map</button></form>
    <p class="soft">It appears in the middle of the map. Then drag it to where it belongs.</p>`
  const form = box.querySelector('form'), err = form.querySelector('.error')
  form.name.focus?.()
  form.onsubmit = (e) => {
    e.preventDefault()
    const f = Object.fromEntries(new FormData(form)), name = f.name.replace(/\s+/g, ' ').trim(), all = placesNow(), vs = venuesNow()
    const fail = !name ? 'Give it a name.' : !ws.picker ? 'Wait until the 3D map has loaded.' : [...all, ...vs].some((x) => x.name.toLowerCase() === name.toLowerCase()) ? 'There is already a location with this name.' : ''
    err.hidden = !fail; err.textContent = fail
    if (fail) return
    const used = new Set(['online', ...base.map((p) => p.id), ...Object.keys(edits()), ...data.venues.map((v) => v.id), ...Object.keys(ws.draft.venues)]), stem = (f.kind === 'venue' ? slug(name).replace(/hall$/, '') : slug(name)) || 'location'
    let id = stem
    for (let i = 2; used.has(id); i++) id = stem + i
    const c = ws.picker.map.controls.target, at = [Math.max(-50, Math.min(52, c.x)), Math.max(-40, Math.min(46, -c.z))].map((v) => Math.round(v * 100) / 100), b = all.find((p) => !p.added && within(at, p))
    const note = f.note.trim()
    if (f.kind === 'venue') ws.draft.venues[id] = { new: true, name, note, place: b?.id ?? null, level: 0, pos: at }
    else ws.draft.places[id] = { new: true, name, note, ...(f.kind === 'food' ? { food: true } : {}), top: [...at, b ? b.levels.at(-1) : 0.8] }
    settled()
    pick(`${f.kind === 'venue' ? 'v' : 'p'}/${id}`)
  }
}

function remove() {
  const [kind, id] = ws.on.split('/'), name = kind === 'p' ? placesNow().find((p) => p.id === id).name : venueNow(id).name
  const d = kind === 'p' ? ws.draft.places : ws.draft.venues
  if (d[id]?.new) delete d[id]
  else if (kind === 'v') d[id] = { removed: true }
  else { const { by, at, new: _, ...e } = edits()[id] ?? {}; d[id] = { ...e, removed: true } }
  ws.on = null
  settled(); ws.picker.rest()
  note(`${name} removed. Press Save to finish, or Undo.`)
}

// An original place that was taken off the map.
function putBack(id) {
  const { by, at, removed, ...e } = edits()[id]
  if (!data.places[id]) delete ws.draft.places[id]
  else ws.draft.places[id] = Object.keys(e).length ? e : null
  ws.on = `p/${id}`; ws.which = 'top'
  settled(); show()
}

function list(box) {
  const all = placesNow(), q = ws.find.trim().toLowerCase(), hit = (t) => t.toLowerCase().includes(q)
  const row = (key, name, sub, moved) => `<button type="button" class="loc" data-loc="${key}"><b>${esc(name)}</b><small>${moved ? `<em>${moved.new ? 'New' : 'Moved'}, not saved yet</em>` : esc(sub)}</small></button>`
  const vs = venuesNow().sort((a, b) => a.name.localeCompare(b.name)).map((v) => {
    const p = all.find((x) => x.id === v.place), where = p ? `${p.short || p.name}, ${floorName(v.level)}` : 'Open air'
    return hit(`${v.name} ${where}`) ? row(`v/${v.id}`, v.name, `${where}${v.pos ? '' : '. Exact spot not set'}`, ws.draft.venues[v.id]) : ''
  }).join('')
  const ps = all.map((p) => hit(`${p.name} ${p.note}`) ? row(`p/${p.id}`, p.name, data.places[p.id] ? `${p.added ? 'Added or moved' : 'Moved'} by ${data.places[p.id].by}` : p.note, p.id in ws.draft.places && (ws.draft.places[p.id] ?? {})) : '').join('')
  const gone = base.filter((p) => edits()[p.id]?.removed && hit(p.name)).map((p) => `<div class="loc gone"><b>${esc(p.name)}</b><button type="button" data-back="${p.id}">Put back</button></div>`).join('')
  const rows = `${ps ? `<h2>Buildings and places</h2>${ps}` : ''}${vs ? `<h2>Event venues</h2>${vs}` : ''}${gone ? `<h2>Removed from the map</h2>${gone}` : ''}` || '<p class="empty">No location matches.</p>'
  if (box.querySelector('#locs')) { box.querySelector('#locs').innerHTML = rows; return }
  box.innerHTML = `<div class="head"><h1>Locations</h1><button type="button" class="primary" data-add>Add location</button></div><p class="soft">Choose one here or tap its name on the map, then drag the arrows.</p>
    <label class="search">${icon('search')}<input type="search" placeholder="Find a location" aria-label="Find a location" value="${esc(ws.find)}"></label><div id="locs">${rows}</div>`
  box.querySelector('input').oninput = (e) => { ws.find = e.target.value; list(box) }
}

function bar() {
  const n = count(), b = ws.main.querySelector('#save')
  b.disabled = !n
  b.textContent = n > 1 ? `Save ${n} changes` : n ? 'Save change' : 'Nothing changed yet'
  ws.main.querySelector('#undo').disabled = !ws.past.length
}

/* ---------- moving ---------- */

function pick(key) {
  ws.on = key
  ws.which = 'top'
  panel()
  ws.main.querySelector('.scroll').scrollTop = 0
  show()
}

function aim(which) { ws.which = which; panel(); show(false) }

// Puts the arrows on the chosen location as the draft has it.
function show(look = true) {
  if (!ws.picker || !ws.on || ws.on === 'new') return
  const [kind, id] = ws.on.split('/'), all = placesNow()
  ws.picker.map.setPlaces(all)
  if (kind === 'p') return ws.picker.aim(all.find((p) => p.id === id), ws.which, { look })
  const v = venueNow(id), p = all.find((x) => x.id === v.place)
  // Without an exact spot it starts at the lift or stairs. That is a guess, and is not saved until someone moves it.
  ws.picker.show(v.pos || !p ? v : { ...v, pos: [...(p.shaft ?? p.door)], guess: true }, { edit: true, name: v.name })
}

// Called all the while a point is dragged. Starts from the last finished change, so passing over
// another building on the way leaves no trace.
function pointMoved(which, at) {
  const id = ws.on.split('/')[1], kept = JSON.parse(ws.kept), now = { ...(edits(kept)[id] ?? {}) }, p = placeBase(base, id, now)
  delete now.by; delete now.at
  const was = placeWith(base, p, now).boxes
  now[which] = at
  // In another building the old entrance and lift mean nothing.
  if (which === 'top' && placeWith(base, p, now).boxes !== was) { delete now.door; delete now.shaft }
  ws.draft.places[id] = now
  const all = placesNow()
  ws.picker.map.places = all
  return all.find((x) => x.id === id)
}

function venueMoved({ place, level, pos, guess }) {
  const id = ws.on?.split('/')[1]
  const d = ws.draft.venues[id]
  if (id) ws.draft.venues[id] = { ...(d?.new ? d : {}), place, level, pos: place && guess ? null : pos }
}

// A drag, a tap or a floor button is finished.
function settled() {
  const s = JSON.stringify(ws.draft)
  if (s !== ws.kept) { ws.past.push(ws.kept); ws.kept = s }
  ws.picker.map.setPlaces(placesNow())
  panel(); bar()
}

function undo() {
  if (!ws.past.length || ws.busy) return
  const before = JSON.parse(ws.kept)
  ws.kept = ws.past.pop()
  ws.draft = JSON.parse(ws.kept)
  // Show the location that just went back.
  const diff = (k) => Object.keys({ ...before[k], ...ws.draft[k] }).find((id) => JSON.stringify(before[k][id]) !== JSON.stringify(ws.draft[k][id]))
  const p = diff('places'), v = diff('venues')
  ws.on = p ? `p/${p}` : v ? `v/${v}` : ws.on
  // Undoing an addition, or a step back to when it was removed, leaves nothing to show.
  if (p ? !placesNow().some((x) => x.id === p) : v && !venueNow(v)) ws.on = null
  ws.picker.map.setPlaces(placesNow())
  panel(); bar()
  if (ws.on) show()
  else ws.picker.rest()
}

function reset() {
  const id = ws.on.split('/')[1]
  if (data.places[id]) ws.draft.places[id] = null
  else delete ws.draft.places[id]
  ws.which = 'top'
  settled(); show()
}

async function save() {
  const me = ws, b = ws.main.querySelector('#save'), n = count()
  if (ws.busy) return
  ws.busy = b.disabled = true
  // Nothing can be moved while it is being saved.
  ws.main.inert = true
  try {
    const r = await send('PUT', 'locations', ws.draft)
    data.venues = r.venues
    applyPlaces(r.places)
    if (ws === me) { ws.draft = { places: {}, venues: {} }; ws.kept = JSON.stringify(ws.draft); ws.past = []; ws.picker.map.setPlaces(placesNow()); panel(); show() }
    note(`${n > 1 ? `${n} changes` : 'Change'} saved. Visitors see it within a few minutes.`)
  } catch (e) { note(cap(e.message)) }
  if (ws === me) { ws.busy = false; ws.main.inert = false; bar() }
}
