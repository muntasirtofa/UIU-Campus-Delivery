import { useQuery } from '@tanstack/react-query'
import { CalendarClock, Clock, Compass, History as HistoryIcon, House, LifeBuoy, MapPin, PackageOpen, Search, Send as SendIcon, Wallet as WalletIcon } from 'lucide-react'
import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { Link, Outlet, useNavigate, useParams, useSearchParams } from 'react-router'
import { RouteStops } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { Chat, CodeCard, PersonCard, Progress, RateCard, ReasonDialog, Receipt, Timeline } from '@/components/delivery'
import { CATEGORIES, SIZES, StatusBadge } from '@/components/job'
import { PageHead, Shell } from '@/components/shell'
import { Badge, Card, CardTitle, Empty, Failed, Loading, Skeleton } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Field, Input, Select } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { Txns } from '@/components/txns'
import { PushNudge } from '@/components/push'
import { Flock, Sky } from '@/components/sky'
import { api, type ApiError } from '@/lib/api'
import { useAction, useApi, useCampus, useConfig, useDebounced, useMe } from '@/lib/hooks'
import type { Category, Delivery, DeliveryDetail, Loc, Priority, Quote, Size } from '@/lib/types'
import { cn, dhakaToIso, floorName, isoToDhaka, place, taka, when } from '@/lib/utils'

const NAV = [{ to: '/app', label: 'Home', icon: House, end: true }, { to: '/app/send', label: 'Send', icon: SendIcon }, { to: '/app/history', label: 'History', icon: HistoryIcon }, { to: '/app/wallet', label: 'Wallet', icon: WalletIcon }, { to: '/app/support', label: 'Help', icon: LifeBuoy }]
export const CustomerLayout = () => <Shell mode="customer" items={NAV}><Outlet /></Shell>

