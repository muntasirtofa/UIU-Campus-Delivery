import { ArrowRight, Banknote, CircleCheck, FileChartColumn, Footprints, House, MapPinned, Megaphone, Radar, Scale, Search, ShieldAlert, SlidersHorizontal, UserCheck, Users } from 'lucide-react'
import { useState } from 'react'
import { Link, Outlet, useParams, useSearchParams } from 'react-router'
import { RouteStops } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { Columns, RankBars, Stat } from '@/components/chart'
import { PersonCard, ReasonDialog, Receipt, Timeline } from '@/components/delivery'
import { STATUS, StatusBadge } from '@/components/job'
import { PageHead, Shell } from '@/components/shell'
import { Avatar, Badge, Card, CardTitle, Empty, Failed, Loading } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Field, Input, Select, Textarea } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { api } from '@/lib/api'
import { useAction, useApi, useDebounced, useMe } from '@/lib/hooks'
import type { Delivery, DeliveryDetail, Status, Ticket, TicketDetail } from '@/lib/types'
import { ago, cn, day, place, plural, taka, when } from '@/lib/utils'
import { KINDS, Thread, TicketBadge } from '../customer/More'

interface OverviewData {
  live: number; unclaimed: number; online: number; partners: number; users: number; completed_today: number; volume_today: number; q_partners: number; q_topups: number; q_withdrawals: number; q_cases: number; q_risk: number
  series: { day: string; requested: number; completed: number; volume: number; commission: number }[]; quality: { completed: number; expired: number; cancelled: number; problems: number; seconds_to_assign: number | null; minutes_to_deliver: number | null }
  routes: { origin: string; destination: string; jobs: number }[]; hours: { hour: number; jobs: number }[]
}
const useOverview = (days = 14) => useApi<OverviewData>(['overview', days], `/admin/overview?days=${days}`, { enabled: useMe().data?.role === 'admin', refetchInterval: 60_000 })

