import '@fontsource-variable/overpass/wght.css'
import './style.css'
import { CampusMap } from './map.js'
import { loadNav, route, steps, along, heading, minutes, project, landmark, the, within } from './nav.js'
import { toModel, onCampus, metresToGate, GATE, METRES } from './geo.js'
import { places, placeById, halls, sessions, target, inside, DAYS, now, status, refresh } from './data.js'
import { icon, north } from './icons.js'
import geo from '../data/geo.json'

const $ = (id) => document.getElementById(id)
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
const wide = matchMedia('(min-width: 860px)')
const body = $('body'), sheet = $('sheet')
const NORTH = Math.atan2(geo.affine[1][1], geo.affine[1][0]) // true north, as an angle in the model

/* ---------- state: the URL is the state, so any view can be shared or put in a QR code ---------- */

const point = (f) => /^-?[\d.]+,-?[\d.]+$/.test(f || '') ? f.split(',').map(Number) : null
const validFrom = (f) => f === 'me' || !!placeById[f]?.door || (!!point(f) && onCampus(point(f)))
const read = () => {
  const q = new URLSearchParams(location.search)
  const to = q.get('to'), from = q.get('from')
  return { view: q.get('view') === 'programme' ? 'programme' : 'home', to: target(to) ? to : null, from: validFrom(from) ? from : null }
}

let state = read()
let origin = state.from || 'main-gate' // remembered while browsing
let picking = false
let here = false                       // "Where am I?" is showing
let plan = null                        // the current route with its steps
let nav = null                         // set while guiding or previewing
let me = null                          // last GPS fix
let ready = false
let query = ''
let says = null                        // 'in' or 'out' when the visitor corrects the GPS about the building
let day = DAYS.some((d) => d.day === now().day) ? now().day : DAYS[0]?.day
let entered = false                    // false until we add history, so Back never leaves the site

function go(next, replace = false) {
  stopNav()
  picking = here = false; says = null
  state = { view: 'home', to: null, from: null, ...next }
  if (state.to) state.from ??= origin
  const q = new URLSearchParams()
  if (state.view !== 'home') q.set('view', state.view)
  if (state.to) { q.set('to', state.to); q.set('from', state.from) }
  const fake = new URLSearchParams(location.search).get('now')
  if (fake) q.set('now', fake)
  history[replace ? 'replaceState' : 'pushState'](null, '', q.size ? `?${q}` : location.pathname)
  if (!replace) entered = true
  show()
}
addEventListener('popstate', () => { stopNav(); picking = here = false; says = null; state = read(); show() })

/* ---------- map ---------- */

let map = null
try {
  map = new CampusMap($('scene'), $('labels'), places, {
    onPlace: (id) => { if (picking && placeById[id].door) choose(id); else if (!nav) go({ to: id }) },
    onTap: tap,
    onUserMove: () => { if (nav) { nav.follow = false; tools() } },
  })
  map.onFrame = (az) => { $('t-north').firstElementChild.style.transform = `rotate(${az - (NORTH - Math.PI / 2)}rad)` }
} catch (e) {
  console.error(e)
  document.documentElement.classList.add('no3d')
}

function tap(p) {
  if (nav) return
  if (picking) return choose(p.map((v) => v.toFixed(1)).join(','))
  const hit = places.find((q) => within(p, q))
  if (hit) go({ to: hit.id })
}

/* ---------- routes ---------- */

const fromPoint = (f) => f === 'me' ? me?.on && me.p : point(f) || placeById[f]?.door
const fromName = (f) => f === 'me' ? 'My location' : point(f) ? 'Point on the map' : placeById[f].name

function makePlan() {
  plan = null
  const t = target(state.to)
  const a = t && fromPoint(state.from)
  if (!t?.place.door || !a) return
  if (says !== 'out' && (says === 'in' || alreadyIn(t, a))) {
    // Nothing to walk outdoors: only the way up is left. The short stub keeps the guidance code the same.
    const d = t.place.door, way = inside(t)
    plan = { inside: true, pts: [d, d], cum: [0, 0], length: 0, metres: 0, a, t, steps: way ? [{ s: 0, icon: way.icon, text: way.text, metres: 0, indoors: true }] : [] }
    return
  }
  if (!ready || state.from === t.place.id) return
  const around = buildingAround(a), leaving = placeById[state.from]?.boxes ? placeById[state.from] : around !== t.place ? around : null
  const r = route(leaving?.door ?? a, t.place.door)
  if (r) plan = { ...r, a, t, steps: steps(r, { places, from: placeById[state.from], leaving, to: t.place, inside: inside(t) }) }
}

