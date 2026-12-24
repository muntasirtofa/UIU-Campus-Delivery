import { ChartColumn, Table2 } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Card } from './ui/bits'

export interface Series { name: string; color: 'var(--series-1)' | 'var(--series-2)' }
export interface Datum { key: string; label: string; full?: string; values: number[] }

/** Round axis steps: 1, 2 or 5 times a power of ten. */
function ticks(max: number, whole: boolean) {
  if (max <= 0) return [0, 1]
  const raw = max / 3, p = 10 ** Math.floor(Math.log10(raw)), step = Math.max(whole ? 1 : 0, [1, 2, 5, 10].find(k => k * p >= raw)! * p)
  return Array.from({ length: Math.ceil(max / step) + 1 }, (_, i) => i * step)
}

/** Stacked columns in one scale, with a tooltip per column and the same numbers as a table. */
export function Columns({ title, sub, data, series, format, unit = 'Day', height = 210, className, whole = true, axis = format, empty }: { title: string; sub?: ReactNode; data: Datum[]; series: Series[]; format: (n: number) => string; axis?: (n: number) => string; unit?: string; height?: number; className?: string; whole?: boolean; empty?: ReactNode }) {
  const [table, setTable] = useState(false), [on, setOn] = useState<number | null>(null)
  const sum = (d: Datum) => d.values.reduce((a, b) => a + Math.max(0, b), 0), max = Math.max(0, ...data.map(sum)), t = ticks(max, whole), top = t[t.length - 1], every = Math.ceil(data.length / 7)
  return (
    <Card className={className}>
      <div className="mb-5 flex items-start justify-between gap-4"><div><h2 className="display text-xl">{title}</h2>{sub && <p className="mt-1 text-[14px] text-muted">{sub}</p>}</div>
        {max > 0 && <button type="button" onClick={() => setTable(!table)} aria-pressed={table} aria-label={table ? 'Show the chart' : 'Show the numbers as a table'} className="grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink">{table ? <ChartColumn className="size-4.5" /> : <Table2 className="size-4.5" />}</button>}</div>
      {max === 0 ? <div className="grid place-items-center rounded-xl bg-sunken px-6 text-center text-muted" style={{ height }}>{empty ?? 'Nothing to show for this period yet.'}</div> : table ? (
        <div className="overflow-auto" style={{ maxHeight: height + 50 }}><table className="w-full text-[14px] tnum"><thead className="sticky top-0 bg-surface text-left text-muted"><tr><th className="py-1.5 font-medium">{unit}</th>{series.map(s => <th key={s.name} className="py-1.5 text-right font-medium">{s.name}</th>)}</tr></thead><tbody>{data.map(d => <tr key={d.key} className="border-t border-line"><td className="py-1.5">{d.full ?? d.label}</td>{d.values.map((v, i) => <td key={i} className="py-1.5 text-right">{format(v)}</td>)}</tr>)}</tbody></table></div>
      ) : <>
        {series.length > 1 && <ul className="mb-4 flex flex-wrap gap-x-5 gap-y-1 text-[13px]">{series.map(s => <li key={s.name} className="flex items-center gap-2"><span className="size-2.5 rounded-[3px]" style={{ background: s.color }} />{s.name}</li>)}</ul>}
        <div className="grid grid-cols-[auto_1fr] gap-x-3">
          <div className="relative text-right text-[12px] text-muted tnum" style={{ height }} aria-hidden>{t.map(v => <span key={v} className="absolute right-0 translate-y-1/2 whitespace-nowrap" style={{ bottom: `${(v / top) * 100}%` }}>{axis(v)}</span>)}<span className="invisible whitespace-nowrap">{axis(top)}</span></div>
          <div className="relative" style={{ height }} onPointerLeave={() => setOn(null)}>
            {t.map(v => <span key={v} className={cn('absolute inset-x-0 h-px', v ? 'bg-line' : 'bg-muted/60')} style={{ bottom: `${(v / top) * 100}%` }} aria-hidden />)}
            <ul className="absolute inset-0 flex">{data.map((d, i) => <li key={d.key} className="relative flex h-full min-w-0 flex-1 outline-offset-0" tabIndex={0} aria-label={`${d.full ?? d.label}: ${d.values.map((v, k) => `${series[k].name} ${format(v)}`).join(', ')}`} onPointerEnter={() => setOn(i)} onPointerDown={() => setOn(i)} onFocus={() => setOn(i)} onBlur={() => setOn(null)}>
              <span className={cn('mx-auto flex h-full w-[64%] max-w-6 flex-col-reverse gap-0.5 transition-opacity', on !== null && on !== i && 'opacity-45')}>{d.values.map((v, k) => v > 0 && <span key={k} className="w-full origin-bottom last:rounded-t-[4px] [animation:rise_.6s_cubic-bezier(.2,.8,.2,1)_backwards]" style={{ height: `${(v / top) * 100}%`, background: series[k].color, animationDelay: `${Math.round((i / data.length) * 260)}ms` }} />)}</span>
            </li>)}</ul>
            {on !== null && <div role="status" className="pointer-events-none absolute z-10 w-max max-w-52 -translate-x-1/2 rounded-lg border border-line bg-surface px-3 py-2 text-[13px] shadow-xl" style={{ left: `clamp(70px, ${((on + .5) / data.length) * 100}%, calc(100% - 70px))`, bottom: `min(${(sum(data[on]) / top) * 100}% + 10px, 100% - 40px)` }}><p className="mb-1 text-muted">{data[on].full ?? data[on].label}</p>{series.map((s, k) => <p key={s.name} className="flex items-center gap-2"><span className="h-3 w-[3px] rounded" style={{ background: s.color }} /><strong className="tnum">{format(data[on].values[k])}</strong><span className="text-muted">{s.name}</span></p>)}</div>}
          </div>
          <span /><div className="mt-2 flex text-[12px] text-muted tnum" aria-hidden>{data.map((d, i) => <span key={d.key} className="min-w-0 flex-1 text-center">{(data.length - 1 - i) % every === 0 && <span className={cn('-mx-6 inline-block whitespace-nowrap', ((data.length - 1 - i) / every) % 2 === 1 && 'max-sm:hidden')}>{d.label}</span>}</span>)}</div>
        </div></>}
    </Card>
  )
}

