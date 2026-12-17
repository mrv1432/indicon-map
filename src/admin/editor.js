// Add or change an event or a venue: a form beside the 3D window, kept in step with each other.
import { floorName } from '../content.js'
import { icon } from '../icons.js'
import { esc, cap, places, placeById, data, send, note, onSubmit, ask, venueById, spotText, venueText, clashes, shell } from './main.js'

const KINDS = ['Paper presentations', 'Talks', 'Keynote', 'Plenary', 'Workshop', 'Online presentations']
let ed = null

export function closeEditor(force = false) {
  if (!ed) return
  if (force || !ed.dirty) { const { dlg, picker } = ed; ed = null; picker?.dispose(); dlg.close(); dlg.remove(); document.body.classList.remove('night'); return }
  ask('Leave without saving?', 'Your changes will be lost.', 'Leave').then((y) => { if (y) closeEditor(true) })
}
addEventListener('beforeunload', (e) => { if (ed?.dirty) e.preventDefault() })

const buildingOptions = (v) => `${v.place || v.pos ? '' : '<option value="" selected disabled>Choose a building</option>'}<option value="open" ${!v.place && v.pos ? 'selected' : ''}>Open air (no building)</option>${places.filter((p) => p.boxes && (!p.added || p.id === v.place)).map((p) => `<option value="${p.id}" ${p.id === v.place ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}`

function venueOptions(on) {
  const o = (v, text) => `<option value="${v}" ${v === on ? 'selected' : ''}>${esc(text)}</option>`, by = {}
  for (const { id, place } of data.venues) (by[place ?? ''] ??= []).push(venueById(id))
  return `${on ? '' : '<option value="" selected disabled>Choose a venue</option>'}<option value="+new">New venue…</option>${o('online', 'Online')}
    ${Object.keys(by).sort((a, b) => by[b].length - by[a].length).map((p) => `<optgroup label="${esc(p ? placeById[p].name : 'Open air')}">${by[p].map((v) => o(v.id, `${v.name}${p ? ` (${floorName(v.level)})` : ''}`)).join('')}</optgroup>`).join('')}
    <optgroup label="A whole building">${places.map((p) => o(p.id, p.name)).join('')}</optgroup>`
}

const eventFields = (s) => `<label>Title<textarea name="title" rows="3" maxlength="400" required>${esc(s.title)}</textarea></label>
  <div class="pair"><label>Type<input name="kind" list="kinds" maxlength="40" value="${esc(s.kind)}" required></label><label>Track<input name="track" maxlength="8" placeholder="e.g. B4" value="${esc(s.track)}"></label></div>
  <datalist id="kinds">${[...new Set([...KINDS, ...data.sessions.map((x) => x.kind)])].map((k) => `<option value="${esc(k)}">`).join('')}</datalist>
  <div class="three"><label>Date<input name="day" type="date" value="${s.day}" required></label><label>Start<input name="from" type="time" value="${s.from}" required></label><label>End<input name="to" type="time" value="${s.to}" required></label></div>
  <label>Speakers or chairs<input name="chairs" maxlength="400" value="${esc(s.chairs)}"></label>
  <label>Venue<select name="venue" required>${venueOptions(s.venue)}</select></label>`

const blank = () => ({ name: '', place: null, level: 0, pos: null, note: '' })

export async function openEditor(kind, item, day) {
  const isEvent = kind === 'event'
  const s = item ?? { title: '', kind: 'Paper presentations', track: '', day: day || '2026-12-18', from: '09:30', to: '12:30', venue: '', chairs: '' }
  const dlg = document.createElement('dialog')
  dlg.className = 'editor'
  // v is the venue on show; moving means its fields and the arrows are on.
  const st = ed = { dlg, dirty: false, v: isEvent ? null : { ...blank(), ...item }, moving: !isEvent, picker: null }
  dlg.innerHTML = `<form novalidate><header><h1>${item ? 'Edit' : 'Add'} ${kind}</h1><button type="button" class="round" id="shut" aria-label="Close">${icon('close')}</button></header>
    <div class="fields">${isEvent ? eventFields(s) : ''}<div id="place"></div><p class="warn" hidden></p><p class="error" role="alert" hidden></p></div>
    <footer>${item ? '<button type="button" class="bad" id="del">Delete</button>' : ''}<button class="primary" type="submit">Save ${kind}</button></footer></form>
    <section class="stage" aria-label="3D location"></section>`
  document.body.append(dlg)
  dlg.oncancel = (e) => { e.preventDefault(); closeEditor() }
  dlg.showModal()
  const form = dlg.querySelector('form'), box = dlg.querySelector('#place'), F = form.elements
  const whole = () => isEvent ? placeById[F.venue.value] ?? null : null
  dlg.querySelector('#shut').onclick = () => closeEditor()
  form.addEventListener('input', () => { st.dirty = true; warn() })

  function warn() {
    if (!isEvent) return
    const w = form.querySelector('.warn'), c = clashes({ id: item?.id, venue: F.venue.value, day: F.day.value, from: F.from.value, to: F.to.value })
    w.hidden = !c.length
    w.textContent = c.length ? `${venueText(F.venue.value)} is already used then: ${c.map((x) => `${x.track || x.title.slice(0, 60)}, ${x.from}–${x.to}`).join('; ')}. You can still save.` : ''
  }

  // Begin at the lift or stairs of the building. It stays a guess, and is not saved, until someone moves it.
  const begin = (v) => { const p = placeById[v.place]; if (p) { v.pos = [...(p.shaft ?? p.door)]; v.guess = true } }

  function sync() {
    if (!st.picker) return
    const w = whole()
    if (st.v) st.picker.show(st.v, { edit: st.moving, name: st.v.name })
    else st.picker.show({ place: w?.id ?? null, level: 0, pos: null }, { name: null })
  }

  // The part of the form that mirrors the 3D window.
  function placeFields() {
    const { v } = st
    dlg.classList.toggle('flat', isEvent && F.venue.value === 'online')
    if (!v) { box.innerHTML = whole() ? '<p class="soft">The map takes people to the entrance of this building.</p>' : ''; return }
    if (!st.moving) {
      const n = data.sessions.filter((x) => x.venue === v.id && x.id !== item?.id).length
      box.innerHTML = `<div class="spot"><p><b>${esc(spotText(v))}</b>${v.note ? `<br>${esc(v.note)}` : ''}<br><small>${v.pos ? 'Exact spot set' : 'Exact spot not set yet'}</small></p><button type="button" class="second">${v.pos ? 'Move it' : 'Set exact spot'}</button></div>${n ? `<p class="soft">Moving it also moves ${n} other event${n > 1 ? 's' : ''} in this venue.</p>` : ''}`
      box.querySelector('button').onclick = () => { st.moving = st.dirty = true; if (!v.pos) begin(v); placeFields(); sync() }
      return
    }
    const floors = Math.max(1, (placeById[v.place]?.levels?.length ?? 2) - 1)
    box.innerHTML = `<label>Venue name<input id="vname" maxlength="60" value="${esc(v.name)}" placeholder="e.g. Raman Hall" required></label>
      <div class="pair"><label>Building<select id="vplace">${buildingOptions(v)}</select></label><label>Floor<select id="vlevel" ${v.place ? '' : 'disabled'}>${Array.from({ length: floors }, (_, i) => `<option value="${i}" ${i === v.level ? 'selected' : ''}>${cap(floorName(i))}</option>`).join('')}</select></label></div>
      <label>Directions note<input id="vnote" maxlength="60" value="${esc(v.note)}" placeholder="Optional, e.g. Gate 3"></label>`
    const on = (id, event, fn) => { box.querySelector(id)[event] = (e) => fn(e.target.value) }
    on('#vname', 'oninput', (x) => { v.name = x })
    on('#vname', 'onchange', sync)
    on('#vnote', 'oninput', (x) => { v.note = x })
    on('#vlevel', 'onchange', (x) => { v.level = +x; st.picker?.put({ level: +x }) })
    on('#vplace', 'onchange', (x) => {
      if (st.picker) return x === 'open' ? st.picker.openAir() : st.picker.choose(x)
      Object.assign(v, { place: x === 'open' ? null : x, level: 0, pos: null })
      begin(v); placeFields()
    })
  }

  function pickVenue() {
    const id = F.venue.value
    st.moving = id === '+new'
    st.v = id === '+new' ? blank() : venueById(id) ? { ...venueById(id) } : null
    placeFields(); sync(); warn()
  }
  if (isEvent) { F.venue.onchange = pickVenue; pickVenue() } else { if (item && !st.v.pos) begin(st.v); placeFields() }

  onSubmit(form, async (f) => {
    if (isEvent && !f.title.trim()) throw new Error('Title is required.')
    if (isEvent && !f.venue) throw new Error('Choose a venue.')
    if (st.v && st.moving) {
      const { id, name, place, level, pos, note: n } = st.v
      if (!name.trim()) throw new Error('Venue name is required.')
      if (!place && !pos) throw new Error('Tap a building in the 3D window, or choose one from the list.')
      const saved = await send(id ? 'PUT' : 'POST', id ? `venues/${id}` : 'venues', { name, place, level, pos: place && st.v.guess ? null : pos, note: n })
      data.venues = [...data.venues.filter((x) => x.id !== saved.id), saved]
      if (isEvent) { F.venue.innerHTML = venueOptions(saved.id); f.venue = saved.id; st.v = { ...saved }; st.moving = false; placeFields(); sync() }
    }
    if (isEvent) {
      const saved = await send(item ? 'PUT' : 'POST', item ? `sessions/${item.id}` : 'sessions', { title: f.title, kind: f.kind, track: f.track, day: f.day, from: f.from, to: f.to, chairs: f.chairs, venue: f.venue })
      data.sessions = [...data.sessions.filter((x) => x.id !== saved.id), saved]
      day = saved.day
    }
    closeEditor(true)
    shell(isEvent ? day : undefined)
    note(`${cap(kind)} saved. Visitors see it within a few minutes.`)
  })

  const del = dlg.querySelector('#del')
  if (del) del.onclick = async () => {
    if (!await ask(`Delete this ${kind}?`, isEvent ? item.title : `${item.name} will disappear from the map.`, `Delete ${kind}`)) return
    try {
      const k = isEvent ? 'sessions' : 'venues'
      await send('DELETE', `${k}/${item.id}`)
      data[k] = data[k].filter((x) => x.id !== item.id)
      closeEditor(true); shell(); note(`${cap(kind)} deleted.`)
    } catch (e) { const er = form.querySelector('.error'); er.textContent = e.message; er.hidden = false }
  }

  try {
    const { Picker } = await import('./picker.js')
    if (ed !== st) return
    st.picker = new Picker(dlg.querySelector('.stage'), places, (value) => {
      if (!st.v || !st.moving) return
      const other = value.place !== st.v.place || !st.v.pos
      Object.assign(st.v, value)
      st.dirty = true
      if (other) placeFields()
      else if (box.querySelector('#vlevel')) box.querySelector('#vlevel').value = value.level
    })
    dlg.picker = st.picker
    sync()
  } catch (e) {
    console.error(e)
    dlg.querySelector('.stage').innerHTML = '<p class="loading">3D is not available in this browser. Choose the building and floor from the lists.</p>'
  }
}