// GPS drifts indoors, so someone a few metres beyond the wall still counts as in the building.
function alreadyIn(t, a) {
  if (state.from === t.place.id) return true
  const slack = state.from === 'me' ? Math.max(6, Math.min(me.acc * 0.6, 15)) : 0
  return within(a, t.place, slack / METRES)
}

// Someone well inside another building starts from its door, not from the nearest road behind it.
const DEEP = -5 / METRES
const buildingAround = (p) => places.find((q) => q.door && within(p, q, DEEP))
const leave = (p) => buildingAround(p)?.door ?? p

function walkTime(place) {
  const a = fromPoint(origin), d = place.door
  if (!ready || !a || !d || origin === place.id) return ''
  if (origin === 'me' && within(a, place)) return 'You are here'
  const r = route(leave(a), d)
  return r ? `${minutes(r.metres)} min` : ''
}

/* ---------- views ---------- */

function show() {
  if (state.to) state.from ??= origin
  if (state.from) origin = state.from
  makePlan()
  const t = target(state.to)
  if (map) {
    map.spot(t?.place.open ? t.place : null)
    map.pinned = !!t?.hall?.pos
    map.select(t?.place.id ?? null, t?.hall)
    map.floorView(!!plan?.inside && !!t.hall && !!t.place.levels && !picking)
    map.origin = placeById[state.from] ? state.from : null
    map.setRoute(plan?.inside ? null : plan, plan?.a, t?.place.door)
    if (!nav) puckHome()
  }
  render()
  body.scrollTop = 0
  setSheet(state.view === 'programme' && !t ? 'full' : 'half')
  camera()
}

const VIEW = -0.24
function camera() {
  if (!map) return
  const t = target(state.to), top = t?.place.top
  if (plan?.inside && t.hall && t.place.levels) map.floorView(true, 900)
  else if (plan && !plan.inside) map.fly(map.fit([...plan.pts, plan.a, [top[0], top[1], top[2] + 3], [top[0] - 4, top[1] - 3], [top[0] + 4, top[1] - 3]], { az: VIEW, margin: 0.86 }))
  else if (top) map.fly(map.fit([[top[0] - 8, top[1] - 8], [top[0] + 8, top[1] + 8]], { az: VIEW }))
  else map.overview()
}

function render() {
  const t = target(state.to)
  if (picking) pickView(t)
  else if (t) routeView(t)
  else if (state.view === 'programme') programmeView()
  else homeView()
  tools()
}

const tabs = (on) => `<nav class="tabs"><button data-go="home" ${on === 'home' ? 'aria-current="page"' : ''}>Halls</button><button data-go="programme" ${on === 'programme' ? 'aria-current="page"' : ''}>Programme</button></nav>`
const searchBox = (label) => `<label class="search">${icon('search')}<input id="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="${label}" aria-label="${label}" value="${esc(query)}"></label>`
const dayName = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')

function homeView() {
  body.innerHTML = `${tabs('home')}${here ? hereHead() : '<h1>Where are you going?</h1>'}${searchBox('Hall, track, topic or speaker')}<div id="list"></div>`
  homeList()
  $('q').oninput = (e) => { query = e.target.value; homeList() }
  $('q').onfocus = () => setSheet('full')
}

// Says where the visitor is in words, because a dot alone means little on a first visit.
function hereHead() {
  const near = landmark(me.p, places, [], 14)
  return `<h1>You are ${near ? `near ${esc(the(near))}` : 'on campus'}</h1><p class="acc">Accurate to about ${Math.max(5, Math.round(me.acc))} m. Choose a hall and we will guide you there.</p>`
}

function homeList() {
  const q = query.trim().toLowerCase()
  $('list').innerHTML = q ? results(q) : upNext() + directory()
}

function upNext() {
  const n = now()
  const live = sessions.filter((s) => status(s, n) === 'now' && s.place)
  if (live.length) {
    const end = live.reduce((m, s) => s.to > m ? s.to : m, '')
    return `<button class="upnext" data-go="programme"><span class="flag">On now</span><b>${live.length} session${live.length > 1 ? 's' : ''} until ${end}</b>${icon('next')}</button>`
  }
  const s = sessions.filter((x) => status(x, n) === 'next' && x.place).sort((a, b) => (a.day + a.from).localeCompare(b.day + b.from))[0]
  if (!s) return ''
  const title = s.track ? `Track ${s.track}` : s.title.length > 60 ? `${s.title.slice(0, 57).trimEnd()}…` : s.title
  return `<button class="upnext" data-to="${s.hall?.id ?? s.place.id}"><span class="flag">Next</span><b>${esc(title)}</b><span>${dayName(s.day)}, ${s.from} at ${esc(s.hall?.name ?? s.place.name)}</span>${icon('next')}</button>`
}