/** Ranked bars with the value written at the end of each. */
export const RankBars = ({ rows, format = String }: { rows: { label: ReactNode; value: number; key: string }[]; format?: (n: number) => string }) => {
  const max = Math.max(1, ...rows.map(r => r.value))
  return <ul className="grid gap-3.5">{rows.map(r => <li key={r.key}><div className="mb-1.5 flex justify-between gap-3 text-[14px]"><span className="min-w-0 truncate">{r.label}</span><span className="font-semibold tnum">{format(r.value)}</span></div><span className="block h-2 rounded-r-[4px] bg-[var(--series-1)] [animation:grow_.7s_cubic-bezier(.2,.8,.2,1)_backwards]" style={{ width: `${(r.value / max) * 100}%` }} /></li>)}</ul>
}

/** One headline number. */
export const Stat = ({ label, value, hint, tone }: { label: string; value: ReactNode; hint?: ReactNode; tone?: 'alert' }) => <div className="min-w-0"><p className="text-[13.5px] text-muted">{label}</p><p className={cn('figure mt-1.5 text-[2.1rem]', tone === 'alert' && 'text-signal')}>{value}</p>{hint && <p className="mt-1 text-[13px] text-muted">{hint}</p>}</div>

/** Open-ended dial for a 0–100 score. */
export function Dial({ value, label }: { value: number; label: string }) {
  const r = 52, C = 2 * Math.PI * r, arc = C * .75
  return <div className="relative mx-auto size-40" role="img" aria-label={`${label}: ${value} out of 100`}><svg viewBox="0 0 120 120" className="size-full rotate-135"><circle cx="60" cy="60" r={r} fill="none" stroke="var(--sunken)" strokeWidth="10" strokeDasharray={`${arc} ${C}`} strokeLinecap="round" /><circle cx="60" cy="60" r={r} fill="none" stroke="var(--primary)" strokeWidth="10" strokeDasharray={`${(arc * value) / 100} ${C}`} strokeLinecap="round" className="transition-[stroke-dasharray] duration-1000 ease-out" /></svg><div className="absolute inset-0 grid place-content-center text-center"><p className="figure text-5xl">{value}</p><p className="mt-1 text-[13px] text-muted">{label}</p></div></div>
}
