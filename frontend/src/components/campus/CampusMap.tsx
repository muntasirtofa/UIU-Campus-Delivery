import { Compass, Maximize, Minus, Plus } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import geo from '@/data/campus.json'
import type { Loc, Pt } from '@/lib/types'
import { cn } from '@/lib/utils'

type P = [number, number]
type View = { x: number; y: number; w: number }
const TILT = 12.5 // the campus leans this many degrees west of north
const rot = (deg: number) => { const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a); return ([x, y]: P): P => [x * c - y * s, -(x * s + y * c)] }
const d = (pts: P[], close = true) => 'M' + pts.map(p => p.map(v => v.toFixed(1)).join(',')).join('L') + (close ? 'Z' : '')

export interface MapProps {
  pickup?: Pt | null; dropoff?: Pt | null; path?: Pt[]; live?: Pt | null; moving?: boolean
  locations?: Loc[]; selected?: number | null; onPick?: (l: Loc) => void
  people?: (Pt & { id: string; name: string; busy?: boolean })[]
  jobs?: (Pt & { id: string; label: string; active?: boolean })[]; onJob?: (id: string) => void
  paths?: { a: Pt; b: Pt; id: string; open: boolean }[]; onPath?: (id: string) => void
  landscape?: boolean; fit?: 'route' | 'campus'; className?: string; label?: string; children?: ReactNode
}