function directory() {
  const tile = (h) => `<button data-to="${h.id}">${esc(h.name)}</button>`
  // Buildings with halls come first, the busiest at the top; open-air venues are listed after them.
  const used = {}
  for (const h of Object.values(halls)) if (!h.place.open) (used[h.place.id] ??= []).push(h)
  const open = Object.values(halls).filter((h) => h.place.open)
  const board = Object.keys(used).sort((a, b) => used[b].length - used[a].length).map((id) => {
    const p = placeById[id], time = walkTime(p), floors = {}
    for (const h of used[id].sort((a, b) => b.level - a.level)) (floors[h.floor] ??= []).push(h)
    return `<section class="bldg"><button class="head" data-to="${id}"><h2>${esc(p.name)}</h2>${time ? `<em>${time}</em>` : ''}</button>
      ${Object.entries(floors).map(([f, hs]) => `<h3>${esc(f[0].toUpperCase() + f.slice(1))}</h3><div class="tiles">${hs.map(tile).join('')}</div>`).join('')}</section>`
  }).join('')
  const rest = (f, title) => `<section class="more"><h2>${title}</h2>${places.filter(f).map(placeRow).join('')}</section>`
  return `<p class="from">Walking times from: <button data-pick>${esc(fromName(origin))}</button></p>${board}
    ${open.length ? `<section class="more"><h2>Open air</h2>${open.map(hallRow).join('')}</section>` : ''}${rest((p) => p.food, 'Food')}${rest((p) => !p.food && !used[p.id], 'Around campus')}
    <p class="credit">The map is a stylised model, matched to © OpenStreetMap contributors data. The programme is also on <a href="https://events.sairam.edu.in/indicon/programme" target="_blank" rel="noreferrer">the INDICON website</a>.</p>`
}

const placeRow = (p) => `<button class="row" data-to="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.note)}</span><em>${walkTime(p)}</em></button>`
const hallRow = (h) => `<button class="row" data-to="${h.id}"><b>${esc(h.name)}</b><span>${esc([h.place.open ? '' : h.place.name, h.floor].filter(Boolean).join(', '))}</span><em>${walkTime(h.place)}</em></button>`

function matches(s, words) {
  const text = `${s.track} ${s.title} ${s.chairs} ${s.hall?.name ?? ''} ${s.place?.name ?? ''} ${s.kind}`.toLowerCase()
  return words.every((w) => /^[a-d]\d{1,2}$/.test(w) ? s.track.toLowerCase() === w : text.includes(w))
}

function results(q) {
  const words = q.split(/\s+/)
  const hit = (text) => words.every((w) => text.toLowerCase().includes(w))
  const hs = Object.values(halls).filter((h) => hit(`${h.name} hall ${h.place.name} ${h.note}`))
  const ps = places.filter((p) => hit(`${p.name} ${p.note} ${p.words}`))
  const ss = sessions.filter((s) => matches(s, words))
  if (!hs.length && !ps.length && !ss.length) return '<p class="empty">Nothing matches. Try a hall name, a track such as B4, or part of a speaker’s name.</p>'
  return (hs.length ? `<section class="more"><h2>Halls</h2>${hs.map(hallRow).join('')}</section>` : '')
    + (ps.length ? `<section class="more"><h2>Places</h2>${ps.map(placeRow).join('')}</section>` : '')
    + (ss.length ? `<section class="more"><h2>Sessions</h2>${ss.map((s) => card(s, { date: true })).join('')}</section>` : '')
}

function card(s, { date = false, where = true } = {}) {
  const st = status(s), p = s.place
  const head = [
    s.track ? `<span class="track">${esc(s.track)}</span>` : '',
    st === 'now' ? '<span class="live">On now</span>' : '',
    s.track ? '' : `<span class="kind">${esc(s.kind)}</span>`,
    date ? `<span class="kind">${dayName(s.day)}, ${s.from}–${s.to}</span>` : '',
  ].join('')
  const place = !where || (!s.online && !p) ? '' : s.online ? '<span class="online">Online</span>'
    : `<button class="there" data-to="${s.hall?.id ?? s.place.id}">${icon('walk')}<span><b>${esc(s.hall?.name ?? p.name)}</b>${s.hall ? esc([p.open ? '' : p.short || p.name, s.hall.floor].filter(Boolean).join(', ')) : ''}</span></button>`
  return `<article class="card ${st}"><div>${head}</div><h3>${esc(s.title)}</h3>${s.chairs ? `<p>${s.track ? 'Chairs: ' : ''}${esc(s.chairs)}</p>` : ''}${place}</article>`
}

