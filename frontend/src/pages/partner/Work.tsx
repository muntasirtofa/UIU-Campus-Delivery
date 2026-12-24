import { useQueryClient } from '@tanstack/react-query'
import { ArrowRight, CircleUserRound, Coffee, Hand, House, ListFilter, Map as MapIcon, Navigation, Radar, Sparkles, TicketCheck, Trophy, Users, Wallet, WalletCards } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useMemo, useState } from 'react'
import { Link, Outlet, useNavigate, useParams } from 'react-router'
import { RouteStops } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { Stat } from '@/components/chart'
import { Chat, PersonCard, Progress, RateCard, ReasonDialog, Timeline } from '@/components/delivery'
import { CATEGORIES, SIZES, StatusBadge, Waybill } from '@/components/job'
import { PushNudge } from '@/components/push'
import { PageHead, Shell } from '@/components/shell'
import { Badge, Card, CardTitle, Empty, Failed, Loading, Rating, Skeleton } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Field, Select, Switch } from '@/components/ui/form'
import { api } from '@/lib/api'
import { useAction, useApi, useCampus, useConfig, useMe } from '@/lib/hooks'
import type { Delivery, DeliveryDetail, Job } from '@/lib/types'
import { cn, place, plural, taka, when } from '@/lib/utils'
import { AvailabilitySwitch, CodeInput, Countdown, REFRESH, ScanButton, Scanner, ShareLocation, useAvailability, useShareLocation, type Earnings, type Market, type PartnerMe } from './parts'

const ACTIVE = '/partner/deliveries?scope=active'
export function PartnerLayout() {
  const me = useMe().data, ok = me?.partner?.status === 'approved', market = useApi<Market>(['jobs'], '/partner/jobs', { enabled: ok, refetchInterval: 45_000 })
  useShareLocation(!!me?.partner?.is_online)
  const offer = market.data?.jobs.some(j => j.hold?.kind === 'offered') ? 1 : 0
  const nav = [{ to: '/partner', label: 'Today', icon: House, end: true }, { to: '/partner/jobs', label: 'Jobs', icon: TicketCheck, count: offer }, { to: '/partner/earnings', label: 'Earnings', icon: Wallet }, { to: '/partner/community', label: 'Community', icon: Users }, { to: '/partner/profile', label: 'Profile', icon: CircleUserRound }]
  return <Shell mode="partner" items={nav} tools={<AvailabilitySwitch />} need={m => (m.partner?.status === 'approved' ? null : '/app/deliver')}><Outlet /></Shell>
}

function useJobActions() {
  const go = useNavigate()
  return {
    accept: useAction((id: string) => api.post(`/partner/jobs/${id}/accept`), { refresh: REFRESH, done: 'The job is yours', onDone: (_, id) => go(`/partner/job/${id}`) }),
    hold: useAction((id: string) => api.post(`/partner/jobs/${id}/hold`), { refresh: ['jobs'], done: 'Held for you' }),
    decline: useAction((id: string) => api.post(`/partner/jobs/${id}/decline`), { refresh: ['jobs'] }),
  }
}
const offerSeconds = (j: Job) => Math.max(10, (+new Date(j.hold!.expires_at) - Date.now()) / 1000)

