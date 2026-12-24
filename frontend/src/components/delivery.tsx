import { useQueryClient } from '@tanstack/react-query'
import { Copy, Phone, QrCode, SendHorizontal, Star } from 'lucide-react'
import QR from 'qrcode'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAction, useApi } from '@/lib/hooks'
import type { Delivery, DeliveryDetail, Status } from '@/lib/types'
import { cn, taka, time, when } from '@/lib/utils'
import { STATUS } from './job'
import { Avatar, Card, CardTitle, Rating } from './ui/bits'
import { Button } from './ui/button'
import { Field, Input, Textarea } from './ui/form'
import { Dialog } from './ui/overlay'

const STAGE: Partial<Record<Status, number>> = { scheduled: 0, open: 0, assigned: 1, at_pickup: 1.5, in_transit: 2.35, at_dropoff: 2.75, delivered: 3, completed: 3, disputed: 3, failed: 2.5 }
const LABELS = ['Requested', 'Assigned', 'Picked up', 'Delivered']
/** The route line, drawn forward as the job progresses. */
export function Progress({ d, className }: { d: Pick<Delivery, 'status'>; className?: string }) {
  const s = STAGE[d.status]
  if (s === undefined) return null
  return (
    <div className={cn('grid gap-2', className)} role="img" aria-label={`Progress: ${STATUS[d.status].label}`}>
      <div className="relative mx-2 h-4"><span className="absolute inset-x-0 top-1/2 h-[5px] -translate-y-1/2 rounded bg-line" /><span className={cn('absolute left-0 top-1/2 h-[5px] -translate-y-1/2 rounded transition-[width] duration-700 ease-out', d.status === 'failed' || d.status === 'disputed' ? 'bg-signal' : 'bg-primary')} style={{ width: `${(s / 3) * 100}%` }} />
        {LABELS.map((l, i) => <span key={l} className={cn('absolute top-1/2 size-4 -translate-x-1/2 -translate-y-1/2 border-[3.5px] transition-colors duration-500', i === 3 ? 'rounded-[4px]' : 'rounded-full', s >= i ? 'border-primary bg-primary' : 'border-line bg-surface', i === 0 && 'bg-surface')} style={{ left: `${(i / 3) * 100}%` }} />)}</div>
      <div className="flex justify-between text-[12.5px] font-medium text-muted">{LABELS.map((l, i) => <span key={l} className={cn(s >= i && 'text-ink')}>{l}</span>)}</div>
    </div>
  )
}

export const qrPayload = (id: string, stage: string, code: string) => `cd:${id}:${stage}:${code}`
export function CodeCard({ d, stage, code, to }: { d: DeliveryDetail; stage: 'pickup' | 'dropoff'; code: string; to: string }) {
  const [open, setOpen] = useState(false), [src, setSrc] = useState('')
  useEffect(() => { if (open) QR.toDataURL(qrPayload(d.id, stage, code), { margin: 1, width: 480, color: { dark: '#10231c', light: '#ffffff' } }).then(setSrc) }, [open, d.id, stage, code])
  const copy = () => navigator.clipboard.writeText(code).then(() => toast.success('Code copied'), () => toast.error('Copying was blocked. Select the code instead.'))
  return (
    <div className="rounded-card bg-marigold p-5 text-on-marigold">
      <div className="flex items-center justify-between"><p className="font-semibold">{stage === 'pickup' ? 'Pickup code' : 'Drop-off code'}</p><div className="flex gap-1">
        <button type="button" onClick={copy} aria-label="Copy the code" className="grid size-9 place-items-center rounded-lg hover:bg-black/10"><Copy className="size-4.5" /></button><button type="button" onClick={() => setOpen(true)} aria-label="Show as QR" className="grid size-9 place-items-center rounded-lg hover:bg-black/10"><QrCode className="size-4.5" /></button></div></div>
      <p className="figure mt-1 select-all text-[3.1rem] tracking-[.06em]" aria-label={code.split('').join(' ')}>{code.slice(0, 3)} {code.slice(3)}</p><p className="mt-1.5 text-[14px] leading-snug">{to}</p>
      <Dialog open={open} onOpenChange={setOpen} title={stage === 'pickup' ? 'Scan at pickup' : 'Scan at drop-off'} description="The partner scans this from their job screen.">{src && <img src={src} alt={`QR for code ${code}`} className="mx-auto w-full max-w-72 rounded-xl" />}<p className="figure mt-4 text-center text-4xl tracking-[.08em]">{code}</p></Dialog>
    </div>
  )
}

export const PersonCard = ({ name, role, rating, count, phone }: { name: string; role: string; rating: number | null; count?: string; phone?: string | null }) => (
  <div className="flex items-center gap-3.5"><Avatar name={name} className="size-12" /><div className="min-w-0 flex-1"><p className="truncate font-semibold">{name}</p><p className="flex flex-wrap items-center gap-x-2 text-[13.5px] text-muted">{role}<Rating value={rating} />{count}</p></div>{phone && <Button asChild variant="outline" size="icon" className="size-11"><a href={`tel:${phone}`} aria-label={`Call ${name}`}><Phone /></a></Button>}</div>
)

