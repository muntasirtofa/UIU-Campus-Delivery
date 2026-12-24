/**
 * Geometry for the 3D campus. Footprints, roads and paths are OpenStreetMap data in metres;
 * the storeys, brickwork, truss, roofscape, canal and mosque follow satellite imagery and photographs.
 * Plan coordinates are [east, north]; in the world that is x and -z.
 */
import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import geo from '@/data/campus.json'

export type P = [number, number]
export const FLOORS = 12, FLOOR_H = 3.5, G = 1.3, ROOF = G + FLOORS * FLOOR_H
export const nodes = geo.nodes as unknown as Record<string, P>
const main = geo.main as P[], boundary = geo.boundary as P[], field = geo.field as P[]
export const V = (x: number, h: number, y: number) => new THREE.Vector3(x, h, -y)
const UP = new THREE.Vector3(0, 1, 0)

const shape = (pts: P[]) => new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)))
const extrude = (pts: P[], h: number, y = 0) => new THREE.ExtrudeGeometry(shape(pts), { depth: h, bevelEnabled: false }).rotateX(-Math.PI / 2).translate(0, y, 0)
const isCW = (pts: P[]) => THREE.ShapeUtils.isClockWise(pts.map(p => new THREE.Vector2(...p)))
/** Move every corner inwards by `by` metres (negative grows the outline). */
function inset(pts: P[], by: number): P[] {
  const cw = isCW(pts) ? 1 : -1, n = pts.length
  return pts.map((p, i) => {
    const a = pts[(i + n - 1) % n], b = pts[(i + 1) % n], u = [p[0] - a[0], p[1] - a[1]], w = [b[0] - p[0], b[1] - p[1]], lu = Math.hypot(u[0], u[1]) || 1, lw = Math.hypot(w[0], w[1]) || 1
    let nx = (u[1] / lu + w[1] / lw) * cw, ny = -(u[0] / lu + w[0] / lw) * cw
    const l = Math.hypot(nx, ny) || 1; nx /= l; ny /= l
    return [p[0] + nx * by, p[1] + ny * by]
  })
}
const inside = ([x, y]: P, poly: P[]) => { let c = false; for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) { const [xi, yi] = poly[i], [xj, yj] = poly[j]; if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c } return c }
const mix = (p: P, q: P, t: number): P => [p[0] + (q[0] - p[0]) * t, p[1] + (q[1] - p[1]) * t]
const dist = (p: P, q: P) => Math.hypot(q[0] - p[0], q[1] - p[1])
const mat4 = (x: number, h: number, y: number, r = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(V(x, h, y), new THREE.Quaternion().setFromAxisAngle(UP, r), new THREE.Vector3(sx, sy, sz))

/** Give a geometry one flat colour as vertex colours, so many parts can merge into one draw call. */
function paint(g: THREE.BufferGeometry, color: string) {
  const out = g.index ? g.toNonIndexed() : g, c = new THREE.Color(color), n = out.attributes.position.count, a = new Float32Array(n * 3)
  for (let i = 0; i < n; i++) a.set([c.r, c.g, c.b], i * 3)
  out.setAttribute('color', new THREE.BufferAttribute(a, 3)); out.deleteAttribute('uv'); return out
}
const box = (w: number, h: number, d: number, x: number, y: number, z: number, color: string) => paint(new THREE.BoxGeometry(w, h, d).translate(x, y, z), color)
const merge = (parts: THREE.BufferGeometry[]) => mergeGeometries(parts)!

/** Points traced from the satellite image, converted from its pixels to campus metres. */
const px = (x: number, y: number): P => [-208.9 + x * .3556, 232.6 - y * .3578]
export const BOARD = { w: -232, e: 156, s: -212, n: 240 }
const canal = [px(700, 226), px(715, 330), px(735, 480), px(755, 620), px(785, 760), px(835, 900), px(890, 1040), px(925, 1160), px(944, 1242), px(1030, 1242), px(1000, 1190), px(960, 1110), px(920, 980), px(885, 850), px(850, 700), px(815, 560), px(785, 380), px(765, 222)] as P[]

const board = (() => {
  const { w, e, s, n } = BOARD, r = 22, S = new THREE.Shape()
  S.moveTo(w + r, s); S.lineTo(e - r, s); S.quadraticCurveTo(e, s, e, s + r); S.lineTo(e, n - r); S.quadraticCurveTo(e, n, e - r, n); S.lineTo(w + r, n); S.quadraticCurveTo(w, n, w, n - r); S.lineTo(w, s + r); S.quadraticCurveTo(w, s, w + r, s)
  return new THREE.ExtrudeGeometry(S, { depth: 9, bevelEnabled: false, curveSegments: 10 }).rotateX(-Math.PI / 2).translate(0, -9, 0)
})()

/** Traffic lanes. Bangladesh drives on the left. */
export const LANES = ([
  [[154, 209.3], [110.5, 202.9], [-9.7, 185.2], [-103.1, 172.1], [-230, 152.6]],
  [[-230, 166], [-99.4, 185.4], [-12.3, 197.8], [107.4, 215], [154, 221.6]],
  [[-91.7, 173.9], [-84.6, 133.9], [-74.4, 81.1], [-52.2, -32.6], [-45, -62.1], [-35.5, -109], [-27.2, -144.2], [-20, -174.7], [-12.9, -210]],
  [[-20.6, -210], [-27.4, -176.9], [-34.3, -145.3], [-42.3, -109.8], [-51.8, -64.8], [-58.8, -34.6], [-75.2, 48.6], [-91.2, 132.8], [-103.1, 172.1]],
] as P[][]).map(l => new THREE.CatmullRomCurve3(l.map(([x, y]) => V(x, .5, y)), false, 'catmullrom', .1))

export const VEHICLES = [
  merge([box(2.3, 1.5, 4.4, 0, 1.1, 0, '#1d7a4c'), box(2.2, .35, 4.1, 0, 3.1, -.1, '#14593a'), box(2.24, 1.2, .14, 0, 2.3, -1.95, '#14593a'), box(.14, 1.3, .14, 1, 2.3, .3, '#14593a'), box(.14, 1.3, .14, -1, 2.3, .3, '#14593a'), box(2.34, .35, 4.42, 0, 1.55, 0, '#e8c53a'), box(2, 1.1, 1.6, 0, 2.3, -1.1, '#1d7a4c'), box(1.9, 1.05, .15, 0, 2.3, 1.75, '#bfe0dc'), box(.35, .7, .7, 0, .35, 1.9, '#20261f'), box(2.4, .7, .7, 0, .35, -1.4, '#20261f')]), // CNG auto-rickshaw
  merge([box(3, 3, 10.5, 0, 2.2, 0, '#c93a2a'), box(3.06, 1, 9, 0, 2.8, 0, '#27383a'), box(2.8, .2, 9.9, 0, 3.8, 0, '#f4ead6'), box(3.1, .8, 1, 0, .4, 3.2, '#20261f'), box(3.1, .8, 1, 0, .4, -3.2, '#20261f')]), // bus
  merge([box(2.4, 1.1, 5.2, 0, .95, 0, '#f3efe4'), box(2.1, .9, 2.7, 0, 1.9, -.3, '#2d4043'), box(2.05, .1, 2.5, 0, 2.4, -.3, '#f3efe4'), box(2.5, .7, .8, 0, .4, 1.6, '#20261f'), box(2.5, .7, .8, 0, .4, -1.6, '#20261f')]), // car
  merge([box(1.6, .5, 1.6, 0, 1.2, -1, '#2456a8'), paint(new THREE.CylinderGeometry(1.15, 1.15, 1.7, 10, 1, false, 0, Math.PI).rotateZ(Math.PI / 2).translate(0, 1.9, -1.1), '#d6406a'), box(.18, .9, 2.6, 0, 1, 1, '#20261f'), box(.25, 1.3, 1.3, 0, .65, 2, '#20261f'), box(1.9, 1.3, 1.3, 0, .65, -1.2, '#20261f'), box(.8, 1.1, .5, 0, 2.1, .7, '#efe6d2'), paint(new THREE.SphereGeometry(.38, 8, 6).translate(0, 3, .7), '#8a5638')]), // cycle rickshaw
]

/** One brick-and-putlog-hole tile, drawn once. */
export function brickTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256
  const x = c.getContext('2d')!; x.fillStyle = '#fff'; x.fillRect(0, 0, 256, 256)
  for (let r = 0; r < 32; r++) for (let k = -1; k < 12; k++) { x.fillStyle = `rgba(60,16,6,${.04 + ((r * 7 + k * 13) % 9) * .022})`; x.fillRect(k * 23 + (r % 2) * 11, r * 8 + 1, 21, 6) }
  x.fillStyle = 'rgba(52,14,6,.75)'; for (const [a, b] of [[40, 44], [168, 44], [104, 172], [232, 172]]) x.fillRect(a, b, 12, 12)
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(1 / 5.2, 1 / 5.2); t.anisotropy = 8; t.colorSpace = THREE.SRGBColorSpace; return t
}
/** A box whose texture coordinates are in metres, so bricks keep their size on every wall. */
function wall(w: number, h: number, d: number, m: THREE.Matrix4) {
  const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, n = g.attributes.normal
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * (Math.abs(n.getX(i)) > .5 ? d : w), uv.getY(i) * (Math.abs(n.getY(i)) > .5 ? d : h))
  return g.applyMatrix4(m)
}

