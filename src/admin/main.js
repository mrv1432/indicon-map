import '@fontsource-variable/overpass/wght.css'
import './admin.css'
import base from '../../data/places.json'
import { floorName, placesWith, venueIn } from '../content.js'
import { icon } from '../icons.js'
import { openEditor, closeEditor } from './editor.js'
import { locationsView, leaveLocations, closeLocations } from './locations.js'

const app = document.getElementById('app')
export const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c])
export const cap = (s) => s[0].toUpperCase() + s.slice(1)
export const data = { venues: [], sessions: [], places: {} }
// Every place with its points where people have put them.
export let places = base, placeById = {}
export function applyPlaces(edits = {}) {
  data.places = edits
  places = placesWith(base, edits)
  placeById = Object.fromEntries(places.map((p) => [p.id, p]))
}
applyPlaces()
let me = null, users = [], tab = 'events', day = '', find = ''

/* ---------- talking to the server ---------- */

async function api(method, path, body) {
  let r, j
  try {
    r = await fetch(`/api/${path}`, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) })
    j = await r.json()
  } catch { throw new Error('No connection to the server. Check your internet and try again.') }
  if (r.ok) return j
  if (j.code === 'signin' && me) { me = null; closeEditor(true); closeLocations(); loginView('Your login has ended. Please sign in again.') }
  if (j.code === 'password') passwordView()
  throw new Error(j.error || 'Something went wrong. Try again.')
}
export const send = (method, path, body = {}) => api(method, path, body)

let noteTimer
export function note(text) {
  const n = document.getElementById('note')
  clearTimeout(noteTimer)
  n.textContent = text; n.hidden = false
  noteTimer = setTimeout(() => { n.hidden = true }, 4000)
}

// Runs a form: locks the button, shows the server's reason if it refuses.
export function onSubmit(form, work) {
  form.onsubmit = async (e) => {
    e.preventDefault()
    const b = form.querySelector('[type=submit]'), err = form.querySelector('.error')
    err.hidden = true; b.disabled = true
    try { await work(Object.fromEntries(new FormData(form))) } catch (x) { err.textContent = x.message; err.hidden = false; err.scrollIntoView({ block: 'nearest' }) }
    b.disabled = false
  }
}