function programmeView() {
  body.innerHTML = `${tabs('programme')}<div class="days">${DAYS.map((d) => `<button data-day="${d.day}" aria-pressed="${d.day === day}">${d.name}</button>`).join('')}</div>${searchBox('Track, topic or speaker')}<div id="list"></div>`
  const fill = () => {
    const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
    const slots = {}
    for (const s of sessions) if (words.length ? matches(s, words) : s.day === day) (slots[`${s.day}|${s.from}|${s.to}`] ??= []).push(s)
    $('list').innerHTML = Object.keys(slots).sort().map((k) => {
      const [d, a, b] = k.split('|')
      return `<section class="slot"><h2>${words.length ? `${dayName(d)}, ` : ''}${a}–${b}</h2>${slots[k].map((s) => card(s)).join('')}</section>`
    }).join('') || '<p class="empty">No session matches.</p>'
  }
  fill()
  $('q').oninput = (e) => { query = e.target.value; fill() }
}

function routeView(t) {
  const p = t.place
  const mine = sessions.filter((s) => (t.hall ? s.hall?.id === t.hall.id : s.place?.id === p.id) && status(s) !== 'past')
  const from = `<button class="fromto" data-pick><span>From</span><b>${esc(fromName(state.from))}</b><em>Change</em></button>`
  const floor = map && t.hall && p.levels ? `<button class="floor" data-floor>${icon(t.hall.level ? 'lift' : 'door')}<span><b>See the ${esc(t.hall.storey)}</b>Where ${esc(t.hall.name)} is inside the building</span>${icon('next')}</button>` : ''
  let mid
  if (plan?.inside) {
    const way = plan.steps[0]
    mid = `<div class="in">${icon(way?.icon ?? 'flag')}<p><b>${esc(way?.text ?? 'You have arrived')}</b><span>You are in ${esc(the(p))}</span></p></div>
      <div class="acts">${way && map && p.levels ? `<button class="primary" data-floor>Show the ${esc(t.hall.storey)}</button>` : ''}</div>${from}
      ${state.from === p.id ? '' : '<button class="link" data-says="out">Not inside yet? Show the way to the entrance</button>'}`
  } else if (plan) {
    mid = `${from}<div class="sum"><strong>${minutes(plan.metres)} min</strong><span>${metres(plan.metres)} on foot</span></div>
      <div class="acts"><button class="primary" data-start>Start</button>${map ? '<button class="second" data-preview>Preview the walk</button>' : ''}</div>${floor}
      ${t.hall && !p.open && state.from === 'me' && (plan.metres < 250 || says) ? `<button class="link" data-says="in">Already inside ${esc(the(p))}? Go to the floor</button>` : ''}
      <ol class="steps">${plan.steps.map((s, i) => `<li><button data-step="${i}">${icon(s.icon)}<span>${esc(s.text)}</span><em>${s.metres > 4 ? metres(s.metres) : ''}</em></button></li>`).join('')}</ol>`
  } else if (!ready) mid = `${from}<p class="empty">Working out the route…</p>`
  else if (state.from === 'me') mid = `${from}<p class="empty">Your location is not available yet. Tap Change to use it or to choose a starting point.</p>`
  else mid = `${from}<p class="empty">No walking route from there. Choose another starting point.</p>`
  body.innerHTML = `<header class="dest"><button class="round" data-back aria-label="Back">${icon('back')}</button><div><h1>${esc(t.name)}</h1><p>${esc(t.hall && !p.open ? `${p.name}, ${t.hall.floor}` : t.hall?.note || p.note)}</p></div></header>${mid}`
    + (mine.length ? `<section class="more"><h2>Coming up here</h2>${mine.map((s) => card(s, { date: true, where: !t.hall })).join('')}</section>` : '')
}

function pickView(t) {
  const list = places.filter((p) => p.door && p.id !== t?.place.id).sort((a, b) => !!b.start - !!a.start)
  body.innerHTML = `<header class="dest"><button class="round" data-unpick aria-label="Back">${icon('back')}</button><div><h1>Where are you now?</h1><p>Choose a place, or tap the spot on the map</p></div></header>
    <button class="row me" data-from="me">${icon('locate')}<b>Use my location</b></button>
    ${list.map((p) => `<button class="row" data-from="${p.id}"><b>${esc(p.name)}</b><span>${esc(p.note)}</span></button>`).join('')}`
}

const metres = (m) => m >= 1000 ? `${(m / 1000).toFixed(1)} km` : `${Math.max(5, Math.round(m / 5) * 5)} m`

async function choose(f) {
  if (f === 'me' && !await locate()) return
  origin = f
  picking = false
  if (state.to) go({ ...state, from: f }, true)
  else show()
}