function letterU(w: number, h: number, t: number) { const s = new THREE.Shape(), r = w / 2; s.moveTo(-r, h); s.lineTo(-r, r); s.absarc(0, r, r, Math.PI, 2 * Math.PI, false); s.lineTo(r, h); s.lineTo(r - t, h); s.lineTo(r - t, r); s.absarc(0, r, r - t, 2 * Math.PI, Math.PI, true); s.lineTo(-r + t, h); s.closePath(); return new THREE.ExtrudeGeometry(s, { depth: .7, bevelEnabled: false, curveSegments: 12 }) }

function build() {
  let seed = 7; const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const flip = isCW(main) ? -1 : 1
  const bricks: THREE.BufferGeometry[] = [], columns: THREE.Matrix4[] = [], panels: THREE.Matrix4[] = [], windows: THREE.Matrix4[] = [], rails: THREE.Matrix4[] = []
  const H = FLOORS * FLOOR_H
  main.forEach((a, i) => {
    const b = main[(i + 1) % main.length], L = dist(a, b); if (L < 1.6) return
    const r = Math.atan2(b[1] - a[1], b[0] - a[0]), nx = (Math.sin(r)) * flip, ny = -Math.cos(r) * flip, face = r + (flip < 0 ? Math.PI : 0)
    const at = (t: number, off: number, h: number, sx: number, sy: number, sz: number) => { const p = mix(a, b, t); return mat4(p[0] + nx * off, h, p[1] + ny * off, face, sx, sy, sz) }
    if (Math.abs(nx) > Math.abs(ny)) { // east and west: brick towers with deep, shaded balcony slots between them
      const bays = Math.max(1, Math.round(L / 11)), bw = L / bays
      for (let k = 0; k < bays; k++) {
        const slot = bw > 7 ? 2.8 : 0, solid = bw - slot, t = (k * bw + solid / 2) / L, out = k % 2 ? .25 : .95, p = mix(a, b, t)
        bricks.push(wall(solid - .5, H - FLOOR_H * .55, 1.5, mat4(p[0] + nx * out, G + FLOOR_H * .75 + (H - FLOOR_H * .55) / 2, p[1] + ny * out, face)))
        for (const s of [-1, 1]) columns.push(at((k * bw + solid / 2 + (s * solid) / 2) / L, out + .1, G + H / 2 + .7, .8, H + 1.6, 1.7))
        if (slot) for (let f = 0; f < FLOORS; f++) { rails.push(at((k * bw + solid + slot / 2) / L, .3, G + f * FLOOR_H + 1.15, slot - .5, 1, .16)); windows.push(at((k * bw + solid + slot / 2) / L, -.78, G + f * FLOOR_H + 2, slot, 2.7, 1)) }
      }
    } else { // north and south: exposed concrete frame, glazing and staggered air-conditioner panels
      const bays = Math.max(1, Math.round(L / 7.5)), bw = L / bays
      for (let k = 0; k <= bays; k++) columns.push(at(Math.min(.985, Math.max(.015, k / bays)), .3, G + H / 2 + .7, .95, H + 1.6, 1.3))
      for (let k = 0; k < bays; k++) for (let f = 0; f < FLOORS; f++) {
        const parts = bw > 5 ? 3 : bw > 3 ? 2 : 1, w = (bw - .95) / parts
        for (let q = 0; q < parts; q++) {
          const t = (k * bw + .48 + (q + .5) * w) / L; windows.push(at(t, -.5, G + f * FLOOR_H + 2, w - .22, 2.8, 1))
          if (f && w > 1) { const high = (q + k) % 2; if (parts === 1 || q < 2 || k % 2) panels.push(at(t, .05, G + f * FLOOR_H + (high ? 2.35 : 1.15), w * .82, high ? 1.25 : .95, .7)) }
        }
      }
    }
  })

  // The two courtyards are open to the field, under a roof carried on a steel truss.
  const steel: THREE.Matrix4[] = [], span = (p: P, q: P, h0: number, h1: number, th = .75) => {
    const A = V(p[0], h0, p[1]), B = V(q[0], h1, q[1]), d = B.clone().sub(A), m = new THREE.Matrix4().compose(A.clone().add(B).multiplyScalar(.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(1, 0, 0), d.clone().normalize()), new THREE.Vector3(d.length(), th, th)); steel.push(m)
  }
  for (const [p, q] of [[[22.8, -66.5], [36, -63]], [[-1.2, -72.5], [8, -76.2]]] as [P, P][]) {
    const lo = ROOF - 10, hi = ROOF - 1.4
    span(p, q, hi, hi, 1.1); span(p, q, lo + 3.6, lo, 1.1)
    for (let k = 0; k < 3; k++) { const u = mix(p, q, k / 3), v = mix(p, q, (k + 1) / 3), m = mix(p, q, (k + .5) / 3); const low = (t: number) => lo + 3.6 * (1 - t); span(u, m, low(k / 3), hi); span(m, v, hi, low((k + 1) / 3)); span(v, v.map(z => z + .01) as P, low((k + 1) / 3), hi) }
  }
  const lids = [extrude([[22, -63.5], [36.8, -60.5], [46.5, -82], [27, -89.6]], .8, ROOF - .7), extrude([[-2.6, -70], [9, -76.2], [13, -98.5], [-5.8, -103.3], [-10.6, -83]], .8, ROOF - .7)]
  // Walkways that cross the courts, storey by storey.
  const decks: THREE.Matrix4[] = []; for (let f = 2; f < FLOORS - 1; f++) { decks.push(mat4(35.5, G + f * FLOOR_H, -80.5, .3, 18, .45, 3.2)); if (f % 2) decks.push(mat4(1.5, G + f * FLOOR_H, -96, .24, 17, .45, 3)) }

  // Roads
  const roads: THREE.Matrix4[] = [], joints: THREE.Matrix4[] = [], dashes: THREE.Matrix4[] = []
  const within = ([x, y]: P) => x > BOARD.w && x < BOARD.e && y > BOARD.s && y < BOARD.n
  const clip = (p: P, q: P): P => { if (within(q)) return q; let lo = 0, hi = 1; for (let k = 0; k < 24; k++) { const m = (lo + hi) / 2; within(mix(p, q, m)) ? (lo = m) : (hi = m) } return mix(p, q, lo) }
  for (const r of geo.roads) for (let i = 0; i < r.p.length - 1; i++) {
    let p = r.p[i] as P, q = r.p[i + 1] as P; if (!within(p) && !within(q)) continue
    const p0 = p; p = clip(q, p); q = clip(p0, q); if (!within(mix(p, q, .5))) continue
    const L = dist(p, q), rot = Math.atan2(q[1] - p[1], q[0] - p[0]), m = mix(p, q, .5), lift = inside(m, boundary) ? G + .1 : .15
    roads.push(mat4(m[0], lift, m[1], rot, L, .2, r.w)); if (within(mix(p, q, 1.02))) joints.push(mat4(q[0], lift, q[1], 0, r.w / 2, .2, r.w / 2))
    if (r.w > 5) for (let k = 4; k < L - 3; k += 8) { const d = mix(p, q, k / L); dashes.push(mat4(d[0], lift + .13, d[1], rot, 3, .06, .32)) }
  }

  // Street lamps along the campus road and Madani Avenue
  const lamps: P[] = []; for (const l of [LANES[2], LANES[1]]) for (let k = 1; k < 17; k++) { const q = l.getPointAt(k / 17), t = l.getTangentAt(k / 17); lamps.push([q.x - t.z * -3.6, -(q.z + t.x * -3.6)]) }
  for (const n of ['loop-3', 'loop-4', 'loop-5', 'loop-6', 'terrace-w', 'terrace-c', 'terrace-e', 'field-gate', 'west-gate']) lamps.push([nodes[n][0] + 2, nodes[n][1] + 3])

  // Trees: avenue planting inside the campus wall, a hedge of trees on the canal, woodland beyond it.
  const trees: THREE.Matrix4[] = [], tint: number[] = [], mainOut = inset(main, -5), canalOut = inset(canal, -3), mosque = geo.context.find(k => k.mosque)!.p as P[], mosqueOut = inset(mosque, -8)
  const paved = (x: number, y: number) => geo.roads.some(r => { for (let i = 0; i < r.p.length - 1; i++) { const a = r.p[i] as P, b = r.p[i + 1] as P, l = dist(a, b), t = Math.min(1, Math.max(0, ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1])) / (l * l))); if (dist(mix(a, b, t), [x, y]) < r.w / 2 + 2.6) return true } return false })
  const plant = (x: number, y: number, s = 1, force = false) => {
    if (!within([x + 5 * Math.sign(x), y + 5 * Math.sign(y)]) || inside([x, y], mainOut) || inside([x, y], field) || inside([x, y], canalOut) || inside([x, y], mosqueOut) || paved(x, y)) return
    if (!force && Object.values(nodes).some(n => dist(n, [x, y]) < 6)) return
    if (geo.context.some(k => !k.mosque && inside([x, y], inset(k.p as P[], -3)))) return
    const k = (2.5 + rand() * 1.6) * s; trees.push(new THREE.Matrix4().compose(V(x, inside([x, y], boundary) ? G : 0, y), new THREE.Quaternion().setFromAxisAngle(UP, rand() * 6.3), new THREE.Vector3(k, k * (1 + rand() * .3), k))); tint.push(rand())
  }
  const row = (pts: P[], step: number, s = 1) => pts.forEach((p, i) => { const q = pts[i + 1]; if (!q) return; const n = Math.max(1, Math.floor(dist(p, q) / step)); for (let k = 0; k < n; k++) plant(...mix(p, q, (k + rand() * .4) / n), s) })
  const ring = inset(boundary, 4.5); row([...ring, ring[0]], 8)
  row(canal.slice(0, 9).map(([x, y]) => [x - 9, y] as P), 7, .9); row(canal.slice(10).map(([x, y]) => [x + 8, y] as P), 6, 1.05)
  row([[-66, 60], [-41, -40]], 9); row([[-103, 60], [-84, -30], [-65, -48]], 11)
  for (let i = 0; i < 190; i++) { const y = -205 + rand() * 390, x = 78 + rand() * 74; if (x > 74 + Math.max(0, -y) * .32) plant(x, y, 1.05 + rand() * .35, true) }
  for (let i = 0; i < 46; i++) plant(-225 + rand() * 120, -205 + rand() * 260, .9 + rand() * .3, true)
  for (const p of [[18, -152], [27, -150], [36, -147.5], [44, -145.5], [30, -153.5], [-2, -158], [-13, -160]] as P[]) plant(...p, .8, true)
  const blob = (r: number, x: number, y: number, z: number, shade: number) => { const g = new THREE.IcosahedronGeometry(r, 1), pos = g.attributes.position, col = new Float32Array(pos.count * 3); for (let i = 0; i < pos.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(pos, i), j = 1 + Math.sin(v.x * 9 + v.y * 7 + v.z * 11) * .07; pos.setXYZ(i, v.x * j, v.y * j, v.z * j); const l = shade * (.72 + .3 * (v.y / r * .5 + .5)); col.set([l, l, l], i * 3) } g.setAttribute('color', new THREE.BufferAttribute(col, 3)); g.deleteAttribute('uv'); g.computeVertexNormals(); return g.translate(x, y, z) }
  const tree = merge([blob(1, 0, 2, 0, 1), blob(.72, .72, 1.55, .25, .92), blob(.66, -.6, 1.65, -.42, .96), paint(new THREE.CylinderGeometry(.1, .15, 1.4, 5).translate(0, .6, 0), '#6b4a2b')])

  // Field markings, goals and the cricket strip
  const [f0, f1, f2, f3] = field, on = (u: number, v: number): P => mix(mix(f0, f1, u), mix(f3, f2, u), v)
  const stripes = Array.from({ length: 9 }, (_, i) => extrude([on(0, i / 9), on(1, i / 9), on(1, (i + .5) / 9), on(0, (i + .5) / 9)], .1, G))
  const lines: THREE.Matrix4[] = [], line = (p: P, q: P, w = .38) => { const m = mix(p, q, .5); lines.push(mat4(m[0], G + .16, m[1], Math.atan2(q[1] - p[1], q[0] - p[0]), dist(p, q), .06, w)) }
  const c = [on(.1, .52), on(.9, .52), on(.9, .95), on(.1, .95)]; c.forEach((p, i) => line(p, c[(i + 1) % 4])); line(on(.5, .52), on(.5, .95))
  const mid = on(.5, .735); for (let k = 0; k < 28; k++) { const a = (k / 28) * 6.283, b = ((k + 1) / 28) * 6.283; line([mid[0] + Math.cos(a) * 9, mid[1] + Math.sin(a) * 9], [mid[0] + Math.cos(b) * 9, mid[1] + Math.sin(b) * 9]) }
  const goals: THREE.Matrix4[] = []
  for (const u of [.1, .9]) { const p = on(u, .69), q = on(u, .78), m = mix(p, q, .5), r = Math.atan2(q[1] - p[1], q[0] - p[0]), L = dist(p, q); goals.push(mat4(p[0], G + 1.6, p[1], 0, .35, 3.2, .35), mat4(q[0], G + 1.6, q[1], 0, .35, 3.2, .35), mat4(m[0], G + 3.2, m[1], r, L, .35, .35)) }
  const strip = extrude([on(.44, .2), on(.52, .2), on(.52, .34), on(.44, .34)], .08, G + .08)

  // Mosque: pale hall, dark glazed arcade, golden dome and a tapering minaret.
  const mc: P = [-150, 100], hallH = 19, hall = extrude([[-183, 121], [-122, 128.5], [-115.5, 77], [-176.5, 69.5]], hallH)
  const dome = new THREE.LatheGeometry(Array.from({ length: 22 }, (_, i) => { const t = i / 21, a = t * Math.PI * .5; return new THREE.Vector2(Math.max(.02, 13.8 * Math.cos(a) ** .82 * (1 + .1 * Math.sin(t * Math.PI))), 15 * Math.sin(a) + (t > .86 ? (t - .86) * 22 : 0)) }), 40)
  const mosqueParts = { hall, plinth: extrude([[-190, 129], [-112, 138], [-104, 74], [-182, 62]], 1.2), dome, center: mc, height: hallH,
    drum: new THREE.CylinderGeometry(13.4, 13.4, 3.4, 40), arcade: Array.from({ length: 11 }, (_, i) => { const p = mix([-170, 123.4], [-135, 127.7], i / 10); return mat4(p[0], 8.4, p[1], .122, 2.5, 13, 1) }), arcadeW: Array.from({ length: 9 }, (_, i) => { const p = mix([-120.6, 119], [-116.4, 85], i / 8); return mat4(p[0], 8.4, p[1], -1.448, 2.6, 13, 1) }),
    minaret: [[-124, 137.5]] as P[] }

  // Rooftop: planted beds, solar arrays, lift cores and water tanks
  const beds = [extrude([[-19, -66], [-5.5, -62.6], [-4.5, -67], [-18.5, -70.6]], .5, ROOF + .55), extrude([[38.5, -62], [50.5, -58.5], [51.5, -63], [40, -66.5]], .5, ROOF + .55), extrude([[14.5, -73], [22, -71], [23.5, -77], [16, -79]], .5, ROOF + .55), extrude([[24, -90], [40, -86], [42, -93], [25.5, -97.5]], .5, ROOF + .55), extrude([[12, -133.5], [34, -128], [35.4, -133], [13, -138.5]], .5, ROOF + .55)]
  const solar = ([[-14, -92], [-13, -96.8], [-11.8, -101.6], [-10.6, -106.4], [-9.4, -111.2], [6, -108], [7.2, -112.8], [8.4, -117.6], [17, -105.4], [18.2, -110.2]] as P[]).map(([x, y]) => new THREE.Matrix4().compose(V(x, ROOF + 1.7, y), new THREE.Quaternion().setFromEuler(new THREE.Euler(.32, .24, 0, 'YXZ')), new THREE.Vector3(9.5, .22, 3.2)))
  const cores = [mat4(5, ROOF + 3.8, -105, .24, 6, 7.6, 6), mat4(-9, ROOF + 4.4, -77, .24, 6, 8.8, 5), mat4(48, ROOF + 2.6, -96, .24, 9, 5.2, 7), mat4(24, ROOF + 2.4, -120, .24, 10, 4.8, 7)]
  const units = ([[36, -100], [40, -104], [44, -108], [56, -84], [58, -90], [60, -96], [34, -112], [46, -116], [-2, -125], [2, -129], [50, -72], [54, -76], [62, -104]] as P[]).map(([x, y], i) => mat4(x, ROOF + 1.4, y, .24, i % 3 ? 2.6 : 4, 1.7, 2.2))

  // The red UIU sign on the west tower, facing the field
  const sa: P = [-19.3, -63], sb: P = [-2.5, -58.7], sr = Math.atan2(sb[1] - sa[1], sb[0] - sa[0]) + Math.PI, sm = mix(sa, sb, .5)
  const u1 = letterU(4.2, 5.4, 1.15), bar = new THREE.BoxGeometry(1.2, 5.4, .7).translate(0, 2.7, .35), sign = mergeGeometries([u1.clone().translate(-4.4, 0, 0), bar.toNonIndexed(), u1.clone().translate(4.4, 0, 0)])!

  // Low neighbours on the board, and the towers across the canal
  const context = geo.context.filter(k => !k.mosque && (k.p as P[]).every(within)).map(k => extrude(k.p as P[], 3.5 + rand() * 4))
  const far = ([[px(1015, 610), 26, 12, .2], [px(925, 700), 19, 15, .2], [px(928, 765), 15, 15, .2], [px(965, 915), 24, 21, .3]] as [P, number, number, number][]).map(([p, h, w, r]) => ({ m: mat4(p[0], h / 2, p[1], r, w, h, w * .7), h }))

  return {
    board, slab: extrude(boundary, G), bank: extrude(canalOut, .12), canal: extrude(canal, .14, .1), field: extrude(field, .06, G), stripes, lines, goals, strip,
    floor: extrude(main, .55), slabs: Array.from({ length: FLOORS + 1 }, (_, i) => new THREE.Matrix4().makeTranslation(0, G + i * FLOOR_H, 0)), volume: extrude(inset(main, 1.15), H - .2, G + .1), band: extrude(inset(main, -2.4), .8, 0),
    bricks: mergeGeometries(bricks)!, columns, panels, windows, rails, steel, lids, decks, beds, solar, cores, units, parapet: extrude(inset(main, .5), .12, ROOF + .55),
    sign, signAt: { p: V(sm[0] - Math.sin(sr) * -1.5, G + FLOOR_H * 9.1, sm[1] - Math.cos(sr) * 1.5), r: sr },
    roads, joints, dashes, lamps: lamps.map(([x, y]) => mat4(x, inside([x, y], boundary) ? G : .1, y)), lamp: merge([paint(new THREE.CylinderGeometry(.12, .18, 7, 6).translate(0, 3.5, 0), '#4b5552'), box(.9, .3, .9, 0, 7, 0, '#fff3cf')]), glow: new THREE.CircleGeometry(8, 28).rotateX(-Math.PI / 2).translate(0, .42, 0), trees, tint, tree, water: extrude(geo.fountain as P[], .5, G), bus: extrude(geo.bus as P[], .3, .1), context, far, mosque: mosqueParts,
    box: new THREE.BoxGeometry(1, 1, 1), disc: new THREE.CylinderGeometry(1, 1, 1, 20), person: merge([paint(new THREE.CapsuleGeometry(.42, .9, 4, 8).translate(0, 1.15, 0), '#ffffff')]), head: new THREE.SphereGeometry(.36, 10, 8).translate(0, 2.35, 0),
    minaret: new THREE.CylinderGeometry(1.9, 2.9, 46, 18), bird: (() => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, .7, 0, 0, -.5, 2.4, 0, -.5, 0, 0, .7, -2.4, 0, -.5, 0, 0, -.5]), 3)); g.computeVertexNormals(); return g })(),
  }
}
export type Model = ReturnType<typeof build>
let model: Model | undefined
export const campusModel = () => (model ??= build())
export const edges = (geo.edges as [string, string][]).filter(e => !e.some(n => /^(hall|wing|lobby|court|west-door)/.test(n)))
export const levelAt = (p: P) => (inside(p, boundary) ? G + .2 : .35)