export function AdminLayout() {
  const o = useOverview().data
  return <Shell mode="admin" need={m => (m.role === 'admin' ? null : '/app')} items={[
    { to: '/admin', label: 'Overview', icon: House, end: true }, { to: '/admin/operations', label: 'Operations', icon: Radar, count: o?.unclaimed }, { to: '/admin/partners', label: 'Partners', icon: UserCheck, count: o?.q_partners }, { to: '/admin/people', label: 'People', icon: Users }, { to: '/admin/finance', label: 'Finance', icon: Banknote, count: (o?.q_topups ?? 0) + (o?.q_withdrawals ?? 0) },
    { to: '/admin/cases', label: 'Cases', icon: Scale, count: o?.q_cases }, { to: '/admin/risk', label: 'Risk', icon: ShieldAlert, count: o?.q_risk }, { to: '/admin/campus', label: 'Campus', icon: MapPinned }, { to: '/admin/community', label: 'Community', icon: Megaphone }, { to: '/admin/rules', label: 'Rules', icon: SlidersHorizontal }, { to: '/admin/reports', label: 'Reports', icon: FileChartColumn }]}><Outlet /></Shell>
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : 'None yet')
export function Overview() {
  const [days, setDays] = useState(14), q = useOverview(days)
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={3} h="h-44" />
  const o = q.data, Q = o.quality, closed = Q.completed + Q.expired + Q.cancelled + Q.problems
  const queue = [[o.q_partners, 'application', 'to check', '/admin/partners'], [o.q_topups, 'top-up', 'to verify', '/admin/finance'], [o.q_withdrawals, 'withdrawal', 'to pay', '/admin/finance'], [o.q_cases, 'case', 'waiting', '/admin/cases'], [o.q_risk, 'risk flag', 'to review', '/admin/risk']].filter(x => x[0]) as [number, string, string, string][]
  return (
    <>
      <PageHead title="Overview"><Choice name="Period" value={days} onChange={setDays} className="grid-cols-3" itemClass="justify-center py-1.5 text-[14px]" options={[7, 14, 30].map(v => ({ value: v, label: `${v} days` }))} /></PageHead>
      <div className="grid gap-6">
        <div className="grid gap-6 xl:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
          <section className="grid content-between gap-8 rounded-[20px] bg-hero p-6 text-hero-ink sm:p-8"><div className="flex flex-wrap items-end justify-between gap-5"><div><p className="font-semibold">Live right now</p><p className="figure mt-1 text-[clamp(4rem,9vw,7rem)]">{o.live}</p></div><Button asChild variant="ink"><Link to="/admin/operations">Open live map <ArrowRight /></Link></Button></div><p className="text-lg font-medium">{plural(o.online, 'partner')} online, {o.unclaimed ? `${plural(o.unclaimed, 'job')} still unclaimed` : o.live ? 'every job claimed' : 'no jobs waiting'}. {plural(o.completed_today, 'delivery', 'deliveries')} done today, worth {taka(o.volume_today, 0)}.</p></section>
          <Card><CardTitle>Needs you</CardTitle>{queue.length ? <ul className="-mx-2 grid">{queue.map(([n, w, v, to]) => <li key={w}><Link to={to} className="group flex items-center gap-4 rounded-xl px-2 py-2.5 hover:bg-sunken"><span className="figure min-w-9 text-center text-3xl">{n}</span><span className="flex-1 font-medium">{n === 1 ? w : `${w}s`} {v}</span><ArrowRight className="size-4.5 text-muted transition-transform group-hover:translate-x-1" /></Link></li>)}</ul> : <p className="flex items-center gap-3 text-muted"><CircleCheck className="size-6 text-primary" />All queues are empty.</p>}</Card>
        </div>
        <Card><div className="grid grid-cols-2 gap-7 lg:grid-cols-5"><Stat label="Completed" value={pct(Q.completed, closed)} hint={closed ? `${Q.completed} of ${closed} closed` : undefined} /><Stat label="Time to find a partner" value={Q.seconds_to_assign == null ? 'None yet' : Q.seconds_to_assign < 90 ? `${Q.seconds_to_assign} s` : `${Math.round(Q.seconds_to_assign / 60)} min`} /><Stat label="Time to deliver" value={Q.minutes_to_deliver == null ? 'None yet' : `${Q.minutes_to_deliver} min`} /><Stat label="Nobody took it" value={Q.expired} tone={Q.expired > Q.completed * .15 && Q.expired > 2 ? 'alert' : undefined} /><Stat label="Problems" value={Q.problems} hint="Failed, disputed or refunded" tone={Q.problems > 0 ? 'alert' : undefined} /></div></Card>
        <div className="grid items-start gap-6 lg:grid-cols-2">
          <Columns title="Deliveries requested" data={o.series.map(s => ({ key: s.day, label: day(s.day), values: [s.completed, s.requested - s.completed] }))} series={[{ name: 'Completed', color: 'var(--series-1)' }, { name: 'Not completed', color: 'var(--series-2)' }]} format={n => String(n)} />
          <Columns title="Platform commission" sub={`${taka(o.series.reduce((a, s) => a + s.commission, 0), 0)} from ${taka(o.series.reduce((a, s) => a + s.volume, 0), 0)} of completed deliveries`} data={o.series.map(s => ({ key: s.day, label: day(s.day), values: [s.commission] }))} series={[{ name: 'Commission', color: 'var(--series-1)' }]} format={n => taka(n)} axis={n => taka(n, 0)} whole={false} />
          <Columns title="Busiest hours" unit="Hour" data={Array.from({ length: 24 }, (_, h) => ({ key: String(h), label: `${h % 12 || 12}${h < 12 ? 'am' : 'pm'}`, full: `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`, values: [o.hours.find(x => x.hour === h)?.jobs ?? 0] }))} series={[{ name: 'Requests', color: 'var(--series-1)' }]} format={n => String(n)} height={170} />
          <Card><CardTitle>Popular routes</CardTitle>{o.routes.length ? <RankBars rows={o.routes.map(r => ({ key: r.origin + r.destination, label: `${r.origin} to ${r.destination}`, value: r.jobs }))} /> : <p className="text-muted">No deliveries in this period yet.</p>}</Card>
        </div>
      </div>
    </>
  )
}

type AdminJob = Delivery & { offer: { partner: string; status: string; expires_at: string } | null; customer_id: string; partner_id: string | null }
interface Live { jobs: AdminJob[]; partners: { id: string; name: string; x: number | null; y: number | null; last_seen_at: string; performance_score: number; active: number }[] }
interface Candidates { ranked: { partner_id: string; name: string; metres: number; active: number; score: number; parts: Record<string, number> }[]; others: { partner_id: string; name: string; online: boolean }[] }
const R = ['live', 'overview', 'delivery', 'admin-deliveries']
const CLOSED: Status[] = ['completed', 'cancelled', 'expired', 'refunded']

