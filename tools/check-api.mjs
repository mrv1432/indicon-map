// Checks the dashboard's API against throwaway local data. Usage: npm run check:api
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../server/app.mjs'
import { fileStore, Conflict } from '../server/store.mjs'
import { newSecret, newUser } from '../server/auth.mjs'
import { placesWith, venueIn } from '../src/content.js'
import base from '../data/places.json' with { type: 'json' }

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'indicon-')), store = fileStore(dir)
const FIRST = 'first-pass-word', OWN = 'a much longer one 7'
await store.write('users', { secret: newSecret(), users: [await newUser({ username: 'boss', name: 'Boss', role: 'admin', password: FIRST, by: 'test' })] })
let app = createApp(() => store, { secure: false }), bad = 0
const ok = (c, what) => { console.log(c ? 'ok  ' : 'FAIL', what); if (!c) bad++ }
async function call(who, method, url, body, headers = {}) {
  const r = await app(new Request(`http://map.test/api/${url}`, { method, headers: { host: 'map.test', 'content-type': 'application/json', ...(who?.cookie ? { cookie: who.cookie } : {}), ...headers }, body: method === 'GET' ? undefined : JSON.stringify(body ?? {}) }))
  const c = r.headers.get('set-cookie')
  if (c && who) { who.cookie = c.split(';')[0]; who.raw = c }
  return { status: r.status, ...await r.json() }
}

const pub = await call(null, 'GET', 'content')
ok(pub.venues.length === 11 && pub.sessions.length >= 40, 'visitors can read venues and events')
ok(pub.venues.find((v) => v.id === 'newton').place === 'library', 'Newton Hall is in the Digital Library')
for (const [m, u] of [['GET', 'data'], ['GET', 'users'], ['POST', 'venues'], ['DELETE', 'sessions/s1']]) ok((await call(null, m, u)).status === 401, `no login: ${m} ${u} refused`)
const boss = {}
ok((await call(boss, 'POST', 'login', { username: 'boss', password: 'nope' })).status === 401, 'wrong password refused')
ok((await call(boss, 'POST', 'login', { username: 'Boss', password: FIRST })).user?.mustChange, 'first sign-in works and asks for a new password')
ok(/HttpOnly; SameSite=Strict/.test(boss.raw), 'login cookie is protected')
ok((await call(boss, 'GET', 'data')).code === 'password', 'nothing else works before the password is changed')
ok((await call(boss, 'POST', 'password', { current: FIRST, next: 'short' })).status === 400, 'short password refused')
const old = { ...boss }
ok((await call(boss, 'POST', 'password', { current: FIRST, next: OWN })).user?.mustChange === false, 'own password accepted')
ok((await call(old, 'GET', 'me')).status === 401, 'older logins end when the password changes')
ok((await call(boss, 'GET', 'me')).user.username === 'boss' && !JSON.stringify(await call(boss, 'GET', 'users')).includes('hash'), 'password hashes are never sent out')

const add = await call(boss, 'POST', 'users', { username: 'Helper', name: 'Helper One', role: 'editor' })
const helper = {}
await call(helper, 'POST', 'login', { username: 'helper', password: add.password })
await call(helper, 'POST', 'password', { current: add.password, next: OWN })
ok((await call(helper, 'GET', 'users')).status === 403 && (await call(helper, 'POST', 'users', { username: 'x12', name: 'x', role: 'admin' })).status === 403, 'editors cannot see or add users')
ok((await call(boss, 'POST', 'users', { username: 'helper', name: 'x', role: 'editor' })).status === 409, 'same user name refused')
ok((await call(boss, 'DELETE', `users/${(await call(boss, 'GET', 'me')).user.id}`)).status === 400, 'admins cannot remove themselves')