document.addEventListener('click', (e) => {
  const b = e.target.closest('#body button, #banner button, #navbar button')
  if (!b) return
  const d = b.dataset
  if (d.to) go({ to: d.to })
  else if (d.go) { query = ''; go({ view: d.go }) }
  else if (d.day) { day = d.day; query = ''; render(); body.scrollTop = 0 }
  else if (d.from) choose(d.from)
  else if (d.step) begin('manual', +d.step)
  else if ('pick' in d) { picking = true; render(); setSheet('half'); body.scrollTop = 0; map?.overview() }
  else if ('unpick' in d) { picking = false; show() }
  else if ('back' in d) { if (entered) history.back(); else go({}, true) }
  else if ('start' in d) start()
  else if ('preview' in d) begin('preview')
  else if (d.says) { says = d.says; show() }
  else if ('floor' in d) nav ? showFloor() : begin('manual', plan.steps.length - 1)
  else if ('end' in d) { stopNav(); show() }
  else if ('prev' in d) stepTo(nav.i - 1)
  else if ('nextstep' in d) stepTo(nav.i + 1)
  else if ('pause' in d) { nav.paused = !nav.paused; nav.t = 0; navbar(); if (!nav.paused) requestAnimationFrame(walk) }
})

/* ---------- where am I ---------- */

let watch = null, waiting = null, compass = null

// Resolves true once there is a fix on campus; otherwise says why not and resolves false.
function locate() {
  return new Promise((done) => {
    if (me && Date.now() - me.t < 15000) { if (!me.on) farAway(); return done(me.on) }
    if (!navigator.geolocation) { toast('This browser cannot share your location. Choose a starting point instead.'); return done(false) }
    toast('Finding where you are…', 0)
    waiting?.(false)
    waiting = done
    if (watch !== null) navigator.geolocation.clearWatch(watch)
    watch = navigator.geolocation.watchPosition(fix, (err) => {
      if (me?.on && err.code !== 1) return
      if (waiting) toast(err.code === 1 ? 'Location is blocked for this page. Allow it in your browser settings, or choose a starting point.' : 'No location yet. Step outside or near a window, or choose a starting point.')
      const w = waiting; waiting = null; w?.(false)
    }, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 })
    orient()
  })
}

function fix({ coords: c }) {
  // Ignore a much worse fix that arrives right after a good one.
  if (me?.on && Date.now() - me.t < 8000 && c.accuracy > 60 && c.accuracy > me.acc * 2) return
  const p = toModel(c.latitude, c.longitude)
  me = {
    p, on: onCampus(p), acc: c.accuracy, t: Date.now(), far: metresToGate(c.latitude, c.longitude),
    course: c.speed > 0.6 && Number.isFinite(c.heading) ? c.heading : null,
  }
  const w = waiting; waiting = null
  if (w) { if (me.on) toast(c.accuracy > 60 ? `Found you, to within ${Math.round(c.accuracy)} m` : null); else farAway(); w(me.on) }
  if (nav?.mode === 'live') live()
  else if (!nav) {
    puckHome()
    if (here) hereUpdate()
    // Walked into the building while looking at its route: switch to the way up.
    if (state.from === 'me' && plan && !picking && !plan.inside && !says && within(me.p, plan.t.place)) show()
  }
}

function hereUpdate() {
  const box = document.createElement('div')
  box.innerHTML = hereHead()
  body.querySelector('h1').replaceWith(box.children[0])
  body.querySelector('.acc').replaceWith(box.children[0])
}

function farAway() {
  const km = me.far / 1000
  toast(`You are ${km < 10 ? km.toFixed(1) : Math.round(km)} km from the main gate. Directions here start on campus. <a href="https://www.google.com/maps/dir/?api=1&destination=${GATE.join(',')}" target="_blank" rel="noreferrer">Get to the campus</a>`, 9000)
}

const facing = () => me?.course != null ? NORTH - me.course * Math.PI / 180 : compass !== null ? NORTH - compass * Math.PI / 180 : null
function puckHome() { map?.setPuck(me?.on ? me.p : null, me?.on ? facing() : null, me?.acc) }

function orient() {
  if (orient.on) return
  orient.on = true
  const turn = (e) => {
    const a = e.webkitCompassHeading ?? (e.absolute && e.alpha !== null ? 360 - e.alpha : null)
    if (a === null || (compass !== null && Math.abs(((a - compass + 540) % 360) - 180) < 4)) return
    compass = a
    if (!nav && me?.on) puckHome()
  }
  const listen = () => { addEventListener('deviceorientationabsolute', turn); addEventListener('deviceorientation', turn) }
  const ask = globalThis.DeviceOrientationEvent?.requestPermission
  if (ask) ask.call(DeviceOrientationEvent).then((r) => r === 'granted' && listen()).catch(() => {})
  else listen()
}

