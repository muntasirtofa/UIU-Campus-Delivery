import { Footprints, Lock, Medal, PackageCheck, Plus, Route, Star, Timer, Trash2, Trophy, Users, Zap, type LucideIcon } from 'lucide-react'
import { useState } from 'react'
import { Dial, Stat } from '@/components/chart'
import { CATEGORIES, SIZES } from '@/components/job'
import { PushCard } from '@/components/push'
import { PageHead } from '@/components/shell'
import { Card, CardTitle, Failed, Loading, Rating } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Input, Select, ToggleRow } from '@/components/ui/form'
import { api } from '@/lib/api'
import { useAction, useApi, useCampus, useMe } from '@/lib/hooks'
import type { Category } from '@/lib/types'
import { ago, cn, DAYS, fullDay, plural, taka } from '@/lib/utils'
import type { PartnerMe } from './parts'

const ICONS: Record<string, LucideIcon> = { footprints: Footprints, 'package-check': PackageCheck, medal: Medal, trophy: Trophy, star: Star, timer: Timer, zap: Zap, users: Users, route: Route }
const Meter = ({ label, value, hint }: { label: string; value: number; hint: string }) => <div><div className="mb-1.5 flex justify-between"><span className="font-semibold">{label}</span><span className="tnum">{value}%</span></div><div className="h-2.5 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-primary [animation:grow_.8s_cubic-bezier(.2,.8,.2,1)]" style={{ width: `${value}%` }} /></div><p className="mt-1.5 text-[13px] text-muted">{hint}</p></div>
const chip = (on: boolean) => cn('flex cursor-pointer items-center gap-2 rounded-full border px-4 py-2 font-semibold transition-colors has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary', on ? 'border-primary bg-primary-soft text-primary' : 'border-line hover:border-muted')

