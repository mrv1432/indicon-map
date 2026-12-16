// The dashboard's API. One request handler, used by api/index.js on Vercel and by vite.config.js locally.
import programme from '../data/programme.json' with { type: 'json' }
import base from '../data/places.json' with { type: 'json' }
import { seed, placesWith } from '../src/content.js'
import { Conflict } from './store.mjs'
import { hash, verify, tempPassword, newId, makeToken, readToken, newUser } from './auth.mjs'

const HOURS = 12, COOKIE = 'indicon_session'
const placeIds = new Set(base.map((p) => p.id))
const placesOf = (content) => Object.fromEntries(placesWith(base, content.places).map((p) => [p.id, p]))

class Fail extends Error { constructor(status, message, code) { super(message); Object.assign(this, { status, code }) } }
const json = (body, status = 200, headers = {}) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers } })

/* ---------- checks on what people type ---------- */

const text = (v, label, max, required = false) => {
  if (v !== undefined && v !== null && typeof v !== 'string') throw new Fail(400, `${label} is not valid.`)
  const s = (v ?? '').replace(/\s+/g, ' ').trim()
  if (required && !s) throw new Fail(400, `${label} is required.`)
  if (s.length > max) throw new Fail(400, `${label} is too long (${max} characters at most).`)
  return s
}
const slug = (s) => s.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '').replace(/hall$/, '').slice(0, 30)

const onMap = (p, n) => Array.isArray(p) && p.length === n && p.every(Number.isFinite) && Math.abs(p[0] - 1) <= 58 && Math.abs(p[1] - 3) <= 50
const round = (p) => p.map((v) => Math.round(v * 100) / 100)

function venueFrom(b, content) {
  const placeById = placesOf(content)
  const name = text(b.name, 'Venue name', 60, true)
  const place = b.place || null
  if (place && !placeIds.has(place)) throw new Fail(400, 'Choose a building from the list.')
  let pos = null
  if (b.pos) {
    if (!onMap(b.pos, 2)) throw new Fail(400, 'That spot is outside the campus map.')
    pos = round(b.pos)
  }
  if (!place && !pos) throw new Fail(400, 'Choose a building, or place the venue on the map.')
  const top = place ? Math.max(0, (placeById[place].levels?.length ?? 2) - 2) : 0
  const level = Number(b.level ?? 0)
  if (!Number.isInteger(level) || level < 0 || level > top) throw new Fail(400, 'That building does not have this floor on the map.')
  return { name, place, level, pos, note: text(b.note, 'Directions note', 60) }
}

// The points of a place that were moved; null puts it back where it was.
function placeFrom(b) {
  if (b === null) return null
  const out = {}
  for (const [k, n] of [['top', 3], ['door', 2], ['shaft', 2]]) {
    if (b?.[k] === undefined) continue
    if (!onMap(b[k], n) || (n === 3 && (b[k][2] < 0 || b[k][2] > 15))) throw new Fail(400, 'That spot is outside the campus map.')
    out[k] = round(b[k])
  }
  return Object.keys(out).length ? out : null
}

function sessionFrom(b, content) {
  const day = text(b.day, 'Date', 10, true), from = text(b.from, 'Start time', 5, true), to = text(b.to, 'End time', 5, true)
  if (!/^20\d\d-\d\d-\d\d$/.test(day) || Number.isNaN(Date.parse(day))) throw new Fail(400, 'Date is not valid.')
  if (![from, to].every((t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t))) throw new Fail(400, 'Times must look like 09:30.')
  if (to <= from) throw new Fail(400, 'The end time must be after the start time.')
  const venue = text(b.venue, 'Venue', 40, true)
  if (venue !== 'online' && !placeIds.has(venue) && !content.venues.some((v) => v.id === venue)) throw new Fail(400, 'Choose a venue from the list.')
  return { day, from, to, venue, track: text(b.track, 'Track', 8).toUpperCase(), kind: text(b.kind, 'Type', 40, true), title: text(b.title, 'Title', 400, true), chairs: text(b.chairs, 'Speakers or chairs', 400) }
}

const NAME = /^[a-z0-9][a-z0-9._-]{2,29}$/
const ROLES = ['admin', 'editor']
const strong = (p) => {
  if (typeof p !== 'string' || p.length < 10) throw new Fail(400, 'Use at least 10 characters for the password.')
  if (p.length > 200) throw new Fail(400, 'That password is too long.')
}
const shown = ({ id, username, name, role, active, mustChange, createdAt, createdBy, lastLogin }) => ({ id, username, name, role, active, mustChange, createdAt, createdBy, lastLogin })

/* ---------- the app ---------- */