$('t-north').innerHTML = north
$('t-north').onclick = () => { if (nav) { nav.follow = false; tools() } map.fly({ ...map.pose(), az: NORTH - Math.PI / 2 }, 400) }
$('t-locate').onclick = async () => {
  if (nav) {
    nav.follow = true; tools()
    if (nav.inside) map.floorView(true)
    else if (nav.mode === 'manual') stepTo(nav.i)
    else if (nav.mode === 'live') glideOn()
    return
  }
  if (!await locate()) return
  if (picking) return choose('me')
  if (state.to) return go({ ...state, from: 'me' }, true)
  if (state.view !== 'home') go({})
  query = ''
  origin = 'me'
  here = true
  render()
  body.scrollTop = 0
  setSheet('half')
  map.fly(map.fit([[me.p[0] - 7, me.p[1] - 7], [me.p[0] + 7, me.p[1] + 7]], { az: VIEW }))
}
function tools() {
  const b = $('t-locate')
  b.hidden = !!nav && nav.follow
  b.innerHTML = `${icon('locate')}<span>${nav ? 'Re-centre' : 'Where am I?'}</span>`
  if (map) map.toolWidth = b.hidden ? 0 : b.offsetWidth + 18
}
// If this phone already allowed the location, show the dot straight away without asking.
navigator.permissions?.query({ name: 'geolocation' }).then((p) => {
  if (p.state === 'granted' && watch === null) watch = navigator.geolocation.watchPosition(fix, () => {}, { enableHighAccuracy: true, maximumAge: 3000 })
}).catch(() => {})

/* ---------- guidance: live GPS, animated preview, or one step at a time ---------- */

async function start() {
  const ok = await locate()
  if (!state.to || nav) return
  if (ok && state.from !== 'me') go({ ...state, from: 'me' }, true)
  if (plan) begin(ok && !plan.inside ? 'live' : 'manual')
}

let lock = null
function begin(mode, i = 0) {
  stopNav()
  nav = { mode, i: 0, s: 0, goal: 0, off: 0, t: 0, follow: true, paused: false, inside: false }
  document.body.classList.add('guiding')
  $('banner').hidden = $('navbar').hidden = false
  if (map) map.quiet = true
  navigator.wakeLock?.request('screen').then((l) => { if (nav) lock = l; else l.release() }).catch(() => {})
  if (mode === 'preview') { navbar(); requestAnimationFrame(walk) }
  else if (mode === 'live') { live(); glideOn() }
  else stepTo(i)
  tools()
}

function stopNav() {
  if (!nav) return
  nav = null
  lock?.release().catch(() => {}); lock = null
  document.body.classList.remove('guiding')
  $('banner').hidden = $('navbar').hidden = true
  if (map) { map.quiet = false; map.floorView(false) }
}

// Only touch the DOM when the words change; the preview calls these every frame.
function put(el, html) {
  if (el.dataset.html === html) return
  el.dataset.html = html
  el.innerHTML = html
  pads()
}

function banner(i, left = null) {
  const s = plan.steps[i], then = plan.steps[i + 1]
  put($('banner'), `${icon(s.icon)}<div><b>${left > 12 ? `<i>${metres(left)}</i> ` : ''}${esc(s.text)}</b>${then ? `<span>Then: ${esc(then.text)}</span>` : ''}</div>`)
}

function navbar(done = false) {
  const m = nav.mode, last = plan.steps.length - 1
  const left = Math.max(0, plan.metres - nav.s * METRES)
  const info = m === 'manual' ? `<div><b>Step ${nav.i + 1} of ${last + 1}</b><span>${esc(plan.t.name)}</span></div>`
    : done ? `<div><b>${esc(plan.t.name)}</b><span>${esc(plan.t.hall?.floor || plan.t.place.note)}</span></div>`
      : `<div><b>${minutes(left)} min</b><span>${metres(left)}${m === 'live' ? `, arrive ${clock(minutes(left))}` : ' to go'}</span></div>`
  const finish = '<button class="primary" data-end>Done</button>'
  const acts = m === 'manual' ? `<button class="round" data-prev aria-label="Previous step" ${nav.i ? '' : 'disabled'}>${icon('back')}</button>${nav.i < last ? '<button class="primary" data-nextstep>Next</button>' : finish}`
    : done ? `${m === 'preview' ? '<button class="second" data-preview>Replay</button>' : ''}${finish}`
      : m === 'preview' ? `<button class="second" data-pause>${nav.paused ? 'Play' : 'Pause'}</button>`
        : canSee() ? `<button class="second" data-floor>${plan.t.hall.level ? esc(plan.t.hall.storey) : 'Inside'}</button>` : ''
  const stop = done || (m === 'manual' && nav.i === last) ? '' : `<button class="round" data-end aria-label="Stop">${icon('close')}</button>`
  put($('navbar'), info + acts + stop)
}

const clock = (inMinutes) => {
  const [h, m] = now().hm.split(':').map(Number), t = h * 60 + m + inMinutes
  return `${String(Math.floor(t / 60) % 24).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`
}

