// Checks the dashboard's API against throwaway local data. Usage: npm run check:api
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createApp } from '../server/app.mjs'
import { fileStore, Conflict } from '../server/store.mjs'
import { newSecret, newUser } from '../server/auth.mjs'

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
ok(pub.venues.length === 12 && pub.sessions.length >= 40, 'visitors can read venues and events')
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
ok(after.venues.length === 13 && after.sessions.length === pub.sessions.length && !JSON.stringify(after).includes('Helper One'), 'visitors see changes, but not who made them')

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
