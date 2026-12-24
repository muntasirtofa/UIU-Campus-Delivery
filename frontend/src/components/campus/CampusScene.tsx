import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import * as THREE from 'three'
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js'
import { FLOOR_H, G, LANES, V, VEHICLES, brickTexture, campusModel, edges, levelAt, nodes, type P } from './model'

const LIGHT = {
  night: false, bg: '#ffdc8c', ground: '#b9c98a', earth: '#7c5a35', slab: '#ece1c4', road: '#8d8a80', dash: '#f6efdc', field: '#6fae4e', field2: '#7dbb59', line: '#fffdf2', strip: '#cdb277', bank: '#7ea457', water: '#3f8f98', glint: '#bfe9e4',
  concrete: '#dcd3c0', brick: '#c9583c', glass: ['#2d5f66', '#3d7a80', '#24505a', '#5a969a'], volume: '#2b4246', panel: '#f0e9da', steel: '#5d6a68', roof: '#b9ad97', bed: '#6e9f4c', solar: '#2c4470', context: '#efe4cc', far: '#e9d8bd',
  tree: ['#3f7f3d', '#5c9a45', '#2f6d3c', '#7fae4c'], hall: '#f7f0df', arcade: '#4a4238', gold: '#f2a51e', sign: '#ee3524', signBack: '#3f4644', route: '#08624a', pulse: '#ffe9a8', parcel: '#d2914a', tape: '#fff4d6', pin: '#08624a', pinIn: '#ffffff', bird: '#4a3413', sun: 3.1, sky: 1.35, sunColor: '#ffefcf', skyColor: '#eaf6ff', bounce: '#d9a24a',
}
const DARK: typeof LIGHT = {
  night: true, bg: '#17504a', ground: '#1b4030', earth: '#0a1d17', slab: '#2b4a3d', road: '#22342f', dash: '#6d8478', field: '#245f3c', field2: '#2b6c45', line: '#a8c9b4', strip: '#6d6a4a', bank: '#1c4a35', water: '#164a55', glint: '#ffd27a',
  concrete: '#8f9c90', brick: '#8b3f2d', glass: ['#ffc766', '#ffdf9a', '#ffb045', '#fff0c4'], volume: '#101d1b', panel: '#98a497', steel: '#5d716b', roof: '#4b5f56', bed: '#2d6340', solar: '#22395c', context: '#345246', far: '#3d5a4e',
  tree: ['#1d5a3c', '#276b45', '#184d35', '#327650'], hall: '#b9c4b2', arcade: '#ffcf7a', gold: '#ffb733', sign: '#ff4a30', signBack: '#141f1d', route: '#ffc23d', pulse: '#fff6d8', parcel: '#ffb347', tape: '#fff0cc', pin: '#ffc23d', pinIn: '#0b2a20', bird: '#c4dccf', sun: 1.5, sky: 1.15, sunColor: '#a9cfff', skyColor: '#8fc7e8', bounce: '#16382b',
}
type Colors = typeof LIGHT
const lerp = THREE.MathUtils.lerp, clamp = (x: number) => Math.min(1, Math.max(0, x)), smooth = (x: number) => { const t = clamp(x); return t * t * (3 - 2 * t) }
const outBack = (x: number) => { const t = clamp(x) - 1; return 1 + 2.1 * t * t * t + 1.1 * t * t }
const time = { value: 0 }, grow = { value: 0 }

type InstProps = { geometry: THREE.BufferGeometry; matrices: THREE.Matrix4[]; colors?: string[]; pick?: (i: number) => number; cast?: boolean; receive?: boolean; children: React.ReactNode }
function Inst({ geometry, matrices, colors, pick, cast = false, receive = true, children }: InstProps) {
  const ref = useRef<THREE.InstancedMesh>(null)
  useLayoutEffect(() => {
    const m = ref.current!; matrices.forEach((x, i) => m.setMatrixAt(i, x)); m.instanceMatrix.needsUpdate = true
    if (colors) { const c = colors.map(x => new THREE.Color(x)); matrices.forEach((_, i) => m.setColorAt(i, c[(pick?.(i) ?? i) % c.length])); m.instanceColor!.needsUpdate = true }
    m.computeBoundingSphere()
  }, [matrices, colors, pick])
  return <instancedMesh ref={ref} args={[geometry, undefined, matrices.length]} castShadow={cast} receiveShadow={receive}>{children}</instancedMesh>
}
const M = ({ c, ...o }: { c: string } & Omit<Partial<THREE.MeshStandardMaterial>, 'color' | 'emissive'> & { emissive?: string }) => <meshStandardMaterial color={c} roughness={.88} {...(o as object)} />