/** A direct offer or a held job: one decision, one clock. */
function OfferCard({ job }: { job: Job }) {
  const a = useJobActions(), qc = useQueryClient(), [total] = useState(() => offerSeconds(job)), offered = job.hold!.kind === 'offered'
  return (
    <motion.section layout initial={{ opacity: 0, y: -14, scale: .98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, scale: .97 }} transition={{ type: 'spring', stiffness: 380, damping: 30 }} className="rounded-[20px] bg-marigold p-5 text-on-marigold sm:p-7" aria-live="assertive">
      <div className="flex items-start gap-4"><div className="min-w-0 flex-1"><p className="font-semibold">{offered ? 'Offered to you first' : 'Held for you'}</p><p className="figure mt-1 text-6xl">{taka(job.reward)}</p></div><Countdown until={job.hold!.expires_at} total={total} className="size-16" onEnd={() => qc.invalidateQueries({ queryKey: ['jobs'] })} /></div>
      <p className="mt-5 text-lg font-semibold">{job.description}</p><p className="mt-1 font-medium">{place(job.pickup)} to {place(job.dropoff)}</p>
      <p className="mt-1 tnum">{job.distance_m} m, about {job.eta_minutes} min{job.away_m != null && `. Pickup is ${job.away_m} m from you.`}</p>
      <div className="mt-6 flex gap-2.5"><Button size="lg" className="flex-1 bg-on-marigold text-marigold hover:bg-black" busy={a.accept.isPending} onClick={() => a.accept.mutate(job.id)}>Take it</Button><Button size="lg" variant="ghost" className="border-2 border-on-marigold text-on-marigold hover:bg-black/10" busy={a.decline.isPending} onClick={() => a.decline.mutate(job.id)}>{offered ? 'Pass' : 'Let it go'}</Button></div>
    </motion.section>
  )
}
const ActiveJob = ({ d }: { d: Delivery }) => (
  <Link to={`/partner/job/${d.id}`} className="group block rounded-[20px] border-2 border-primary bg-surface p-5 transition-shadow hover:shadow-card sm:p-6"><div className="mb-4 flex items-start justify-between gap-4"><div><StatusBadge status={d.status} /><h3 className="display mt-3 text-2xl">{d.description}</h3></div><p className="figure text-4xl text-primary">{taka(d.reward)}</p></div><RouteStops from={place(d.pickup)} to={place(d.dropoff)} /><Progress d={d} className="my-6" /><span className="flex items-center gap-2 font-semibold text-primary">Continue <ArrowRight className="size-4.5 transition-transform group-hover:translate-x-1" /></span></Link>
)

export function Today() {
  const me = useMe().data!, p = useApi<PartnerMe>(['partner-me'], '/partner/me'), e = useApi<Earnings>(['earnings', 30], '/wallet/earnings?days=30'), act = useApi<Delivery[]>(['partner-deliveries', 'active'], ACTIVE), jobs = useApi<Market>(['jobs'], '/partner/jobs'), go = useNavigate(), set = useAvailability()
  const online = !!me.partner?.is_online, held = jobs.data?.jobs.find(j => j.hold), open = jobs.data?.jobs.filter(j => !j.hold) ?? []
  const next = p.data?.achievements.filter(a => !a.earned_at).sort((a, b) => b.progress / b.threshold - a.progress / a.threshold)[0]
  const you = p.data?.last_x != null ? [{ id: 'me', name: me.full_name, x: p.data.last_x, y: p.data.last_y! }] : undefined
  return (
    <div className="grid gap-8">
      <div className="flex flex-wrap items-end justify-between gap-5"><h1 className="display max-w-[18ch] text-[clamp(2.2rem,5vw,3.6rem)] leading-[.95]">{act.data?.length ? `${act.data.length === 1 ? 'One job' : `${act.data.length} jobs`} in your hands` : online ? (open.length ? `${plural(open.length, 'job')} waiting` : 'You’re online. Sit tight.') : `Ready when you are, ${me.full_name.split(' ')[0]}.`}</h1>{!online && <Button size="lg" variant="marigold" busy={set.isPending} onClick={() => set.mutate(true)}><Radar />Go online</Button>}</div>
      {online && <PushNudge>Get job offers and messages on your phone, even with this page closed.</PushNudge>}
      <AnimatePresence>{held && <OfferCard key={held.id} job={held} />}</AnimatePresence>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,1fr)]">
        <div className="grid gap-6">
          {act.error && <Failed error={act.error} retry={act.refetch} />}{act.data?.map(d => <ActiveJob key={d.id} d={d} />)}
          <div className="relative"><CampusMap className="h-[380px] border border-line sm:h-[470px]" fit="campus" landscape people={you} jobs={online ? open.map(j => ({ id: j.id, x: j.pickup.x, y: j.pickup.y, label: taka(j.reward) })) : undefined} onJob={id => go(`/partner/jobs?job=${id}`)} label="Open jobs on campus" />
            {!online && <div className="absolute inset-0 grid place-items-center rounded-card bg-ground/70 backdrop-blur-[2px]"><p className="flex items-center gap-3 rounded-full border border-line bg-surface px-5 py-3 font-semibold shadow-card"><Coffee className="size-5 text-primary" />Offline. Go online to see jobs here.</p></div>}</div>
        </div>
        <div className="grid gap-6">
          <Card><div className="grid grid-cols-2 gap-x-6 gap-y-7">{e.data ? <><Stat label="Today" value={taka(e.data.today)} /><Stat label="This week" value={taka(e.data.week)} hint="Since Saturday" /><Stat label="Ready to withdraw" value={taka(e.data.available)} /><Stat label="Clearing" value={taka(e.data.pending)} hint={`Takes ${e.data.hold_hours} h`} /></> : <Skeleton className="col-span-2 h-32" />}</div><Button asChild variant="outline" className="mt-6 w-full"><Link to="/partner/earnings"><WalletCards />See your earnings</Link></Button></Card>
          <Card><ShareLocation /></Card>
          {next && <Card><div className="flex items-center gap-4"><span className="grid size-12 shrink-0 place-items-center rounded-xl bg-marigold-soft text-marigold-ink"><Trophy className="size-6" /></span><div className="min-w-0 flex-1"><p className="font-semibold">{next.name}</p><p className="text-[14px] text-muted">{next.description}{next.reward > 0 && `, earns ${taka(next.reward)}`}</p></div><span className="figure text-xl">{next.progress}<span className="text-muted">/{next.threshold}</span></span></div><div className="mt-4 h-2 overflow-hidden rounded-full bg-sunken"><div className="h-full rounded-full bg-marigold transition-[width] duration-700" style={{ width: `${(next.progress / next.threshold) * 100}%` }} /></div></Card>}
        </div>
      </div>
    </div>
  )
}

