// Saves again and again to the hosted storage, in a throwaway folder that is deleted afterwards.
// Needs .env.local (vercel env pull .env.local). Usage: npm run check:store
import { del, list } from '@vercel/blob'
import { createApp } from '../server/app.mjs'
import { blobStore } from '../server/store.mjs'
import { newSecret, newUser } from '../server/auth.mjs'

const prefix = `selftest-${Date.now()}/`, store = blobStore(prefix), PASS = 'only for this test 1'
let bad = 0
const ok = (c, what) => { console.log(c ? 'ok  ' : 'FAIL', what); if (!c) bad++ }
try {
  // Enough users for this file to be sent compressed as well.
  const users = []
  for (let i = 0; i < 12; i++) users.push({ ...await newUser({ username: `user${i}`, name: `User ${i}`, role: 'admin', password: PASS, by: 'test' }), mustChange: false })
  await (await store).write('users', { secret: newSecret(), users }, null)
  const app = createApp(() => store, { secure: false })
  let cookie = ''
  const call = async (method, url, body) => {
    const r = await app(new Request(`http://map.test/api/${url}`, { method, headers: { host: 'map.test', 'content-type': 'application/json', cookie }, body: body && JSON.stringify(body) }))
    cookie = r.headers.get('set-cookie')?.split(';')[0] ?? cookie
    return { status: r.status, ...await r.json() }
  }
  for (let i = 1; i <= 3; i++) ok((await call('POST', 'login', { username: 'user1', password: PASS })).status === 200, `sign-in ${i} with a long user list`)
  for (let i = 1; i <= 4; i++) ok((await call('PUT', 'locations', { venues: { newton: { place: 'library', level: i, pos: [15, 11] } } })).status === 200, `save ${i}`)
  ok((await call('GET', 'content')).venues.find((v) => v.id === 'newton').level === 4, 'the last save is what visitors get')
  const two = await Promise.all([1, 2].map((i) => call('POST', 'venues', { name: `Same time ${i}`, place: 'a-block', level: 1 })))
  ok(two.every((r) => r.status === 200) && (await call('GET', 'content')).venues.filter((v) => /^Same time/.test(v.name)).length === 2, 'two saves at once both survive')
} finally {
  const { blobs } = await list({ prefix })
  if (blobs.length) await del(blobs.map((b) => b.url))
}
console.log(bad ? `\n${bad} failed` : '\nAll storage checks passed')
process.exit(bad ? 1 : 0)
