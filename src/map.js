import * as THREE from 'three'
import { MapControls } from 'three/addons/controls/MapControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'
import glbUrl from './assets/campus.glb?url'
import { METRES } from './geo.js'
import { Hologram, boxGlsl, marker } from './hologram.js'

const ROUTE = 0x2350e6
const UP = 0.13
const rad = THREE.MathUtils.degToRad
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
const at = ([x, y], h = UP) => new THREE.Vector3(x, h, -y)

export class CampusMap {
  constructor(canvas, labelRoot, places, { onPlace, onTap, onUserMove }) {
    Object.assign(this, { canvas, labelRoot, places, onPlace, onTap, onUserMove })
    this.pad = { left: 0, bottom: 0 }
    this.selected = null
    this.queued = false
    this.ready = false

    this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'low-power' })
    this.renderer.shadowMap.enabled = true
    this.renderer.shadowMap.type = THREE.PCFShadowMap
    this.renderer.shadowMap.autoUpdate = false
    this.scene = new THREE.Scene()
    this.camera = new THREE.PerspectiveCamera(32, 1, 1, 600)

    this.controls = new MapControls(this.camera, canvas)
    Object.assign(this.controls, { enableDamping: false, minDistance: 9, maxDistance: 300, maxPolarAngle: rad(74), zoomToCursor: true, screenSpacePanning: false, rotateSpeed: 0.6 })
    this.controls.addEventListener('change', () => this.draw())
    this.controls.addEventListener('start', () => { this.flight = null; this.onUserMove?.() })

    this.scene.add(new THREE.HemisphereLight(0xf6fbff, 0xb9c79a, 1.75))
    const sun = new THREE.DirectionalLight(0xfff0d6, 2.5)
    sun.position.set(-62, 90, 52)
    sun.castShadow = true
    sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { left: -78, right: 78, top: 70, bottom: -70, near: 10, far: 240 })
    sun.shadow.bias = -0.0012
    sun.shadow.normalBias = 0.08
    this.scene.add(sun)

    this.tint = {
      uBox: { value: [0, 1, 2].map(() => new THREE.Vector4()) },
      uRot: { value: [0, 1, 2].map(() => new THREE.Vector2(1, 0)) },
      uBoxes: { value: 0 },
    }
    this.hollow = { value: 0 }
    this.dim = { value: 0 }
    this.dimTo = 0
    this.holo = new Hologram(this.scene, this.tint)
    this.solid = []
    this.tagEls = []
    this.#route()
    this.#puck()
    this.#pins()
    this.#taps()
    this.sizes = new ResizeObserver(() => this.resize())
    this.sizes.observe(canvas)
    this.resize()
  }

  async load() {
    const gltf = await new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(glbUrl)
    gltf.scene.traverse((o) => {
      if (!o.isMesh) return
      const m = o.material
      o.material = new THREE.MeshLambertMaterial({ color: m.color, map: m.map, flatShading: true, side: THREE.DoubleSide, vertexColors: !!o.geometry.attributes.color })
      o.castShadow = o.receiveShadow = true
      this.#shade(o.material, !o.isInstancedMesh)
      if (!o.isInstancedMesh) this.solid.push(o)
    })
    this.scene.add(gltf.scene)
    this.renderer.shadowMap.needsUpdate = true
    this.ready = true
    this.select(this.selected, this.hall)
  }

  // Colours the chosen building inside the one merged campus mesh, or cuts it out for the hologram.
  #shade(mat, building) {
    mat.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, this.tint, { uHollow: this.hollow, uDim: this.dim })
      s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vAt;')
        .replace('#include <project_vertex>', '#include <project_vertex>\nvAt = (modelMatrix * vec4(transformed, 1.)).xyz;')
      s.fragmentShader = s.fragmentShader.replace('#include <common>', `#include <common>
        varying vec3 vAt; uniform float uHollow, uDim; ${boxGlsl}`)
        .replace('#include <color_fragment>', `#include <color_fragment>
        ${building ? `if (inBoxes(vAt)) {
          if (uHollow > .5) discard;
          float l = dot(diffuseColor.rgb, vec3(.3, .59, .11));
          diffuseColor.rgb = mix(vec3(.01, .05, .42), vec3(.34, .52, 1.), smoothstep(.0, .55, l));
        }` : ''}
        diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(.09, .14, .24), uDim);`)
    }
    mat.customProgramCacheKey = () => String(building)
  }

  #route() {
    const line = (color, width, opts) => {
      const l = new Line2(new LineGeometry(), new LineMaterial({ color, linewidth: width, ...opts }))
      l.frustumCulled = false
      this.lines.add(l)
      return l
    }
    this.lines = new THREE.Group()
    this.lines.visible = false
    // Ghost first so the route still reads where a building stands in front of it.
    this.ghost = line(ROUTE, 5, { transparent: true, opacity: 0.38, depthTest: false, dashed: true, dashSize: 0.5, gapSize: 0.35 })
    this.casing = line(0xffffff, 11, { depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 })
    this.stroke = line(ROUTE, 7, { polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
    this.ghost.renderOrder = 1; this.casing.renderOrder = 2; this.stroke.renderOrder = 3
    const dash = { transparent: true, opacity: 0.75, dashed: true, dashSize: 0.28, gapSize: 0.28, depthTest: false }
    this.lead = line(ROUTE, 3.5, dash)
    this.tail = line(ROUTE, 3.5, dash)
    this.scene.add(this.lines)
  }

  // Keep only the part of the route still ahead.
  trim(pts) {
    const flat = pts.flatMap(([x, y]) => [x, UP, -y])
    for (const l of [this.ghost, this.casing, this.stroke]) {
      l.geometry.dispose(); l.geometry = new LineGeometry().setPositions(flat); l.computeLineDistances()
    }
    this.lead.visible = false
    this.draw()
  }

  setRoute(r, from, to) {
    this.lines.visible = !!r
    if (r) {
      const flat = r.pts.flatMap(([x, y]) => [x, UP, -y])
      for (const l of [this.ghost, this.casing, this.stroke]) {
        l.geometry.dispose(); l.geometry = new LineGeometry().setPositions(flat); l.computeLineDistances()
      }
      const link = (l, a, b) => {
        l.visible = !!a && Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.25
        if (!l.visible) return
        l.geometry.dispose(); l.geometry = new LineGeometry().setPositions([a[0], UP, -a[1], b[0], UP, -b[1]]); l.computeLineDistances()
      }
      link(this.lead, from, r.pts[0])
      link(this.tail, to, r.pts.at(-1))
    }
    this.draw()
  }

  #puck() {
    const g = this.puck = new THREE.Group()
    const flat = (geo, color, h, opacity = 1) => {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, side: THREE.DoubleSide }))
      m.rotation.x = -Math.PI / 2; m.position.y = h; m.renderOrder = 10 + h * 10
      return m
    }
    const arrow = (k) => {
      const s = new THREE.Shape()
      s.moveTo(1.25 * k, 0); s.lineTo(-0.85 * k, 0.95 * k); s.lineTo(-0.4 * k, 0); s.lineTo(-0.85 * k, -0.95 * k); s.closePath()
      return new THREE.ShapeGeometry(s)
    }
    this.arrow = new THREE.Group()
    this.arrow.add(flat(arrow(1.42), 0xffffff, 0.02), flat(arrow(1), ROUTE, 0.04))
    this.dot = new THREE.Group()
    this.dot.add(flat(new THREE.CircleGeometry(1, 40), 0xffffff, 0.02), flat(new THREE.CircleGeometry(0.72, 40), ROUTE, 0.04))
    this.halo = flat(new THREE.CircleGeometry(1, 48), ROUTE, 0, 0.16)
    g.add(this.halo, this.arrow, this.dot)
    g.visible = false
    this.scene.add(g)
  }

  // heading in radians, counter-clockwise from east; null shows a plain dot.
  setPuck(p, heading = null, accuracy = 0) {
    this.puck.visible = !!p
    if (p) {
      this.puck.position.copy(at(p, 0.2))
      this.arrow.visible = heading !== null
      this.dot.visible = heading === null
      if (heading !== null) this.arrow.rotation.y = heading
      this.accuracy = accuracy / METRES
    }
    this.draw()
  }

  #pins() {
    this.setPlaces(this.places)
    document.fonts?.ready.then(() => { this.pins.forEach((n) => { n.w = 0 }); this.draw() })
  }

  // Called again when places have been moved.
  setPlaces(places) {
    this.places = places
    for (const n of this.pins ?? []) if (n !== this.lone?.pin) n.b.remove()
    this.pins = [...places.filter((p) => p.top).map((p) => this.#pin(p)), ...(this.lone ? [this.lone.pin] : [])]
    this.draw()
  }

  #pin(p) {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'pin' + (p.venue ? ' venue' : '')
    b.textContent = p.short || p.name
    b.onclick = () => this.onPlace(p.id)
    b.hidden = true
    this.labelRoot.append(b)
    return { p, b, pos: new THREE.Vector3(p.top[0], p.top[2] + 0.2, -p.top[1]), w: 0 }
  }

  // The point at height h under the pointer.
  under(e, h) {
    return this.#ray(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -h), new THREE.Vector3())
  }

  // The point of the model itself under the pointer: a roof, a wall or the ground.
  surface(e) { return this.#ray(e).intersectObjects(this.solid, false)[0]?.point ?? null }

  #ray(e) {
    const r = this.canvas.getBoundingClientRect(), ray = new THREE.Raycaster()
    ray.setFromCamera(new THREE.Vector2(((e.clientX - r.left) / this.w) * 2 - 1, 1 - ((e.clientY - r.top) / this.h) * 2), this.camera)
    return ray
  }

  #taps() {
    let down = null
    this.canvas.addEventListener('pointerdown', (e) => { down = e.isPrimary ? [e.clientX, e.clientY] : null })
    this.canvas.addEventListener('pointerup', (e) => {
      if (!down || Math.hypot(e.clientX - down[0], e.clientY - down[1]) > 8) return
      const hit = this.under(e, this.tapHeight ?? 0)
      if (hit) this.onTap([hit.x, -hit.z], e)
    })
  }

  // hall is set when the destination is a room: its building turns into a hologram.
  select(id, hall = null) {
    this.selected = id
    this.hall = hall
    const place = this.places.find((p) => p.id === id)
    const boxes = place?.boxes || []
    boxes.forEach(([cx, cy, hx, hy, deg], i) => {
      this.tint.uBox.value[i].set(cx, -cy, hx, hy)
      this.tint.uRot.value[i].set(Math.cos(rad(deg)), Math.sin(rad(deg)))
    })
    this.tint.uBoxes.value = boxes.length
    const see = this.ready && hall && place?.levels ? place : null
    this.hollow.value = see ? 1 : 0
    this.holo.show(this.solid, see, hall?.level, hall?.storey && `${hall.storey[0].toUpperCase()}${hall.storey.slice(1)}: ${hall.name}`, hall?.pos, hall?.way ?? true)
    this.tagEls.forEach((t) => t.e.remove())
    this.tagEls = this.holo.tags.map((t) => {
      const e = document.createElement('div')
      e.className = t.on ? 'level on' : 'level'
      e.textContent = t.text
      this.labelRoot.append(e)
      return { ...t, e, w: e.offsetWidth }
    })
    this.draw()
  }

  // Dim the campus so the building glows.
  dusk(on) {
    this.dimTo = on ? 1 : 0
    this.holo.alive = on && !calm
    this.holo.moving = this.holo.alive && !!this.hall?.level
    document.body.classList.toggle('night', on)
    this.draw()
  }

  // Dusk, and a look at the building from the side, where the floors can be told apart.
  floorView(on, ms = 1100) {
    this.dusk(on)
    if (on) {
      const p = this.places.find((q) => q.id === this.selected)
      if (!p?.levels) return this.dusk(false)
      const roof = p.levels.at(-1), pts = []
      for (const [cx, cy, hx, hy, deg] of p.boxes) {
        const c = Math.cos(rad(deg)), s = Math.sin(rad(deg))
        for (const [u, v] of [[hx, hy], [hx, -hy], [-hx, hy], [-hx, -hy]]) {
          const x = cx + u * c - v * s, y = cy + u * s + v * c
          pts.push([x, y, 0], [x, y, roof])
        }
      }
      this.fly(this.fit(pts, { az: rad(p.view), tilt: rad(66), min: 12, margin: 0.7, lift: roof / 2 }), ms)
    }
    this.draw()
  }

  // An open-air venue has no building to highlight, so it gets a pin of its own.
  spot(place) {
    if (this.lone) {
      this.scene.remove(this.lone.mark)
      this.lone.pin.b.remove()
      this.pins = this.pins.filter((n) => n !== this.lone.pin)
      this.lone = null
    }
    if (place) {
      const mark = marker(place.door, 0.06), pin = this.#pin({ ...place, top: [...place.door, 1.5], venue: true })
      mark.scale.setScalar(1.6)
      this.scene.add(mark)
      this.pins.push(pin)
      this.lone = { mark, pin }
    }
    this.draw()
  }

  // Give the graphics memory back when the window around the map closes.
  dispose() {
    this.gone = true
    this.sizes.disconnect()
    this.controls.dispose()
    this.renderer.dispose()
    this.renderer.forceContextLoss()
  }

  setPad(left, bottom) {
    if (this.pad.left === left && this.pad.bottom === bottom) return
    this.pad = { left, bottom }
    this.#lens(this.camera)
    this.draw()
  }

  #lens(cam) {
    cam.aspect = this.w / this.h
    // Shift the picture so the target sits in the middle of the uncovered part of the screen.
    cam.setViewOffset(this.w, this.h, -this.pad.left / 2, this.pad.bottom / 2, this.w, this.h)
  }

  resize() {
    this.w = this.canvas.clientWidth || 1; this.h = this.canvas.clientHeight || 1
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2))
    this.renderer.setSize(this.w, this.h, false)
    this.#lens(this.camera)
    this.draw()
  }

  pose() {
    return { target: this.controls.target.clone(), dist: this.camera.position.distanceTo(this.controls.target), az: this.controls.getAzimuthalAngle(), tilt: this.controls.getPolarAngle() }
  }

  place({ target, dist, az, tilt }, cam = this.camera) {
    cam.position.setFromSphericalCoords(dist, Math.max(tilt, 0.001), az).add(target)
    cam.lookAt(target)
    if (cam === this.camera) { this.controls.target.copy(target); this.controls.update() }
  }

  // Smallest view that keeps every point clear of the panel and screen edges.
  fit(points, { az = this.controls.getAzimuthalAngle(), tilt = rad(42), min = 24, margin = 0.8, lift = 0 } = {}) {
    const box = new THREE.Box3().setFromPoints(points.map((p) => at(p, p[2] ?? 0)))
    const target = box.getCenter(new THREE.Vector3()); target.y = lift
    const cam = this.camera.clone()
    const freeW = this.w - this.pad.left, freeH = this.h - this.pad.bottom
    const fits = (dist) => {
      this.place({ target, dist, az, tilt }, cam)
      this.#lens(cam); cam.updateMatrixWorld()
      return points.every((p) => {
        const v = at(p, p[2] ?? 0).project(cam)
        const x = (v.x + 1) / 2 * this.w - this.pad.left, y = (1 - v.y) / 2 * this.h
        return Math.abs(x / freeW - 0.5) < margin / 2 && Math.abs(y / freeH - 0.53) < margin / 2
      })
    }
    let lo = min, hi = 290
    if (fits(lo)) hi = lo
    else for (let i = 0; i < 14; i++) { const m = (lo + hi) / 2; if (fits(m)) hi = m; else lo = m }
    return { target, dist: hi, az, tilt }
  }

  fly(to, ms = 800) {
    const from = this.pose()
    to.az = from.az + Math.atan2(Math.sin(to.az - from.az), Math.cos(to.az - from.az))
    if (calm || !this.ready || !ms) { this.place(to); this.flight = null } else this.flight = { from, to, t0: performance.now(), ms }
    this.draw()
  }

  overview(ms) {
    // Campus minus the far lake side: the halls are all in the east half.
    this.fly(this.fit([[2, 18], [2, -34], [46, -34], [46, 18]], { az: rad(-14), tilt: rad(40), margin: 0.98 }), ms)
  }

  follow(p, az, k = 1) {
    this.flight = null
    const now = this.pose()
    const goal = { target: at(p, 0), dist: 25, az: az ?? now.az, tilt: rad(46) }
    const d = Math.atan2(Math.sin(goal.az - now.az), Math.cos(goal.az - now.az))
    this.place({
      target: now.target.lerp(goal.target, Math.min(1, k * 3)), dist: now.dist + (goal.dist - now.dist) * k,
      az: now.az + d * k, tilt: now.tilt + (goal.tilt - now.tilt) * k,
    })
    this.draw()
  }

  draw() {
    if (this.queued || this.gone) return
    this.queued = true
    requestAnimationFrame((t) => this.#frame(t))
  }

  #frame(t) {
    this.queued = false
    if (this.gone) return
    if (this.flight) {
      const { from, to, t0, ms } = this.flight
      const k = Math.min(1, Math.max(0, (t - t0) / ms)), e = k < 0.5 ? 4 * k ** 3 : 1 - (2 - 2 * k) ** 3 / 2
      this.place({ target: from.target.clone().lerp(to.target, e), dist: from.dist * (to.dist / from.dist) ** e, az: from.az + (to.az - from.az) * e, tilt: from.tilt + (to.tilt - from.tilt) * e })
      if (k >= 1) this.flight = null
      else this.draw()
    }
    const c = this.controls.target
    const cx = THREE.MathUtils.clamp(c.x, -56, 56), cz = THREE.MathUtils.clamp(c.z, -50, 46)
    if (cx !== c.x || cz !== c.z) { this.camera.position.x += cx - c.x; this.camera.position.z += cz - c.z; c.x = cx; c.z = cz }
    this.camera.updateMatrixWorld()
    if (Math.abs(this.dimTo - this.dim.value) > 0.005) {
      this.dim.value = calm ? this.dimTo : this.dim.value + (this.dimTo - this.dim.value) * 0.09
      this.draw()
    } else this.dim.value = this.dimTo
    if (this.holo.alive && this.holo.group.visible) { this.holo.tick(t / 1000); this.draw() }
    if (this.puck.visible) {
      const s = this.camera.position.distanceTo(this.puck.position) * (this.arrow.visible ? 0.0165 : 0.0115)
      this.arrow.scale.setScalar(s); this.dot.scale.setScalar(s)
      this.halo.scale.setScalar(Math.max(this.accuracy, 0.001))
    }
    this.renderer.render(this.scene, this.camera)
    this.#layout()
    this.onFrame?.(this.controls.getAzimuthalAngle())
  }

  // Floor numbers up the right-hand edge of the hologram. Returns the space they take.
  #floors(top) {
    const taken = [], v = new THREE.Vector3()
    const near = this.camera.position.distanceTo(this.controls.target) < 62
    const tags = [...this.tagEls].sort((a, b) => b.on - a.on)
    for (const t of tags) {
      let x = -1e9, y = 0
      for (const p of t.at) {
        v.copy(p).project(this.camera)
        const sx = (v.x + 1) / 2 * this.w
        if (sx > x) { x = sx; y = (1 - v.y) / 2 * this.h }
      }
      x = Math.min(x + 8, this.w - t.w - 8)
      const b = [x - 2, y - 13, x + t.w + 2, y + 13]
      const show = this.ready && (t.on || near) && b[0] > this.pad.left && b[1] > top - 4 && b[3] < this.h - this.pad.bottom
        && !taken.some((o) => o[2] > b[0] && o[0] < b[2] && o[1] < b[3] && o[3] > b[1])
      t.e.style.visibility = show ? 'visible' : 'hidden'
      if (!show) continue
      t.e.style.transform = `translate(${Math.round(x)}px,${Math.round(y - 13)}px)`
      taken.push(b)
    }
    return taken
  }

  #layout() {
    const top = this.topInset || 12
    const boxes = this.#floors(top)
    // Nothing may cover the arrows while something is being moved.
    if (this.clear) {
      const v = this.clear.clone().project(this.camera), x = (v.x + 1) / 2 * this.w, y = (1 - v.y) / 2 * this.h
      boxes.push([x - 100, y - 130, x + 100, y + 70])
    }
    const rank = ({ p }) => (p.id === this.selected ? 8 : 0) + (p.id === this.origin ? 6 : 0) + (p.venue ? 3 : 0) + (p.start ? 1 : 0)
    const order = [...this.pins].sort((a, b) => rank(b) - rank(a))
    const far = this.camera.position.distanceTo(this.controls.target) > 95
    for (const n of order) {
      const r = rank(n)
      const v = n.pos.clone().project(this.camera)
      const x = (v.x + 1) / 2 * this.w, y = (1 - v.y) / 2 * this.h
      // With a pin on the exact spot, the building's own label would only cover it.
      const covers = n.p.id === this.hidden || (n.p.id === this.selected && !n.p.open && this.pinned)
      let show = !covers && this.ready && v.z < 1 && !(far && r < 1 && !this.allPins) && !(this.quiet && r < 3)
      if (show) {
        if (!n.w) { n.b.hidden = false; n.w = n.b.offsetWidth }
        const b = [x - n.w / 2 - 3, y - 42, x + n.w / 2 + 3, y + 2]
        show = b[0] > this.pad.left + 2 && b[2] < this.w - 2 && b[1] > top && b[3] < this.h - this.pad.bottom
          && !(b[2] > this.w - (b[1] < top + 54 ? this.toolWidth || 62 : 62) && b[1] < top + 112)
          && !boxes.some((o) => o[2] > b[0] && o[0] < b[2] && o[1] < b[3] && o[3] > b[1])
        if (show) boxes.push(b)
      }
      if (n.b.hidden === show) n.b.hidden = !show
      if (show) {
        n.b.style.transform = `translate(${Math.round(x - n.w / 2)}px,${Math.round(y - 40)}px)`
        n.b.classList.toggle('on', n.p.id === this.selected)
      }
    }
  }
}