function Assign({ job, onDone }: { job: { id: string; code: string }; onDone: () => void }) {
  const q = useApi<Candidates>(['candidates', job.id], `/admin/deliveries/${job.id}/candidates`), [s, setS] = useState('')
  const go = useAction((partner_id: string) => api.post(`/admin/deliveries/${job.id}/assign`, { partner_id }), { refresh: R, done: 'Assigned', onDone }), others = q.data?.others.filter(o => o.name.toLowerCase().includes(s.toLowerCase())) ?? []
  const btn = (id: string) => <Button size="sm" busy={go.isPending && go.variables === id} disabled={go.isPending} onClick={() => go.mutate(id)}>Assign</Button>
  if (q.error) return <Failed error={q.error} />
  if (!q.data) return <Loading rows={3} h="h-14" />
  return (
    <div className="grid gap-5">{q.data.ranked.length ? <ul className="grid gap-4">{q.data.ranked.map(r => <li key={r.partner_id} className="flex items-center gap-3"><Avatar name={r.name} /><div className="min-w-0 flex-1"><p className="flex justify-between gap-2 font-semibold"><span className="truncate">{r.name}</span><span className="tnum">{r.score}</span></p><div className="my-1 flex h-1.5 overflow-hidden rounded-full bg-sunken" title={Object.entries(r.parts).map(([k, v]) => `${k} ${v}`).join(', ')}><span className="bg-primary" style={{ width: `${Math.min(100, r.score)}%` }} /></div><p className="text-[13px] text-muted">{r.metres} m away, carrying {r.active}. Distance {r.parts.distance}, performance {r.parts.performance}, fairness {r.parts.fairness}, zone {r.parts.zone}</p></div>{btn(r.partner_id)}</li>)}</ul> : <p className="rounded-xl bg-sunken p-4 text-muted">Nobody online matches this job. You can still assign someone directly and call them.</p>}
      {!!q.data.others.length && <div className="border-t border-line pt-5"><p className="mb-2 font-semibold">Everyone else</p>{q.data.others.length > 6 && <Input aria-label="Search partners" placeholder="Search by name" value={s} onChange={e => setS(e.target.value)} className="mb-3" />}<ul className="grid max-h-60 gap-2.5 overflow-y-auto">{others.map(o => <li key={o.partner_id} className="flex items-center gap-3"><Avatar name={o.name} className="size-8 text-[12px]" /><span className="flex-1 truncate">{o.name}</span><Badge tone={o.online ? 'go' : 'neutral'}>{o.online ? 'Online' : 'Offline'}</Badge>{btn(o.partner_id)}</li>)}</ul></div>}</div>
  )
}
/** Everything about one delivery, with the interventions an operator has. */
function JobPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const q = useApi<DeliveryDetail & { partner_id: string | null }>(['delivery', id], `/deliveries/${id}`), [dlg, setDlg] = useState<'assign' | 'unassign' | 'cancel' | null>(null), d = q.data
  if (q.error) return <Failed error={q.error} />
  if (!d) return <Loading rows={3} h="h-20" />
  const early = ['open', 'assigned', 'at_pickup'].includes(d.status), done = () => setDlg(null)
  return (
    <div className="grid gap-6">
      <div className="flex flex-wrap items-center gap-2"><StatusBadge status={d.status} />{d.priority !== 'normal' && <Badge tone="alert">{d.priority === 'urgent' ? 'Urgent' : 'Express'}</Badge>}<span className="text-muted">{when(d.created_at)}</span></div>
      <CampusMap className="h-56 border border-line" pickup={d.pickup} dropoff={d.dropoff} path={d.path} live={CLOSED.includes(d.status) ? null : d.position} />
      <RouteStops from={place(d.pickup)} to={place(d.dropoff)} toHint={`${d.recipient_name}, ${d.recipient_phone}`} />{d.instructions && <p>“{d.instructions}”</p>}{d.close_reason && <p className="rounded-xl bg-sunken p-3.5">{d.close_reason}</p>}
      <div className="grid gap-4"><PersonCard name={d.customer.name} role="Sender" rating={d.customer.rating} phone={d.customer.phone} />{d.partner && <PersonCard name={d.partner.name} role="Partner" rating={d.partner.rating} phone={d.partner.phone} count={`${d.partner.completed} delivered`} />}</div>
      <div className="grid gap-2 sm:grid-cols-2">{early && <Button onClick={() => setDlg('assign')}>{d.partner ? 'Give to someone else' : 'Assign a partner'}</Button>}{d.partner && ['assigned', 'at_pickup'].includes(d.status) && <Button variant="outline" onClick={() => setDlg('unassign')}>Take off partner</Button>}{(early || d.status === 'scheduled') && <Button variant="danger" onClick={() => setDlg('cancel')}>Cancel and refund</Button>}{d.case_id && <Button asChild variant="outline"><Link to={`/admin/cases/${d.case_id}`} onClick={onClose}>Open the case</Link></Button>}</div>
      <div className="grid gap-8 border-t border-line pt-6 sm:grid-cols-2"><div><h3 className="mb-3 font-semibold">Timeline</h3><Timeline events={d.events} /></div><div><h3 className="mb-3 font-semibold">Payment</h3><Receipt d={d} /><p className="mt-3 text-[14px] text-muted">{taka(d.reward)} to the partner, {taka(d.commission ?? 0)} commission</p></div></div>
      <Dialog open={dlg === 'assign'} onOpenChange={o => !o && done()} title={`Assign ${d.code}`}><Assign job={d} onDone={done} /></Dialog>
      <ReasonDialog open={dlg === 'unassign'} onOpenChange={o => !o && done()} title="Take this partner off?" confirm="Take off" description="It does not count against them. The job goes back to the market." run={reason => api.post(`/admin/deliveries/${id}/unassign`, { reason })} refresh={R} done="Back on the market" />
      <ReasonDialog open={dlg === 'cancel'} onOpenChange={o => !o && done()} title="Cancel this delivery?" confirm="Cancel and refund" description="The sender gets the full amount back." run={reason => api.post(`/admin/deliveries/${id}/cancel`, { reason })} refresh={R} done="Cancelled and refunded" />
    </div>
  )
}