export function createApp(getStore, { secure = true, onChange = async () => {} } = {}) {
  const fails = new Map() // wrong passwords, per server instance
  const slow = (k) => {
    const now = Date.now(), f = fails.get(k)
    if (f && f.until > now && f.n >= 8) throw new Fail(429, 'Too many wrong passwords. Wait 15 minutes and try again.')
    if (fails.size > 5000) fails.clear()
  }
  const failed = (k) => { const f = fails.get(k); fails.set(k, { n: f && f.until > Date.now() ? f.n + 1 : 1, until: Date.now() + 9e5 }) }

  const load = async (store) => { const { data, tag } = await store.read('content'); return { data: data ?? seed(programme), tag } }

  // Read, change, write; if someone else saved in between, do it again on their version.
  async function change(store, name, edit) {
    for (let i = 0; ; i++) {
      const { data, tag } = name === 'content' ? await load(store) : await store.read(name)
      const result = await edit(data)
      if (name === 'content') { data.rev = (data.rev ?? 0) + 1; data.updatedAt = new Date().toISOString() }
      try { await store.write(name, data, tag); return result } catch (e) {
        if (!(e instanceof Conflict)) throw e
        if (i > 3) { console.error(`${name} kept changing while saving`); throw new Fail(409, 'Someone else is saving at the same time. Nothing was saved. Try again in a moment.') }
      }
    }
  }

  async function route(req) {
    const url = new URL(req.url), [kind, id] = url.pathname.replace(/^\/api\/?/, '').split('/').map(decodeURIComponent)
    const store = await getStore(), m = req.method

    if (kind === 'content' && m === 'GET') {
      const { data } = await load(store)
      const bare = ({ by, at, ...x }) => x, places = Object.fromEntries(Object.entries(data.places ?? {}).map(([k, p]) => [k, bare(p)]))
      return json({ rev: data.rev, updatedAt: data.updatedAt, places, venues: data.venues.map(bare), sessions: data.sessions.map(bare) }, 200,
        { 'cache-control': 'public, max-age=0, must-revalidate', 'vercel-cdn-cache-control': 'max-age=120, stale-while-revalidate=600', 'vercel-cache-tag': 'content' })
    }

    let body = {}
    if (m !== 'GET') {
      // A page on another site cannot send these, so it cannot act with someone's login.
      const origin = req.headers.get('origin'), host = req.headers.get('x-forwarded-host') ?? req.headers.get('host')
      if (origin && new URL(origin).host !== host) throw new Fail(403, 'Request from another site refused.')
      if (!req.headers.get('content-type')?.startsWith('application/json')) throw new Fail(415, 'Send JSON.')
      if (Number(req.headers.get('content-length') ?? 0) > 2e4) throw new Fail(413, 'That is too much text.')
      body = await req.json().catch(() => { throw new Fail(400, 'That request could not be read.') })
      if (!body || typeof body !== 'object') throw new Fail(400, 'That request could not be read.')
    }
    const { data: accounts } = await store.read('users')
    if (!accounts) throw new Fail(503, 'No admin login has been set up yet.')
    const cookie = (value, age) => ({ 'set-cookie': `${COOKIE}=${value}; Path=/api; HttpOnly; SameSite=Strict; Max-Age=${age}${secure ? '; Secure' : ''}` })
    const signIn = (u) => json({ user: shown(u) }, 200, cookie(makeToken(u, accounts.secret, HOURS), HOURS * 3600))

    if (kind === 'login' && m === 'POST') {
      const username = text(body.username, 'User name', 60, true).toLowerCase(), ip = req.headers.get('x-forwarded-for')?.split(',')[0] ?? ''
      const k = `${ip}|${username}`
      slow(k)
      const u = accounts.users.find((x) => x.username === username && x.active)
      if (typeof body.password !== 'string' || body.password.length > 200 || !await verify(body.password, u)) { failed(k); throw new Fail(401, 'Wrong user name or password.') }
      fails.delete(k)
      await change(store, 'users', (a) => { a.users.find((x) => x.id === u.id).lastLogin = new Date().toISOString() })
      return signIn(u)
    }
    if (kind === 'logout' && m === 'POST') return json({ ok: true }, 200, cookie('', 0))

    const token = readToken(req.headers.get('cookie')?.match(new RegExp(`${COOKIE}=([^;]+)`))?.[1], accounts.secret)
    const me = token && accounts.users.find((u) => u.id === token.u && u.active && u.v === token.v)
    if (!me) throw new Fail(401, 'Please sign in.', 'signin')
    if (kind === 'me' && m === 'GET') return json({ user: shown(me) })
    if (kind === 'password' && m === 'POST') {
      slow(me.id)
      if (!await verify(String(body.current ?? ''), me)) { failed(me.id); throw new Fail(400, 'The current password is wrong.') }
      strong(body.next)
      if (body.next === body.current) throw new Fail(400, 'Choose a password different from the current one.')
      const h = await hash(body.next)
      return signIn(await change(store, 'users', (a) => Object.assign(a.users.find((x) => x.id === me.id), h, { v: me.v + 1, mustChange: false })))
    }
    if (me.mustChange) throw new Fail(403, 'Choose your own password first.', 'password')

    const stamp = { by: me.name, at: new Date().toISOString() }
    const saved = async (r) => { await onChange(); return json(r) }

    if (kind === 'data' && m === 'GET') return json((await load(store)).data)

    if (kind === 'venues') {
      if (m === 'POST') {
        return saved(await change(store, 'content', (c) => {
          const v = venueFrom(body, c)
          if (c.venues.some((x) => x.name.toLowerCase() === v.name.toLowerCase() && x.place === v.place)) throw new Fail(409, 'There is already a venue with this name there.')
          const base = slug(v.name) || 'venue', used = new Set([...c.venues.map((x) => x.id), ...placeIds, 'online'])
          let vid = base
          for (let i = 2; used.has(vid); i++) vid = base + i
          const made = { id: vid, ...v, ...stamp }
          c.venues.push(made)
          return made
        }))
      }
      if (m === 'PUT') {
        return saved(await change(store, 'content', (c) => Object.assign(c.venues.find((x) => x.id === id) ?? (() => { throw new Fail(404, 'This venue no longer exists.') })(), venueFrom(body, c), stamp)))
      }
      if (m === 'DELETE') return saved(await change(store, 'content', (c) => {
        const n = c.sessions.filter((s) => s.venue === id).length
        if (n) throw new Fail(409, `${n} event${n > 1 ? 's are' : ' is'} still in this venue. Move or delete ${n > 1 ? 'them' : 'it'} first.`)
        c.venues = c.venues.filter((x) => x.id !== id)
        return { ok: true }
      }))
    }

    // Everything moved in the 3D window, saved in one go: all of it or nothing.
    if (kind === 'locations' && m === 'PUT') {
      return saved(await change(store, 'content', (c) => {
        c.places ??= {}
        for (const [pid, p] of Object.entries(body.places ?? {})) {
          if (!placeIds.has(pid)) throw new Fail(400, 'This place is not on the map.')
          const e = placeFrom(p)
          if (e) c.places[pid] = { ...e, ...stamp }
          else delete c.places[pid]
        }
        for (const [vid, v] of Object.entries(body.venues ?? {})) {
          const old = c.venues.find((x) => x.id === vid)
          if (!old) throw new Fail(404, 'One of these venues no longer exists. Reload the page.')
          Object.assign(old, venueFrom({ ...old, place: v?.place, level: v?.level, pos: v?.pos }, c), stamp)
        }
        return { places: c.places, venues: c.venues }
      }))
    }

    if (kind === 'sessions') {
      if (m === 'POST') return saved(await change(store, 'content', (c) => { const s = { id: newId(), ...sessionFrom(body, c), ...stamp }; c.sessions.push(s); return s }))
      if (m === 'PUT') return saved(await change(store, 'content', (c) => Object.assign(c.sessions.find((x) => x.id === id) ?? (() => { throw new Fail(404, 'This event no longer exists.') })(), sessionFrom(body, c), stamp)))
      if (m === 'DELETE') return saved(await change(store, 'content', (c) => { c.sessions = c.sessions.filter((x) => x.id !== id); return { ok: true } }))
    }

    if (kind === 'users') {
      if (me.role !== 'admin') throw new Fail(403, 'Only an admin can manage users.')
      if (m === 'GET') return json({ users: accounts.users.map(shown) })
      if (m === 'POST') {
        const username = text(body.username, 'User name', 30, true).toLowerCase(), name = text(body.name, 'Name', 60, true)
        if (!NAME.test(username)) throw new Fail(400, 'User names are 3 to 30 letters, numbers, dots or dashes, with no spaces.')
        if (!ROLES.includes(body.role)) throw new Fail(400, 'Choose a role.')
        const password = tempPassword(), u = await newUser({ username, name, role: body.role, password, by: me.name })
        await change(store, 'users', (a) => {
          if (a.users.some((x) => x.username === username)) throw new Fail(409, 'This user name is taken.')
          a.users.push(u)
        })
        return json({ user: shown(u), password })
      }
      if (m === 'PATCH' || m === 'DELETE') {
        if (id === me.id) throw new Fail(400, 'You cannot change your own access. Ask another admin.')
        const password = body.reset ? tempPassword() : null, h = password && await hash(password)
        return json(await change(store, 'users', (a) => {
          const u = a.users.find((x) => x.id === id)
          if (!u) throw new Fail(404, 'This user no longer exists.')
          if (m === 'DELETE') { a.users = a.users.filter((x) => x.id !== id); return { ok: true } }
          if (body.role !== undefined) { if (!ROLES.includes(body.role)) throw new Fail(400, 'Choose a role.'); u.role = body.role }
          if (typeof body.active === 'boolean') { u.active = body.active; u.v++ }
          if (h) Object.assign(u, h, { v: u.v + 1, mustChange: true })
          return { user: shown(u), password }
        }))
      }
    }
    throw new Fail(404, 'Not found.')
  }

  return async (req) => {
    try { return await route(req) } catch (e) {
      if (e instanceof Fail) return json({ error: e.message, code: e.code }, e.status)
      console.error(e)
      return json({ error: 'Something went wrong on the server. Nothing was saved. Try again.' }, 500)
    }
  }
}
