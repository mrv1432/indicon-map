// Brings what changed on the official programme page into the events the map shows.
// Usage: npm run sync, then
//   npm run sync:apply                     what would change in the local test data
//   npm run sync:apply -- --live           what would change on the live map (nothing is written)
//   npm run sync:apply -- --live --write   change it
// "Changed" means: different from the last committed data/programme.json. An event someone has since
// edited in the dashboard is left alone and listed, so the dashboard always wins.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { blobStore, fileStore, Conflict } from '../server/store.mjs'
import { newId } from '../server/auth.mjs'
import { seed } from '../src/content.js'

const at = (p) => fileURLToPath(new URL(p, import.meta.url))
const live = process.argv.includes('--live'), write = process.argv.includes('--write')
const before = seed(JSON.parse(execFileSync('git', ['show', 'HEAD:data/programme.json'], { cwd: at('..'), encoding: 'utf8', maxBuffer: 1e8 })))
const now = seed(JSON.parse(fs.readFileSync(at('../data/programme.json'), 'utf8')))
if (live) process.loadEnvFile(at('../.env.local'))
const store = live ? await blobStore() : fileStore(process.env.DATA_DIR || at('../.data'))

const FIELDS = ['day', 'from', 'to', 'venue', 'track', 'kind', 'title', 'chairs']
const key = (s) => s.day + '|' + (s.track || s.title)
const label = (s) => `${s.day.slice(5)} ${s.from} ${s.track || s.kind}: ${s.title.slice(0, 50)}`

function plan(content) {
  const done = [], skipped = [], stamp = { by: 'Official programme', at: new Date().toISOString() }
  const places = new Set([...content.venues.map((v) => v.id), 'online', ...JSON.parse(fs.readFileSync(at('../data/places.json'), 'utf8')).map((p) => p.id), ...Object.keys(content.places ?? {})])
  const newByKey = new Map(now.sessions.map((s) => [key(s), s])), oldKeys = new Set(before.sessions.map(key))
  const mine = (old) => content.sessions.find((s) => s.id === old.id && key(s) === key(old)) ?? content.sessions.find((s) => key(s) === key(old))
  for (const old of before.sessions) {
    const next = newByKey.get(key(old)), cur = mine(old)
    if (!next) {
      if (!cur) continue
      if (FIELDS.some((f) => cur[f] !== old[f])) { skipped.push(`not removed, edited in the dashboard: ${label(cur)}`); continue }
      content.sessions = content.sessions.filter((s) => s !== cur); done.push(`removed  ${label(old)}`)
      continue
    }
    for (const f of FIELDS) {
      if (old[f] === next[f]) continue
      if (!cur) { skipped.push(`no longer on the map: ${label(old)}`); break }
      if (cur[f] === next[f]) continue
      if (cur[f] !== old[f]) { skipped.push(`${f} kept as "${cur[f]}" (official page now says "${next[f]}"): ${label(cur)}`); continue }
      if (f === 'venue' && !places.has(next[f])) { skipped.push(`unknown venue "${next[f]}": ${label(cur)}`); continue }
      done.push(`${f.padEnd(8)} ${label(cur)}\n           ${old[f] || '(empty)'}  ->  ${next[f] || '(empty)'}`)
      Object.assign(cur, { [f]: next[f] }, stamp)
    }
  }
  for (const s of now.sessions) {
    if (oldKeys.has(key(s)) || content.sessions.some((x) => key(x) === key(s))) continue
    if (!places.has(s.venue)) { skipped.push(`not added, unknown venue "${s.venue}": ${label(s)}`); continue }
    content.sessions.push({ ...s, id: newId(), ...stamp }); done.push(`added    ${label(s)}`)
  }
  return { done, skipped }
}

for (let i = 0; ; i++) {
  const { data, tag } = await store.read('content')
  const content = data ?? before, { done, skipped } = plan(content)
  console.log(`${live ? 'Live map' : 'Local test data'}, version ${content.rev}, ${content.sessions.length} events after the update`)
  console.log(done.length ? done.map((d) => '  ' + d).join('\n') : '  Nothing to change.')
  if (skipped.length) console.log('Left alone:\n' + skipped.map((d) => '  ' + d).join('\n'))
  if (!write || !done.length) { if (done.length) console.log('Nothing written. Add --write to save.'); break }
  content.rev = (content.rev ?? 0) + 1; content.updatedAt = new Date().toISOString()
  try { await store.write('content', content, tag); console.log(`Saved as version ${content.rev}.`); break } catch (e) {
    if (!(e instanceof Conflict) || i > 2) throw e
    console.log('Someone saved in the dashboard meanwhile; doing it again on their version.')
  }
}