const DeliveryRow = ({ d }: { d: Delivery }) => { const C = CATEGORIES[d.category].icon; return <Link to={`/app/d/${d.id}`} className="flex items-center gap-4 px-1 py-4 transition-colors hover:bg-sunken/60 sm:px-3"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sunken text-primary"><C className="size-5" /></span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{d.description}</span><span className="block truncate text-[13.5px] text-muted">{d.pickup.name} to {d.dropoff.name}, {when(d.created_at)}</span></span><span className="grid justify-items-end gap-1"><span className="font-semibold tnum">{taka(d.charge!)}</span><StatusBadge status={d.status} /></span></Link> }

export function Home() {
  const me = useMe().data!, active = useApi<Delivery[]>(['deliveries', 'active'], '/deliveries?scope=active'), past = useApi<Delivery[]>(['deliveries', 'recent'], '/deliveries?scope=past&limit=4')
  return (
    <div className="grid gap-12">
      <section className="relative isolate overflow-hidden rounded-[20px] bg-hero p-6 text-hero-ink sm:p-9">
        <Sky className="home-sky -z-10" /><Flock className="-z-10 top-[22%] scale-75" delay={-15} seconds={40} />
        <div className="flex flex-wrap items-start justify-between gap-6"><h1 className="display max-w-[14ch] text-[clamp(2.3rem,5.4vw,4rem)] leading-[.92]">What are you sending, {me.full_name.split(' ')[0]}?</h1><Link to="/app/wallet" className="rounded-xl border-2 border-hero-ink px-4 py-2.5 transition-colors hover:bg-hero-ink hover:text-hero"><span className="block text-[13px] font-semibold">Wallet</span><span className="figure text-2xl">{taka(me.balance)}</span></Link></div>
        <div className="mt-8 grid grid-cols-2 gap-2.5 sm:grid-cols-4 lg:grid-cols-7">{(Object.keys(CATEGORIES) as Category[]).map(k => { const C = CATEGORIES[k]; return <Link key={k} to={`/app/send?category=${k}`} className="group grid content-between gap-5 rounded-xl bg-surface p-4 text-ink transition-transform duration-200 hover:-translate-y-1 last:max-sm:col-span-2"><C.icon className="size-6 text-primary" /><span className="font-semibold leading-tight">{C.label}</span></Link> })}</div>
      </section>
      <section><CardTitle>On the move</CardTitle>
        {active.error ? <Failed error={active.error} retry={active.refetch} /> : !active.data ? <Loading rows={1} h="h-44" /> : active.data.length ? <div className="grid gap-4 lg:grid-cols-2">{active.data.map(d => <Link key={d.id} to={`/app/d/${d.id}`} className="rounded-card border border-line bg-surface p-5 transition-shadow hover:shadow-card"><div className="mb-4 flex items-center justify-between gap-3"><h3 className="truncate font-semibold">{d.description}</h3><StatusBadge status={d.status} /></div><RouteStops from={place(d.pickup)} to={place(d.dropoff)} /><Progress d={d} className="mt-5" /></Link>)}</div>
          : <Empty icon={PackageOpen} title="Nothing on the way" action={<Button asChild><Link to="/app/send">Send something</Link></Button>}>Your live deliveries show here with their route and hand-over codes.</Empty>}
      </section>
      {!!past.data?.length && <section><CardTitle action={<Link to="/app/history" className="font-semibold text-primary hover:underline">See all</Link>}>Recent</CardTitle><div className="divide-y divide-line border-y border-line">{past.data.map(d => <DeliveryRow key={d.id} d={d} />)}</div></section>}
    </div>
  )
}

type End = { loc: number | null; floor: number; room: string }
function EndFields({ title, square, end, set, locs, other }: { title: string; square?: boolean; end: End; set: (e: End) => void; locs: Loc[]; other: number | null }) {
  const l = locs.find(x => x.id === end.loc)
  return (
    <div className="grid grid-cols-[16px_1fr] gap-x-4"><span className={cn('mt-9.5 size-4 border-primary', square ? 'rounded-[4px] bg-primary' : 'rounded-full border-4')} />
      <div className="grid gap-3 sm:grid-cols-[1.4fr_1fr_1fr]">
        <Field label={title}><Select value={end.loc ?? ''} onChange={e => { const n = locs.find(x => x.id === +e.target.value)!; set({ loc: n.id, floor: Math.min(n.floor_max, Math.max(n.floor_min, end.floor)), room: n.building_id ? end.room : '' }) }}><option value="" disabled>Choose a place</option>{locs.map(x => <option key={x.id} value={x.id} disabled={x.id === other && x.floor_min === x.floor_max && !x.building_id}>{x.name}</option>)}</Select></Field>
        {l?.building_id != null && <><Field label="Floor"><Select value={end.floor} disabled={l.floor_min === l.floor_max} onChange={e => set({ ...end, floor: +e.target.value })}>{Array.from({ length: l.floor_max - l.floor_min + 1 }, (_, i) => l.floor_min + i).map(f => <option key={f} value={f}>{floorName(f)}</option>)}</Select></Field><Field label="Room" optional><Input value={end.room} maxLength={40} placeholder="Room 304" onChange={e => set({ ...end, room: e.target.value })} /></Field></>}
      </div></div>
  )
}

export function SendPage() {
  const [q] = useSearchParams(), go = useNavigate(), me = useMe().data!, campus = useCampus(), cfg = useConfig().data
  const locs = useMemo(() => campus.data?.locations.filter(l => l.is_active) ?? [], [campus.data])
  const [a, setA] = useState<End>({ loc: null, floor: 0, room: '' }), [b, setB] = useState<End>({ loc: null, floor: 0, room: '' })
  const [f, setF] = useState({ category: (q.get('category') as Category) ?? 'document', size: 'small' as Size, priority: 'normal' as Priority, description: '', instructions: '', value: '', name: '', phone: '', contact: '', later: false, at: '' })
  const put = (p: Partial<typeof f>) => setF(s => ({ ...s, ...p })), [rid, setRid] = useState(() => crypto.randomUUID()), [tried, setTried] = useState(false)
  useEffect(() => { // deep links: campus QR posters use ?from=CODE
    if (!locs.length) return
    const find = (k: string) => locs.find(l => l.code === q.get(k)?.toUpperCase())
    const x = find('from'), y = find('to')
    if (x) setA(s => (s.loc ? s : { ...s, loc: x.id, floor: x.floor_min })); if (y) setB(s => (s.loc ? s : { ...s, loc: y.id, floor: y.floor_min }))
  }, [locs, q])
  const at = f.later && f.at ? dhakaToIso(f.at) : null
  const body = useDebounced(useMemo(() => (a.loc && b.loc ? { pickup_location_id: a.loc, pickup_floor: a.floor, dropoff_location_id: b.loc, dropoff_floor: b.floor, size: f.size, priority: f.priority, scheduled_for: at } : null), [a.loc, a.floor, b.loc, b.floor, f.size, f.priority, at]), 200)
  const quote = useQuery<Quote, ApiError>({ queryKey: ['quote', body], queryFn: () => api.post('/quote', body), enabled: !!body, placeholderData: p => p, refetchInterval: 60_000 })
  const create = useAction((charge: number) => api.post<{ id: string }>('/deliveries', { ...body, expected_charge: charge, client_request_id: rid, category: f.category, description: f.description, instructions: f.instructions || null, declared_value: Math.round(+f.value * 100) || 0, pickup_room: a.room || null, pickup_contact: f.contact || null, dropoff_room: b.room || null, recipient_name: f.name, recipient_phone: f.phone }), {
    done: 'Request sent. Looking for a partner.', refresh: ['deliveries', 'me', 'wallet'], onDone: r => go(`/app/d/${r.id}`),
    onFail: e => { if (e.code === 'price_changed') { quote.refetch(); setRid(crypto.randomUUID()) } },
  })
  const same = a.loc === b.loc && a.loc && a.floor === b.floor && a.room.trim() === b.room.trim()
  const missing = !a.loc || !b.loc ? 'Choose a pickup and a drop-off.' : same ? 'Pickup and drop-off are the same place.' : f.description.trim().length < 3 ? 'Say what you are sending.' : f.name.trim().length < 2 ? 'Add the recipient’s name.' : !/^\+?\d{10,15}$/.test(f.phone.trim()) ? 'Add the recipient’s mobile number, like 01712345678.' : f.later && !f.at ? 'Choose a pickup time.' : null
  const short = quote.data && me.balance < quote.data.charge
  const submit = (e: FormEvent) => { e.preventDefault(); setTried(true); if (!missing && quote.data && !short) create.mutate(quote.data.charge) }
  const la = locs.find(l => l.id === a.loc), lb = locs.find(l => l.id === b.loc), lead = (cfg?.schedule_lead_minutes ?? 15) + 5
  const pick = (l: Loc) => (!a.loc ? setA({ loc: l.id, floor: l.floor_min, room: '' }) : setB({ loc: l.id, floor: l.floor_min, room: '' }))
  if (campus.error) return <Failed error={campus.error} retry={campus.refetch} />
  return (
    <form onSubmit={submit} noValidate>
      <PageHead title="New delivery" />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_400px]">
        <div className="grid gap-9">
          <section className="grid gap-5"><EndFields title="Pick up from" end={a} set={setA} locs={locs} other={b.loc} /><EndFields title="Deliver to" square end={b} set={setB} locs={locs} other={a.loc} /></section>
          <section className="border-t border-line pt-8"><h2 className="display mb-4 text-xl">The item</h2>
            <Choice name="Category" value={f.category} onChange={category => put({ category })} className="grid-cols-2 sm:grid-cols-4" options={(Object.keys(CATEGORIES) as Category[]).map(k => { const I = CATEGORIES[k].icon; return { value: k, label: CATEGORIES[k].label, icon: <I /> } })} />
            <div className="mt-5 grid gap-5"><Field label="What is it?"><Input value={f.description} onChange={e => put({ description: e.target.value })} maxLength={300} placeholder="Blue folder with a lab report" /></Field>
              <div className="grid gap-1.5"><p className="text-[13.5px] font-semibold">Size</p><Choice name="Size" value={f.size} onChange={size => put({ size })} options={SIZES} className="grid-cols-2 sm:grid-cols-4" /></div>
              <div className="grid gap-5 sm:grid-cols-2"><Field label="Value in taka" optional hint={cfg && `Up to ${taka(cfg.max_declared_value)}. Used if something goes wrong.`}><Input type="number" inputMode="numeric" min={0} value={f.value} onChange={e => put({ value: e.target.value })} /></Field><Field label="Note for the partner" optional><Input value={f.instructions} onChange={e => put({ instructions: e.target.value })} maxLength={500} placeholder="Keep it flat" /></Field></div></div></section>
          <section className="border-t border-line pt-8"><h2 className="display mb-4 text-xl">Who hands over, who receives</h2><div className="grid gap-5 sm:grid-cols-3"><Field label="At pickup, ask for" optional><Input value={f.contact} maxLength={80} placeholder="Me, or a friend" onChange={e => put({ contact: e.target.value })} /></Field><Field label="Recipient"><Input value={f.name} maxLength={80} onChange={e => put({ name: e.target.value })} /></Field><Field label="Recipient’s mobile"><Input type="tel" inputMode="tel" value={f.phone} placeholder="01712345678" onChange={e => put({ phone: e.target.value })} /></Field></div>
            <button type="button" className="mt-3 font-semibold text-primary hover:underline" onClick={() => put({ name: me.full_name, phone: me.phone ?? '' })}>I am the recipient</button></section>
          <section className="border-t border-line pt-8"><h2 className="display mb-4 text-xl">When</h2>
            <Choice name="When" value={f.later ? 'later' : 'now'} onChange={v => put({ later: v === 'later' })} className="sm:grid-cols-2" options={[{ value: 'now', label: 'Now', hint: 'Starts looking as soon as you send', icon: <Clock /> }, { value: 'later', label: 'Later', hint: 'Choose a pickup time', icon: <CalendarClock /> }]} />
            {f.later && <Field label="Pickup time" hint="Dhaka time, up to 7 days ahead" className="mt-4 max-w-64"><Input type="datetime-local" value={f.at} min={isoToDhaka(Date.now() + lead * 6e4)} max={isoToDhaka(Date.now() + 7 * 864e5)} onChange={e => put({ at: e.target.value })} /></Field>}
            <Choice name="Priority" value={f.priority} onChange={priority => put({ priority })} className="mt-5 sm:grid-cols-3" options={[{ value: 'normal', label: 'Normal', hint: 'Next good match' }, { value: 'express', label: 'Express', hint: 'Shown higher to partners' }, { value: 'urgent', label: 'Urgent', hint: 'First in every list' }]} /></section>
        </div>
        <aside className="grid gap-4 lg:sticky lg:top-24">
          <CampusMap className="h-72 border border-line max-lg:order-last" pickup={la} dropoff={lb} path={a.loc && b.loc ? quote.data?.path : undefined} locations={locs} selected={b.loc} onPick={pick} label="Campus map. Tap a place to choose it." />
          <Card className="shadow-card" aria-live="polite">
            {!body ? <p className="flex items-center gap-3 text-muted"><MapPin className="size-5 shrink-0" />Choose two places, or tap them on the map, to see the price.</p> : quote.error ? <p className="font-medium text-signal">{quote.error.message}</p> : !quote.data ? <Skeleton className="h-28" /> : <>
              <div className="flex items-end justify-between"><p className="figure text-[3.4rem]">{taka(quote.data.charge)}</p><p className="pb-1 text-right text-[14px] leading-snug text-muted">{quote.data.distance_m} m walk<br />about {quote.data.eta_minutes} min</p></div>
              <dl className="mt-4 border-t border-line pt-2">{quote.data.breakdown.map(l => <div key={l.label} className="flex justify-between py-0.5 text-[14px]"><dt className="text-muted">{l.label}</dt><dd className="tnum">{taka(l.amount)}</dd></div>)}</dl></>}
            {short ? <div className="mt-4 rounded-xl bg-marigold-soft p-4 text-marigold-ink"><p className="font-semibold">You have {taka(me.balance)} in your wallet.</p><Button asChild variant="marigold" size="sm" className="mt-3"><Link to="/app/wallet?topup=1">Top up</Link></Button></div>
              : <><Button type="submit" size="lg" className="mt-5 w-full" busy={create.isPending} disabled={!!body && !quote.data}>Send request</Button>{tried && missing ? <p role="alert" className="mt-3 text-center font-medium text-signal">{missing}</p> : <p className="mt-3 text-center text-[13px] text-muted">The price is held in your wallet and released when you confirm delivery.</p>}</>}
          </Card>
        </aside>
      </div>
    </form>
  )
}