type Msg = { id: number; body: string; created_at: string; mine: boolean; sender: string }
export function Chat({ id, open, other }: { id: string; open: boolean; other: string }) {
  const list = useApi<Msg[]>(['messages', id], `/deliveries/${id}/messages`), end = useRef<HTMLDivElement>(null), [text, setText] = useState('')
  const send = useAction((body: string) => api.post(`/deliveries/${id}/messages`, { body }), { refresh: ['messages'], onDone: () => setText('') })
  useEffect(() => { const el = end.current; if (el) el.scrollTop = el.scrollHeight }, [list.data?.length])
  if (!open && !list.data?.length) return null
  return (
    <Card><CardTitle>Messages</CardTitle>
      <div ref={end} className="grid max-h-72 content-start gap-2 overflow-y-auto" aria-live="polite">{list.data?.length ? list.data.map(m => <div key={m.id} className={cn('max-w-[82%] rounded-2xl px-3.5 py-2', m.mine ? 'justify-self-end rounded-br-md bg-primary text-on-primary' : 'justify-self-start rounded-bl-md bg-sunken')}><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{m.body}</p><p className={cn('mt-0.5 text-[11.5px]', m.mine ? 'opacity-75' : 'text-muted')}>{time(m.created_at)}</p></div>) : <p className="text-muted">Say hello to {other}, or tell them which stairs to use.</p>}</div>
      {open && <form className="mt-4 flex gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); if (text.trim()) send.mutate(text) }}><Input aria-label={`Message ${other}`} value={text} onChange={e => setText(e.target.value)} maxLength={1000} placeholder={`Message ${other}`} /><Button type="submit" size="icon" className="size-11" busy={send.isPending} disabled={!text.trim()} aria-label="Send">{!send.isPending && <SendHorizontal />}</Button></form>}
    </Card>
  )
}

export function RateCard({ id, who, refresh }: { id: string; who: string; refresh: string[] }) {
  const [stars, setStars] = useState(0), [comment, setComment] = useState('')
  const rate = useAction(() => api.post(`/deliveries/${id}/rating`, { stars, comment: comment || null }), { done: 'Thanks for rating', refresh })
  return (
    <Card><CardTitle>How was {who}?</CardTitle>
      <div className="flex gap-1" role="radiogroup" aria-label="Rating">{[1, 2, 3, 4, 5].map(n => <button key={n} type="button" role="radio" aria-checked={stars === n} aria-label={`${n} star${n > 1 ? 's' : ''}`} onClick={() => setStars(n)} className="p-1 transition-transform hover:scale-110"><Star className={cn('size-9', n <= stars ? 'fill-marigold text-marigold' : 'text-muted/50')} strokeWidth={1.6} /></button>)}</div>
      {stars > 0 && <div className="mt-4 grid gap-3"><Field label="Anything to add?" optional><Textarea value={comment} onChange={e => setComment(e.target.value)} maxLength={500} /></Field><Button onClick={() => rate.mutate()} busy={rate.isPending}>Send rating</Button></div>}
    </Card>
  )
}

const EVENT: Partial<Record<Status, string>> = { open: 'Looking for a partner', assigned: 'Partner assigned', at_pickup: 'Partner reached pickup', in_transit: 'Picked up with code', at_dropoff: 'Partner reached drop-off', delivered: 'Handed over with code', completed: 'Receipt confirmed' }
export const Timeline = ({ events }: { events: DeliveryDetail['events'] }) => (
  <ol className="grid">{events.map((e, i) => <li key={i} className="grid grid-cols-[14px_1fr_auto] gap-x-3 pb-4 last:pb-0"><span className="relative mt-1.5"><span className={cn('block size-3 rounded-full', i === events.length - 1 ? 'bg-primary ring-4 ring-primary-soft' : 'bg-primary/45')} />{i < events.length - 1 && <span className="absolute left-[5px] top-3 h-[calc(100%+8px)] w-0.5 bg-line" />}</span><p className="font-medium leading-snug">{EVENT[e.status] ?? STATUS[e.status].label}{e.note && <span className="block text-[13.5px] font-normal text-muted">{e.note}</span>}</p><time className="text-[13px] text-muted">{when(e.created_at).replace('Today, ', '')}</time></li>)}</ol>
)

/** Asks for a reason before something that cannot be taken back. */
export function ReasonDialog({ open, onOpenChange, title, description, confirm, options, danger = true, run, refresh = [], done, after }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: string; confirm: string; options?: string[]; danger?: boolean; run: (reason: string) => Promise<unknown>; refresh?: string[]; done?: string; after?: () => void }) {
  const [v, setV] = useState(''), qc = useQueryClient()
  const go = useAction(() => run(v.trim()), { done, onDone: () => { onOpenChange(false); setV(''); for (const k of refresh) qc.invalidateQueries({ queryKey: [k] }); after?.() } })
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={title} description={description}>
      {options && <div className="mb-4 flex flex-wrap gap-2">{options.map(o => <button key={o} type="button" onClick={() => setV(o)} className={cn('rounded-full border px-3.5 py-1.5 text-[14px] font-medium', v === o ? 'border-primary bg-primary-soft text-primary' : 'border-line hover:border-muted')}>{o}</button>)}</div>}
      <Field label="Reason"><Textarea value={v} onChange={e => setV(e.target.value)} maxLength={500} /></Field>
      <Button variant={danger ? 'danger' : 'primary'} className="mt-5 w-full" busy={go.isPending} disabled={v.trim().length < 3} onClick={() => go.mutate()}>{confirm}</Button>
    </Dialog>
  )
}
export const Receipt = ({ d }: { d: Delivery }) => d.price_breakdown ? <dl>{d.price_breakdown.map(l => <div key={l.label} className="flex justify-between py-1 text-[14.5px]"><dt className="text-muted">{l.label}</dt><dd className="tnum">{taka(l.amount)}</dd></div>)}<div className="mt-2 flex items-baseline justify-between border-t border-line pt-3"><dt className="font-semibold">Total</dt><dd className="figure text-2xl">{taka(d.charge!)}</dd></div></dl> : null