const v = await call(helper, 'POST', 'venues', { name: 'Raman Hall', place: 'c-block', level: 2, pos: [25.1, -1.234567], note: '' })
ok(v.id === 'raman' && v.pos[1] === -1.23 && v.by === 'Helper One', 'editor adds a venue with its exact spot')
ok((await call(helper, 'POST', 'venues', { name: 'raman hall', place: 'c-block', level: 0 })).status === 409, 'same venue twice refused')
ok((await call(helper, 'POST', 'venues', { name: 'Sky', place: 'c-block', level: 9 })).status === 400, 'a floor the building does not have is refused')
ok((await call(helper, 'POST', 'venues', { name: 'Far', place: null, pos: [900, 2] })).status === 400, 'a spot outside the campus is refused')
ok((await call(helper, 'POST', 'venues', { name: 'Library', place: null, pos: [20, -20] })).id === 'library2', 'venue ids never clash with buildings')
const ev = { title: 'Robot show', kind: 'Talks', day: '2026-12-19', from: '10:00', to: '11:00', venue: 'raman' }
const s = await call(helper, 'POST', 'sessions', ev)
ok(s.venue === 'raman', 'editor adds an event')
ok((await call(helper, 'PUT', `sessions/${s.id}`, { ...ev, to: '09:00' })).status === 400, 'end before start refused')
ok((await call(helper, 'PUT', `sessions/${s.id}`, { ...ev, title: '<b>New</b>' })).title === '<b>New</b>', 'event edited')
ok((await call(helper, 'DELETE', 'venues/raman')).status === 409, 'a venue with events cannot be deleted')
await call(helper, 'DELETE', `sessions/${s.id}`)
ok((await call(helper, 'DELETE', 'venues/raman')).ok, 'an empty venue can')
const after = await call(null, 'GET', 'content')
ok(after.venues.length === pub.venues.length + 1 && after.sessions.length === pub.sessions.length && !JSON.stringify(after).includes('Helper One'), 'visitors see changes, but not who made them')

