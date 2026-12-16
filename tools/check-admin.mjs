// Dashboard walkthrough on throwaway local data. Usage: npm run build && npm run check:admin [-- <screenshot folder>]
import { chromium } from 'playwright-core'
import { preview } from 'vite'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileStore } from '../server/store.mjs'
import { newSecret, newUser } from '../server/auth.mjs'

const out = process.argv[2]
if (out) fs.mkdirSync(out, { recursive: true })
const dir = process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'indicon-'))
const FIRST = 'local-test-first', OWN = 'local-test-second'
await fileStore(dir).write('users', { secret: newSecret(), users: [await newUser({ username: 'tester', name: 'Test Admin', role: 'admin', password: FIRST, by: 'test' })] })
const server = await preview({ preview: { port: 4180 }, logLevel: 'error' }), base = 'http://localhost:4180/'
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
let bad = 0
const expect = (ok, what) => { console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) bad++ }
const watch = (p) => { p.on('pageerror', (e) => expect(false, `script error: ${e.message}`)); p.on('console', (m) => { if (m.type() === 'error' && !/status of 401/.test(m.text())) expect(false, `console: ${m.text()}`) }); return p }
const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 } }), p = watch(await ctx.newPage())
const shot = async (name, page = p) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }) }
const ready = (page = p) => page.waitForFunction(() => document.querySelector('.editor')?.picker?.map.ready, null, { timeout: 40000 })
const value = (page = p) => page.evaluate(() => document.querySelector('.editor').picker.value)
// Where a point of the model is on the screen.
const onScreen = (at, page = p) => page.evaluate(([x, y, z]) => {
  const { map } = document.querySelector('.editor').picker, r = map.canvas.getBoundingClientRect()
  const v = map.scene.position.clone().set(x, y, z).project(map.camera)
  return [r.left + (v.x + 1) / 2 * r.width, r.top + (1 - v.y) / 2 * r.height]
}, at)

// 1. Sign in with the one-time password, choose an own one
await p.goto(`${base}admin`)
await p.waitForSelector('.gate form')
await shot('a1-login')
await p.fill('[name=username]', 'tester'); await p.fill('[name=password]', FIRST); await p.click('[type=submit]')
await p.waitForSelector('[name=next]')
await shot('a2-password')
await p.fill('[name=current]', FIRST); await p.fill('[name=next]', OWN); await p.fill('[name=again]', OWN); await p.click('[type=submit]')
await p.waitForSelector('#rows .item')
expect(true, 'one-time password, then own password, then the events list')
await shot('a3-events')

// 2. A new event in a new venue, placed in the 3D window
await p.click('[data-event=""]')
await p.fill('[name=title]', 'Robotics showcase')
await p.fill('[name=day]', '2026-12-19'); await p.fill('[name=from]', '10:00'); await p.fill('[name=to]', '11:00')
await p.selectOption('[name=venue]', '+new')
await p.fill('#vname', 'Raman Hall')
await ready()
await p.waitForTimeout(800)
await shot('a4-pick-start')
const roof = await p.evaluate(() => { const k = document.querySelector('.editor').picker, q = k.places.find((x) => x.id === 'c-block'), [cx, cy, , hy] = q.boxes.at(-1); return [cx, q.levels.at(-1), -(cy + (q.boxes.length > 1 ? 0 : hy * 0.9))] })
await p.mouse.click(...await onScreen(roof))
await p.waitForTimeout(1500)
expect((await value()).place === 'c-block' && await p.inputValue('#vplace') === 'c-block', 'tapping the roof of C Block in 3D chooses it in the form')
await p.waitForTimeout(400)
// drag the green arrow up
const pin = await p.evaluate(() => document.querySelector('.editor').picker.anchor.position.toArray())
const arm = await p.evaluate(() => { const { gizmo: g, map } = document.querySelector('.editor').picker; return map.camera.position.distanceTo(g.object.position) * Math.min(1.9 * Math.tan(Math.PI * map.camera.fov / 360), 7) * g.size / 4 })
const [gx, gy] = await onScreen([pin[0], pin[1] + arm * 0.45, pin[2]]), [tx, ty] = await onScreen([pin[0], pin[1] + arm * 0.45 + 1.0, pin[2]])
await shot('a5-gizmo')
await p.mouse.move(gx, gy); await p.mouse.down()
for (let i = 1; i <= 12; i++) await p.mouse.move(gx + (tx - gx) * i / 12, gy + (ty - gy) * i / 12)
await p.waitForTimeout(200)
await p.mouse.up()
const up = await value()
expect(up.level > 0 && await p.inputValue('#vlevel') === String(up.level), `dragging the green arrow goes up to floor ${up.level}, also in the form`)
await p.locator('.floors button', { hasText: '2' }).click()
expect((await value()).level === 2 && await p.inputValue('#vlevel') === '2', 'floor buttons and form agree')
const was = (await value()).pos, spot = await p.evaluate(() => { const k = document.querySelector('.editor').picker, [cx, cy, hx, hy] = k.place.boxes[0]; return [cx + hx * 0.6, k.floorY, -(cy + hy * 0.5)] })
const [sx, sy] = await onScreen(spot)
await p.mouse.click(sx, sy)
await p.waitForTimeout(300)
const now = (await value()).pos
expect(Math.hypot(now[0] - was[0], now[1] - was[1]) > 0.5, 'tapping the floor moves the venue')
await shot('a6-placed')
await p.click('.editor [type=submit]')
await p.waitForSelector('.editor', { state: 'detached' })
expect(await p.locator('.item', { hasText: 'Robotics showcase' }).locator('.where').innerText() === 'Raman Hall\nC Block, 2nd floor', 'event saved in its new venue')
await shot('a7-saved')

