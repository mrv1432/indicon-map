// The destination building as a see-through hologram with the right floor lit.
// It is cut out of the campus mesh by the place's boxes, so there is no second model to download.
import * as THREE from 'three'
import { Line2 } from 'three/addons/lines/Line2.js'
import { LineGeometry } from 'three/addons/lines/LineGeometry.js'
import { LineMaterial } from 'three/addons/lines/LineMaterial.js'

const FLOOR = 0xffc629
const GLASS = 0x8fc2ff
export const GROUND = 0.14 // roads and lawns below this stay part of the campus

// Which box a point is in; shared by the campus shader (cuts the hole) and the hologram (fills it).
export const boxGlsl = `
  uniform vec4 uBox[3]; uniform vec2 uRot[3]; uniform int uBoxes;
  bool inBoxes(vec3 p) {
    if (p.y < ${GROUND}) return false;
    for (int i = 0; i < 3; i++) {
      if (i >= uBoxes) break;
      vec2 d = p.xz - uBox[i].xy, r = uRot[i];
      vec2 q = abs(vec2(d.x * r.x - d.y * r.y, d.x * r.y + d.y * r.x));
      if (q.x < uBox[i].z && q.y < uBox[i].w) return true;
    }
    return false;
  }`

// Distance on the ground to the building's outline: below zero inside, above zero outside.
const awayGlsl = `
  float away(vec3 p) {
    float best = 1e3;
    for (int i = 0; i < 3; i++) {
      if (i >= uBoxes) break;
      vec2 d = p.xz - uBox[i].xy, r = uRot[i];
      vec2 q = abs(vec2(d.x * r.x - d.y * r.y, d.x * r.y + d.y * r.x)) - uBox[i].zw;
      best = min(best, length(max(q, 0.)) + min(max(q.x, q.y), 0.));
    }
    return best;
  }`
const GLOW = 3.2 // how far the light spills over the ground

// A pin standing on the floor, its tip on the spot.
export function marker([x, y], h, tint = 0xe0263c) {
  const g = new THREE.Group(), mat = (color) => new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true })
  const cone = new THREE.Mesh(new THREE.ConeGeometry(0.2, 0.5, 24).rotateX(Math.PI), mat(tint)); cone.position.y = 0.25
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.26, 24, 16), mat(tint)); head.position.y = 0.6
  const eye = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), mat(0xffffff)); eye.position.y = 0.6
  g.add(cone, head, eye)
  g.children.forEach((c, i) => { c.renderOrder = 10 + i })
  g.position.set(x, h, -y)
  return g
}