const HEAD: Partial<Record<Delivery['status'], string>> = { scheduled: 'Scheduled', open: 'Finding a partner', assigned: 'On the way to pickup', at_pickup: 'Your partner is at pickup', in_transit: 'Crossing campus', at_dropoff: 'At the door', delivered: 'Handed over', completed: 'Delivered', cancelled: 'Cancelled', expired: 'Nobody was free', failed: 'We hit a problem', disputed: 'Under review', refunded: 'Refunded' }
export function Track() {
  const { id } = useParams(), q = useApi<DeliveryDetail>(['delivery', id], `/deliveries/${id}`, { refetchInterval: 30_000 }), cfg = useConfig().data, [dlg, setDlg] = useState<'cancel' | 'dispute' | null>(null)
  const confirm = useAction(() => api.post(`/deliveries/${id}/confirm`), { done: 'Confirmed. Your partner has been paid.', refresh: ['delivery', 'deliveries', 'me'] })
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={2} h="h-64" />
  const d = q.data, live = ['assigned', 'at_pickup', 'in_transit', 'at_dropoff'].includes(d.status), early = ['scheduled', 'open', 'assigned', 'at_pickup'].includes(d.status), who = d.partner?.name.split(' ')[0]
  const refresh = ['delivery', 'deliveries', 'me', 'wallet', 'tickets']
  return (
    <>
      <PageHead title={HEAD[d.status]!} sub={<><span className="tnum">{d.code}</span>, {d.description}</>}>{d.status === 'scheduled' && <Badge tone="money">Pickup {when(d.scheduled_for!)}</Badge>}</PageHead>
      {(early || live) && <PushNudge className="mb-6">Hear when your partner arrives, even with this page closed.</PushNudge>}
      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)]">
        <div className="grid gap-6">
          <CampusMap className="h-[340px] border border-line sm:h-[460px]" pickup={d.pickup} dropoff={d.dropoff} path={d.path} live={live ? d.position : null} moving={live} label={`Route from ${d.pickup.name} to ${d.dropoff.name}`} />
          <Card><Progress d={d} className="mb-7" />
            {d.status === 'open' && <p className="mb-5 rounded-xl bg-sunken p-4">Partners nearby are being asked now. If nobody takes it by {when(d.expires_at)}, you get a full refund.</p>}
            {d.close_reason && <p className="mb-5 rounded-xl bg-sunken p-4">{d.close_reason}</p>}
            <RouteStops from={place(d.pickup)} fromHint={d.pickup_contact ? `Ask for ${d.pickup_contact}` : undefined} to={place(d.dropoff)} toHint={`${d.recipient_name}, ${d.recipient_phone}`} />{d.instructions && <p className="mt-4 text-muted">“{d.instructions}”</p>}</Card>
          <Card><CardTitle>Timeline</CardTitle><Timeline events={d.events} /></Card>
        </div>
        <div className="grid gap-6">
          {d.status === 'delivered' && <Card className="border-2 border-primary"><h2 className="display text-2xl">Got everything?</h2><p className="mt-2 text-muted">Confirm to pay {who}. It confirms itself {cfg ? `after ${cfg.auto_confirm_minutes} minutes` : 'soon'} if you do nothing.</p><Button size="lg" className="mt-5 w-full" busy={confirm.isPending} onClick={() => confirm.mutate()}>Yes, confirm delivery</Button><Button variant="ghost" className="mt-2 w-full" onClick={() => setDlg('dispute')}>Something is wrong</Button></Card>}
          {d.status === 'completed' && who && d.my_rating == null && <RateCard id={d.id} who={who} refresh={['delivery']} />}
          {d.codes?.pickup && <CodeCard d={d} stage="pickup" code={d.codes.pickup} to="Give this to whoever hands over the item. The partner needs it to collect." />}
          {d.codes?.dropoff && <CodeCard d={d} stage="dropoff" code={d.codes.dropoff} to={`Send this to ${d.recipient_name}. Share it only once the item has arrived.`} />}
          {d.partner && <Card><PersonCard name={d.partner.name} role="Your partner" rating={d.partner.rating} phone={d.partner.phone} count={`${d.partner.completed} delivered`} /></Card>}
          {d.partner && who && <Chat id={d.id} open={live || ['delivered', 'failed', 'disputed'].includes(d.status)} other={who} />}
          {d.case_id && <Card><p className="font-semibold">A case is open for this delivery.</p><p className="mt-1 text-muted">The payment stays frozen until operations settle it.</p></Card>}
          <Card><CardTitle>Payment</CardTitle><Receipt d={d} /></Card>
          <div className="grid gap-2">{early && <Button variant="danger" onClick={() => setDlg('cancel')}>Cancel delivery</Button>}{d.status === 'completed' && d.can_dispute && <Button variant="outline" onClick={() => setDlg('dispute')}>Report a problem</Button>}{['cancelled', 'expired', 'refunded', 'completed'].includes(d.status) && <Button asChild variant="outline"><Link to={`/app/send?from=${d.pickup.code}&to=${d.dropoff.code}&category=${d.category}`}>Send on this route again</Link></Button>}</div>
        </div>
      </div>
      <ReasonDialog open={dlg === 'cancel'} onOpenChange={o => !o && setDlg(null)} title="Cancel this delivery?" confirm="Cancel delivery" options={['I no longer need it', 'I made a mistake', 'It is taking too long']} description={d.partner ? `${who} is already on it, so ${cfg?.cancel_fee_pct ?? 0}% of the reward goes to them. The rest returns to your wallet.` : 'You get a full refund.'} run={reason => api.post(`/deliveries/${id}/cancel`, { reason })} refresh={refresh} done="Cancelled and refunded" />
      <ReasonDialog open={dlg === 'dispute'} onOpenChange={o => !o && setDlg(null)} title="What went wrong?" confirm="Open a case" options={['The item is damaged', 'Something is missing', 'It went to the wrong person', 'It never arrived']} description="The payment is frozen and an administrator reviews it." run={reason => api.post(`/deliveries/${id}/dispute`, { reason })} refresh={refresh} done="Case opened" />
    </>
  )
}