/** Leaves lean in the wind; while the campus assembles, each tree pops out of the ground in turn. */
const treeShader = (s: { uniforms: Record<string, unknown>; vertexShader: string }) => {
  s.uniforms.uTime = time; s.uniforms.uGrow = grow
  s.vertexShader = 'uniform float uTime; uniform float uGrow;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    vec2 at = instanceMatrix[3].xz; float seedT = fract(sin(dot(at, vec2(12.9898, 78.233))) * 43758.5453);
    float up = clamp((uGrow - .25 - seedT * .45) / .3, 0., 1.); up = 1. + 2.7 * pow(up - 1., 3.) + 1.7 * pow(up - 1., 2.);
    transformed *= max(up, .001);
    float bend = max(transformed.y - .5, 0.); bend *= bend * .016;
    transformed.x += sin(uTime * 1.3 + at.x * .06 + at.y * .04) * bend; transformed.z += cos(uTime * 1.05 + at.y * .07) * bend;`)
}
/** Slow bands of light sliding along the canal. */
const waterShader = (glint: string) => (s: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
  s.uniforms.uTime = time; s.uniforms.uGlint = { value: new THREE.Color(glint) }
  s.vertexShader = 'varying vec3 vW;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position, 1.)).xyz;')
  s.fragmentShader = 'uniform float uTime; uniform vec3 uGlint; varying vec3 vW;\n' + s.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
    float a = sin(vW.z * .55 + sin(vW.x * .35 + uTime * .5) * 1.6 + uTime * .9), b = sin(vW.x * .8 - vW.z * .21 - uTime * .7 + sin(vW.z * .13) * 2.);
    float w = smoothstep(.72, 1., a * .5 + .5) * smoothstep(.35, .95, b * .5 + .5);
    diffuseColor.rgb = mix(diffuseColor.rgb * (.9 + .1 * a), uGlint, w * .55);`)
}

/** Soft pool of lamplight. */
function poolTexture() { const k = document.createElement('canvas'); k.width = k.height = 128; const x = k.getContext('2d')!, g = x.createRadialGradient(64, 64, 0, 64, 64, 64); g.addColorStop(0, '#fff'); g.addColorStop(.35, '#777'); g.addColorStop(1, '#000'); x.fillStyle = g; x.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(k) }