function Preferences({ p }: { p: PartnerMe }) {
  const zones = useCampus().data?.zones.filter(z => z.is_active) ?? []
  const [f, setF] = useState({ categories: p.categories, max_size: p.max_size, preferred_zones: p.preferred_zones, working_hours: p.working_hours, accepts_offers: p.accepts_offers }), put = (x: Partial<typeof f>) => setF(s => ({ ...s, ...x }))
  const flip = <T,>(l: T[], v: T) => (l.includes(v) ? l.filter(x => x !== v) : [...l, v]), save = useAction(() => api.put('/partner/preferences', f), { refresh: ['partner-me', 'jobs'], done: 'Preferences saved' })
  const hour = (i: number, x: Partial<(typeof f.working_hours)[0]>) => put({ working_hours: f.working_hours.map((h, k) => (k === i ? { ...h, ...x } : h)) }), bad = f.working_hours.some(h => h.end <= h.start)
  return (
    <Card id="preferences"><CardTitle>What you carry</CardTitle>
      <fieldset className="flex flex-wrap gap-2"><legend className="sr-only">Item types</legend>{(Object.keys(CATEGORIES) as Category[]).map(k => { const C = CATEGORIES[k], on = f.categories.includes(k); return <label key={k} className={chip(on)}><input type="checkbox" className="sr-only" checked={on} onChange={() => put({ categories: flip(f.categories, k) })} /><C.icon className="size-4.5" />{C.label}</label> })}</fieldset>{!f.categories.length && <p className="mt-2 font-medium text-signal">Choose at least one.</p>}
      <p className="mb-3 mt-8 font-semibold">Largest size</p><Choice name="Largest size" value={f.max_size} onChange={max_size => put({ max_size })} options={SIZES} className="grid-cols-2 lg:grid-cols-4" />
      <p className="mb-3 mt-8 font-semibold">Where you usually are</p><fieldset className="flex flex-wrap gap-2"><legend className="sr-only">Preferred zones</legend>{zones.map(z => { const on = f.preferred_zones.includes(z.id); return <label key={z.id} className={chip(on)}><input type="checkbox" className="sr-only" checked={on} onChange={() => put({ preferred_zones: flip(f.preferred_zones, z.id) })} />{z.name}</label> })}</fieldset>
      <div className="mt-8 border-t border-line pt-6"><ToggleRow label="Send me direct offers" hint="Turn off to only pick from the open list" checked={f.accepts_offers} onCheckedChange={accepts_offers => put({ accepts_offers })} /></div>
      <div className="mt-8"><p className="font-semibold">Hours for direct offers</p><p className="mb-3 text-[14px] text-muted">{f.working_hours.length ? 'Offers only come inside these times.' : 'No limits: offers come whenever you are online.'}</p>
        <ul className="grid gap-2.5">{f.working_hours.map((h, i) => <li key={i} className="grid grid-cols-[1fr_auto] items-center gap-2 sm:grid-cols-[1.4fr_1fr_1fr_auto]"><Select aria-label="Day" value={h.day} onChange={e => hour(i, { day: +e.target.value })}>{DAYS.map((d, k) => <option key={d} value={k}>{d}</option>)}</Select><Button variant="ghost" size="icon" aria-label="Remove these hours" className="sm:order-last" onClick={() => put({ working_hours: f.working_hours.filter((_, k) => k !== i) })}><Trash2 /></Button><Input type="time" aria-label="From" value={h.start} onChange={e => hour(i, { start: e.target.value })} /><Input type="time" aria-label="Until" value={h.end} aria-invalid={h.end <= h.start || undefined} onChange={e => hour(i, { end: e.target.value })} /></li>)}</ul>{bad && <p className="mt-2 font-medium text-signal">The end has to be after the start.</p>}
        <Button variant="outline" size="sm" className="mt-3" disabled={f.working_hours.length >= 21} onClick={() => put({ working_hours: [...f.working_hours, { day: f.working_hours.length ? (f.working_hours[f.working_hours.length - 1].day + 1) % 7 : 5, start: '10:00', end: '16:00' }] })}><Plus />Add hours</Button></div>
      <Button className="mt-8" size="lg" busy={save.isPending} disabled={!f.categories.length || bad} onClick={() => save.mutate()}>Save preferences</Button>
    </Card>
  )
}
export function ProfilePage() {
  const q = useApi<PartnerMe>(['partner-me'], '/partner/me'), me = useMe().data!
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={3} h="h-48" />
  const p = q.data, m = p.metrics, s = p.performance
  return (
    <><PageHead title={me.full_name} sub={`${p.department}, student ID ${p.student_id}`} />
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.5fr)]">
        <div className="grid gap-6">
          <Card><Dial value={s.score} label="Performance" /><div className="mt-7 grid gap-6"><Meter label="Reliability" value={s.reliability} hint={s.let_down ? `${plural(s.let_down, 'job')} given back or not delivered` : 'You have never let a job down'} /><Meter label="Ratings" value={s.rating} hint={p.rating_count ? `${p.rating!.toFixed(1)} average from ${plural(p.rating_count, 'rating')}` : 'No ratings yet'} /><Meter label="Punctuality" value={s.punctuality} hint={m.completed ? `${m.on_time} of ${m.completed} on time` : 'Counted from your first delivery'} /></div><p className="mt-6 border-t border-line pt-4 text-[13.5px] text-muted">A higher score puts you ahead when jobs are offered. New partners start in the middle, so one bad day can’t sink you.</p></Card>
          <Card><CardTitle>What senders said</CardTitle>{p.reviews.length ? <ul className="grid gap-4">{p.reviews.map((r, i) => <li key={i}><p className="flex items-center gap-2 text-[13.5px] text-muted"><Rating value={r.stars} />{ago(r.created_at)}</p>{r.comment && <p className="mt-1">“{r.comment}”</p>}</li>)}</ul> : <p className="text-muted">Ratings appear here after your first deliveries.</p>}</Card>
        </div>
        <div className="grid gap-6">
          <Card><div className="grid grid-cols-2 gap-6 sm:grid-cols-4"><Stat label="Delivered" value={m.completed} /><Stat label="Walked" value={m.distance_m < 1000 ? `${m.distance_m} m` : `${(m.distance_m / 1000).toFixed(1)} km`} /><Stat label="On time in a row" value={m.on_time_streak} /><Stat label="Five stars" value={m.five_star} /></div></Card>
          <Card><CardTitle action={<span className="text-muted">{p.achievements.filter(a => a.earned_at).length} of {p.achievements.length}</span>}>Badges</CardTitle><ul className="grid gap-x-6 gap-y-5 sm:grid-cols-2">{p.achievements.map(a => { const I = ICONS[a.icon] ?? Medal, got = !!a.earned_at; return <li key={a.code} className="flex gap-3.5"><span className={cn('relative grid size-13 shrink-0 place-items-center rounded-2xl', got ? 'bg-marigold text-on-marigold' : 'bg-sunken text-muted')}><I className="size-6" />{!got && <Lock className="absolute -bottom-1 -right-1 size-4.5 rounded-full bg-surface p-0.5" />}</span><div className="min-w-0 flex-1"><p className="font-semibold">{a.name}{a.reward > 0 && <span className="ml-2 text-[13px] font-normal text-muted">{taka(a.reward, 0)}</span>}</p><p className="text-[13.5px] leading-snug text-muted">{got ? `Earned ${fullDay(a.earned_at!)}` : a.description}</p>{!got && <div className="mt-2 flex items-center gap-2 text-[12px] text-muted tnum"><span className="h-1.5 flex-1 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-primary" style={{ width: `${(a.progress / a.threshold) * 100}%` }} /></span>{a.progress}/{a.threshold}</div>}</div></li> })}</ul></Card>
          <PushCard jobs />
          <Preferences p={p} />
        </div>
      </div></>
  )
}