type Sort = 'best' | 'pay' | 'near' | 'new'
export function Jobs() {
  const q = useApi<Market>(['jobs'], '/partner/jobs'), me = useMe().data!, set = useAvailability(), a = useJobActions(), p = useApi<PartnerMe>(['partner-me'], '/partner/me').data
  const [sel, setSel] = useState<string | null>(() => new URLSearchParams(location.search).get('job')), [sort, setSort] = useState<Sort>('best'), [fits, setFits] = useState(false), [map, setMap] = useState(false)
  const held = q.data?.jobs.find(j => j.hold)
  const list = useMemo(() => { const l = (q.data?.jobs ?? []).filter(j => !j.hold && (!fits || j.fits)); return sort === 'best' ? l : [...l].sort((x, y) => (sort === 'pay' ? y.reward - x.reward : sort === 'near' ? (x.away_m ?? 1e9) - (y.away_m ?? 1e9) : +new Date(y.created_at) - +new Date(x.created_at))) }, [q.data, sort, fits])
  const on = list.find(j => j.id === sel), pick = (id: string) => { setSel(id); document.getElementById(`job-${id}`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  return (
    <>
      <PageHead title="Jobs" sub={q.data?.mode === 'auto' ? 'Jobs are handed out automatically right now. Stay online and offers will come to you.' : 'Best match for you first. Take one, or hold it for a moment while you decide.'}>
        <Button variant="outline" className="lg:hidden" onClick={() => setMap(!map)} aria-pressed={map}>{map ? <ListFilter /> : <MapIcon />}{map ? 'List' : 'Map'}</Button></PageHead>
      {!me.partner?.is_online && <div className="mb-6 flex flex-wrap items-center gap-4 rounded-card bg-marigold-soft p-5 text-marigold-ink"><p className="flex-1 font-semibold">You are offline, so nobody can offer you a job. You can still look around.</p><Button variant="marigold" busy={set.isPending} onClick={() => set.mutate(true)}>Go online</Button></div>}
      <AnimatePresence>{held && <div className="mb-6"><OfferCard key={held.id} job={held} /></div>}</AnimatePresence>
      {!q.data ? <Loading rows={3} h="h-44" /> : !q.data.jobs.length ? <Empty icon={Radar} title="No open jobs right now">New ones appear here the moment they are posted. Lunch hours and exam weeks are the busiest.</Empty> : (
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className={cn('grid gap-4', map && 'max-lg:hidden')}>
            <div className="flex flex-wrap items-center justify-between gap-3"><div className="w-44"><Select aria-label="Sort by" value={sort} onChange={e => setSort(e.target.value as Sort)}><option value="best">Best match</option><option value="pay">Highest pay</option><option value="near">Closest to me</option><option value="new">Newest</option></Select></div><label className="flex cursor-pointer items-center gap-2.5 text-[14px] font-semibold">Only what I carry<Switch checked={fits} onCheckedChange={setFits} /></label></div>
            <AnimatePresence initial={false}>{list.map(j => (
              <motion.div key={j.id} id={`job-${j.id}`} layout initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -30 }} transition={{ duration: .22 }} onPointerEnter={e => e.pointerType === 'mouse' && setSel(j.id)} className={cn('scroll-mt-28 rounded-[16px] outline-2 outline-offset-3 transition-[outline-color]', sel === j.id ? 'outline-marigold' : 'outline-transparent')}>
                <Waybill job={j} amount={j.reward} amountLabel="for you" badge={j.recommended ? <Badge tone="go"><Sparkles />Good match</Badge> : !j.fits ? <Badge>Not in your list</Badge> : undefined}
                  note={<p className="mt-2 text-[13px] text-muted">{j.away_m != null ? `Pickup is ${j.away_m} m from you. ` : ''}{SIZES.find(s => s.value === j.size)!.label} size.{j.customer.rating == null ? ' New sender.' : <> Sender rated <Rating value={j.customer.rating} /></>}</p>}
                  actions={<div className="grid w-full gap-1.5"><Button size="sm" busy={a.accept.isPending && a.accept.variables === j.id} onClick={() => a.accept.mutate(j.id)}>Take it</Button>{!held && <Button size="sm" variant="ghost" busy={a.hold.isPending && a.hold.variables === j.id} onClick={() => a.hold.mutate(j.id)}><Hand />Hold</Button>}</div>} />
              </motion.div>))}</AnimatePresence>
            {!list.length && <p className="rounded-card bg-sunken p-6 text-center text-muted">{held ? 'Nothing else is open at the moment.' : 'No open job matches what you carry.'}</p>}
          </div>
          <div className={cn('lg:sticky lg:top-24', !map && 'max-lg:hidden')}><CampusMap className="h-[min(640px,70dvh)] border border-line" fit={on ? 'route' : 'campus'} pickup={on?.pickup} dropoff={on?.dropoff} jobs={list.map(j => ({ id: j.id, x: j.pickup.x, y: j.pickup.y, label: taka(j.reward), active: j.id === sel }))} onJob={pick} people={p?.last_x != null ? [{ id: 'me', name: me.full_name, x: p.last_x, y: p.last_y! }] : undefined} label="Open jobs on the campus map" />{on && <p className="mt-3 text-center text-[14px] text-muted">{on.pickup.name} to {on.dropoff.name}</p>}</div>
        </div>
      )}
    </>
  )
}