const canSee = () => !!(map && plan.t.hall && plan.t.place.levels)
const flagAt = () => plan.steps.findIndex((x) => x.icon === 'flag')

// Puts the arrow, the camera and the words at distance s along the route.
function showAt(s, dt, dir = null) {
  const end = plan.length, p = along(plan, s).p
  if (map) {
    map.setPuck(p, dir ?? heading(plan, Math.max(0, Math.min(s, end - 0.9)), Math.min(end, s + 0.9)), nav.mode === 'live' ? me.acc : 0)
    const view = heading(plan, Math.max(0, Math.min(s - 0.5, end - 3)), Math.min(end, s + 2.5)) - Math.PI / 2
    if (nav.follow) map.follow(p, view, 1 - Math.exp(-dt * 2.2))
  }
  const next = plan.steps.findIndex((x) => x.s > s)
  if (next < 0) banner(flagAt())
  else if (s * METRES < 12 && next > 0) banner(0)
  else banner(next, (plan.steps[next].s - s) * METRES)
  navbar()
}

function walk(t) {
  if (nav?.mode !== 'preview' || nav.paused || nav.inside) return
  const dt = nav.t ? Math.min(0.06, (t - nav.t) / 1000) : 0
  nav.t = t
  nav.s = Math.min(plan.length, nav.s + dt * Math.max(2.6, Math.min(5, plan.length / 14)))
  if (nav.s >= plan.length) return arrive()
  showAt(nav.s, dt)
  requestAnimationFrame(walk)
}

function arrive() {
  if (canSee()) return showFloor()
  nav.s = plan.length
  nav.inside = true
  banner(flagAt())
  navbar(true)
}

// The last leg is up, not along: the building as a hologram with the floor lit.
function showFloor() {
  nav.inside = true
  nav.follow = true
  nav.s = plan.length
  map.setPuck(null)
  map.floorView(true)
  if (nav.mode === 'manual') nav.i = plan.steps.length - 1
  banner(plan.steps.length - 1)
  navbar(nav.mode !== 'manual')
  tools()
}

function stepTo(i) {
  nav.i = Math.max(0, Math.min(plan.steps.length - 1, i))
  const s = plan.steps[nav.i], end = plan.length
  if (s.indoors && canSee()) return showFloor()
  if (nav.inside) map?.floorView(false)
  nav.inside = false
  nav.s = s.s
  nav.follow = true
  banner(nav.i)
  navbar()
  tools()
  if (!map) return
  const p = along(plan, s.s).p
  const h = heading(plan, Math.max(0, Math.min(s.s, end - 1)), Math.min(end, s.s + 1.5))
  map.setPuck(p, h)
  const ahead = plan.pts.filter((_, k) => plan.cum[k] >= s.s - 1 && plan.cum[k] <= s.s + 8)
  const top = plan.t.place.top
  if (s.icon === 'flag') ahead.push([top[0], top[1], 2])
  map.fly(map.fit([p, along(plan, s.s + 8).p, ...ahead], { az: h - Math.PI / 2, tilt: 0.8, min: 22, margin: 0.74 }), 700)
}

// Each GPS fix only moves the goal; glide() then walks the arrow there, so it never jumps.
function live() {
  if (nav.inside) return
  if (!me.on) return toast('You have left the campus map. Guidance carries on when you are back.')
  const t = plan.t
  // Through the door already, whichever door it was. Two fixes, so one stray reading does not end the walk.
  nav.in = within(me.p, t.place, -2 / METRES) ? (nav.in ?? 0) + 1 : 0
  if (nav.in > 1) return arrive()
  const hit = project(plan, me.p, nav.goal)
  // Small sideways errors are GPS noise: stay on the path. Two fixes in a row well away from it mean a new way.
  if (hit.d * METRES > Math.max(22, Math.min(me.acc * 1.2, 45))) {
    if (++nav.off < 2) return
    if (buildingAround(me.p)) return glideOn() // still on the way out of another building
    const r = route(me.p, t.place.door)
    if (!r) return
    plan = { ...r, a: me.p, t, steps: steps(r, { places, from: null, to: t.place, inside: inside(t) }) }
    nav.s = nav.goal = nav.drawn = 0
    map?.setRoute(plan, me.p, t.place.door)
    toast('New route from where you are', 2500)
  } else nav.goal = hit.s
  nav.off = 0
  if ((plan.length - nav.goal) * METRES < 20) return arrive()
  glideOn()
}

function glideOn() {
  if (!nav || nav.inside) return
  nav.until = performance.now() + 2200
  if (!nav.gliding) { nav.gliding = true; nav.t = 0; requestAnimationFrame(glide) }
}