function Campus({ c }: { c: Colors }) {
  const m = campusModel(), { gl, scene } = useThree(), tex = useMemo(brickTexture, []), pool = useMemo(poolTexture, [])
  const env = useMemo(() => { const p = new THREE.PMREMGenerator(gl), t = p.fromScene(new RoomEnvironment(), .04).texture; p.dispose(); return t }, [gl])
  useEffect(() => { scene.fog = new THREE.Fog(c.bg, 560, 1080); return () => { scene.fog = null } }, [scene, c])
  const rise = useRef<THREE.Group>(null), roof = useRef<THREE.Group>(null), around = useRef<THREE.Group>(null), sign = useRef<THREE.MeshStandardMaterial>(null), glass = useRef<THREE.InstancedMesh>(null), lamp = useRef(0), done = useRef(false)
  const lit = useMemo(() => m.windows.map((_, i) => ((i * 7919) % 100) / 100 < .56), [m])
  const tones = useMemo(() => c.glass.map(x => new THREE.Color(x)), [c]), unlit = useMemo(() => new THREE.Color('#1d3532'), [])
  useLayoutEffect(() => {
    const g = glass.current!; m.windows.forEach((x, i) => { g.setMatrixAt(i, x); g.setColorAt(i, c.night ? unlit : tones[(i * 31 + (i >> 3)) % tones.length]) }); g.instanceMatrix.needsUpdate = true; g.instanceColor!.needsUpdate = true; g.computeBoundingSphere(); lamp.current = 0
  }, [m, c, tones, lit, unlit])
  useLayoutEffect(() => { gl.shadowMap.autoUpdate = grow.value < 1; gl.shadowMap.needsUpdate = true }, [gl, c])
  const next = useRef(0)
  useFrame(({ clock }, dt) => {
    const g = grow.value
    if (!done.current) {
      const s = Math.max(.001, outBack((g - .08) / .62)); rise.current!.scale.y = s; around.current!.scale.y = Math.max(.001, outBack((g - .02) / .5))
      roof.current!.visible = g > .68; roof.current!.position.y = (1 - smooth((g - .68) / .3)) * 26
      if (g >= 1) { done.current = true; gl.shadowMap.autoUpdate = false; gl.shadowMap.needsUpdate = true }
    }
    const t = clock.elapsedTime
    if (sign.current) sign.current.emissiveIntensity = c.night ? 1.5 + Math.sin(t * 1.7) * .18 : .28
    if (c.night && lamp.current < 1) { // windows come on one after another at nightfall
      const n = lit.length, a = Math.floor(lamp.current * n), z = Math.floor((lamp.current = Math.min(1, lamp.current + Math.min(dt, .05) / 2)) * n)
      for (let k = a; k < z; k++) { const i = (k * 7919) % n; if (lit[i]) glass.current!.setColorAt(i, tones[(i * 31 + (i >> 3)) % tones.length]) }
      glass.current!.instanceColor!.needsUpdate = true
    } else if (c.night && t > next.current) { next.current = t + .22; const i = Math.floor(Math.random() * lit.length); lit[i] = !lit[i]; glass.current!.setColorAt(i, lit[i] ? tones[i % tones.length] : unlit); glass.current!.instanceColor!.needsUpdate = true }
  })
  const q = m.mosque, treePick = useMemo(() => (i: number) => Math.floor(m.tint[i] * 3.99), [m])
  return (
    <>
      <mesh geometry={m.board} receiveShadow><meshStandardMaterial attach="material-0" color={c.ground} roughness={1} /><meshStandardMaterial attach="material-1" color={c.earth} roughness={1} /></mesh>
      <mesh geometry={m.bank} receiveShadow><M c={c.bank} /></mesh>
      <mesh geometry={m.canal} receiveShadow><meshStandardMaterial key={c.glint} color={c.water} roughness={.22} metalness={.1} envMap={env} envMapIntensity={c.night ? .25 : .5} onBeforeCompile={waterShader(c.glint) as never} /></mesh>
      <mesh geometry={m.slab} receiveShadow castShadow><M c={c.slab} /></mesh>
      <Inst geometry={m.box} matrices={m.roads}><M c={c.road} /></Inst><Inst geometry={m.disc} matrices={m.joints}><M c={c.road} /></Inst><Inst geometry={m.box} matrices={m.dashes}><M c={c.dash} /></Inst>
      <mesh geometry={m.field} receiveShadow><M c={c.field} /></mesh>{m.stripes.map((s, i) => <mesh key={i} geometry={s} receiveShadow><M c={c.field2} /></mesh>)}
      <Inst geometry={m.box} matrices={m.lines}><M c={c.line} /></Inst><Inst geometry={m.box} matrices={m.goals} cast><M c={c.line} /></Inst><mesh geometry={m.strip} receiveShadow><M c={c.strip} /></mesh>
      <mesh geometry={m.water}><M c={c.water} roughness={.2} /></mesh><mesh geometry={m.bus}><M c={c.slab} /></mesh>
      <Inst geometry={m.tree} matrices={m.trees} colors={c.tree} pick={treePick} cast><meshStandardMaterial vertexColors roughness={1} onBeforeCompile={treeShader as never} /></Inst>

      <Inst geometry={m.lamp} matrices={m.lamps} cast><meshStandardMaterial vertexColors roughness={.8} /></Inst>
      {c.night && <Inst geometry={m.glow} matrices={m.lamps} receive={false}><meshBasicMaterial map={pool} color="#ffb84d" transparent opacity={.62} blending={THREE.AdditiveBlending} depthWrite={false} /></Inst>}
      <group ref={around} scale-y={.001}>
        {m.context.map((g, i) => <mesh key={i} geometry={g} castShadow receiveShadow><M c={c.context} /></mesh>)}
        <Inst geometry={m.box} matrices={m.far.map(f => f.m)} cast><M c={c.far} /></Inst>
        <mesh geometry={q.plinth} receiveShadow><M c={c.slab} /></mesh><mesh geometry={q.hall} castShadow receiveShadow><M c={c.hall} /></mesh>
        <mesh geometry={q.drum} position={V(q.center[0], q.height + 1.7, q.center[1])} castShadow><M c={c.hall} /></mesh>
        <mesh geometry={q.dome} position={V(q.center[0], q.height + 3.2, q.center[1])} castShadow><meshStandardMaterial color={c.gold} metalness={.62} roughness={.42} envMap={env} envMapIntensity={c.night ? .7 : 1.1} emissive={c.gold} emissiveIntensity={c.night ? .22 : .12} /></mesh>
        <Inst geometry={m.box} matrices={q.arcade}><M c={c.arcade} emissive={c.arcade} emissiveIntensity={c.night ? .7 : 0} /></Inst><Inst geometry={m.box} matrices={q.arcadeW}><M c={c.arcade} emissive={c.arcade} emissiveIntensity={c.night ? .7 : 0} /></Inst>
        {q.minaret.map(([x, y]) => <group key={x} position={V(x, 0, y)}>
          <mesh geometry={m.minaret} position-y={23} castShadow><M c={c.hall} /></mesh>{[28, 34, 40].map((h, i) => <mesh key={h} position-y={h}><cylinderGeometry args={[3 - i * .2, 2.6 - i * .2, 1.1, 18]} /><M c={c.brick} /></mesh>)}
          <mesh position-y={48.5} castShadow><cylinderGeometry args={[2.1, 1.7, 5, 14, 1, true]} /><meshStandardMaterial color={c.gold} wireframe /></mesh><mesh position-y={54.5}><coneGeometry args={[1.5, 7, 12]} /><meshStandardMaterial color={c.gold} metalness={.6} roughness={.3} envMap={env} emissive={c.gold} emissiveIntensity={.15} /></mesh></group>)}
      </group>

      <group ref={rise} position-y={0} scale-y={.001}>
        <mesh geometry={m.volume} castShadow><M c={c.volume} /></mesh>
        <Inst geometry={m.floor} matrices={m.slabs} cast><M c={c.concrete} /></Inst>
        <mesh geometry={m.bricks} castShadow receiveShadow><meshStandardMaterial map={tex} color={c.brick} roughness={.95} /></mesh>
        <Inst geometry={m.box} matrices={m.columns} cast><M c={c.concrete} /></Inst><Inst geometry={m.box} matrices={m.panels}><M c={c.panel} /></Inst><Inst geometry={m.box} matrices={m.rails}><M c={c.concrete} /></Inst>
        <instancedMesh ref={glass} args={[undefined, undefined, m.windows.length]} key={String(c.night)}><planeGeometry />{c.night ? <meshBasicMaterial toneMapped={false} /> : <meshStandardMaterial roughness={.18} metalness={.25} envMap={env} envMapIntensity={.55} />}</instancedMesh>
        <Inst geometry={m.box} matrices={m.steel} cast><M c={c.steel} /></Inst><Inst geometry={m.box} matrices={m.decks} cast><M c={c.concrete} /></Inst>{m.lids.map((g, i) => <mesh key={i} geometry={g} castShadow receiveShadow><M c={c.concrete} /></mesh>)}
        <mesh position={m.signAt.p} rotation-y={m.signAt.r}><boxGeometry args={[15, 8.2, .5]} /><M c={c.signBack} /></mesh>
        <mesh geometry={m.sign} position={m.signAt.p.clone().add(new THREE.Vector3(0, -2.7, 0))} rotation-y={m.signAt.r} castShadow><meshStandardMaterial ref={sign} color={c.sign} emissive={c.sign} emissiveIntensity={.3} /></mesh>
      </group>
      <group ref={roof} visible={false}>
        <mesh geometry={m.parapet} receiveShadow><M c={c.roof} /></mesh>{m.beds.map((g, i) => <mesh key={i} geometry={g} receiveShadow><M c={c.bed} /></mesh>)}
        <Inst geometry={m.box} matrices={m.solar} cast><meshStandardMaterial color={c.solar} roughness={.25} metalness={.4} envMap={env} envMapIntensity={c.night ? .08 : .45} /></Inst><Inst geometry={m.box} matrices={m.cores} cast><M c={c.panel} /></Inst><Inst geometry={m.box} matrices={m.units} cast><M c={c.concrete} /></Inst>
      </group>
    </>
  )
}