export function Operations() {
  const [sp, setSp] = useSearchParams(), q = useApi<Live>(['live'], '/admin/live', { refetchInterval: 20_000 }), [tab, setTab] = useState<'live' | 'all'>('live'), [s, setS] = useState(''), [st, setSt] = useState(''), term = useDebounced(s)
  const all = useApi<AdminJob[]>(['admin-deliveries', term, st], `/admin/deliveries?q=${encodeURIComponent(term)}&status=${st}`, { enabled: tab === 'all' }), sel = sp.get('job'), open = (id: string | null) => setSp(id ? { job: id } : {}, { replace: true })
  const jobs = q.data?.jobs ?? [], rows = tab === 'live' ? jobs : all.data, chosen = jobs.find(j => j.id === sel)
  return (
    <>
      <PageHead title="Operations" sub={q.data && `${plural(jobs.filter(j => j.status !== 'scheduled').length, 'live job')}, ${plural(q.data.partners.length, 'partner')} on duty`} />
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : (
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]">
          <div className="grid gap-5 xl:sticky xl:top-24">
            <CampusMap className="h-[min(560px,62dvh)] border border-line" landscape fit="campus" pickup={chosen?.pickup} dropoff={chosen?.dropoff} jobs={jobs.filter(j => j.status === 'open').map(j => ({ id: j.id, x: j.pickup.x, y: j.pickup.y, label: taka(j.reward), active: j.id === sel }))} onJob={open} people={q.data?.partners.filter(p => p.x != null).map(p => ({ id: p.id, name: p.name, x: p.x!, y: p.y!, busy: p.active > 0 }))} label="Live campus map" />
            <Card className="py-4 sm:py-5"><ul className="flex flex-wrap gap-x-6 gap-y-3">{q.data?.partners.length ? q.data.partners.map(p => <li key={p.id} className="flex items-center gap-2.5"><span className={cn('size-2.5 rounded-full', p.active ? 'bg-marigold' : 'bg-primary')} /><span className="font-semibold">{p.name}</span><span className="text-[13px] text-muted">{p.active ? `carrying ${p.active}` : 'free'}, seen {ago(p.last_seen_at)}</span></li>) : <li className="flex items-center gap-2.5 text-muted"><Footprints className="size-5" />Nobody is on duty.</li>}</ul></Card>
          </div>
          <div>
            <div className="mb-4 flex flex-wrap gap-2.5"><Choice name="Show" value={tab} onChange={setTab} className="grid-cols-2" itemClass="py-2 text-[14px]" options={[{ value: 'live', label: 'Live' }, { value: 'all', label: 'All deliveries' }]} />{tab === 'all' && <><div className="relative min-w-44 flex-1"><Search className="absolute left-3 top-3.5 size-4 text-muted" /><Input aria-label="Search deliveries" className="pl-9" placeholder="Code or name" value={s} onChange={e => setS(e.target.value)} /></div><div className="w-44"><Select aria-label="Status" value={st} onChange={e => setSt(e.target.value)}><option value="">Any status</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</Select></div></>}</div>
            {tab === 'all' && all.error ? <Failed error={all.error} retry={all.refetch} /> : !rows ? <Loading rows={5} h="h-20" /> : !rows.length ? <Empty icon={Radar} title={tab === 'live' ? 'All quiet' : 'No match'}>{tab === 'live' ? 'New requests show up here the second they are sent.' : 'Try another code, name or status.'}</Empty> : <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{rows.map(j => <li key={j.id}><button type="button" onClick={() => open(j.id)} className={cn('grid w-full gap-1.5 px-4 py-3.5 text-left transition-colors hover:bg-sunken', j.id === sel && 'bg-primary-soft')}><span className="flex items-center justify-between gap-3"><span className="min-w-0 truncate font-semibold">{j.pickup.name} to {j.dropoff.name}</span><StatusBadge status={j.status} /></span><span className="flex justify-between gap-3 text-[13.5px] text-muted"><span className="min-w-0 truncate"><span className="tnum">{j.code}</span>, {j.customer.name}{j.partner ? ` with ${j.partner.name}` : j.offer ? `, offered to ${j.offer.partner}` : ''}</span><span className="shrink-0">{j.status === 'scheduled' ? when(j.scheduled_for!) : ago(j.created_at)}</span></span></button></li>)}</ul>}
          </div>
        </div>)}
      <Dialog open={!!sel} onOpenChange={o => !o && open(null)} title={(chosen ?? all.data?.find(j => j.id === sel))?.description ?? 'Delivery'} wide>{sel && <JobPanel id={sel} onClose={() => open(null)} />}</Dialog>
    </>
  )
}

