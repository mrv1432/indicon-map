// Makes an admin login with a one-time password, or gives an existing one a new password.
// Usage: npm run admin -- <user name> "<full name>" [--live]
// Without --live it works on the local test data in .data/. The password is written to .admin-login.txt, never printed.
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { blobStore, fileStore } from '../server/store.mjs'
import { hash, newSecret, newUser, tempPassword } from '../server/auth.mjs'

const live = process.argv.includes('--live'), [username, name = username] = process.argv.slice(2).filter((a) => a !== '--live')
if (!/^[a-z0-9][a-z0-9._-]{2,29}$/.test(username ?? '')) throw new Error('Give a user name: 3 to 30 small letters or numbers.')
const at = (p) => fileURLToPath(new URL(p, import.meta.url))
if (live) process.loadEnvFile(at('../.env.local'))
const local = process.env.DATA_DIR || at('../.data')
const store = live ? await blobStore() : fileStore(local)
const { data, tag } = await store.read('users')
const a = data ?? { secret: newSecret(), users: [] }, password = tempPassword(), u = a.users.find((x) => x.username === username)
if (u) Object.assign(u, await hash(password), { v: u.v + 1, mustChange: true, active: true, role: 'admin' })
else a.users.push(await newUser({ username, name, role: 'admin', password, by: 'setup' }))
await store.write('users', a, tag)
const out = live ? at('../.admin-login.txt') : `${local}/admin-login.txt`
fs.writeFileSync(out, `INDICON map dashboard\r\n\r\nAddress:   ${live ? 'https://indicon-map.vercel.app/admin' : 'http://localhost:5199/admin'}\r\nUser name: ${username}\r\nPassword:  ${password}\r\n\r\nThis password works once: you choose your own when you first sign in.\r\nDelete this file afterwards.\r\n`)
console.log(`${u ? 'New password for' : 'Created'} ${username}. The login is in ${out}`)
