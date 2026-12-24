import data from '../data/preview.json' with { type: 'json' }
import type { Quote, Size } from './types'

/**
 * The static preview (GitHub Pages) has no server. It answers the landing page's three public questions from a snapshot
 * of the real rules and campus. The price formula mirrors backend/app/services/pricing.py, and tools/check_preview.mjs
 * proves the two agree on every route.
 */
export interface PreviewQuote { pickup_location_id: number; pickup_floor: number; dropoff_location_id: number; dropoff_floor: number; size: Size }
const p = data.pricing, { locations, nodes, edges } = data.campus
const at = new Map(nodes.map(n => [n.id, n]))
const ways = new Map<string, [string, number][]>()
for (const e of edges) if (e.is_open) for (const [a, b] of [[e.a, e.b], [e.b, e.a]]) ways.set(a, [...(ways.get(a) ?? []), [b, e.length_m]])
const round = (n: number) => { const f = Math.floor(n), d = n - f; return d > .5 || (d === .5 && f % 2) ? f + 1 : f } // same as Python

function walk(from: string, to: string) {
  const best = new Map([[from, 0]]), prev = new Map<string, string>(), open = new Set([from])
  while (open.size) {
    const n = [...open].reduce((a, b) => (best.get(b)! < best.get(a)! ? b : a)); open.delete(n)
    if (n === to) break
    for (const [m, w] of ways.get(n) ?? []) { const d = best.get(n)! + w; if (d < (best.get(m) ?? Infinity)) { best.set(m, d); prev.set(m, n); open.add(m) } }
  }
  const path = [to]; while (path[0] !== from) path.unshift(prev.get(path[0])!)
  return { metres: best.get(to)!, path }
}

export function quote(b: PreviewQuote, now = new Date()): Quote {
  const from = locations.find(l => l.id === b.pickup_location_id)!, to = locations.find(l => l.id === b.dropoff_location_id)!, { metres, path } = walk(from.node_id, to.node_id)
  const floors = from.building_id != null && from.building_id === to.building_id ? Math.abs(b.pickup_floor - b.dropoff_floor) : Math.abs(b.pickup_floor) + Math.abs(b.dropoff_floor)
  const total = metres + [from, to].reduce((s, l) => s + (l.building_id ? 18 : 0), 0), distance = round(total), seconds = round(total / 1.2 + floors * 22)
  const lines: [string, number][] = [['Base fee', p.base_fee], [`Walk, ${distance} m`, round(p.per_100m * distance / 100)], [`Stairs, ${floors} floor${floors === 1 ? '' : 's'}`, p.per_floor * floors], [`${b.size[0].toUpperCase()}${b.size.slice(1)} package`, { envelope: 0, small: 0, medium: p.size_medium, large: p.size_large }[b.size]]]
  const sum = () => lines.reduce((s, [, v]) => s + v, 0), dhaka = new Date(now.getTime() + 6 * 36e5), day = (dhaka.getUTCDay() + 6) % 7, clock = dhaka.toISOString().slice(11, 16)
  const peak = p.peak_windows.filter(w => w.days.includes(day) && w.start <= clock && clock < w.end).sort((x, y) => y.multiplier - x.multiplier)[0]
  if (peak) lines.push([peak.label, round(sum() * (peak.multiplier - 1))])
  const raw = sum(), charge = Math.max(100, Math.ceil(raw / 100) * 100)
  if (charge !== raw) lines.push(['Rounding', charge - raw])
  const effort = distance / 200 + floors / 3 + { envelope: 0, small: 0, medium: .7, large: 1.6 }[b.size]
  return {
    charge, reward: Math.min(charge, Math.ceil(charge * (1 - p.commission_pct / 100) / 100) * 100), distance_m: distance, floors, eta_minutes: Math.ceil(seconds / 60) + 4, difficulty: effort < 1.5 ? 1 : effort < 3 ? 2 : 3,
    path: path.map(id => { const { x, y } = at.get(id)!; return { id, x, y } }), breakdown: lines.filter(([, v]) => v).map(([label, amount]) => ({ label, amount })),
  }
}

export function answer(path: string, body?: unknown): unknown {
  if (path === '/config') return data.config
  if (path === '/campus/map') return data.campus
  if (path === '/quote') return quote(body as PreviewQuote)
  if (path === '/stats') return null
  throw new Error(`The preview has no answer for ${path}`)
}
