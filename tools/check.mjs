// Phone-size walkthrough of the built site. Usage: npm run build && npm run check [-- <screenshot folder>]
// Set SITE=https://... to check a hosted copy instead.
import { chromium } from 'playwright-core'
import { preview, runnerImport } from 'vite'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'

const places = JSON.parse(fs.readFileSync(new URL('../data/places.json', import.meta.url)))
const { toModel } = (await runnerImport(fileURLToPath(new URL('../src/geo.js', import.meta.url)))).module
// GPS position of the middle of a building: the map's own conversion, solved backwards.
const inBlock = (id) => places.find((q) => q.id === id).boxes[0].slice(0, 2)
function at(p, accuracy = 9) {
  let c = [12.9603, 80.0575]
  for (let i = 0, h = 1e-5; i < 20; i++) {
    const o = toModel(...c), a = toModel(c[0] + h, c[1]).map((v, k) => (v - o[k]) / h), b = toModel(c[0], c[1] + h).map((v, k) => (v - o[k]) / h)
    const det = a[0] * b[1] - b[0] * a[1], dx = p[0] - o[0], dy = p[1] - o[1]
    c = [c[0] + (dx * b[1] - b[0] * dy) / det, c[1] + (a[0] * dy - dx * a[1]) / det]
  }
  return { latitude: c[0], longitude: c[1], accuracy }
}
const out = process.argv[2]
if (out) fs.mkdirSync(out, { recursive: true })
const server = process.env.SITE ? null : await preview({ preview: { port: 4179 }, logLevel: 'error' })
const base = process.env.SITE ? process.env.SITE.replace(/\/*$/, '/') : 'http://localhost:4179/'
const browser = await chromium.launch({ channel: 'msedge', args: ['--use-angle=d3d11', '--ignore-gpu-blocklist'] })
const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true }
const problems = []
const expect = (ok, what) => { if (!ok && problems.includes(what)) return; console.log(ok ? 'ok  ' : 'FAIL', what); if (!ok) problems.push(what) }

async function open(url, opts = {}) {
  const ctx = await browser.newContext({ ...phone, ...opts })
  const page = await ctx.newPage()
  page.on('pageerror', (e) => expect(false, `script error: ${e.message}`))
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED/.test(m.text())) expect(false, `console: ${m.text()}`) })
  await page.goto(base + url)
  await page.waitForSelector('body.loaded', { timeout: 40000 })
  await page.waitForTimeout(1300)
  return page
}
const shot = async (page, name) => { if (out) await page.screenshot({ path: `${out}/${name}.png` }) }

// 1. Home
let p = await open('?now=2026-12-17T18:00')
await shot(p, '01-home')
expect(await p.locator('.tiles button').count() >= 11, 'the halls are in the directory')
expect(/\d+ min/.test(await p.locator('.bldg em').first().innerText()), 'walking times shown')

// 2. Every hall gives a route from the main gate
for (const name of await p.locator('.tiles button').allInnerTexts()) {
  await p.locator('.tiles button', { hasText: new RegExp(`^${name}$`) }).click()
  const routed = await p.locator('.steps li').count()
  expect(routed > 2, `${name}: ${await p.locator('.sum').innerText().then((t) => t.replace('\n', ', '))}, ${routed} steps`)
  await p.locator('[data-back]').click()
}

// 3. Route, preview, step through
await p.locator('.tiles button', { hasText: 'Apple' }).click()
await p.waitForTimeout(1200)
await shot(p, '02-route')
console.log((await p.locator('.steps button').allInnerTexts()).map((t) => '      ' + t.replace('\n', '  ')).join('\n'))
await p.locator('[data-preview]').click()
await p.waitForTimeout(4500)
await shot(p, '03-preview')
await p.waitForSelector('#navbar [data-preview]', { timeout: 40000 })
await p.waitForTimeout(2600)
expect(await p.locator('.level.on').innerText() === '3rd floor: Apple Hall', 'preview ends inside, on the 3rd floor')
await shot(p, '04-arrived')
await p.locator('#navbar [data-end]').click()
await p.locator('[data-step="2"]').click()
await p.waitForTimeout(1100)
await shot(p, '05-step')
await p.goBack()
expect(await p.locator('.tiles').count() > 0 && await p.locator('#banner').isHidden(), 'phone Back button ends guidance and returns home')

// 3b. The hologram lights the right floor
for (const [hall, label] of [['Newton', '2nd floor: Newton Hall'], ['D2102', '1st floor: D2102'], ['SSR', 'Ground floor: SSR Hall']]) {
  await p.locator('.tiles button', { hasText: hall }).click()
  if (hall === 'Newton') await p.waitForTimeout(1300), await shot(p, '05a-newton-route')
  await p.locator('[data-floor]').click()
  await p.waitForTimeout(2600)
  const tag = p.locator('.level.on')
  expect(await tag.innerText() === label && await tag.isVisible(), `hologram: ${label}`)
  await shot(p, `05b-${hall}`)
  await p.goBack()
}

// 4. Search and programme
await p.locator('#q').fill('B4')
expect(await p.locator('.card').count() === 1, 'search for B4 finds one session')
await shot(p, '06-search')
await p.locator('#q').fill('')
await p.locator('[data-go="programme"]').first().click()
await p.locator('[data-day="2026-12-19"]').click()
expect(await p.locator('.card').count() === 25, 'all 25 Saturday sessions listed')
expect(await p.evaluate(() => [...document.querySelectorAll('.card h3')].every((h) => h.offsetWidth > 250)), 'session titles use the full width')
await shot(p, '07-programme')
await p.context().close()

// 5. "Where am I?", then live guidance: walk, drift, take a wrong turn, arrive
const gps = (latitude, longitude, accuracy = 9) => p.context().setGeolocation({ latitude, longitude, accuracy })
p = await open('?now=2026-12-18T10:00', { permissions: ['geolocation'], geolocation: { latitude: 12.95941, longitude: 80.05885, accuracy: 9 } })
await p.locator('#t-locate').click()
await p.waitForSelector('h1:has-text("You are")')
await p.waitForTimeout(1300)
console.log('     ', await p.locator('h1').innerText(), '/', await p.locator('.acc').innerText())
expect(/My location/.test(await p.locator('.from').innerText()), 'walking times are from my location')
await shot(p, '08-where')
await p.locator('.tiles button', { hasText: 'Tesla' }).click()
await p.locator('[data-start]').click()
await p.waitForSelector('#banner:not([hidden])')
await p.waitForTimeout(1800)
const left = async () => parseInt(await p.locator('#navbar span').innerText())
const first = await left()
expect(/arrive 10:0\d/.test(await p.locator('#navbar span').innerText()), 'arrival time shown')
await shot(p, '09-live')
await gps(12.95948, 80.0584); await p.waitForTimeout(2600)
const second = await left()
expect(second < first, `guidance follows the walker: ${first} m then ${second} m`)
await shot(p, '09-live-later')
await gps(12.95865, 80.0582); await p.waitForTimeout(700)
await gps(12.95862, 80.0582); await p.waitForTimeout(1500)
expect(/New route/.test(await p.locator('#toast').innerText()), 'wrong turn: finds a new route')
await shot(p, '09-reroute')
await gps(13.0827, 80.2707); await p.waitForTimeout(800)
expect(/left the campus/.test(await p.locator('#toast').innerText()), 'leaving the campus is explained')
await gps(12.96103, 80.05735); await p.waitForTimeout(700)
await gps(12.96104, 80.05735); await p.waitForTimeout(700)
await p.locator('#navbar [data-floor], #navbar [data-end].primary').first().waitFor()
console.log('      near the library:', (await p.locator('#navbar').innerText()).replace(/\n/g, ' '))
if (await p.locator('#navbar [data-floor]').count()) await p.locator('#navbar [data-floor]').click()
await p.waitForTimeout(1500)
expect(await p.locator('.level.on').innerText() === '3rd floor: Tesla Hall', 'live guidance ends on the 3rd floor')
await p.context().close()

// 5b. Already inside the building: no outdoor route, straight to the floor
p = await open('?to=d2102&from=me', { permissions: ['geolocation'], geolocation: at(inBlock('d-block')) })
await p.waitForSelector('.in')
expect(/1st floor/.test(await p.locator('.in').innerText()) && /You are in D Block/.test(await p.locator('.in').innerText()), 'inside D Block: goes straight to the 1st floor')
expect(await p.locator('.steps li').count() === 0 && await p.locator('.sum').count() === 0, 'inside D Block: no walking route')
await p.waitForTimeout(1500)
expect(await p.locator('.level.on').innerText() === '1st floor: D2102', 'inside D Block: floor view opens by itself')
await shot(p, '09b-inside')
await p.locator('[data-says="out"]').click()
expect(await p.locator('.sum').count() === 1 || /arrived|entrance|outside/i.test(await p.locator('#body').innerText()), 'the way to the entrance is still available')
await p.locator('[data-says="in"]').click()
expect(await p.locator('.in').count() === 1, 'a visitor can say they are already inside')
await p.context().close()
p = await open('?to=d2102&from=d-block')
expect(await p.locator('.in').count() === 1, 'starting point D Block: goes straight to the floor')
await p.context().close()
p = await open('?to=tesla&from=me', { permissions: ['geolocation'], geolocation: at(inBlock('d-block')) })
await p.waitForSelector('.sum')
expect(await p.locator('.steps li').count() > 2, 'inside another building: route to the library from its door')
await shot(p, '09c-other-building')
await p.context().close()

// 6. Off campus and blocked location both fall back to step by step
p = await open('?to=d2101', { permissions: ['geolocation'], geolocation: { latitude: 13.0827, longitude: 80.2707, accuracy: 20 } })
await p.locator('[data-start]').click()
await p.waitForSelector('[data-nextstep]')
expect(/km from the main gate/.test(await p.locator('#toast').innerText()), 'off campus: distance and fallback to steps')
await shot(p, '10-offcampus')
await p.context().close()
p = await open('?to=d2101')
await p.locator('[data-start]').click()
await p.waitForSelector('[data-nextstep]', { timeout: 25000 })
expect(true, 'location blocked: falls back to steps')
await p.context().close()

// 7. Change start by tapping the map; offline reload
p = await open('?to=ssr')
await p.locator('[data-pick]').click()
await p.waitForTimeout(1000)
await shot(p, '11-pick')
await p.touchscreen.tap(190, 230)
await p.waitForTimeout(1200)
expect(/Point on the map/.test(await p.locator('.fromto').innerText()) && await p.locator('.steps li').count() > 1, 'start from a tapped point')
await shot(p, '12-tapped')
await p.waitForTimeout(1500)
await p.context().setOffline(true)
await p.reload()
await p.waitForSelector('body.loaded', { timeout: 20000 })
expect(await p.locator('.steps li').count() > 1, 'works offline after the first visit')
await p.context().close()

// 8. Small phone, landscape and desktop: nothing spills sideways
for (const [w, h] of [[320, 568], [844, 390], [1366, 768]]) {
  p = await open('?to=apple&now=2026-12-18T10:00', { viewport: { width: w, height: h }, isMobile: w < 1000, hasTouch: w < 1000 })
  expect(await p.evaluate(() => document.getElementById('body').scrollWidth <= document.getElementById('body').clientWidth), `no sideways scroll at ${w}×${h}`)
  await shot(p, `13-${w}`)
  await p.context().close()
}

await browser.close()
server?.httpServer.close()
console.log(problems.length ? `\n${problems.length} problem(s)` : '\nAll checks passed')
process.exit(problems.length ? 1 : 0)