export class Hologram {
  constructor(scene, boxes) {
    this.group = new THREE.Group()
    this.group.visible = false
    scene.add(this.group)
    this.plates = {}
    this.shells = {}
    this.uniforms = { ...boxes, uTime: { value: 0 }, uLow: { value: 0 }, uHigh: { value: 1 }, uRoof: { value: 1 } }
    this.shell = new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec3 vAt; void main() { vAt = position; gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.); }',
      fragmentShader: `varying vec3 vAt; uniform float uTime, uLow, uHigh; ${boxGlsl}
        void main() {
          if (!inBoxes(vAt)) discard;
          vec3 n = normalize(cross(dFdx(vAt), dFdy(vAt)));
          float edge = 1. - abs(dot(n, normalize(cameraPosition - vAt)));
          float scan = .5 + .5 * sin(vAt.y * 46. - uTime * 2.4);
          bool lit = vAt.y >= uLow && vAt.y < uHigh;
          vec3 c = lit ? vec3(1., .56, .03) : mix(vec3(.05, .2, .95), vec3(.3, .68, 1.), edge);
          float a = lit ? .34 + .12 * scan : (vAt.y >= uHigh ? .045 : .075) + .12 * edge * edge + .035 * scan;
          gl_FragColor = vec4(c, a);
          #include <colorspace_fragment>
        }`,
    })
    this.rider = new THREE.Mesh(
      new THREE.RingGeometry(0.22, 0.42, 40).rotateX(-Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, depthTest: false, side: THREE.DoubleSide }),
    )
    this.rider.renderOrder = 9
    this.group.add(this.rider)
    this.way = [[0xffffff, 8, 7], [0x2350e6, 5, 8]].map(([color, linewidth, order]) => {
      const l = new Line2(new LineGeometry(), new LineMaterial({ color, linewidth, depthTest: false, transparent: true }))
      l.renderOrder = order
      l.frustumCulled = false
      return l
    })
    this.pin = marker([0, 0], 0)
    this.group.add(...this.way, this.pin)
    this.#light()
  }

  // The glow: light spilling over the ground and rising along the walls, gold at the floor to go to.
  #light() {
    const mat = (fragmentShader) => new THREE.ShaderMaterial({
      uniforms: this.uniforms, transparent: true, depthWrite: false, depthTest: false, side: THREE.DoubleSide, fragmentShader,
      vertexShader: 'varying vec3 vAt; void main() { vec4 p = modelMatrix * vec4(position, 1.); vAt = p.xyz; gl_Position = projectionMatrix * viewMatrix * p; }',
    })
    const pulse = 'float pulse = .86 + .14 * sin(uTime * 2.1);'
    this.halo = new THREE.Mesh(new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), mat(`varying vec3 vAt; uniform float uTime; ${boxGlsl} ${awayGlsl}
      void main() {
        float d = away(vAt); ${pulse}
        float a = d < 0. ? .30 : .80 * pow(max(0., 1. - d / ${GLOW.toFixed(1)}), 2.4);
        a += .55 * (1. - smoothstep(0., .16, abs(d)));
        gl_FragColor = vec4(mix(vec3(.10, .40, 1.), vec3(.55, .88, 1.), 1. - smoothstep(0., .5, abs(d))), a * pulse);
        #include <colorspace_fragment>
      }`))
    this.halo.renderOrder = 3
    this.wallMat = mat(`varying vec3 vAt; uniform float uTime, uLow, uHigh, uRoof; ${boxGlsl} ${awayGlsl}
      void main() {
        if (away(vAt) < .04) discard;
        ${pulse}
        float up = vAt.y / uRoof, mid = (uLow + uHigh) * .5, span = max(.01, (uHigh - uLow) * .5);
        float lit = 1. - smoothstep(.5, 1.35, abs(vAt.y - mid) / span);
        float a = .05 + .20 * pow(1. - up, 2.) + .30 * (1. - smoothstep(0., .06, abs(uRoof - vAt.y)));
        gl_FragColor = vec4(mix(vec3(.30, .72, 1.), vec3(1., .74, .2), lit), (a + .30 * lit) * pulse);
        #include <colorspace_fragment>
      }`)
    this.walls = new THREE.Group()
    this.group.add(this.halo, this.walls)
  }

  #shine({ boxes, levels }) {
    const roof = levels.at(-1), reach = Math.max(...boxes.map(([, , hx, hy]) => Math.hypot(hx, hy))) + GLOW
    const xs = boxes.map((b) => b[0]), ys = boxes.map((b) => b[1]), mid = (v) => (Math.min(...v) + Math.max(...v)) / 2
    this.halo.position.set(mid(xs), 0.13, -mid(ys))
    this.halo.scale.set(Math.max(...xs) - Math.min(...xs) + reach * 2, 1, Math.max(...ys) - Math.min(...ys) + reach * 2)
    this.uniforms.uRoof.value = roof
    this.walls.traverse((w) => w.geometry?.dispose())
    this.walls.clear()
    for (const [cx, cy, hx, hy, deg = 0] of boxes) {
      const g = new THREE.Group(), x = hx + 0.07, z = hy + 0.07
      g.position.set(cx, roof / 2, -cy)
      g.rotation.y = deg * Math.PI / 180
      for (const [w, px, pz, turn] of [[x, 0, z, 0], [x, 0, -z, 0], [z, x, 0, Math.PI / 2], [z, -x, 0, Math.PI / 2]]) {
        const m = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, roof).rotateY(turn).translate(px, 0, pz), this.wallMat)
        m.renderOrder = 6
        m.frustumCulled = false
        g.add(m)
      }
      this.walls.add(g)
    }
  }

  // In at the door, across to the lift or stairs, and up. Where exactly the lift stands is indicative.
  path({ door, shaft, levels }, level, spot = null) {
    const y = Math.max(levels[level ?? 0], 0.16) + 0.05
    const pts = [door[0], 0.16, -door[1], shaft[0] + 0.001, 0.16, -shaft[1]]
    if (level) pts.push(shaft[0], y, -shaft[1])
    if (spot) pts.push(spot[0], y, -spot[1])
    for (const l of this.way) { l.geometry.dispose(); l.geometry = new LineGeometry().setPositions(pts) }
    this.pin.visible = !!spot
    if (spot) this.pin.position.set(spot[0], y, -spot[1])
    this.ride = { x: shaft[0], z: -shaft[1], from: 0.2, to: y + 0.01 }
  }

  // Triangles of the campus mesh that touch the building; the shader trims them to the box exactly.
  #cut(meshes, place) {
    const out = [], v = [0, 1, 2].map(() => new THREE.Vector3())
    const rects = place.boxes.map(([cx, cy, hx, hy, deg]) => {
      const c = Math.abs(Math.cos(deg * Math.PI / 180)), s = Math.abs(Math.sin(deg * Math.PI / 180))
      const w = hx * c + hy * s, h = hx * s + hy * c
      return [cx - w, cx + w, -cy - h, -cy + h]
    })
    for (const m of meshes) {
      m.updateWorldMatrix(true, false)
      const { index, attributes: { position } } = m.geometry
      for (let i = 0; i < index.count; i += 3) {
        for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(position, index.getX(i + k)).applyMatrix4(m.matrixWorld)
        const [a, b, c] = v
        if (Math.max(a.y, b.y, c.y) < GROUND) continue
        const x0 = Math.min(a.x, b.x, c.x), x1 = Math.max(a.x, b.x, c.x), z0 = Math.min(a.z, b.z, c.z), z1 = Math.max(a.z, b.z, c.z)
        if (rects.some((r) => x1 > r[0] && x0 < r[1] && z1 > r[2] && z0 < r[3])) for (const p of v) out.push(p.x, p.y, p.z)
      }
    }
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3))
    const mesh = new THREE.Mesh(g, this.shell)
    mesh.renderOrder = 5
    mesh.frustumCulled = false
    return mesh
  }

  #plate([cx, cy, hx, hy, deg = 0], y, lit) {
    const g = new THREE.Group()
    g.position.set(cx, y, -cy)
    g.rotation.y = deg * Math.PI / 180
    const flat = new THREE.PlaneGeometry(hx * 2, hy * 2).rotateX(-Math.PI / 2)
    const fill = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ color: lit ? FLOOR : 0x2f6dff, transparent: true, opacity: lit ? 0.6 : 0.06, depthTest: false, depthWrite: false, side: THREE.DoubleSide }))
    const rim = new THREE.LineSegments(new THREE.EdgesGeometry(flat), new THREE.LineBasicMaterial({ color: lit ? 0xffe9a8 : GLASS, transparent: true, opacity: lit ? 1 : 0.45, depthTest: false }))
    fill.renderOrder = lit ? 6 : 4
    rim.renderOrder = 7
    g.add(fill, rim)
    return g
  }

  // spot is the venue's exact place on its floor, when the organisers have set one.
  // Without a level the whole building glows and no floor is picked out; way shows the path inside.
  show(meshes, place, level, name, spot = null, way = true) {
    this.group.visible = !!place
    this.moving = false
    this.tags = []
    if (!place) return
    const { levels, plates } = place, outline = JSON.stringify(place.boxes), key = `${outline}/${level}`
    const low = levels[level], high = levels[level + 1]
    this.shells[outline] ??= this.group.add(this.#cut(meshes, place)).children.at(-1)
    if (!this.plates[key]) {
      const g = this.plates[key] = new THREE.Group(), rects = plates || place.boxes.slice(0, 1)
      levels.forEach((y, i) => rects.forEach((r) => g.add(this.#plate(r, Math.max(y, 0.16), i === level))))
      this.group.add(g)
    }
    for (const [k, g] of Object.entries(this.plates)) g.visible = k === key
    for (const [k, m] of Object.entries(this.shells)) m.visible = k === outline
    this.uniforms.uLow.value = level === null ? -9 : level ? low : 0
    this.uniforms.uHigh.value = level === null ? -8 : high
    if (this.lit !== outline) { this.lit = outline; this.#shine(place) }
    this.path(place, level, spot)
    for (const l of this.way) l.visible = way
    this.tick(0)
    const [cx, cy, hx, hy, deg = 0] = place.boxes[0]
    const c = Math.cos(deg * Math.PI / 180), s = Math.sin(deg * Math.PI / 180)
    const corners = [[hx, hy], [hx, -hy], [-hx, hy], [-hx, -hy]].map(([u, v]) => [cx + u * c - v * s, cy + u * s + v * c])
    this.tags = levels.slice(0, -1).map((y, i) => ({
      on: i === level,
      text: i === level ? name : i ? String(i) : 'G',
      at: corners.map(([x, yy]) => new THREE.Vector3(x, (y + levels[i + 1]) / 2, -yy)),
    }))
  }

  // A ring rides from the ground to the floor, rests there, and starts again.
  tick(seconds) {
    this.uniforms.uTime.value = seconds
    const { x, z, from, to } = this.ride
    const k = this.moving ? Math.min(1, (seconds % 3.4) / 2) : 1
    this.rider.position.set(x, from + (to - from) * k * k * (3 - 2 * k), z)
  }
}