function glide(t) {
  if (nav?.mode !== 'live' || nav.inside) { if (nav) nav.gliding = false; return }
  const dt = nav.t ? Math.min(0.06, (t - nav.t) / 1000) : 0
  nav.t = t
  nav.s += (nav.goal - nav.s) * (1 - Math.exp(-dt * 1.9))
  showAt(nav.s, dt)
  if (map && Math.abs(nav.s - (nav.drawn ?? 0)) > 0.12) {
    nav.drawn = nav.s
    map.trim([along(plan, nav.s).p, ...plan.pts.filter((_, i) => plan.cum[i] > nav.s + 0.02), plan.pts.at(-1)])
  }
  if (t < nav.until) requestAnimationFrame(glide)
  else nav.gliding = false
}

/* ---------- sheet ---------- */

let snapTo = 'half'
const heights = () => ({ peek: 104, half: Math.round(innerHeight * 0.47), full: innerHeight - 64 })

function setSheet(s) {
  snapTo = s
  sheet.style.setProperty('--h', `${heights()[s]}px`)
  pads()
}

// Tell the map which part of the screen is covered, so routes stay in the visible part.
function pads() {
  if (!map) return
  map.topInset = nav ? $('banner').getBoundingClientRect().bottom + 6 : 12
  document.documentElement.style.setProperty('--tools', `${Math.round(map.topInset) + (nav ? 4 : 0)}px`)
  if (nav) map.setPad(0, innerHeight - $('navbar').getBoundingClientRect().top)
  else if (wide.matches) map.setPad(sheet.getBoundingClientRect().right, 0)
  else map.setPad(0, snapTo === 'full' ? heights().half : heights()[snapTo])
}

{
  const grip = $('grip')
  let d = null, dragged = false
  grip.onpointerdown = (e) => { d = { y: e.clientY, h: sheet.offsetHeight }; dragged = false; grip.setPointerCapture(e.pointerId) }
  grip.onpointermove = (e) => {
    if (!d) return
    if (Math.abs(e.clientY - d.y) > 5) dragged = true
    if (!dragged) return
    sheet.classList.add('drag')
    sheet.style.setProperty('--h', `${Math.max(90, Math.min(heights().full, d.h + d.y - e.clientY))}px`)
  }
  grip.onpointerup = grip.onpointercancel = () => {
    if (!d) return
    d = null
    sheet.classList.remove('drag')
    if (!dragged) return
    const hs = heights(), h = sheet.offsetHeight
    setSheet(Object.keys(hs).reduce((a, b) => Math.abs(hs[b] - h) < Math.abs(hs[a] - h) ? b : a))
  }
  grip.onclick = () => { if (!dragged) setSheet(snapTo === 'half' ? 'full' : 'half'); dragged = false }
}

let width = innerWidth
addEventListener('resize', () => {
  setSheet(snapTo)
  // Height alone changes when a phone keyboard opens; that is no reason to move the camera.
  if (!nav && innerWidth !== width) camera()
  width = innerWidth
})

let toastTimer
function toast(html, ms = 6000) {
  const el = $('toast')
  clearTimeout(toastTimer)
  el.hidden = !html
  if (!html) return
  el.innerHTML = html
  if (ms) toastTimer = setTimeout(() => { el.hidden = true }, ms)
}

/* ---------- start-up ---------- */

show()
// Pick up dashboard changes on opening, when the visitor comes back to the page, and every few minutes.
async function update() {
  if (nav || picking || document.hidden) return
  try { if (!await refresh() || nav || picking) return } catch { return }
  if (!DAYS.some((d) => d.day === day)) day = DAYS[0]?.day
  map?.setPlaces(places)
  if (!validFrom(origin)) origin = 'main-gate'
  const was = state.to
  state = { ...read(), from: read().from ?? state.from }
  if (state.to || state.to !== was) { const snap = snapTo; show(); if (was === state.to) setSheet(snap) }
  else if (document.activeElement?.id !== 'q') render()
}
update()
setInterval(update, 180000)
document.addEventListener('visibilitychange', update)
setInterval(() => { if (!nav && !picking && !state.to && state.view === 'home' && !query) homeList() }, 60000)
const loaded = Promise.allSettled([loadNav().then(() => { ready = true; if (state.to) show(); else if (state.view === 'home' && !picking) homeList() })
  .catch((e) => { console.error(e); toast('Walking directions could not load. Check your connection and reload.', 0) }),
map?.load().then(() => document.body.classList.add('loaded'))
  .catch((e) => { console.error(e); toast('The 3D map could not load. The programme and directions still work.') })])
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js')
  Promise.all([navigator.serviceWorker.ready, loaded]).then(([r]) => r.active.postMessage([
    location.origin + location.pathname,
    ...performance.getEntriesByType('resource').map((e) => e.name).filter((u) => u.startsWith(location.origin)),
  ]))
}