// Moved places
const put = (places, venues = {}) => call(helper, 'PUT', 'locations', { places, venues })
ok((await call(null, 'PUT', 'locations', {})).status === 401, 'no login: moving places refused')
ok((await put({ 'main-gate': { top: [43.111, -12, 2.5] } })).places['main-gate'].top[0] === 43.11, 'editor moves a place')
const bad1 = await put({ 'main-gate': { top: [999, 0, 2] } }), bad2 = await put({ nowhere: { door: [1, 1] } }), bad3 = await put({ __proto__x: null }), bad4 = await put({ 'a-block': { door: [1, 'x'] } })
ok([bad1, bad2, bad3, bad4].every((r) => r.status === 400), 'impossible spots and unknown places refused')
ok((await put({ 'a-block': { door: [19, -7] } }, { newton: { place: 'library', level: 99, pos: null } })).status === 400 && !(await call(null, 'GET', 'content')).places['a-block'], 'one bad change means nothing is saved')
const both = await put({ 'a-block': { door: [19, -7] } }, { newton: { place: 'library', level: 2, pos: [15, 11] } }), seen = await call(null, 'GET', 'content')
ok(both.venues.find((x) => x.id === 'newton').name === 'Newton Hall' && seen.venues.find((x) => x.id === 'newton').pos[0] === 15 && seen.places['a-block'].door[0] === 19 && !JSON.stringify(seen).includes('Helper One'), 'places and venues saved together; visitors see them without names')
ok(!(await put({ 'a-block': null })).places['a-block'], 'a place can be put back')
// Added and removed places
const desk = { new: true, name: 'Registration desk', note: 'Badges', top: [15, 11, 4.9] }
ok((await put({ registrationdesk: desk }, { ramanujan: { new: true, name: 'Ramanujan Hall', place: 'a-block', level: 1, pos: [18, -3] } })).places.registrationdesk.name === 'Registration desk', 'a place and a venue added in one save')
const c1 = await call(null, 'GET', 'content'), shown1 = placesWith(base, c1.places).find((p) => p.id === 'registrationdesk')
ok(shown1.boxes === base.find((p) => p.id === 'library').boxes && c1.venues.some((x) => x.id === 'ramanujan' && x.level === 1), 'visitors get both; a place added inside a building belongs to it')
ok((await put({ registrationdesk: desk })).status === 409, 'same place twice refused')
ok((await put({}, { newton: { new: true, name: 'Newton Hall', place: 'library', level: 0 } })).status === 409, 'a new venue cannot overwrite an existing one')
ok((await put({ constructor: { ...desk } })).status === 400 && (await put({ 'bad id!': { ...desk } })).status === 400 && (await put({ nameless: { new: true, top: [1, 1, 1] } })).status === 400, 'odd names refused')
ok(/still has venues/.test((await put({ library: { removed: true } })).error), 'a building with venues cannot be removed')
ok((await put({ 'main-gate': { removed: true } })).status === 400, 'the main gate cannot be removed')
ok((await put({}, { newton: { removed: true } })).status === 409, 'a venue with events cannot be removed')
const left = await put({ courts: { removed: true }, registrationdesk: { removed: true } }, { ramanujan: { removed: true } })
ok(left.places.courts.removed && !left.places.registrationdesk && !left.venues.some((x) => x.id === 'ramanujan') && !placesWith(base, left.places).some((p) => p.id === 'courts'), 'removed places and venues are gone')
ok((await call(helper, 'POST', 'sessions', { title: 'x', kind: 'Talks', day: '2026-12-19', from: '10:00', to: '11:00', venue: 'courts' })).status === 400, 'no event can be put at a removed place')
ok(!(await put({ courts: null })).places.courts, 'an original place can be put back')
// The pin decides the building
const at = (id, e) => placesWith(base, { [id]: e }).find((p) => p.id === id), b0 = (id) => base.find((p) => p.id === id)
ok(at('b-block', { top: [25, -3, 2.7] }).boxes === b0('c-block').boxes && at('b-block', { top: [25, -3, 2.7] }).door === b0('c-block').door, 'a pin dropped on another building takes over its outline and entrance')
ok(!at('b-block', { top: [5, 30, 1] }).boxes && at('b-block', { top: [5, 30, 1] }).door[1] === 30, 'a pin on open ground has no building, and directions lead to it')
ok(at('courts', { top: [26, -29, 2] }).levels?.length === 4, 'a place without a building gets one when dropped inside it')
ok(venueIn({ level: 5, pos: [0, 0] }, b0('a-block')).level === 2 && venueIn({ level: 5, pos: [0, 0] }, b0('a-block')).pos === null, 'a venue is fitted to the building its place has now')

ok((await call(helper, 'POST', 'venues', { name: 'Evil' }, { origin: 'https://evil.example' })).status === 403, 'requests from other sites refused')
await call(boss, 'PATCH', `users/${add.user.id}`, { active: false })
ok((await call(helper, 'GET', 'data')).status === 401, 'switching a user off ends their login at once')
const reset = await call(boss, 'PATCH', `users/${add.user.id}`, { active: true, reset: true })
ok(/^\w{4}-\w{4}-\w{4}$/.test(reset.password) && reset.user.mustChange, 'password reset gives a new one-time password')
for (let i = 0; i < 8; i++) await call({}, 'POST', 'login', { username: 'boss', password: `guess${i}` })
ok((await call({}, 'POST', 'login', { username: 'boss', password: OWN })).status === 429, 'guessing passwords is slowed down')

// Two people saving at the same moment: the second save is redone on top of the first.
let clash = 1
app = createApp(() => ({ read: store.read, write: async (n, d, t) => { if (n === 'content' && clash-- > 0) throw new Conflict(); return store.write(n, d, t) } }), { secure: false })
ok((await call(boss, 'POST', 'venues', { name: 'Twice', place: 'a-block', level: 1 })).id === 'twice' && (await call(null, 'GET', 'content')).venues.filter((x) => x.name === 'Twice').length === 1, 'two saves at once both survive')
fs.rmSync(dir, { recursive: true })
console.log(bad ? `\n${bad} failed` : '\nAll API checks passed')
process.exit(bad ? 1 : 0)