// 3. A clash is pointed out; an existing venue gets an exact spot
await p.click('[data-event=""]')
await p.fill('[name=day]', '2026-12-19'); await p.fill('[name=from]', '10:30'); await p.fill('[name=to]', '11:30')
await p.selectOption('[name=venue]', 'raman')
expect(/already used then/.test(await p.locator('.warn').innerText()), 'double booking is pointed out')
await shot('a8-clash')
await p.click('#shut'); await p.locator('.ask button', { hasText: 'Leave' }).click()
await p.click('[data-tab=venues]')
await shot('a9-venues')
await p.click('[data-venue="newton"]')
await ready(); await p.waitForTimeout(1500)
expect(await p.inputValue('#vplace') === 'library' && await p.inputValue('#vlevel') === '2', 'Newton Hall: Digital Library, 2nd floor')
await shot('b1-newton')
await p.click('.editor [type=submit]')
await p.waitForSelector('.editor', { state: 'detached' })
expect(/not set/.test(await p.locator('[data-venue=newton]').innerText()) && /Exact spot set/.test(await p.locator('[data-venue=raman]').innerText()), 'a spot counts as exact only after someone has placed it')

// 4. An open-air venue
await p.click('[data-venue=""]')
await ready()
await p.fill('#vname', 'Food court tent')
await p.selectOption('#vplace', 'open')
await p.waitForTimeout(1300)
await shot('b2-openair')
await p.click('.editor [type=submit]')
await p.waitForSelector('.editor', { state: 'detached' })
expect(await p.locator('.sign', { hasText: 'Food court tent' }).count() === 1, 'open-air venue saved')

// 5. Users
await p.click('[data-tab=users]')
await p.fill('[name=name]', 'Second Person'); await p.fill('.adduser [name=username]', 'second'); await p.click('.adduser [type=submit]')
await p.waitForSelector('.pass code')
const pw = await p.locator('.pass code').innerText()
await shot('b3-users')
const c2 = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }), q = watch(await c2.newPage())
await q.goto(`${base}admin`)
await q.waitForSelector('.gate form')
await q.fill('[name=username]', 'second'); await q.fill('[name=password]', pw); await q.click('[type=submit]')
await q.waitForSelector('[name=next]')
await q.fill('[name=current]', pw); await q.fill('[name=next]', OWN); await q.fill('[name=again]', OWN); await q.click('[type=submit]')
await q.waitForSelector('#rows .item')
expect(await q.locator('[data-tab=users]').count() === 0, 'new user signs in on a phone; editors have no Users tab')
await shot('c1-phone-events', q)
await q.click('[data-tab=venues]'); await q.click('[data-venue="raman"]')
await ready(q); await q.waitForTimeout(1500)
await shot('c2-phone-picker', q)
expect(await q.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('.fields').scrollWidth <= document.querySelector('.fields').clientWidth), 'phone: nothing spills sideways')

// 6. Visitors see it
await q.goto(`${base}?to=raman&now=2026-12-19T09:00`)
await q.waitForSelector('body.loaded', { timeout: 40000 })
await q.waitForSelector('.dest h1:has-text("Raman Hall")')
expect(/C Block, 2nd floor/.test(await q.locator('.dest').innerText()) && /Robotics showcase/.test(await q.locator('#body').innerText()), 'the public map shows the new venue and event')
await q.locator('[data-floor]').first().click()
await q.waitForTimeout(2600)
await shot('c3-public-spot', q)
await q.goto(`${base}?to=foodcourttent`)
await q.waitForSelector('body.loaded', { timeout: 40000 }); await q.waitForTimeout(1800)
expect(await q.locator('.steps li').count() > 1, 'the public map guides people to an open-air venue')
await shot('c4-public-openair', q)

await browser.close()
server.httpServer.close()
fs.rmSync(dir, { recursive: true })
console.log(bad ? `\n${bad} failed` : '\nAll dashboard checks passed')
process.exit(bad ? 1 : 0)
