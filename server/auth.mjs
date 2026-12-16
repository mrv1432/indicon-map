import crypto from 'node:crypto'
import { promisify } from 'node:util'
const scrypt = promisify(crypto.scrypt)

export async function hash(password, salt = crypto.randomBytes(16).toString('base64url')) {
  return { salt, hash: (await scrypt(password.normalize('NFKC'), salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64e6 })).toString('base64url') }
}
const same = (a, b) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && crypto.timingSafeEqual(x, y) }
// An unknown user name takes as long as a wrong password, so names cannot be guessed from timing.
export async function verify(password, user) {
  const h = await hash(password, user?.salt ?? 'no-such-user')
  return !!user && same(h.hash, user.hash)
}

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789'
export const tempPassword = () => Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('')).join('-')
export const newId = () => crypto.randomBytes(6).toString('hex')
export const newSecret = () => crypto.randomBytes(32).toString('base64url')

const sign = (text, secret) => crypto.createHmac('sha256', secret).update(text).digest('base64url')
export function makeToken(user, secret, hours) {
  const body = Buffer.from(JSON.stringify({ u: user.id, v: user.v, exp: Date.now() + hours * 36e5 })).toString('base64url')
  return `${body}.${sign(body, secret)}`
}
export function readToken(token, secret) {
  const [body, mac] = (token || '').split('.')
  if (!body || !mac || !same(mac, sign(body, secret))) return null
  const t = JSON.parse(Buffer.from(body, 'base64url'))
  return t.exp > Date.now() ? t : null
}

export async function newUser({ username, name, role, password, by }) {
  return { id: newId(), username, name, role, ...await hash(password), v: 1, mustChange: true, active: true, createdAt: new Date().toISOString(), createdBy: by }
}