export function ask(title, text, yes, danger = true) {
  return new Promise((done) => {
    const d = document.createElement('dialog')
    d.className = 'ask'
    d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(text)}</p><div class="acts"><button class="second" value="">Cancel</button><button class="${danger ? 'danger' : 'primary'}" value="yes">${esc(yes)}</button></div></form>`
    d.onclose = () => { d.remove(); done(d.returnValue === 'yes') }
    document.body.append(d)
    d.showModal()
  })
}

/* ---------- signing in ---------- */

const logo = '<svg class="logo" viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7"/><path d="M9 26V15a4 4 0 0 1 4-4h9m0 0-5-5m5 5-5 5"/></svg>'
const gate = (inner) => { app.innerHTML = `<main class="gate"><div class="brand">${logo}<b>INDICON map</b></div>${inner}<a href="/">Open the campus map</a></main>` }

function loginView(why = '') {
  gate(`<form><h1>Dashboard sign-in</h1>${why ? `<p>${esc(why)}</p>` : ''}
    <label>User name<input name="username" autocomplete="username" autocapitalize="none" spellcheck="false" required></label>
    <label>Password<input name="password" type="password" autocomplete="current-password" required></label>
    <p class="error" role="alert" hidden></p><button class="primary" type="submit">Sign in</button></form>`)
  onSubmit(app.querySelector('form'), async (f) => { ({ user: me } = await send('POST', 'login', f)); await enter() })
  app.querySelector('input').focus()
}

function passwordView() {
  const first = me?.mustChange !== false
  gate(`<form><h1>${first ? 'Choose your own password' : 'Change password'}</h1>${first ? '<p>The password you were given works only once.</p>' : ''}
    <input name="username" value="${esc(me?.username)}" autocomplete="username" hidden>
    <label>Current password<input name="current" type="password" autocomplete="current-password" required></label>
    <label>New password<input name="next" type="password" autocomplete="new-password" minlength="10" required><small>At least 10 characters</small></label>
    <label>New password again<input name="again" type="password" autocomplete="new-password" required></label>
    <p class="error" role="alert" hidden></p><button class="primary" type="submit">Save password</button>
    ${first ? '' : '<button class="second" type="button" id="cancel">Cancel</button>'}</form>`)
  onSubmit(app.querySelector('form'), async (f) => {
    if (f.next !== f.again) throw new Error('The two new passwords are different.')
    ;({ user: me } = await send('POST', 'password', { current: f.current, next: f.next }))
    await enter()
    note('Password saved.')
  })
  const c = document.getElementById('cancel')
  if (c) c.onclick = shell
}

async function enter() {
  if (me.mustChange) return passwordView()
  const got = await api('GET', 'data')
  Object.assign(data, got)
  applyPlaces(got.places)
  if (me.role === 'admin') users = (await api('GET', 'users')).users
  else if (tab === 'users') tab = 'events'
  shell()
}

/* ---------- words for events and venues ---------- */

const days = () => [...new Set(data.sessions.map((s) => s.day))].sort()
const dayName = (d) => new Date(d).toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).replace(',', '')
export const venueById = (id) => { const v = data.venues.find((x) => x.id === id); return v && venueIn(v, placeById[v.place]) }
export const spotText = (v) => !v.place ? 'Open air' : `${placeById[v.place].short || placeById[v.place].name}, ${floorName(v.level)}`
export const venueText = (id) => id === 'online' ? 'Online' : venueById(id)?.name ?? placeById[id]?.name ?? 'No venue'
const inOrder = (a, b) => (a.day + a.from + a.track.padStart(4)).localeCompare(b.day + b.from + b.track.padStart(4), 'en', { numeric: true })
// Other events in the same venue at an overlapping time.
export const clashes = (s) => s.venue === 'online' || !s.venue || !s.from || !s.to ? [] : data.sessions.filter((o) => o.id !== s.id && o.venue === s.venue && o.day === s.day && o.from < s.to && s.from < o.to)

/* ---------- lists ---------- */

// Back to the lists, on the given day after an event was saved.
export function shell(on) {
  if (typeof on === 'string') day = on
  const t = (id, name) => `<button data-tab="${id}" ${tab === id ? 'aria-current="page"' : ''}>${name}</button>`
  app.innerHTML = `<header class="bar"><div class="brand">${logo}<b>INDICON map</b></div><nav>${t('events', 'Events')}${t('venues', 'Venues')}${t('locations', 'Locations')}${me.role === 'admin' ? t('users', 'Users') : ''}</nav>
    <details class="who"><summary>${esc(me.name)}</summary><div><a href="/" target="_blank">Open the map</a><button data-do="password">Change password</button><button data-do="logout">Sign out</button></div></details></header><main class="page"></main>`
  if (tab === 'locations') locationsView(app.querySelector('main'))
  else ({ events: eventsView, venues: venuesView, users: usersView })[tab]()
}

function eventsView() {
  const all = days()
  if (!all.includes(day)) day = all[0] ?? ''
  app.querySelector('main').innerHTML = `<div class="top"><h1>Events</h1><button class="primary" data-event="">Add event</button></div>
    <div class="filter"><div class="days">${all.map((d) => `<button data-day="${d}" aria-pressed="${d === day}">${dayName(d)}</button>`).join('')}</div>
    <label class="search">${icon('search')}<input type="search" placeholder="Find an event in any day" aria-label="Find an event" value="${esc(find)}"></label></div><div id="rows"></div>`
  const fill = () => {
    const q = find.trim().toLowerCase(), slots = {}
    const list = data.sessions.filter((s) => q ? `${s.track} ${s.title} ${s.chairs} ${s.kind} ${venueText(s.venue)}`.toLowerCase().includes(q) : s.day === day).sort(inOrder)
    for (const s of list) (slots[`${q ? `${dayName(s.day)}, ` : ''}${s.from}–${s.to}`] ??= []).push(s)
    document.getElementById('rows').innerHTML = Object.entries(slots).map(([k, ss]) => `<section class="slot"><h2>${k}</h2>${ss.map((s) => {
      const v = venueById(s.venue)
      return `<button class="item" data-event="${s.id}"><span class="track ${s.track ? '' : 'none'}">${esc(s.track || s.kind)}</span><span class="what"><b>${esc(s.title)}</b>${s.chairs ? `<small>${esc(s.chairs)}</small>` : ''}</span>
        <span class="where"><b>${esc(venueText(s.venue))}</b>${v ? `<small>${esc(spotText(v))}</small>` : ''}${clashes(s).length ? '<small class="bad">Clash: venue used twice</small>' : ''}</span></button>`
    }).join('')}</section>`).join('') || `<p class="empty">${q ? 'No event matches.' : 'No events yet. Add the first one.'}</p>`
  }
  app.querySelector('.search input').oninput = (e) => { find = e.target.value; fill() }
  fill()
}

function venuesView() {
  const by = {}
  for (const { id, place } of data.venues) (by[place ?? ''] ??= []).push(venueById(id))
  app.querySelector('main').innerHTML = `<div class="top"><h1>Venues</h1><button class="primary" data-venue="">Add venue</button></div>
    ${Object.keys(by).sort((a, b) => by[b].length - by[a].length).map((p) => `<section class="slot"><h2>${esc(p ? placeById[p].name : 'Open air')}</h2>${by[p].sort((a, b) => b.level - a.level || a.name.localeCompare(b.name)).map((v) => {
      const n = data.sessions.filter((s) => s.venue === v.id).length
      return `<button class="item venue" data-venue="${v.id}"><span class="sign">${esc(v.name)}</span><span class="what"><b>${p ? cap(floorName(v.level)) : 'Open air'}${v.note ? `, ${esc(v.note)}` : ''}</b><small>${n} event${n === 1 ? '' : 's'}${v.by ? `. Last changed by ${esc(v.by)}` : ''}</small></span>
        <span class="where">${v.pos ? '<small>Exact spot set</small>' : '<small class="todo">Exact spot not set</small>'}</span></button>`
    }).join('')}</section>`).join('') || '<p class="empty">No venues yet. Add the first one.</p>'}`
}

/* ---------- users ---------- */

function usersView(fresh = null) {
  const login = fresh && `${location.origin}/admin\nUser name: ${fresh.user.username}\nPassword: ${fresh.password}`
  app.querySelector('main').innerHTML = `<div class="top"><h1>Users</h1></div>
    ${fresh ? `<section class="pass"><h2>One-time password for ${esc(fresh.user.name)}</h2><p>User name <b>${esc(fresh.user.username)}</b>, password <code>${esc(fresh.password)}</code></p><p>Copy it now; it is not shown again. They choose their own password when they first sign in.</p><button class="second" data-copy="${esc(login)}">Copy login</button></section>` : ''}
    <form class="adduser"><h2>Add a user</h2><label>Full name<input name="name" maxlength="60" required></label><label>User name<input name="username" minlength="3" maxlength="30" autocapitalize="none" spellcheck="false" autocomplete="off" required></label>
      <label>Role<select name="role"><option value="editor">Editor: events and venues</option><option value="admin">Admin: also users</option></select></label><button class="primary" type="submit">Add user</button><p class="error" role="alert" hidden></p></form>
    <section class="slot"><h2>People with access</h2>${users.map((u) => `<div class="item user ${u.active ? '' : 'off'}"><span class="what"><b>${esc(u.name)}${u.id === me.id ? ' (you)' : ''}</b><small>${esc(u.username)}, ${u.role}${u.active ? '' : ', switched off'}. ${u.lastLogin ? `Last sign-in ${new Date(u.lastLogin).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : 'Not signed in yet'}</small></span>
      ${u.id === me.id ? '' : `<span class="useracts"><button data-user="reset" data-id="${u.id}">Reset password</button><button data-user="role" data-id="${u.id}">Make ${u.role === 'admin' ? 'editor' : 'admin'}</button><button data-user="active" data-id="${u.id}">Switch ${u.active ? 'off' : 'on'}</button><button class="bad" data-user="delete" data-id="${u.id}">Delete</button></span>`}</div>`).join('')}</section>`
  onSubmit(app.querySelector('.adduser'), async (f) => {
    const r = await send('POST', 'users', f)
    users.push(r.user)
    usersView(r)
    scrollTo(0, 0)
  })
}

async function userAct(what, id) {
  const u = users.find((x) => x.id === id)
  if (what === 'delete' && !await ask(`Delete ${u.name}?`, 'They lose access at once. Events and venues they entered stay.', 'Delete user')) return
  if (what === 'reset' && !await ask(`Reset ${u.name}’s password?`, 'Their current password stops working and you get a new one-time password to pass on.', 'Reset password', false)) return
  if (what === 'role' && u.role !== 'admin' && !await ask(`Make ${u.name} an admin?`, 'Admins can add, change and delete other users.', 'Make admin', false)) return
  try {
    const r = what === 'delete' ? await send('DELETE', `users/${id}`) : await send('PATCH', `users/${id}`, what === 'reset' ? { reset: true } : what === 'role' ? { role: u.role === 'admin' ? 'editor' : 'admin' } : { active: !u.active })
    users = what === 'delete' ? users.filter((x) => x.id !== id) : users.map((x) => x.id === id ? r.user : x)
    usersView(r.password ? r : null)
    if (r.password) scrollTo(0, 0)
  } catch (e) { note(e.message) }
}

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button')
  for (const d of document.querySelectorAll('.who[open]')) if (!d.contains(e.target) || b) d.open = false
  if (!b) return
  const d = b.dataset
  if ((d.tab || d.do) && !await leaveLocations()) return
  if (d.tab) { tab = d.tab; find = ''; shell() }
  else if (d.day) { day = d.day; find = ''; eventsView() }
  else if ('event' in d) openEditor('event', data.sessions.find((s) => s.id === d.event), day)
  else if ('venue' in d) openEditor('venue', venueById(d.venue))
  else if (d.user) userAct(d.user, d.id)
  else if (d.copy) { try { await navigator.clipboard.writeText(d.copy); note('Login copied.') } catch { note('Could not copy. Select the password and copy it yourself.') } }
  else if (d.do === 'password') passwordView()
  else if (d.do === 'logout') { try { await send('POST', 'logout') } catch { /* already out */ } me = null; loginView() }
})

api('GET', 'me').then(({ user }) => { me = user; return enter() }).catch((e) => { if (!me) loginView(/sign in/i.test(e.message) ? '' : e.message) })
