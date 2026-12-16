// The 3D window: choose a building, a floor and the exact spot, by tapping or by dragging the arrows.
import * as THREE from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { CampusMap } from '../map.js'
import { marker } from '../hologram.js'
import { within } from '../nav.js'
import { floorName } from '../content.js'

const { clamp, degToRad: rad } = THREE.MathUtils
const round = (p) => p.map((v) => Math.round(v * 100) / 100)

// Nearest point inside the building's outline.
function clampTo(place, p) {
  let best = null, bd = Infinity
  for (const [cx, cy, hx, hy, deg] of place.boxes) {
    const c = Math.cos(rad(deg)), s = Math.sin(rad(deg)), x = p[0] - cx, y = p[1] - cy
    const u = clamp(x * c + y * s, 0.15 - hx, hx - 0.15), v = clamp(-x * s + y * c, 0.15 - hy, hy - 0.15)
    const q = [cx + u * c - v * s, cy + u * s + v * c], d = Math.hypot(q[0] - p[0], q[1] - p[1])
    if (d < bd) { bd = d; best = q }
  }
  return best
}

export class Picker {
  constructor(root, places, onChange) {
    root.innerHTML = `<canvas tabindex="0" aria-label="3D campus map. Tap a building, then tap the floor or drag the arrows to place the venue."></canvas><div class="labels"></div>
      <div class="floors" hidden></div><button class="whole" type="button">Whole campus</button><p class="hint" aria-live="polite"></p><p class="loading">Loading the 3D campus…</p>`
    Object.assign(this, { root, places, onChange, value: { place: null, level: 0, pos: null }, edit: false, name: '' })
    const canvas = root.querySelector('canvas')
    this.map = new CampusMap(canvas, root.querySelector('.labels'), places, {
      onPlace: (id) => { if (this.edit) this.choose(id) },
      onTap: (p, e) => this.#tap(p, e),
    })
    this.map.allPins = true
    this.anchor = new THREE.Object3D()
    this.anchor.add(marker([0, 0], 0))
    this.map.scene.add(this.anchor)
    const g = this.gizmo = new TransformControls(this.map.camera, canvas)
    g.setSize(root.clientWidth < 700 ? 1.4 : 1.05)
    this.map.scene.add(g.getHelper())
    g.addEventListener('change', () => this.map.draw())
    g.addEventListener('dragging-changed', (e) => { this.map.controls.enabled = !e.value; if (!e.value) this.#settle() })
    g.addEventListener('objectChange', () => this.#dragged())
    root.querySelector('.whole').onclick = () => this.overview()
    root.querySelector('.floors').onclick = (e) => { const b = e.target.closest('button'); if (b) this.put({ level: +b.dataset.level }) }
    this.map.load().then(() => { root.querySelector('.loading').remove(); this.#draw(); this.look(0) })
      .catch((e) => { console.error(e); root.querySelector('.loading').textContent = 'The 3D campus could not load. Choose the building and floor from the lists instead.' })
  }

  get place() { return this.places.find((p) => p.id === this.value.place) ?? null }
  get floorY() { return this.place?.levels ? Math.max(this.place.levels[this.value.level] ?? 0, 0.16) : 0.1 }

  // Show a venue. edit turns on the arrows.
  show(value, { edit = false, name = '' } = {}) {
    const moved = value.place !== this.value.place || edit !== this.edit || !this.shown
    this.value = { place: value.place ?? null, level: value.level ?? 0, pos: value.pos ?? null, guess: value.guess }
    Object.assign(this, { edit, name, shown: true })
    this.#draw()
    if (moved || !edit) this.look()
  }

  // A change made by the person, here or in the form beside the window.
  put(change) {
    const before = this.value.place
    Object.assign(this.value, change)
    if (this.place?.levels) this.value.level = Math.min(this.value.level, this.place.levels.length - 2)
    this.#draw()
    if (this.value.place !== before) this.look()
    this.onChange({ ...this.value })
  }

  choose(id) {
    const p = this.places.find((q) => q.id === id)
    if (!p) return
    if (id === this.value.place) return this.look()
    this.put({ place: id, level: 0, pos: p.boxes ? round(clampTo(p, p.shaft ?? p.door)) : p.door, guess: true })
  }

  openAir() {
    const c = this.map.controls.target
    this.put({ place: null, level: 0, pos: round([clamp(c.x, -50, 52), clamp(-c.z, -42, 48)]), guess: false })
    this.look()
  }

  overview() { this.map.floorView(false); this.map.overview() }

  look(ms = 900) {
    if (!this.map.ready) return
    const { place } = this, { pos } = this.value
    if (place?.levels) {
      this.map.floorView(true, ms)
      if (this.edit) this.map.holo.moving = false
    } else {
      this.map.floorView(false)
      const c = pos ?? place?.door
      if (c) this.map.fly(this.map.fit([[c[0] - 8, c[1] - 8], [c[0] + 8, c[1] + 8]], { az: rad(-14) }), ms)
      else this.map.overview(ms)
    }
  }

  #draw() {
    const { map, place, value, edit } = this, { pos } = value
    const hall = place?.levels && this.name !== null ? { level: value.level, storey: floorName(value.level), name: this.name || 'New venue', pos: edit ? null : pos } : null
    map.pinned = !!pos
    map.select(place?.id ?? null, hall)
    map.holo.rider.visible = !edit
    map.tapHeight = edit ? this.floorY : 0
    this.anchor.visible = !!pos && (edit || !hall)
    if (pos) this.anchor.position.set(pos[0], this.floorY, -pos[1])
    if (edit && pos) {
      this.gizmo.attach(this.anchor)
      this.gizmo.showY = place?.levels?.length > 2
    } else this.gizmo.detach()
    map.draw()
    const floors = this.root.querySelector('.floors'), n = (place?.levels?.length ?? 0) - 1
    floors.hidden = !edit || n < 2
    floors.innerHTML = n < 2 ? '' : Array.from({ length: n }, (_, i) => n - 1 - i).map((i) => `<button type="button" data-level="${i}" aria-pressed="${i === value.level}" aria-label="${floorName(i)}">${i || 'G'}</button>`).join('')
    this.root.querySelector('.hint').textContent = !edit ? ''
      : !pos ? 'Tap a building to begin, or choose one from the list'
        : place?.levels?.length > 2 ? 'Tap the yellow floor or drag the arrows. The green arrow changes the floor'
          : 'Tap the spot, or drag the arrows'
  }

  #tap(p, e) {
    if (!this.edit || this.gizmo.axis || this.gizmo.dragging) return
    const { place } = this
    if (place?.boxes && within(p, place, 0.2)) return this.put({ pos: round(clampTo(place, p)), guess: false })
    const g = this.map.surface(e), ground = g && [g.x, -g.z]
    if (!ground) return
    const other = this.places.find((q) => within(ground, q, 0.1))
    if (other && other !== place) this.choose(other.id)
    else if (!place && this.value.pos && Math.abs(ground[0]) < 56 && Math.abs(ground[1] - 3) < 48) this.put({ pos: round(ground), guess: false })
  }

  #dragged() {
    const { place, value } = this, a = this.anchor.position
    const p = place?.boxes ? clampTo(place, [a.x, -a.z]) : [clamp(a.x, -56, 56), clamp(-a.z, -45, 51)]
    a.x = p[0]; a.z = -p[1]
    if (value.pos[0] !== round(p)[0] || value.pos[1] !== round(p)[1]) value.guess = false
    value.pos = round(p)
    if (place?.levels) {
      a.y = clamp(a.y, 0.16, place.levels.at(-1))
      const level = place.levels.slice(0, -1).reduce((best, y, i, all) => Math.abs(y - a.y) < Math.abs(all[best] - a.y) ? i : best, 0)
      if (level !== value.level) {
        value.level = level
        const { y } = a
        this.#draw()
        a.y = y
      }
    } else a.y = this.floorY
    this.onChange({ ...value })
  }

  // Let go between two floors: drop onto the nearest one.
  #settle() { this.anchor.position.y = this.floorY; this.map.tapHeight = this.floorY; this.map.draw() }
}
