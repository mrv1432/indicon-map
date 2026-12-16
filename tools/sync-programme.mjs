// Re-reads the official programme page and rewrites data/programme.json.
// Usage: npm run sync   (needs Microsoft Edge or Chrome installed)
import { chromium } from 'playwright-core'
import fs from 'node:fs'

const PAGE = 'https://events.sairam.edu.in/indicon/programme'
const DAYS = { 'Day 1': '2026-12-18', 'Day 2': '2026-12-19', 'Day 3': '2026-12-20' }

let browser
for (const channel of ['msedge', 'chrome']) {
  try { browser = await chromium.launch({ channel }); break } catch { /* try the next one */ }
}
if (!browser) throw new Error('Neither Edge nor Chrome could be started.')

const page = await browser.newPage()
await page.goto(PAGE)
await page.waitForSelector('.pg-card', { timeout: 60000 })
const sessions = []
for (const [label, day] of Object.entries(DAYS)) {
  await page.locator('.pg-days button', { hasText: label }).click()
  await page.waitForFunction((l) => [...document.querySelectorAll('.pg-card')].some((c) => c.innerText.includes(l)), label)
  sessions.push(...await page.evaluate((day) => [...document.querySelectorAll('.pg-card')].map((c) => {
    const metas = [...c.querySelectorAll('.pg-meta')].map((e) => e.innerText)
    const bold = [...c.querySelectorAll('.pg-meta b')].map((b) => b.innerText)
    const [, from, to] = bold[0].match(/(\d\d:\d\d).(\d\d:\d\d)/)
    const [hall, building = '', floor = ''] = bold[1].split(' · ')
    return {
      day, from, to, hall, building, floor,
      track: c.querySelector('.pg-badge.tr')?.innerText || '',
      kind: metas[0],
      title: c.querySelector('h4').innerText.trim(),
      chairs: (metas.find((m) => m.startsWith('Session chairs')) || '').replace('Session chairs: ', ''),
    }
  }), day))
}
await browser.close()
if (sessions.length < 10) throw new Error(`Only ${sessions.length} sessions found; keeping the old file.`)
fs.writeFileSync(new URL('../data/programme.json', import.meta.url), JSON.stringify({ syncedOn: new Date().toISOString(), sessions }, null, 1))
console.log(`${sessions.length} sessions saved.`)