export function Cases() {
  const [st, setSt] = useState('open'), q = useApi<(Ticket & { user_name: string })[]>(['cases', st], `/admin/cases?status=${st}`)
  return (
    <><PageHead title="Cases" sub="Disputes and failed deliveries come first, because someone’s money is frozen."><Choice name="Status" value={st} onChange={setSt} className="grid-cols-3" itemClass="justify-center py-1.5 text-[14px]" options={[{ value: 'open', label: 'Waiting' }, { value: 'answered', label: 'Answered' }, { value: 'resolved', label: 'Resolved' }]} /></PageHead>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Loading rows={4} h="h-20" /> : q.data.length ? <ul className="divide-y divide-line overflow-hidden rounded-card border border-line bg-surface">{q.data.map(t => { const hot = t.kind === 'dispute' || t.kind === 'failed_delivery'; return <li key={t.id}><Link to={`/admin/cases/${t.id}`} className="flex items-center gap-4 px-5 py-4 hover:bg-sunken"><span className={cn('grid size-10 shrink-0 place-items-center rounded-xl', hot ? 'bg-signal-soft text-signal' : 'bg-sunken text-muted')}><Scale className="size-5" /></span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.subject}</span><span className="block truncate text-[13.5px] text-muted">{t.user_name}{t.delivery_code && `, ${t.delivery_code}`}, {ago(t.updated_at)}</span></span><Badge tone={hot ? 'alert' : 'neutral'}>{KINDS[t.kind]}</Badge></Link></li> })}</ul> : <Empty icon={CircleCheck} title="Nothing here">{st === 'open' ? 'Everyone has an answer.' : undefined}</Empty>}</>
  )
}