export function HistoryPage() {
  const [n, setN] = useState(20), [s, setS] = useState(''), q = useApi<Delivery[]>(['deliveries', 'all', n], `/deliveries?limit=${n}`)
  const list = q.data?.filter(d => `${d.code} ${d.description} ${d.pickup.name} ${d.dropoff.name}`.toLowerCase().includes(s.toLowerCase()))
  return (
    <><PageHead title="Your deliveries"><div className="relative w-full sm:w-64"><Search className="absolute left-3 top-3.5 size-4 text-muted" /><Input aria-label="Search" className="pl-9" placeholder="Search" value={s} onChange={e => setS(e.target.value)} /></div></PageHead>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !list ? <Loading rows={5} h="h-16" /> : list.length ? <><div className="divide-y divide-line border-y border-line">{list.map(d => <DeliveryRow key={d.id} d={d} />)}</div>{q.data!.length === n && n < 100 && <Button variant="outline" className="mt-5" onClick={() => setN(n + 20)}>Show more</Button>}</> : <Empty icon={HistoryIcon} title={s ? 'No match' : 'No deliveries yet'}>{s ? 'Try a code, an item or a place.' : 'Everything you send is kept here.'}</Empty>}</>
  )
}

type WalletData = { balance: number; in_escrow: number; topups: { id: number; amount: number; method: string; reference: string; status: string; review_note: string | null; created_at: string }[] }
const METHOD: Record<string, string> = { bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', desk: 'Campus desk' }
export function WalletPage() {
  const [sp, setSp] = useSearchParams(), q = useApi<WalletData>(['wallet'], '/wallet'), cfg = useConfig().data, [f, setF] = useState({ method: '', amount: '', reference: '', sender: '' }), me = useMe().data!
  const open = sp.has('topup'), method = cfg?.topup_methods.find(m => m.method === f.method) ?? cfg?.topup_methods[0]
  const close = () => setSp({}, { replace: true })
  const top = useAction(() => api.post('/wallet/topups', { amount: Math.round(+f.amount * 100), method: method!.method, reference: f.reference, sender_number: f.sender || null }), { done: 'Sent for checking. You will hear back soon.', refresh: ['wallet'], onDone: () => { close(); setF({ method: '', amount: '', reference: '', sender: '' }) } })
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  return (
    <>
      <PageHead title="Wallet" />
      <div className="grid items-start gap-8 lg:grid-cols-[380px_minmax(0,1fr)]">
        <div className="grid gap-6">
          <div className="rounded-[20px] bg-marigold p-6 text-on-marigold"><p className="font-semibold">Available</p>{q.data ? <p className="figure mt-2 text-6xl">{taka(q.data.balance)}</p> : <Skeleton className="mt-2 h-14 w-40" />}<p className="mt-3 text-[14px]">{q.data?.in_escrow ? `${taka(q.data.in_escrow)} is held for deliveries in progress` : 'Nothing is on hold'}</p><Button variant="ink" className="mt-6 w-full bg-on-marigold text-marigold hover:bg-black" onClick={() => setSp({ topup: '1' })}>Top up</Button></div>
          {!!q.data?.topups.length && <Card><CardTitle>Top-ups</CardTitle><ul className="grid gap-3.5">{q.data.topups.map(t => <li key={t.id} className="flex items-start justify-between gap-3"><div><p className="font-medium">{METHOD[t.method]}, <span className="tnum">{taka(t.amount)}</span></p><p className="text-[13px] text-muted">{t.review_note ?? `${t.reference}, ${when(t.created_at)}`}</p></div><Badge tone={t.status === 'approved' ? 'go' : t.status === 'pending' ? 'money' : 'alert'}>{t.status === 'approved' ? 'Added' : t.status === 'pending' ? 'Checking' : 'Declined'}</Badge></li>)}</ul></Card>}
        </div>
        <Txns side="customer" />
      </div>
      <Dialog open={open} onOpenChange={o => !o && close()} title="Top up">
        {cfg && !method ? <div className="grid gap-3"><p>Pay cash at the campus desk and give them your account email. The money shows here as soon as they record it.</p><p className="rounded-xl bg-sunken p-4 font-semibold [overflow-wrap:anywhere]">{me.email}</p>{cfg.desk_instructions && <p className="text-muted">{cfg.desk_instructions}</p>}</div> : cfg && method && <form className="grid gap-4" onSubmit={e => { e.preventDefault(); top.mutate() }}>
          <Choice name="Method" value={method.method} onChange={m => setF({ ...f, method: m })} className="grid-cols-3" options={cfg.topup_methods.map(m => ({ value: m.method, label: METHOD[m.method] }))} />
          <div className="rounded-xl bg-sunken p-4"><p className="text-[14px]">1. Send money by {METHOD[method.method]} to</p><p className="figure mt-1 select-all text-3xl">{method.number}</p><p className="mt-2 text-[14px]">2. Enter the details from the confirmation message below.</p></div>
          <div className="grid grid-cols-2 gap-3"><Field label="Amount in taka" hint={`${taka(cfg.min_topup)} to ${taka(cfg.max_topup)}`}><Input type="number" inputMode="numeric" required min={cfg.min_topup / 100} max={cfg.max_topup / 100} value={f.amount} onChange={e => setF({ ...f, amount: e.target.value })} /></Field><Field label="Sent from" optional><Input inputMode="tel" pattern="01[0-9]{9}" title="An 11-digit number starting with 01" value={f.sender} onChange={e => setF({ ...f, sender: e.target.value })} /></Field></div>
          <Field label="Transaction ID"><Input required minLength={4} maxLength={40} value={f.reference} onChange={e => setF({ ...f, reference: e.target.value })} /></Field><Button type="submit" size="lg" busy={top.isPending}>Submit for checking</Button>
          {cfg.desk_instructions && <p className="text-[13.5px] text-muted">{cfg.desk_instructions}</p>}</form>}
      </Dialog>
    </>
  )
}
export const NotFound = () => <div className="grid min-h-dvh place-items-center bg-hero p-6 text-center text-hero-ink"><div><Compass className="mx-auto size-12" /><h1 className="display mt-4 text-6xl">Wrong turn</h1><p className="mt-3 font-medium">There is nothing at this address.</p><Button asChild variant="ink" className="mt-6"><Link to="/">Back to the main gate</Link></Button></div></div>