/** Wings bend from the shoulder and the tips follow late; now and then a bird stops flapping and glides. */
const flapShader = (s: { uniforms: Record<string, unknown>; vertexShader: string }) => {
  s.uniforms.uTime = time
  s.vertexShader = 'uniform float uTime; attribute float aPhase;\n' + s.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
    float w = abs(position.x), beat = uTime * (8. + 2.5 * fract(aPhase * 3.7)) + aPhase * 6.28, go = .18 + .82 * smoothstep(-.35, .3, sin(uTime * .7 + aPhase * 6.28));
    transformed.y += (sin(beat) * w * .62 + sin(beat - 1.) * max(w - .85, 0.) * .75) * go + w * .1;`)
}
const birdGeometry = () => {
  const g = new THREE.BufferGeometry(), v = [[0, .1, 1.05], [-.16, 0, .1], [.16, 0, .1], [0, 0, -.7], [-.32, 0, -1.15], [.32, 0, -1.15], [.1, 0, .5], [.1, 0, -.3], [1, 0, .55], [.95, 0, -.2], [2.2, 0, -.35], [-.1, 0, .5], [-.1, 0, -.3], [-1, 0, .55], [-.95, 0, -.2], [-2.2, 0, -.35]]
  g.setAttribute('position', new THREE.Float32BufferAttribute(v.flat(), 3)); g.setIndex([0, 1, 2, 1, 3, 2, 3, 4, 5, 6, 7, 8, 7, 9, 8, 8, 9, 10, 11, 13, 12, 12, 13, 14, 13, 15, 14]); return g
}
type Fly = (i: number, t: number, out: THREE.Vector3) => void
/** Three flocks: one circling the towers, one crossing the sky in a V, and white egrets low over the field. */
const FLOCKS: { n: number; size: number; tone: 'dark' | 'white'; fly: Fly }[] = [
  { n: 17, size: 1.5, tone: 'dark', fly: (i, t, o) => { const a = t * .17 + (i % 6) * .11 + Math.floor(i / 6) * .19 + Math.sin(t * .4 + i * 2.1) * .05, r = 1 + ((i * 37) % 11) / 34; o.set(6 + Math.cos(a) * 104 * r, 88 + ((i * 53) % 13) * 1.5 + Math.sin(t * .55 + i) * 3.5 + Math.sin(a) * 7, 92 + Math.sin(a) * 70 * r) } },
  { n: 13, size: 1.7, tone: 'dark', fly: (i, t, o) => { const u = ((t + 9) % 30) / 30, k = Math.ceil(i / 2), s = 250 - u * 470 + k * 7.5, w = (i % 2 ? 1 : -1) * k * 4.6; o.set(51 - .899 * s + .438 * w, 70 + Math.sin(u * 5) * 6 + Math.sin(t * .9 + i) * .8 + k * .4, 177 + .438 * s + .899 * w) } },
  { n: 11, size: 1.35, tone: 'white', fly: (i, t, o) => { const a = -t * .13 + 1.2 + (i % 5) * .085 + Math.floor(i / 5) * .14; o.set(-14 + Math.cos(a) * (72 + ((i * 29) % 9) * 1.6), 26 + ((i * 41) % 9) * 1.3 + Math.sin(t * .6 + i * 1.3) * 2.2 + Math.cos(a * 2) * 6, -52 + Math.sin(a) * (86 + ((i * 17) % 7) * 2)) } },
]
function Birds({ c, progress }: { c: Colors; progress: RefObject<number> }) {
  const refs = useRef<(THREE.InstancedMesh | null)[]>([]), o = useMemo(() => new THREE.Object3D(), []), to = useMemo(() => new THREE.Vector3(), [])
  const geo = useMemo(() => FLOCKS.map((f, k) => { const g = birdGeometry(); g.setAttribute('aPhase', new THREE.InstancedBufferAttribute(Float32Array.from({ length: f.n }, (_, i) => ((i * 61 + k * 13) % 97) / 97), 1)); return g }), [])
  useFrame(() => {
    const t = time.value + 20, show = smooth((grow.value - .7) / .3) * (1 - smooth(progress.current * 7 - .15)) // the close-ups are about the parcel
    FLOCKS.forEach((f, k) => {
      const m = refs.current[k]; if (!m) return
      m.visible = show > .01; if (!m.visible) return
      for (let i = 0; i < f.n; i++) { f.fly(i, t, o.position); f.fly(i, t + .12, to); o.lookAt(to); o.scale.setScalar(f.size * show + .001); o.updateMatrix(); m.setMatrixAt(i, o.matrix) }
      m.instanceMatrix.needsUpdate = true
    })
  })
  return FLOCKS.map((f, k) => <instancedMesh key={k} ref={el => { refs.current[k] = el }} args={[geo[k], undefined, f.n]} frustumCulled={false}><meshBasicMaterial color={f.tone === 'white' ? (c.night ? '#dfeee4' : '#fffef6') : c.bird} side={THREE.DoubleSide} fog={false} onBeforeCompile={flapShader as never} /></instancedMesh>)
}

/** Fireflies over the grass and between the trees, only at night. */
function Fireflies() {
  const { geo, mat } = useMemo(() => {
    const n = 90, at = new Float32Array(n * 3), ph = new Float32Array(n), m = campusModel(), p = new THREE.Vector3()
    for (let i = 0; i < n; i++) { p.setFromMatrixPosition(m.trees[(i * 53) % m.trees.length]); at.set([p.x + Math.sin(i * 9.1) * 9, p.y + 2 + (i % 7) * 1.3, p.z + Math.cos(i * 5.3) * 9], i * 3); ph[i] = (i * 61 % 97) / 97 }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(at, 3)); geo.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1))
    const mat = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, uniforms: { uTime: time, uGrow: grow },
      vertexShader: 'uniform float uTime; uniform float uGrow; attribute float aPhase; varying float vA; void main() { float k = aPhase * 6.283; vec3 p = position + vec3(sin(uTime * .5 + k) * 5., sin(uTime * .8 + k * 2.) * 2., cos(uTime * .42 + k * 3.) * 5.); vA = pow(max(sin(uTime * (.9 + aPhase) + k * 4.), 0.), 3.) * step(1., uGrow); vec4 v = modelViewMatrix * vec4(p, 1.); gl_Position = projectionMatrix * v; gl_PointSize = 6200. / -v.z; }',
      fragmentShader: 'varying float vA; void main() { float d = length(gl_PointCoord - .5) * 2.; gl_FragColor = vec4(1., .87, .42, vA * (pow(max(1. - d, 0.), 2.4) + smoothstep(.26, .12, d))); }' })
    return { geo, mat }
  }, [])
  return <points geometry={geo} material={mat} frustumCulled={false} />
}

/**
 * Switching between day and night: React has already set the new colours, so start every material and light from what was
 * on screen and ease it across. Windows have their own sequence.
 */
type Lit = { color?: THREE.Color; groundColor?: THREE.Color; emissive?: THREE.Color; intensity?: number }
function Dusk({ c }: { c: Colors }) {
  const { scene } = useThree(), seen = useRef(new Map<object, { v: number[]; end: number[] }>()), run = useRef<{ k: number; items: { set: (v: number[]) => void; a: number[]; b: number[]; key: object }[] } | null>(null)
  useLayoutEffect(() => {
    const items: NonNullable<typeof run.current>['items'] = [], first = seen.current.size === 0
    const track = (key: object, now: number[], set: (v: number[]) => void) => {
      const old = seen.current.get(key), b = old && now.every((x, i) => Math.abs(x - old.v[i]) < 1e-6) ? old.end : now // untouched by React: keep easing to where it was going
      if (old && !first && b.some((x, i) => x !== old.v[i])) { set(old.v); items.push({ set, a: old.v, b, key }) } else seen.current.set(key, { v: now, end: now })
    }
    const visit = (x: Lit) => { const list = [x.color, x.groundColor, x.emissive].filter(q => q instanceof THREE.Color); track(x, [...list.flatMap(q => q!.toArray()), ...(typeof x.intensity === 'number' ? [x.intensity] : [])], v => { list.forEach((q, i) => q!.fromArray(v, i * 3)); if (typeof x.intensity === 'number') x.intensity = v[list.length * 3] }) }
    scene.traverse(q => {
      if ((q as THREE.Light).isLight) visit(q as never)
      const m = q as THREE.InstancedMesh; if (!m.isMesh) return
      for (const k of [m.material].flat()) visit(k as Lit)
      if (m.isInstancedMesh && m.instanceColor && m.count < 900) { const attr = m.instanceColor; track(attr, [...attr.array], v => { attr.array.set(v); attr.needsUpdate = true }) }
    })
    run.current = items.length ? { k: 0, items } : null
  }, [c, scene])
  useFrame((_, dt) => {
    const r = run.current; if (!r) return
    r.k = Math.min(1, r.k + Math.min(dt, .05) / 1.5); const e = smooth(r.k)
    for (const i of r.items) { const v = i.b.map((x, n) => lerp(i.a[n], x, e)); i.set(v); seen.current.set(i.key, { v: r.k === 1 ? i.b : v, end: i.b }) }
    if (r.k === 1) run.current = null
  })
  return null
}

/** Students on the real path network and traffic on the real roads. */
const SHIRTS = ['#f7f1e3', '#2c5f8f', '#c8321a', '#1f6b4b', '#e9a23b', '#6b4c8a', '#e6d7bd', '#24504a']
const FLEET = [0, 1, 0, 2, 3, 0, 2, 3, 1, 0, 2, 0, 3, 2]
function Life({ c }: { c: Colors }) {
  const m = campusModel(), N = innerWidth < 700 ? 26 : 54
  const body = useRef<THREE.InstancedMesh>(null), head = useRef<THREE.InstancedMesh>(null), cars = useRef<(THREE.Group | null)[]>([])
  const people = useMemo(() => {
    const next: Record<string, string[]> = {}; for (const [a, b] of edges) { (next[a] ??= []).push(b); (next[b] ??= []).push(a) }
    const keys = Object.keys(next).filter(k => next[k].length)
    return { next, all: Array.from({ length: N }, (_, i) => { const a = keys[(i * 7) % keys.length]; return { a, b: next[a][i % next[a].length], u: Math.random(), v: 2.4 + Math.random() * 1.6, off: (Math.random() - .5) * 3.4, ph: Math.random() * 9 } }) }
  }, [N])
  useLayoutEffect(() => { const k = SHIRTS.map(x => new THREE.Color(x)); if (c.night) k.forEach(x => x.multiplyScalar(.75)); for (let i = 0; i < N; i++) body.current!.setColorAt(i, k[i % k.length]); body.current!.instanceColor!.needsUpdate = true; body.current!.frustumCulled = head.current!.frustumCulled = false }, [N, c])
  const o = useMemo(() => new THREE.Object3D(), []), at = useMemo(() => new THREE.Vector3(), []), dir = useMemo(() => new THREE.Vector3(), [])
  useFrame(({ clock }, dt) => {
    const t = clock.elapsedTime, d = Math.min(dt, .05), show = smooth((grow.value - .8) / .2)
    people.all.forEach((w, i) => {
      let A = nodes[w.a], B = nodes[w.b], L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1
      w.u += (w.v * d) / L
      if (w.u >= 1) { const opts = people.next[w.b].filter(n => n !== w.a), from = w.b; w.b = opts.length ? opts[Math.floor(Math.random() * opts.length)] : w.a; w.a = from; w.u = 0; A = nodes[w.a]; B = nodes[w.b]; L = Math.hypot(B[0] - A[0], B[1] - A[1]) || 1 }
      const x = lerp(A[0], B[0], w.u) - ((B[1] - A[1]) / L) * w.off, y = lerp(A[1], B[1], w.u) + ((B[0] - A[0]) / L) * w.off
      o.position.set(x, levelAt([x, y] as P) + Math.abs(Math.sin(t * w.v * 2.4 + w.ph)) * .22, -y); o.rotation.set(0, Math.atan2(B[0] - A[0], -(B[1] - A[1])), Math.sin(t * w.v * 2.4 + w.ph) * .06); o.scale.setScalar(1.25 * show + .001); o.updateMatrix()
      body.current!.setMatrixAt(i, o.matrix); head.current!.setMatrixAt(i, o.matrix)
    })
    body.current!.instanceMatrix.needsUpdate = head.current!.instanceMatrix.needsUpdate = true
    cars.current.forEach((g, i) => { if (!g) return; const l = LANES[i % 4], fast = i % 4 < 2 ? 1.5 : 1, u = (i * .271 + t * .0165 * fast) % 1; l.getPointAt(u, at); l.getTangentAt(u, dir); g.position.copy(at); g.rotation.y = Math.atan2(dir.x, dir.z); g.scale.setScalar(Math.max(.001, 1.35 * smooth(Math.sin(u * Math.PI) * 14) * show)) })
  })
  return (
    <>
      <instancedMesh ref={body} args={[m.person, undefined, N]}><meshStandardMaterial vertexColors roughness={.9} /></instancedMesh><instancedMesh ref={head} args={[m.head, undefined, N]}><meshStandardMaterial color={c.night ? '#7a5038' : '#9a6242'} roughness={.9} /></instancedMesh>
      {FLEET.map((k, i) => <group key={i} ref={el => { cars.current[i] = el }}><mesh geometry={VEHICLES[k]}><meshStandardMaterial vertexColors roughness={.7} /></mesh>{c.night && <><mesh position={[0, 1.1, k === 1 ? 5.4 : 2.7]}><boxGeometry args={[1.8, .4, .2]} /><meshBasicMaterial color="#fff1c4" /></mesh><mesh position={[0, 1.1, k === 1 ? -5.4 : -2.7]}><boxGeometry args={[1.8, .3, .2]} /><meshBasicMaterial color="#ff4a30" /></mesh></>}</group>)}
    </>
  )
}

const curve = (pts: THREE.Vector3[]) => new THREE.CatmullRomCurve3(pts, false, 'catmullrom', .12)
const TOP = G + 3 * FLOOR_H + 2, DOOR = V(-31.6, TOP, -91)
// Main gate, round the loop, up the west facade to floor 3.
const HERO = curve([...['main-gate', 'loop-4', 'loop-3'].map(i => V(nodes[i][0], G + 1.1, nodes[i][1])), V(-23.5, G + 1.1, -118), V(-32.2, G + 1.1, -101), V(-33.4, G + 1.1, -93), V(-33, G + 3, -91), V(-32.6, TOP, -91)])

function Parcel({ c }: { c: Colors }) {
  return <><mesh castShadow><boxGeometry args={[3.4, 2.5, 2.8]} /><meshStandardMaterial color={c.parcel} roughness={.8} /></mesh><mesh><boxGeometry args={[.7, 2.56, 2.86]} /><meshStandardMaterial color={c.tape} /></mesh></>
}

// Camera stops: hero, request, matched, tracking, handover. a = compass angle the camera sits at, e = elevation, r = distance.
const SHOTS = [
  { t: V(-32, 27, -6), a: 26, e: 18.5, r: 575 }, { t: V(4, 14, -138), a: 160, e: 25, r: 262 }, { t: V(4, 7, -132), a: 138, e: 32, r: 285 },
  { t: V(-14, 9, -112), a: 112, e: 27, r: 262 }, { t: V(-30, 15, -90), a: 74, e: 15, r: 158 },
]

function Director({ progress, c, still }: { progress: RefObject<number>; c: Colors; still: boolean }) {
  const { camera, size } = useThree(), m = campusModel()
  const p = useRef(0), mouse = useRef([0, 0]), eased = useRef([0, 0]), look = useRef(new THREE.Vector3()), born = useRef(-1)
  const tube = useMemo(() => new THREE.TubeGeometry(HERO, 240, .95, 10, false), [])
  const parcel = useRef<THREE.Group>(null), start = useRef<THREE.Group>(null), end = useRef<THREE.Group>(null), courier = useRef<THREE.Group>(null), band = useRef<THREE.Mesh>(null), ring = useRef<THREE.Mesh>(null)
  useLayoutEffect(() => {
    const move = (e: PointerEvent) => { mouse.current = [e.clientX / innerWidth - .5, e.clientY / innerHeight - .5] }
    addEventListener('pointermove', move, { passive: true }); return () => removeEventListener('pointermove', move)
  }, [])
  useLayoutEffect(() => { // keep the model clear of the copy: right half on wide screens, lower part on phones
    const cam = camera as THREE.PerspectiveCamera, wide = size.width > 900
    cam.setViewOffset(size.width, size.height, wide ? -size.width * .19 : 0, wide ? 0 : -size.height * .17, size.width, size.height)
    cam.fov = wide ? 20 : 30; cam.updateProjectionMatrix()
  }, [camera, size])
  const pulse = useMemo(() => (s: { uniforms: Record<string, unknown>; vertexShader: string; fragmentShader: string }) => {
    s.uniforms.uTime = time; s.uniforms.uPulse = { value: new THREE.Color(c.pulse) }
    s.vertexShader = 'varying float vAlong;\n' + s.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vAlong = uv.x;')
    s.fragmentShader = 'uniform float uTime; uniform vec3 uPulse; varying float vAlong;\n' + s.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n float f = fract(vAlong * 5. - uTime * .55); diffuseColor.rgb = mix(diffuseColor.rgb, uPulse, smoothstep(.72, .98, f) * (1. - smoothstep(.98, 1., f)));')
  }, [c])
  useFrame(({ clock }, dt) => {
    const t = still ? 6 : clock.elapsedTime, d = Math.min(dt, .05)
    if (born.current < 0) born.current = clock.elapsedTime
    time.value = t; grow.value = still ? 1 : Math.max(grow.value, clamp((clock.elapsedTime - born.current - .15) / 2.4))
    p.current = still ? progress.current : THREE.MathUtils.damp(p.current, progress.current, 5, d)
    eased.current = eased.current.map((v, i) => THREE.MathUtils.damp(v, mouse.current[i], 4, d)) as [number, number]
    const s = p.current * (SHOTS.length - 1), i = Math.min(SHOTS.length - 2, Math.floor(s)), k = smooth(s - i), A = SHOTS[i], B = SHOTS[i + 1], wide = size.width > 900
    const idle = 1 - smooth(s), intro = 1 - smooth(grow.value), dolly = i === 0 ? Math.sin(k * Math.PI) * 60 : 0
    const a = THREE.MathUtils.degToRad(lerp(A.a, B.a, k) + (Math.sin(t * .1) * 5 - intro * 34) * idle + eased.current[0] * 5), e = THREE.MathUtils.degToRad(lerp(A.e, B.e, k) + dolly * .12 + eased.current[1] * 3 + intro * 9 * idle)
    const r = lerp(A.r, B.r, k) * (i === 0 && !wide ? lerp(1.02, 1, k) : 1) + dolly + intro * 70
    look.current.lerpVectors(A.t, B.t, k); if (!wide) look.current.y += 40 * idle
    camera.position.set(look.current.x - Math.sin(a) * Math.cos(e) * r, look.current.y + Math.sin(e) * r, look.current.z - Math.cos(a) * Math.cos(e) * r)
    camera.lookAt(look.current)
    // The parcel waits out of sight in the hero, then the scroll carries it.
    const story = smooth((s - 2) / 1.75), reveal = Math.max(smooth((s - .5) / .5) * .02, smooth((s - 1.1) / .7))
    tube.setDrawRange(0, Math.floor((tube.index!.count / 6) * reveal) * 6)
    const pos = HERO.getPointAt(Math.min(.999, story)); parcel.current!.position.set(pos.x, pos.y + 2 + Math.sin(t * 3) * .25, pos.z); parcel.current!.rotation.y = t * .5; parcel.current!.scale.setScalar(1.25 * smooth((s - .45) * 3) + .001)
    start.current!.scale.setScalar((1 + Math.sin(t * 2.4) * .06) * smooth((s - .3) * 3) + .001); end.current!.scale.setScalar((1 + Math.sin(t * 2.4 + 1) * .06) * smooth((s - 1.2) * 2) + .001)
    const wave = (t * .55) % 1; ring.current!.scale.setScalar(4 + wave * 10); (ring.current!.material as THREE.MeshBasicMaterial).opacity = (1 - wave) * .7 * smooth((s - .6) * 3) * (1 - smooth((s - 2) * 3))
    const walk = smooth((s - 1) / .9), from = V(40, G + 2.6, -141), to = V(9, G + 2.6, -152)
    courier.current!.position.lerpVectors(from, to, walk); courier.current!.position.y += Math.abs(Math.sin(walk * 22)) * .5; courier.current!.scale.setScalar(smooth((s - .6) * 3) * (1 - smooth((s - 2.1) * 5)) + .001)
    const glow = smooth((s - 2.9) * 1.6); band.current!.visible = glow > .01; (band.current!.material as THREE.MeshBasicMaterial).opacity = glow * (.75 + Math.sin(t * 3) * .2)
  })
  const glow = { emissive: c.route, emissiveIntensity: c.night ? .8 : .15 }
  return (
    <>
      <mesh geometry={tube}><meshStandardMaterial key={c.route} color={c.route} roughness={.5} {...glow} onBeforeCompile={pulse as never} /></mesh>
      <mesh ref={band} geometry={m.band} position-y={G + 3 * FLOOR_H - .1} visible={false}><meshBasicMaterial color={c.night ? c.route : '#ffb81c'} transparent opacity={0} /></mesh>
      <mesh ref={ring} position={V(nodes['main-gate'][0], G + .5, nodes['main-gate'][1])} rotation-x={-Math.PI / 2}><ringGeometry args={[.86, 1, 48]} /><meshBasicMaterial color={c.pin} transparent opacity={0} side={THREE.DoubleSide} depthWrite={false} /></mesh>
      <group ref={start} position={V(nodes['main-gate'][0], G + 1.4, nodes['main-gate'][1])}><mesh rotation-x={Math.PI / 2}><torusGeometry args={[4, 1.35, 12, 36]} /><meshStandardMaterial color={c.pin} {...glow} /></mesh><mesh><cylinderGeometry args={[3, 3, .8, 28]} /><meshStandardMaterial color={c.pinIn} /></mesh></group>
      <group ref={end} position={DOOR.clone().add(new THREE.Vector3(-.6, 1.2, 0))}><mesh rotation-y={-.24}><boxGeometry args={[1.6, 7, 7]} /><meshStandardMaterial color={c.pin} {...glow} /></mesh><mesh position-x={-.55} rotation-y={-.24}><boxGeometry args={[.9, 3.2, 3.2]} /><meshStandardMaterial color={c.pinIn} /></mesh></group>
      <group ref={parcel}><Parcel c={c} /></group>
      <group ref={courier}><mesh castShadow><capsuleGeometry args={[1.3, 2.4, 6, 14]} /><meshStandardMaterial color={c.night ? '#4fcb9b' : '#08624a'} /></mesh><mesh position-y={3.4}><sphereGeometry args={[1.15, 18, 18]} /><meshStandardMaterial color="#b9794f" /></mesh><mesh position={[0, .7, 1.5]}><boxGeometry args={[2.3, 2.4, 1.3]} /><meshStandardMaterial color={c.night ? '#fffdf6' : '#c8321a'} /></mesh></group>
    </>
  )
}

export default function CampusScene({ progress, dark, active, still = false, onReady }: { progress: RefObject<number>; dark: boolean; active: boolean; still?: boolean; onReady?: () => void }) {
  const c = dark ? DARK : LIGHT
  return (
    <Canvas shadows="percentage" dpr={[1, 1.75]} frameloop={active ? 'always' : 'never'} camera={{ fov: 20, near: 30, far: 1500 }} gl={{ antialias: true, alpha: true, powerPreference: 'high-performance' }} onCreated={({ gl }) => { gl.toneMapping = THREE.NoToneMapping; onReady?.() }} aria-hidden>
      <hemisphereLight args={[c.skyColor, c.bounce, c.sky]} />
      {/* Late-afternoon sun from the north-west, so the field side and the brick towers both catch it. */}
      <directionalLight position={[-210, 190, -190]} intensity={c.sun} color={c.sunColor} castShadow shadow-mapSize={[4096, 4096]} shadow-bias={-.0005} shadow-normalBias={.5}><orthographicCamera attach="shadow-camera" args={[-270, 270, 230, -230, 1, 760]} /></directionalLight>
      <directionalLight position={[-120, 120, 240]} intensity={c.sun * .28} color={c.skyColor} />
      <Campus c={c} /><Life c={c} /><Birds c={c} progress={progress} />{c.night && <Fireflies />}
      <Director progress={progress} c={c} still={still} />
      <Dusk c={c} />
    </Canvas>
  )
}