function Settle({ d }: { d: DeliveryDetail }) {
  const [v, setV] = useState({ mode: 'refund', partner: '0', refund: String(d.charge! / 100), note: '' }), charge = d.charge!
  const preset: Record<string, [number, number]> = { refund: [0, charge], pay: [d.reward, 0], both: [d.reward, charge - d.reward] }
  const mode = (m: string) => setV({ ...v, mode: m, ...(preset[m] && { partner: String(preset[m][0] / 100), refund: String(preset[m][1] / 100) }) })
  const p = Math.round(+v.partner * 100) || 0, r = Math.round(+v.refund * 100) || 0, rest = charge - p - r
  const go = useAction(() => api.post(`/admin/deliveries/${d.id}/resolve`, { partner_amount: p, refund_amount: r, note: v.note }), { refresh: ['delivery', 'ticket', 'cases', 'overview', 'finance'], done: 'Case settled' })
  return (
    <Card className="border-2 border-primary"><h2 className="display text-2xl">Settle {taka(charge)}</h2><p className="mb-4 mt-1 text-muted">Frozen in escrow. Decide where it goes.</p>
      <form className="grid gap-4" onSubmit={e => { e.preventDefault(); go.mutate() }}>
        <Choice name="Outcome" value={v.mode} onChange={mode} options={[{ value: 'refund', label: 'Refund the sender', hint: 'All of it goes back' }, { value: 'pay', label: 'Pay the partner', hint: 'As if it was confirmed' }, { value: 'both', label: 'Pay the partner, return the commission' }, { value: 'custom', label: 'Split it myself' }]} />
        {v.mode === 'custom' && <div className="grid grid-cols-2 gap-3"><Field label="To the partner"><Input type="number" min={0} step="any" value={v.partner} onChange={e => setV({ ...v, partner: e.target.value })} /></Field><Field label="Back to the sender"><Input type="number" min={0} step="any" value={v.refund} onChange={e => setV({ ...v, refund: e.target.value })} /></Field></div>}
        <dl className="rounded-xl bg-sunken p-4 text-[14.5px] tnum">{[['Partner', p], ['Sender', r], ['Platform', rest]].map(([l, n]) => <div key={l} className={cn('flex justify-between py-0.5', (n as number) < 0 && 'font-semibold text-signal')}><dt>{l}</dt><dd>{taka(n as number)}</dd></div>)}</dl>
        {rest < 0 && <p className="font-medium text-signal">That is more than the delivery cost.</p>}
        <Field label="Decision" hint="Both people see this"><Textarea required minLength={3} maxLength={500} value={v.note} onChange={e => setV({ ...v, note: e.target.value })} /></Field><Button type="submit" size="lg" busy={go.isPending} disabled={rest < 0 || v.note.trim().length < 3}>Settle the case</Button>
      </form></Card>
  )
}
export function CasePage() {
  const { id = '' } = useParams(), t = useApi<TicketDetail>(['ticket', id], `/support/tickets/${id}`).data, d = useApi<DeliveryDetail>(['delivery', t?.delivery_id], `/deliveries/${t?.delivery_id}`, { enabled: !!t?.delivery_id }).data, [close, setClose] = useState(false)
  const money = t?.kind === 'dispute' || t?.kind === 'failed_delivery'
  return (
    <><PageHead title={t?.subject ?? 'Case'} sub={t && <span className="flex flex-wrap items-center gap-2"><TicketBadge s={t.status} />{KINDS[t.kind]} from {t.user_name}, {when(t.created_at)}</span>}><Button asChild variant="outline" size="sm"><Link to="/admin/cases">All cases</Link></Button>{t && !money && t.status !== 'resolved' && <Button size="sm" onClick={() => setClose(true)}>Resolve</Button>}</PageHead>
      <div className={cn('grid items-start gap-6', d && 'lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)]')}><Thread id={id} />
        {d && <div className="grid gap-6">{(d.status === 'disputed' || d.status === 'failed') && <Settle key={d.id} d={d} />}<Card><div className="mb-5 flex items-center justify-between"><span className="font-semibold tnum">{d.code}</span><StatusBadge status={d.status} /></div><p className="mb-4">{d.description}{!!d.declared_value && <span className="text-muted">, declared at {taka(d.declared_value)}</span>}</p><RouteStops from={place(d.pickup)} to={place(d.dropoff)} /><div className="mt-6 grid gap-4 border-t border-line pt-5"><PersonCard name={d.customer.name} role="Sender" rating={d.customer.rating} phone={d.customer.phone} />{d.partner && <PersonCard name={d.partner.name} role="Partner" rating={d.partner.rating} phone={d.partner.phone} />}</div></Card><Card><CardTitle>Timeline</CardTitle><Timeline events={d.events} /></Card></div>}</div>
      <ReasonDialog open={close} onOpenChange={setClose} danger={false} title="Resolve this conversation?" confirm="Resolve" description="Write a short summary. The person sees it." run={reason => api.post(`/admin/cases/${id}/close`, { reason })} refresh={['ticket', 'cases', 'overview']} done="Resolved" /></>
  )
}