const HEAD: Partial<Record<Delivery['status'], string>> = { assigned: 'Go to the pickup', at_pickup: 'Collect the item', in_transit: 'Take it across', at_dropoff: 'Hand it over', delivered: 'Delivered', completed: 'Paid', failed: 'Under review', disputed: 'Under review', refunded: 'Refunded', cancelled: 'Cancelled' }
export function JobPage() {
  const { id = '' } = useParams(), q = useApi<DeliveryDetail>(['delivery', id], `/deliveries/${id}`, { refetchInterval: 30_000 }), cfg = useConfig().data, campus = useCampus().data, go = useNavigate()
  const [scan, setScan] = useState(false), [dlg, setDlg] = useState<'release' | 'fail' | null>(null), [wrong, setWrong] = useState(0), [node, setNode] = useState('')
  const stage = q.data?.status === 'at_dropoff' || q.data?.status === 'in_transit' ? 'dropoff' : 'pickup'
  const arrive = useAction(() => api.post(`/partner/deliveries/${id}/arrived/${stage}`), { refresh: REFRESH })
  const verify = useAction((code: string) => api.post(`/partner/deliveries/${id}/verify/${stage}`, { code }), { refresh: REFRESH, done: stage === 'pickup' ? 'Collected. Off you go.' : 'Handed over. Nicely done.', onFail: () => { setWrong(w => w + 1); return true }, onDone: () => setWrong(0) })
  const checkin = useAction((n: string) => api.post('/partner/position', { node: n }), { refresh: ['delivery'], done: 'Checked in', onDone: () => setNode('') })
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={2} h="h-64" />
  const d = q.data, live = ['assigned', 'at_pickup', 'in_transit', 'at_dropoff'].includes(d.status), code = d.status === 'at_pickup' || d.status === 'at_dropoff', C = CATEGORIES[d.category], who = d.customer.name
  const landmarks = campus?.locations.filter(l => l.is_active && d.path.some(p => p.id === l.node_id)) ?? [], places = landmarks.length > 1 ? landmarks : campus?.locations.filter(l => l.is_active) ?? []
  return (
    <>
      <PageHead title={HEAD[d.status] ?? 'Job'} sub={<><span className="tnum">{d.code}</span>, {d.description}</>}><p className="figure text-4xl text-primary">{taka(d.reward)}</p></PageHead>
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div className="grid gap-5">
          <Card className={cn(live && 'border-2 border-primary', 'overflow-hidden')}>
            <AnimatePresence mode="wait" initial={false}><motion.div key={d.status} initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -24 }} transition={{ duration: .2 }}>
              {(d.status === 'assigned' || d.status === 'in_transit') && <><p className="text-muted">{stage === 'pickup' ? 'Walk to' : 'Deliver to'}</p><p className="display mt-1 text-3xl">{place(stage === 'pickup' ? d.pickup : d.dropoff)}</p><p className="mt-2 font-medium">{stage === 'pickup' ? `Ask for ${d.pickup_contact || who}` : `Ask for ${d.recipient_name}`}</p><Button size="lg" className="mt-6 w-full" busy={arrive.isPending} onClick={() => arrive.mutate()}><Navigation />{stage === 'pickup' ? 'I am at the pickup' : 'I am at the drop-off'}</Button></>}
              {code && <><p className="font-semibold">{stage === 'pickup' ? `Ask ${d.pickup_contact || who} for the pickup code` : `Ask ${d.recipient_name} for the drop-off code`}</p><p className="mb-5 mt-1 text-muted">{stage === 'pickup' ? 'Check the item first. Once you enter the code, it is in your care.' : 'Give the item only when the code is accepted.'}</p><CodeInput onCode={c => verify.mutate(c)} busy={verify.isPending} error={verify.error?.message} wrong={wrong} /><div className="mt-5"><ScanButton onClick={() => setScan(true)} /></div></>}
              {d.status === 'delivered' && <><p className="display text-2xl">Waiting for {who} to confirm</p><p className="mt-2 text-muted">If they forget, it confirms itself{cfg && ` after ${cfg.auto_confirm_minutes} minutes`} and you are paid all the same.</p></>}
              {d.status === 'completed' && <div className="relative py-2"><span className="absolute right-0 top-0 rounded-lg border-4 border-primary px-3 py-1 text-primary [animation:stamp_.5s_cubic-bezier(.2,.8,.2,1)_backwards] rotate-[-9deg]"><span className="display text-2xl">Delivered</span></span><p className="figure text-6xl text-primary">+{taka(d.reward)}</p><p className="mt-3 max-w-[32ch] text-muted">Added to your earnings. It clears{cfg && ` ${cfg.hold_hours} hours after confirmation`}, then you can withdraw it.</p><Button asChild className="mt-5"><Link to="/partner/jobs">Find the next one</Link></Button></div>}
              {(d.status === 'failed' || d.status === 'disputed') && <><p className="display text-2xl">Operations are looking into it</p><p className="mt-2 text-muted">{d.close_reason ?? 'Your reward is on hold until the case is settled. They may message you here.'}</p></>}
              {['refunded', 'cancelled'].includes(d.status) && <p className="text-muted">{d.close_reason ?? 'This job is closed.'}</p>}
            </motion.div></AnimatePresence>
          </Card>
          <Card><Progress d={d} className="mb-7" /><RouteStops from={place(d.pickup)} fromHint={d.pickup_contact ? `Ask for ${d.pickup_contact}` : `Ask for ${who}`} to={place(d.dropoff)} toHint={d.recipient_phone ? <a className="font-medium text-primary underline underline-offset-3" href={`tel:${d.recipient_phone}`}>{d.recipient_name}, {d.recipient_phone}</a> : d.recipient_name} />
            <div className="mt-5 flex flex-wrap items-center gap-2 border-t border-line pt-4"><Badge><C.icon />{C.label}</Badge><Badge>{SIZES.find(s => s.value === d.size)!.label}</Badge>{!!d.declared_value && <Badge tone="money">Worth {taka(d.declared_value)}</Badge>}</div>{d.instructions && <p className="mt-3">“{d.instructions}”</p>}</Card>
          <Card><PersonCard name={who} role="Sender" rating={d.customer.rating} phone={d.customer.phone} /></Card>
          {d.status === 'completed' && d.my_rating == null && <RateCard id={d.id} who={who} refresh={['delivery']} />}
          <Chat id={d.id} open={live || ['delivered', 'failed', 'disputed'].includes(d.status)} other={who} />
        </div>
        <div className="grid gap-5">
          <CampusMap className="h-[340px] border border-line sm:h-[520px]" pickup={d.pickup} dropoff={d.dropoff} path={d.path} live={live ? d.position : null} moving={live} label={`Route from ${d.pickup.name} to ${d.dropoff.name}`} />
          {live && <Card><ShareLocation /><form className="mt-5 flex items-end gap-2.5 border-t border-line pt-5" onSubmit={e => { e.preventDefault(); if (node) checkin.mutate(node) }}><Field label="Or check in as you pass" className="flex-1"><Select value={node} onChange={e => setNode(e.target.value)}><option value="">Choose a landmark</option>{places.map(l => <option key={l.id} value={l.node_id}>{l.name}</option>)}</Select></Field><Button type="submit" variant="outline" disabled={!node} busy={checkin.isPending}>Check in</Button></form></Card>}
          <Card><CardTitle>Timeline</CardTitle><Timeline events={d.events} /></Card>
          {(d.status === 'assigned' || d.status === 'at_pickup') && <Button variant="outline" onClick={() => setDlg('release')}>I can’t do this job</Button>}
          {(d.status === 'in_transit' || d.status === 'at_dropoff') && <Button variant="danger" onClick={() => setDlg('fail')}>I can’t deliver this</Button>}
          {live && <p className="text-center text-[13px] text-muted">Accepted {d.assigned_at && when(d.assigned_at).replace('Today', 'today')}</p>}
        </div>
      </div>
      <Scanner open={scan} onOpenChange={setScan} id={d.id} stage={stage} onCode={c => { setScan(false); verify.mutate(c) }} />
      <ReasonDialog open={dlg === 'release'} onOpenChange={o => !o && setDlg(null)} title="Give this job back?" confirm="Give it back" options={['My class is starting', 'The sender is not there', 'It is too big for me']} description="Another partner will be found. Giving jobs back lowers your reliability score." run={reason => api.post(`/partner/deliveries/${id}/release`, { reason })} refresh={REFRESH} done="Job given back" after={() => go('/partner/jobs')} />
      <ReasonDialog open={dlg === 'fail'} onOpenChange={o => !o && setDlg(null)} title="What went wrong?" confirm="Report the problem" options={['The recipient is not there', 'The item was damaged', 'The place is closed']} description="Keep the item safe. An administrator will contact you and decide what happens with the payment." run={reason => api.post(`/partner/deliveries/${id}/fail`, { reason })} refresh={REFRESH} done="Reported to operations" />
    </>
  )
}