/** Interactive UIU campus map in metres, drawn from OpenStreetMap geometry. */
export function CampusMap({ pickup, dropoff, path, live, moving, locations, selected, onPick, people, jobs, onJob, paths, onPath, landscape, fit = 'route', className, label = 'UIU campus map', children }: MapProps) {
  const box = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState({ w: 0, h: 0 })
  const turn = landscape ? 90 - TILT : -TILT
  const pr = useMemo(() => rot(turn), [turn])
  const q = useCallback((p: Pt): P => pr([p.x, p.y]), [pr])
  const shapes = useMemo(() => {
    const m = (a: number[][]) => (a as P[]).map(pr)
    const [a, b, c, e] = m(geo.field)
    const mix = (p: P, r: P, t: number): P => [p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t]
    return {
      campus: d(m(geo.boundary)), main: d(m(geo.main)), field: d(m(geo.field)), fountain: d(m(geo.fountain)), bus: d(m(geo.bus)),
      stripes: Array.from({ length: 6 }, (_, i) => d([mix(a, e, i / 6), mix(b, c, i / 6), mix(b, c, (i + .5) / 6), mix(a, e, (i + .5) / 6)])),
      roads: geo.roads.map(r => ({ w: r.w, d: d(m(r.p), false) })), context: geo.context.map(c => d(m(c.p))),
      all: m([...geo.boundary, ...['main-gate', 'bus-stop', 'field-gate'].flatMap(k => (geo.nodes as unknown as Record<string, number[]>)[k] ? [(geo.nodes as unknown as Record<string, number[]>)[k].slice(0, 2)] : [])]),
    }
  }, [pr])

  const target = useMemo<View>(() => {
    const focus = fit === 'route' ? [...(path?.length ? path.map(q) : []), ...[pickup, dropoff].filter(Boolean).map(p => q(p!))] : []
    const pts = focus.length > 1 ? focus : shapes.all
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1])
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]
    const pad = focus.length > 1 ? (size.w < 500 ? 1.8 : 1.45) : 1.16, aspect = size.w && size.h ? size.w / size.h : 1
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, w: Math.max((x1 - x0) * pad, (y1 - y0) * pad * aspect, focus.length ? 95 * Math.max(1, aspect) : 0) }
  }, [fit, path, pickup, dropoff, q, shapes, size])

  const [view, setView] = useState<View | null>(null)
  const now = useRef<View | null>(null), raf = useRef(0), moved = useRef(false)
  const glide = useCallback((to: View, ms = 700) => {
    cancelAnimationFrame(raf.current)
    const from = now.current, t0 = performance.now()
    if (!from || matchMedia('(prefers-reduced-motion: reduce)').matches) { now.current = to; setView(to); return }
    const step = (t: number) => {
      const k = Math.min(1, (t - t0) / ms), e = 1 - (1 - k) ** 4
      now.current = { x: from.x + (to.x - from.x) * e, y: from.y + (to.y - from.y) * e, w: from.w + (to.w - from.w) * e }
      setView(now.current)
      if (k < 1) raf.current = requestAnimationFrame(step)
    }
    raf.current = requestAnimationFrame(step)
  }, [])
  useEffect(() => { const o = new ResizeObserver(([e]) => setSize({ w: e.contentRect.width, h: e.contentRect.height })); o.observe(box.current!); return () => o.disconnect() }, [])
  useEffect(() => { if (size.w && !moved.current) glide(target) }, [target, size.w, glide])
  useEffect(() => () => cancelAnimationFrame(raf.current), [])

  const zoom = useCallback((f: number, at?: P) => {
    const v = now.current; if (!v) return
    moved.current = true
    const w = Math.min(620, Math.max(45, v.w * f)), k = w / v.w, [ax, ay] = at ?? [v.x, v.y]
    glide({ x: ax + (v.x - ax) * k, y: ay + (v.y - ay) * k, w }, at ? 80 : 260)
  }, [glide])
  const reset = () => { moved.current = false; glide(target) }

  // Ctrl/pinch zooms; a plain wheel keeps scrolling the page.
  const toWorld = (cx: number, cy: number): P => { const r = box.current!.getBoundingClientRect(), v = now.current!, k = v.w / r.width; return [v.x + (cx - r.left - r.width / 2) * k, v.y + (cy - r.top - r.height / 2) * k] }
  useEffect(() => {
    const el = box.current!
    const wheel = (e: WheelEvent) => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); zoom(Math.exp(e.deltaY * .004), toWorld(e.clientX, e.clientY)) } }
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel)
  }, [zoom])
  const pointers = useRef(new Map<number, P>()), dragged = useRef(false)
  const down = (e: React.PointerEvent) => { pointers.current.set(e.pointerId, [e.clientX, e.clientY]); dragged.current = false }
  const move = (e: React.PointerEvent) => {
    const prev = pointers.current.get(e.pointerId); if (!prev || !now.current) return
    const cur: P = [e.clientX, e.clientY]
    if (pointers.current.size === 2) {
      const other = [...pointers.current].find(([id]) => id !== e.pointerId)![1]
      const a = Math.hypot(prev[0] - other[0], prev[1] - other[1]), b = Math.hypot(cur[0] - other[0], cur[1] - other[1])
      if (a && b) zoom(a / b, toWorld((cur[0] + other[0]) / 2, (cur[1] + other[1]) / 2))
      dragged.current = true
    } else {
      if (!dragged.current && Math.hypot(cur[0] - prev[0], cur[1] - prev[1]) < 4) return
      if (!dragged.current) { dragged.current = true; moved.current = true; box.current!.setPointerCapture(e.pointerId) }
      cancelAnimationFrame(raf.current)
      const k = now.current.w / size.w
      now.current = { ...now.current, x: now.current.x - (cur[0] - prev[0]) * k, y: now.current.y - (cur[1] - prev[1]) * k }
      setView(now.current)
    }
    pointers.current.set(e.pointerId, cur)
  }
  const up = (e: React.PointerEvent) => pointers.current.delete(e.pointerId)

  const v = view ?? target, m = size.w ? v.w / size.w : .5, h = size.w ? (v.w * size.h) / size.w : v.w // m = metres per pixel
  const route = path && path.length > 1 ? d(path.map(q), false) : null
  const at = (p: Pt) => `translate(${q(p).map(n => n.toFixed(2)).join(' ')})`
  const text = { fontSize: 12.5 * m, fontWeight: 650, fill: 'var(--ink)', stroke: 'var(--map-campus)', strokeWidth: 3.5 * m, paintOrder: 'stroke' as const, textAnchor: 'middle' as const }

  // Names give way to each other when space is tight. The chosen places are named first.
  const named = new Set<unknown>(), taken: [number, number, number][] = []
  const same = (l: Pt, o?: Pt | null) => !!o && l.x === o.x && l.y === o.y
  const rank = (l: Pt & { id: unknown }) => (l.id === selected || same(l, pickup) || same(l, dropoff) ? 0 : 1)
  for (const l of [...(locations ?? [])].filter(l => l.is_active).sort((a, b) => rank(a) - rank(b))) {
    const [x, y] = q(l), top = y - 12 * m, half = (l.name.length * 3.6 + 4) * m
    if (rank(l) && (v.w >= 330 || top < v.y - h / 2 + 14 * m || taken.some(([tx, ty, th]) => Math.abs(tx - x) < half + th && Math.abs(ty - top) < 17 * m))) continue
    named.add(l.id); taken.push([x, top, half])
  }

  return (
    <div ref={box} className={cn('relative isolate overflow-hidden rounded-card bg-[var(--map-ground)] select-none', className)} style={{ touchAction: moved.current ? 'none' : 'pan-y pinch-zoom' }}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}>
      <svg role={onPick || onJob || onPath ? 'group' : 'img'} aria-label={label} className="absolute inset-0 size-full cursor-grab active:cursor-grabbing" viewBox={`${v.x - v.w / 2} ${v.y - h / 2} ${v.w} ${h}`}>
        {shapes.context.map((c, i) => <path key={i} d={c} fill="var(--map-context)" />)}
        {[1.6, 0].map(edge => shapes.roads.map((r, i) => <path key={`${edge}${i}`} d={r.d} fill="none" stroke={edge ? 'var(--map-road-edge)' : 'var(--map-road)'} strokeWidth={r.w + edge} strokeLinecap="round" strokeLinejoin="round" />))}
        <path d={shapes.campus} fill="var(--map-campus)" stroke="var(--map-line)" strokeWidth={.7} strokeDasharray="3 2" fillOpacity={.75} />
        <path d={shapes.field} fill="var(--map-field)" />{shapes.stripes.map((s, i) => <path key={i} d={s} fill="var(--map-field-2)" />)}
        <path d={shapes.bus} fill="var(--map-context)" /><path d={shapes.fountain} fill="#6fb7c9" fillOpacity={.7} />
        {[5, 4, 3, 2, 1].map(i => <path key={i} d={shapes.main} transform={`translate(${i * .55} ${i * .9})`} fill="var(--map-side)" />)}
        <path d={shapes.main} fill="var(--map-building)" stroke="var(--map-line)" strokeWidth={.5} />
        {paths?.map(e => {
          const [a, b] = [q(e.a), q(e.b)], line = { x1: a[0], y1: a[1], x2: b[0], y2: b[1] }
          return <g key={e.id} role="button" tabIndex={0} aria-label={`Path ${e.id}, ${e.open ? 'open' : 'closed'}`} className="cursor-pointer" onClick={() => !dragged.current && onPath?.(e.id)} onKeyDown={k => k.key === 'Enter' && onPath?.(e.id)}>
            <line {...line} stroke="transparent" strokeWidth={12 * m} /><line {...line} stroke={e.open ? 'var(--primary)' : 'var(--signal)'} strokeWidth={3 * m} strokeDasharray={e.open ? undefined : `${5 * m} ${5 * m}`} strokeLinecap="round" /></g>
        })}
        {route && <>
          <path d={route} fill="none" stroke="var(--map-campus)" strokeWidth={9 * m} strokeLinejoin="round" strokeLinecap="round" />
          <path d={route} fill="none" stroke="var(--primary)" strokeWidth={5 * m} strokeLinejoin="round" strokeLinecap="round" />
          {moving && <path d={route} fill="none" stroke="var(--marigold)" strokeWidth={2 * m} strokeLinecap="round" strokeDasharray="3 4" style={{ animation: 'dash 1.1s linear infinite' }} />}
        </>}
        {locations?.filter(l => l.is_active).map(l => {
          const on = l.id === selected
          return <g key={l.id} transform={at(l)} role={onPick ? 'button' : undefined} tabIndex={onPick ? 0 : undefined} aria-label={l.name} aria-pressed={onPick ? on : undefined} className={cn(onPick && 'cursor-pointer')} onClick={() => !dragged.current && onPick?.(l)} onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), onPick?.(l))}>
            <circle r={(paths ? 9 : 18) * m} fill="transparent" /><circle r={(on ? 8 : 5.5) * m} fill={on ? 'var(--marigold)' : 'var(--map-building)'} stroke="var(--primary)" strokeWidth={2.6 * m} />
            {named.has(l.id) && <text {...text} y={-12 * m}>{l.name}</text>}</g>
        })}
        {pickup && <g transform={at(pickup)}><circle r={11 * m} fill="var(--map-campus)" /><circle r={7 * m} fill="var(--map-building)" stroke="var(--primary)" strokeWidth={4.5 * m} /></g>}
        {dropoff && <g transform={at(dropoff)}><rect x={-11 * m} y={-11 * m} width={22 * m} height={22 * m} rx={5 * m} fill="var(--map-campus)" /><rect x={-8 * m} y={-8 * m} width={16 * m} height={16 * m} rx={3 * m} fill="var(--primary)" /></g>}
        {jobs?.map(j => <g key={j.id} transform={at(j)} role="button" tabIndex={0} aria-label={j.label} className="cursor-pointer" onClick={() => !dragged.current && onJob?.(j.id)} onKeyDown={e => e.key === 'Enter' && onJob?.(j.id)}>
          <rect x={-26 * m} y={-34 * m} width={52 * m} height={24 * m} rx={7 * m} fill={j.active ? 'var(--ink)' : 'var(--marigold)'} /><path d={`M${-5 * m},${-11 * m}h${10 * m}l${-5 * m},${7 * m}z`} fill={j.active ? 'var(--ink)' : 'var(--marigold)'} />
          <text y={-17.5 * m} fontSize={13 * m} fontWeight={700} textAnchor="middle" fill={j.active ? 'var(--ground)' : 'var(--on-marigold)'}>{j.label}</text></g>)}
        {people?.map(p => <g key={p.id} style={{ transform: `translate(${q(p)[0]}px,${q(p)[1]}px)`, transition: 'transform .9s ease-out' }}><circle r={12 * m} fill={p.busy ? 'var(--marigold)' : 'var(--primary)'} stroke="var(--map-campus)" strokeWidth={2.5 * m} /><text y={3.6 * m} fontSize={10 * m} fontWeight={700} textAnchor="middle" fill={p.busy ? 'var(--on-marigold)' : 'var(--on-primary)'}>{p.name.split(' ').map(w => w[0]).slice(0, 2).join('')}</text><title>{p.name}</title></g>)}
        {live && <g style={{ transform: `translate(${q(live)[0]}px,${q(live)[1]}px)`, transition: 'transform .9s ease-out' }}>
          <circle r={13 * m} fill="var(--marigold)" style={{ animation: 'ping-soft 1.8s ease-out infinite', transformBox: 'fill-box', transformOrigin: 'center' }} />
          <circle r={11 * m} fill="var(--marigold)" stroke="var(--map-campus)" strokeWidth={3 * m} /><path d={`M${-4.5 * m},${-3 * m}h${9 * m}v${7.5 * m}h${-9 * m}zM0,${-3 * m}v${3 * m}`} fill="none" stroke="var(--on-marigold)" strokeWidth={1.7 * m} strokeLinejoin="round" /></g>}
      </svg>
      <div className="absolute right-3 top-3 grid overflow-hidden rounded-[10px] border border-line bg-surface shadow-card [&>button]:grid [&>button]:size-10 [&>button]:place-items-center [&>button:hover]:bg-sunken [&_svg]:size-4.5">
        <button type="button" aria-label="Zoom in" onClick={() => zoom(.7)}><Plus /></button><button type="button" aria-label="Zoom out" onClick={() => zoom(1.43)}><Minus /></button><button type="button" aria-label="Reset the view" onClick={reset}><Maximize /></button>
      </div>
      <span className="pointer-events-none absolute left-3 top-3 flex items-center gap-1 rounded-md bg-surface/85 px-1.5 py-1 text-[11px] font-bold text-muted" title="North"><Compass className="size-3.5" style={{ transform: `rotate(${-45 - turn}deg)` }} />N</span>
      <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="absolute bottom-1.5 right-2 rounded bg-surface/70 px-1 text-[10.5px] text-muted hover:text-ink">© OpenStreetMap contributors</a>
      {children}
    </div>
  )
}