interface Flag { id: number; kind: string; severity: 'high' | 'medium' | 'low'; details: Record<string, number | string>; status: string; created_at: string; delivery_id: string | null; delivery_code: string | null; partner: string; customer: string | null; earning: string | null }
const FLAG: Record<string, [string, (d: Flag['details'], f: Flag) => string]> = {
  repeat_pair: ['The same two people, again and again', (d, f) => `${f.partner} finished ${d.completed_together_24h} deliveries for ${f.customer ?? 'the same sender'} in 24 hours. The limit is ${d.limit}.`],
  too_fast: ['Faster than the walk allows', d => `It took ${d.took_seconds} seconds. The route needs about ${Math.round(+d.expected_seconds / 60)} minutes.`],
  code_guessing: ['Wrong codes entered', d => `Too many wrong ${d.stage === 'pickup' ? 'pickup' : 'drop-off'} codes in a row.`], frequent_drops: ['Keeps giving jobs back', d => `${d.drops_7d} accepted jobs given back in 7 days.`],
}
export function Risk() {
  const [st, setSt] = useState('open'), q = useApi<Flag[]>(['risk', st], `/admin/risk?status=${st}`), [bad, setBad] = useState<Flag | null>(null)
  const review = useAction((v: { id: number; status: string }) => api.post(`/admin/risk/${v.id}/review`, { status: v.status }), { refresh: ['risk', 'overview', 'cases'], done: 'Reviewed', onDone: () => setBad(null) })
  return (
    <><PageHead title="Risk" sub="Simple rules watch for deliveries that look staged. Each flag says exactly what set it off. A person always decides."><Choice name="Status" value={st} onChange={setSt} className="grid-cols-3" itemClass="justify-center py-1.5 text-[14px]" options={[{ value: 'open', label: 'To review' }, { value: 'cleared', label: 'Cleared' }, { value: 'confirmed', label: 'Confirmed' }]} /></PageHead>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Loading rows={3} h="h-36" /> : q.data.length ? <div className="grid gap-4">{q.data.map(f => { const [title, say] = FLAG[f.kind] ?? [f.kind, () => '']; return <Card key={f.id} className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center"><div><div className="flex flex-wrap items-center gap-2.5"><h2 className="display text-xl">{title}</h2><Badge tone={f.severity === 'high' ? 'alert' : 'money'}>{f.severity === 'high' ? 'High' : f.severity === 'medium' ? 'Medium' : 'Low'}</Badge>{f.earning === 'held' && <Badge>Earning frozen</Badge>}</div><p className="mt-2">{say(f.details, f)}</p><p className="mt-1.5 text-[13.5px] text-muted">{f.partner}{f.delivery_code && <>, <Link className="font-semibold text-primary hover:underline" to={`/admin/operations?job=${f.delivery_id}`}>{f.delivery_code}</Link></>}, {ago(f.created_at)}</p></div>{f.status === 'open' && <div className="flex gap-2"><Button variant="outline" busy={review.isPending && review.variables?.id === f.id} onClick={() => review.mutate({ id: f.id, status: 'cleared' })}>It’s fine</Button><Button variant="danger" onClick={() => setBad(f)}>Confirm abuse</Button></div>}</Card> })}</div> : <Empty icon={ShieldAlert} title={st === 'open' ? 'Nothing suspicious' : 'None'} />}
      <Dialog open={!!bad} onOpenChange={o => !o && setBad(null)} title="Confirm abuse?" description="If the earning has not cleared yet, it is pulled back into escrow and a case opens so you can settle it. The flag stays on the partner’s record."><Button variant="danger" className="w-full" busy={review.isPending} onClick={() => review.mutate({ id: bad!.id, status: 'confirmed' })}>Confirm abuse</Button></Dialog></>
  )
}
