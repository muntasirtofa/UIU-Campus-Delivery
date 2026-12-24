import { Banknote, Clock3, Snowflake } from 'lucide-react'
import { useState } from 'react'
import { Columns, Stat } from '@/components/chart'
import { PageHead } from '@/components/shell'
import { Txns } from '@/components/txns'
import { Badge, Card, CardTitle, Failed, Loading } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Field, Input } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { api } from '@/lib/api'
import { useAction, useApi, useMe } from '@/lib/hooks'
import { day, plural, taka, when } from '@/lib/utils'
import type { Earnings } from './parts'

export const METHODS: Record<string, string> = { bkash: 'bKash', nagad: 'Nagad', rocket: 'Rocket', desk: 'Cash at the desk' }
const hour = (h: number) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`
const PAY = { pending: ['Being processed', 'money'], paid: ['Paid', 'go'], rejected: ['Declined', 'alert'], cancelled: ['Cancelled', 'neutral'] } as const

export function EarningsPage() {
  const [days, setDays] = useState(30), q = useApi<Earnings>(['earnings', days], `/wallet/earnings?days=${days}`), me = useMe().data!, [open, setOpen] = useState(false)
  const [f, setF] = useState({ amount: '', method: 'bkash', account: me.phone?.replace(/^\+?88/, '') ?? '' })
  const ask = useAction(() => api.post('/wallet/withdrawals', { amount: Math.round(+f.amount * 100), method: f.method, account_number: f.method === 'desk' ? null : f.account }), { refresh: ['earnings'], done: 'Request sent. You will hear when it is paid.', onDone: () => setOpen(false) })
  const undo = useAction((id: number) => api.post(`/wallet/withdrawals/${id}/cancel`), { refresh: ['earnings'], done: 'Cancelled. The money is back in your balance.' })
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={3} h="h-44" />
  const e = q.data, max = Math.min(e.available, e.max_withdrawal), waiting = e.withdrawals.some(w => w.status === 'pending'), can = e.available >= e.min_withdrawal && !waiting
  const hours = e.by_hour.length ? Array.from({ length: 24 }, (_, h) => h).filter(h => h >= Math.min(7, e.by_hour[0].hour) && h <= Math.max(20, e.by_hour[e.by_hour.length - 1].hour)).map(h => ({ key: String(h), label: hour(h), values: [e.by_hour.find(x => x.hour === h)?.earned ?? 0] })) : []
  return (
    <>
      <PageHead title="Earnings" />
      <div className="grid gap-6">
        <section className="grid gap-8 rounded-[20px] bg-[#08392c] p-6 text-[#eef5ec] sm:p-9 lg:grid-cols-[1fr_auto] lg:items-end"><div><p className="font-semibold text-[#b9d0c4]">Ready to withdraw</p><p className="figure mt-2 text-[clamp(3.6rem,10vw,6.5rem)] text-[#ffb81c]">{taka(e.available)}</p><p className="mt-3 text-[#b9d0c4]">{waiting ? 'You have a withdrawal being processed.' : e.available < e.min_withdrawal ? `Withdraw from ${taka(e.min_withdrawal)}. ${taka(e.min_withdrawal - e.available)} to go.` : e.pending ? `${taka(e.pending)} more is clearing.` : 'All of it has cleared.'}</p></div><Button variant="marigold" size="lg" className="bg-[#ffb81c] text-[#1d1a08]" disabled={!can} onClick={() => { setF({ ...f, amount: String(Math.floor(max / 100)) }); setOpen(true) }}><Banknote />Withdraw</Button></section>
        <Card><div className="grid grid-cols-2 gap-6 md:grid-cols-4"><Stat label="Today" value={taka(e.today)} /><Stat label="This week" value={taka(e.week)} hint="Since Saturday" /><Stat label="This month" value={taka(e.month)} /><Stat label="All time" value={taka(e.lifetime)} /></div></Card>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="grid gap-3"><Choice name="Period" value={days} onChange={setDays} className="w-fit grid-cols-3" itemClass="justify-center py-1.5 text-[14px]" options={[7, 30, 90].map(v => ({ value: v, label: `${v} days` }))} />
            <Columns title="Earned each day" data={e.series.map(s => ({ key: s.day, label: day(s.day), values: [s.delivery, s.bonus] }))} series={[{ name: 'Deliveries', color: 'var(--series-1)' }, { name: 'Bonuses', color: 'var(--series-2)' }]} format={n => taka(n)} axis={n => taka(n, 0)} whole={false} empty="Your first delivery starts this chart." /></div>
          <div className="grid gap-6">
            {!!e.clearing.length && <Card><CardTitle>Clearing</CardTitle><ul className="grid gap-3.5">{e.clearing.map(c => <li key={c.code} className="flex items-center gap-3">{c.status === 'held' ? <Snowflake className="size-5 text-signal" /> : <Clock3 className="size-5 text-muted" />}<span className="min-w-0 flex-1"><span className="block font-medium tnum">{c.code}</span><span className="block text-[13px] text-muted">{c.status === 'held' ? 'Being checked by operations' : `Clears ${when(c.clears_at).replace('Today, ', 'at ')}`}</span></span><span className="font-semibold tnum">{taka(c.amount)}</span></li>)}</ul></Card>}
            <Card><CardTitle>Withdrawals</CardTitle>{e.withdrawals.length ? <ul className="grid gap-4">{e.withdrawals.map(w => { const [l, tone] = PAY[w.status as keyof typeof PAY] ?? [w.status, 'neutral']; return <li key={w.id} className="flex items-start justify-between gap-3"><div><p className="font-medium"><span className="tnum">{taka(w.amount)}</span> to {METHODS[w.method]}</p><p className="text-[13px] text-muted">{w.status === 'paid' ? `Reference ${w.payout_reference}` : w.review_note ?? when(w.created_at)}</p>{w.status === 'pending' && <button type="button" className="mt-1 text-[13.5px] font-semibold text-signal hover:underline" disabled={undo.isPending} onClick={() => undo.mutate(w.id)}>Cancel request</button>}</div><Badge tone={tone}>{l}</Badge></li> })}</ul> : <p className="text-muted">Nothing withdrawn yet. Requests are paid by hand and carry a reference number.</p>}</Card>
          </div>
        </div>
        {!!hours.length && <Columns title="When you earn" sub={`By hour of the day, over ${plural(e.by_hour.reduce((a, h) => a + h.jobs, 0), 'delivery', 'deliveries')}`} unit="Hour" data={hours} series={[{ name: 'Earned', color: 'var(--series-1)' }]} format={n => taka(n)} axis={n => taka(n, 0)} whole={false} height={150} />}
        <Txns side="partner" />
      </div>
      <Dialog open={open} onOpenChange={setOpen} title="Withdraw" description="An administrator sends the money and records the transaction ID.">
        <form className="grid gap-4" onSubmit={x => { x.preventDefault(); ask.mutate() }}>
          <Field label="Amount in taka" hint={`${taka(e.min_withdrawal)} to ${taka(max)}`}><Input type="number" inputMode="numeric" required min={e.min_withdrawal / 100} max={max / 100} step="any" value={f.amount} onChange={x => setF({ ...f, amount: x.target.value })} className="figure h-14 text-2xl" /></Field>
          <Choice name="Send it to" value={f.method} onChange={method => setF({ ...f, method })} className="grid-cols-2" options={Object.entries(METHODS).map(([value, label]) => ({ value, label }))} />
          {f.method !== 'desk' && <Field label={`${METHODS[f.method]} number`}><Input inputMode="tel" required pattern="01[0-9]{9}" title="An 11-digit number starting with 01" value={f.account} onChange={x => setF({ ...f, account: x.target.value })} /></Field>}
          <Button type="submit" size="lg" busy={ask.isPending}>Request {f.amount ? taka(Math.round(+f.amount * 100)) : ''}</Button>
        </form>
      </Dialog>
    </>
  )
}
