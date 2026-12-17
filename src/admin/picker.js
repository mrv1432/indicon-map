// The 3D window. Two jobs: put a venue on a floor of a building (show), or move one point of a place (aim).
// Whatever building the thing being moved is in turns into a glowing hologram.
import * as THREE from 'three'
import { TransformControls } from 'three/addons/controls/TransformControls.js'
import { CampusMap } from '../map.js'
import { marker } from '../hologram.js'
import { floorName, within } from '../content.js'

const { clamp, degToRad: rad } = THREE.MathUtils
const round = (p) => p.map((v) => Math.round(v * 100) / 100)
const LOOSE = 0.8 // a venue sticks to its building until it is pulled this far out, about 7 m
const TINTS = { top: 0xe0263c, door: 0x12915a, shaft: 0x8b3fe0 }
export const POINTS = { top: 'Pin', door: 'Entrance', shaft: 'Lift or stairs' }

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
  // onLabel replaces what a tap on a name does; onSettle runs after each finished change.
  constructor(root, places, onChange, { onLabel, onSettle, onAim, onPoint } = {}) {
    root.innerHTML = `<canvas tabindex="0" aria-label="3D campus map. Tap a building, then tap the floor or drag the arrows to place the venue."></canvas><div class="labels"></div>
      <div class="floors" hidden></div><button class="whole" type="button">Whole campus</button><p class="hint" aria-live="polite"></p><p class="loading">Loading the 3D campus…</p>`
    Object.assign(this, { root, onChange, onSettle, onAim, onPoint, spot: null, value: { place: null, level: 0, pos: null }, edit: false, name: '' })
    const canvas = root.querySelector('canvas')
    this.map = new CampusMap(canvas, root.querySelector('.labels'), places, {
      onPlace: (id) => { if (onLabel) onLabel(id); else if (this.edit) this.choose(id) },
      onTap: (p, e) => this.#tap(p, e),
    })
    this.map.allPins = true
    this.anchor = new THREE.Object3D()
    this.anchor.add(marker([0, 0], 0))
    // The three points of a place, and a plumb line from its pin to the ground.
    this.marks = Object.fromEntries(Object.entries(TINTS).map(([k, tint]) => [k, marker([0, 0], 0, tint)]))
    this.plumb = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 8).translate(0, 0.5, 0), new THREE.MeshBasicMaterial({ color: TINTS.top, depthTest: false, transparent: true, opacity: 0.8 }))
    this.plumb.renderOrder = 9
    this.map.scene.add(this.anchor, this.plumb, ...Object.values(this.marks))
    const g = this.gizmo = new TransformControls(this.map.camera, canvas)
    g.setSize(root.clientWidth < 700 ? 1.4 : 1.05)
    this.map.scene.add(g.getHelper())
    g.addEventListener('change', () => this.map.draw())
    g.addEventListener('dragging-changed', (e) => { this.map.controls.enabled = !e.value; e.value ? this.#grab() : this.#settle() })
    g.addEventListener('objectChange', () => this.#dragged())
    root.querySelector('.whole').onclick = () => this.overview()
    root.querySelector('.floors').onclick = (e) => { const b = e.target.closest('button'); if (b) this.put({ level: +b.dataset.level }) }
    this.map.load().then(() => { root.querySelector('.loading').remove(); this.#draw(); this.look(0) })
      .catch((e) => { console.error(e); root.querySelector('.loading').textContent = 'The 3D campus could not load. Choose the building and floor from the lists instead.' })
  }

  get places() { return this.map.places }
  get place() { return this.places.find((p) => p.id === this.value.place) ?? null }
  get floorY() { return this.place?.levels ? Math.max(this.place.levels[this.value.level] ?? 0, 0.16) : 0.1 }

  // Show a venue. edit turns on the arrows.
  show(value, { edit = false, name = '' } = {}) {
    const moved = value.place !== this.value.place || edit !== this.edit || !this.shown || !!this.spot
    this.spot = null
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
    this.onSettle?.()
  }

  choose(id) {
    let p = this.places.find((q) => q.id === id)
    if (!p) return
    // A place added inside a building stands for that building.
    if (p.added && p.boxes) { p = this.places.find((q) => !q.added && q.boxes === p.boxes) ?? p; id = p.id }
    if (id === this.value.place) return this.look()
    this.put({ place: id, level: 0, pos: p.boxes ? round(clampTo(p, p.shaft ?? p.door)) : p.door, guess: true })
  }

  openAir() {
    const c = this.map.controls.target
    this.put({ place: null, level: 0, pos: round([clamp(c.x, -50, 52), clamp(-c.z, -42, 48)]), guess: false })
    this.look()
  }

  // Put the arrows on one point of a place: its pin (top), its entrance (door) or its lift or stairs (shaft).
  aim(place, which, { look = true } = {}) {
    this.spot = { place, which }
    this.edit = true
    this.value = { place: null, level: 0, pos: null }
    this.#draw()
    if (look) this.look()
  }

  // Nothing chosen: the whole campus with every name on it.
  rest() { this.spot = null; this.shown = false; this.edit = false; this.name = null; this.value = { place: null, level: 0, pos: null }; this.#draw(); this.overview() }

  // The building the point being moved is in, or else the building of the place itself.
  get glowing() {
    const { place, which } = this.spot, p = place[which]
    return within(p, place) ? place : this.places.find((q) => within(p, q)) ?? (place.boxes ? place : null)
  }

  dispose() { this.gizmo.dispose(); this.map.dispose() }

  overview() { this.map.floorView(false); this.map.overview() }

  look(ms = 900) {
    if (!this.map.ready) return
    const place = this.spot ? this.glowing : this.place, pos = this.spot ? this.spot.place[this.spot.which] : this.value.pos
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
    const { spot } = this
    this.plumb.visible = !!spot
    for (const [k, m] of Object.entries(this.marks)) m.visible = !!spot && k !== spot.which && !!spot.place[k]
    this.anchor.children[0].children.slice(0, 2).forEach((m) => m.material.color.set(TINTS[spot?.which ?? 'top']))
    this.map.hidden = spot?.place.id ?? null
    if (spot) this.#drawSpot()
    else this.#drawVenue()
    this.map.clear = this.gizmo.object ? this.anchor.position : null
    this.map.draw()
  }

  #drawSpot() {
    const { map, spot: { place, which } } = this, p = place[which]
    this.#glow()
    map.pinned = false
    map.holo.rider.visible = false
    map.tapHeight = 0.1
    this.anchor.visible = true
    this.anchor.position.set(p[0], which === 'top' ? p[2] : 0.16, -p[1])
    this.gizmo.attach(this.anchor)
    this.gizmo.showY = which === 'top'
    this.#marks()
    this.root.querySelector('.floors').hidden = true
    this.root.querySelector('.hint').textContent = which === 'top' ? 'Drag the arrows or tap the spot. The green arrow moves the pin up and down'
      : which === 'door' ? 'Drag the arrows or tap where people go in. Directions lead here' : 'Drag the arrows or tap where the lift or stairs are'
  }

  #glow() {
    const b = this.glowing, { place } = this.spot, key = `${b?.id}/${b === place}/${JSON.stringify(b?.boxes)}`
    if (this.lit === key && this.map.hall) return this.map.holo.path(b, null)
    this.lit = key
    this.map.select(b?.id ?? null, b?.levels ? { level: null, way: b === place } : null)
    this.map.dusk(!!b?.levels)
  }

  #marks() {
    const { place } = this.spot
    for (const [k, m] of Object.entries(this.marks)) if (place[k]) m.position.set(place[k][0], k === 'top' ? place[k][2] : 0.16, -place[k][1])
    this.plumb.position.set(place.top[0], 0.1, -place.top[1])
    this.plumb.scale.y = Math.max(0.01, place.top[2] - 0.1)
  }

  #drawVenue() {
    this.lit = null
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
    if (this.spot) return this.#tapSpot(e)
    const { place } = this
    if (place?.boxes && within(p, place, 0.2)) return this.put({ pos: round(clampTo(place, p)), guess: false })
    const g = this.map.surface(e), ground = g && [g.x, -g.z]
    if (!ground) return
    const other = this.places.find((q) => within(ground, q, 0.1))
    if (other && other !== place) this.choose(other.id)
    else if (!place && this.value.pos && Math.abs(ground[0]) < 56 && Math.abs(ground[1] - 3) < 48) this.put({ pos: round(ground), guess: false })
  }

  #tapSpot(e) {
    const { map, spot: { place, which } } = this, r = map.canvas.getBoundingClientRect()
    // A tap on one of the other two markers picks that one up.
    for (const [k, m] of Object.entries(this.marks)) {
      if (!m.visible) continue
      const v = m.position.clone().setY(m.position.y + 0.5).project(map.camera)
      if (Math.hypot((v.x + 1) / 2 * r.width + r.left - e.clientX, (1 - v.y) / 2 * r.height + r.top - e.clientY) < 24) return this.onAim?.(k)
    }
    const g = which === 'top' ? map.surface(e) : map.under(e, 0.1)
    if (!g || Math.abs(g.x) > 56 || Math.abs(-g.z - 3) > 48) return
    const was = this.glowing?.boxes
    this.#move([g.x, -g.z, which === 'top' ? Math.max(g.y, 0.3) : 0])
    this.#draw()
    if (this.glowing?.boxes !== was) this.look()
    this.onSettle?.()
  }

  // Hands the new position over and takes back the place as it is now: its pin may have changed building.
  #move([x, y, h]) {
    const { spot } = this, { which } = spot
    let p = [clamp(x, -56, 56), clamp(y, -45, 51)]
    if (which === 'shaft') p = clampTo(spot.place, p)
    spot.place = this.onPoint(which, round(which === 'top' ? [...p, clamp(h, 0.2, 12)] : p))
  }

  #grab() { this.held = this.spot ? this.glowing?.boxes : this.value.place }

  #draggedSpot() {
    const a = this.anchor.position, { spot } = this
    this.#move([a.x, -a.z, a.y])
    const p = spot.place[spot.which]
    a.set(p[0], spot.which === 'top' ? p[2] : 0.16, -p[1])
    this.#glow()
    this.#marks()
  }

  // Which building a venue is in while it is being pulled about; null is open air.
  #hold(p) {
    const { place } = this
    if (place?.boxes && within(p, place)) return place
    return this.places.find((q) => within(p, q)) ?? (place?.boxes && within(p, place, LOOSE) ? place : null)
  }

  #dragged() {
    if (this.spot) return this.#draggedSpot()
    const { value } = this, a = this.anchor.position, free = [clamp(a.x, -56, 56), clamp(-a.z, -45, 51)], place = this.#hold(free)
    if ((place?.id ?? null) !== value.place) {
      const { y } = a
      Object.assign(value, { place: place?.id ?? null, level: place?.levels ? Math.min(value.level, place.levels.length - 2) : 0, pos: round(place ? clampTo(place, free) : free), guess: false })
      this.#draw()
      this.map.dusk(!!place)
      a.set(free[0], y, -free[1])
    }
    const p = place ? clampTo(place, free) : free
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
  // Anything that ended up in another building is shown from that building's best side.
  #settle() {
    if (!this.spot) { this.anchor.position.y = this.floorY; this.map.tapHeight = this.floorY }
    this.map.draw()
    if ((this.spot ? this.glowing?.boxes : this.value.place) !== this.held) this.look()
    this.onSettle?.()
  }
}
