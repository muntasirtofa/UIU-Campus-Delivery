import { CheckCheck, Footprints, ImageUp, LifeBuoy, MessageCircle, SendHorizontal, ShieldAlert, Wallet } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, Navigate, useNavigate, useParams, useSearchParams } from 'react-router'
import { PageHead } from '@/components/shell'
import { StatusBadge } from '@/components/job'
import { PushCard } from '@/components/push'
import { Badge, Card, CardTitle, Empty, Failed, Loading } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Field, Input, Select, Textarea, ToggleRow } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { api, signOut } from '@/lib/api'
import { setTheme, useAction, useApi, useConfig, useDark, useMe } from '@/lib/hooks'
import type { Delivery, Me, Ticket, TicketDetail } from '@/lib/types'
import { ago, cn, fullDay, taka, when } from '@/lib/utils'

export const TicketBadge = ({ s }: { s: Ticket['status'] }) => <Badge tone={s === 'resolved' ? 'neutral' : s === 'answered' ? 'go' : 'money'}>{s === 'resolved' ? 'Resolved' : s === 'answered' ? 'Answered' : 'Waiting for us'}</Badge>
export const KINDS: Record<string, string> = { question: 'Question', complaint: 'Complaint', dispute: 'Dispute', failed_delivery: 'Failed delivery' }

export function Support() {
  const [q, setQ] = useSearchParams(), go = useNavigate(), list = useApi<Ticket[]>(['tickets'], '/support/tickets'), mine = useApi<Delivery[]>(['deliveries', 'help'], '/deliveries?limit=20')
  const [f, setF] = useState({ kind: 'question', subject: '', body: '', delivery_id: '' }), open = q.has('new'), close = () => setQ({}, { replace: true })
  const send = useAction(() => api.post<{ id: number }>('/support/tickets', { ...f, delivery_id: f.delivery_id || null }), { refresh: ['tickets'], done: 'Sent. The team will reply here.', onDone: r => go(`/app/support/${r.id}`, { replace: true }) })
  return (
    <>
      <PageHead title="Help" sub="Every conversation with the operations team, in one place."><Button onClick={() => setQ({ new: '1' })}>Ask for help</Button></PageHead>
      {list.error ? <Failed error={list.error} retry={list.refetch} /> : !list.data ? <Loading rows={3} h="h-20" /> : !list.data.length ? <Empty icon={LifeBuoy} title="No conversations yet" action={<Button variant="outline" onClick={() => setQ({ new: '1' })}>Ask for help</Button>}>If a delivery went wrong, open it and choose “Report a problem”, so the payment is frozen while we look.</Empty>
        : <ul className="divide-y divide-line border-y border-line">{list.data.map(t => <li key={t.id}><Link to={`/app/support/${t.id}`} className="flex items-center gap-4 px-1 py-4 transition-colors hover:bg-sunken/60 sm:px-3"><span className="grid size-11 shrink-0 place-items-center rounded-xl bg-sunken text-primary">{t.kind === 'dispute' || t.kind === 'failed_delivery' ? <ShieldAlert className="size-5" /> : <MessageCircle className="size-5" />}</span><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{t.subject}</span><span className="block truncate text-[13.5px] text-muted">{KINDS[t.kind]}{t.delivery_code && ` about ${t.delivery_code}`}, {ago(t.updated_at)}</span></span><TicketBadge s={t.status} /></Link></li>)}</ul>}
      <Dialog open={open} onOpenChange={o => !o && close()} title="Ask for help">
        <form className="grid gap-4" onSubmit={e => { e.preventDefault(); send.mutate() }}>
          <Choice name="Type" value={f.kind} onChange={kind => setF({ ...f, kind })} className="grid-cols-2" options={[{ value: 'question', label: 'Question' }, { value: 'complaint', label: 'Complaint' }]} />
          {!!mine.data?.length && <Field label="About a delivery" optional><Select value={f.delivery_id} onChange={e => setF({ ...f, delivery_id: e.target.value })}><option value="">Not about one delivery</option>{mine.data.map(d => <option key={d.id} value={d.id}>{d.code}: {d.description.slice(0, 40)}</option>)}</Select></Field>}
          <Field label="Subject"><Input required minLength={3} maxLength={120} value={f.subject} onChange={e => setF({ ...f, subject: e.target.value })} /></Field>
          <Field label="What happened?"><Textarea required rows={4} maxLength={2000} value={f.body} onChange={e => setF({ ...f, body: e.target.value })} /></Field>
          <Button type="submit" size="lg" busy={send.isPending}>Send</Button>
        </form>
      </Dialog>
    </>
  )
}

/** One support thread. Admins see the same component with their own controls beside it. */
export function Thread({ id, closed }: { id: string; closed?: string }) {
  const q = useApi<TicketDetail>(['ticket', id], `/support/tickets/${id}`), [text, setText] = useState(''), box = useRef<HTMLDivElement>(null)
  const send = useAction(() => api.post(`/support/tickets/${id}/messages`, { body: text }), { refresh: ['ticket', 'tickets', 'cases'], onDone: () => setText('') })
  useEffect(() => { const el = box.current; if (el) el.scrollTop = el.scrollHeight }, [q.data?.messages.length])
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={3} h="h-20" />
  const t = q.data
  return (
    <Card>
      <div ref={box} className="grid max-h-[56dvh] content-start gap-4 overflow-y-auto pr-1" aria-live="polite">{t.messages.map(m => <div key={m.id} className={cn('max-w-[88%]', m.mine ? 'justify-self-end' : 'justify-self-start')}><p className={cn('mb-1 text-[12.5px] text-muted', m.mine && 'text-right')}>{m.mine ? 'You' : m.sender}{m.staff && ', operations'}, {when(m.created_at)}</p><p className={cn('whitespace-pre-wrap rounded-2xl px-4 py-2.5 [overflow-wrap:anywhere]', m.mine ? 'rounded-br-md bg-primary text-on-primary' : m.staff ? 'rounded-bl-md bg-marigold-soft text-marigold-ink' : 'rounded-bl-md bg-sunken')}>{m.body}</p></div>)}</div>
      {t.status === 'resolved' ? <div className="mt-5 flex gap-3 rounded-xl bg-primary-soft p-4 text-primary"><CheckCheck className="mt-0.5 size-5 shrink-0" /><div><p className="font-semibold">Resolved</p><p>{t.resolution ?? closed ?? 'This conversation is closed.'}</p></div></div>
        : <form className="mt-5 flex items-end gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); if (text.trim()) send.mutate() }}><Textarea aria-label="Reply" className="min-h-11" rows={2} maxLength={1000} placeholder="Write a reply" value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && text.trim()) send.mutate() }} /><Button type="submit" size="icon" className="size-11" busy={send.isPending} disabled={!text.trim()} aria-label="Send">{!send.isPending && <SendHorizontal />}</Button></form>}
    </Card>
  )
}
export function SupportThread() {
  const { id = '' } = useParams(), t = useApi<TicketDetail>(['ticket', id], `/support/tickets/${id}`).data
  return (
    <div className="mx-auto max-w-3xl"><PageHead title={t?.subject ?? 'Conversation'} sub={t && <span className="flex flex-wrap items-center gap-2"><TicketBadge s={t.status} />{KINDS[t.kind]}, opened {when(t.created_at)}</span>}><Button asChild variant="outline" size="sm"><Link to="/app/support">All conversations</Link></Button></PageHead>
      {t?.delivery_code && <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-card border border-line bg-surface px-5 py-3.5"><span className="flex items-center gap-3"><span className="font-semibold tnum">{t.delivery_code}</span>{t.delivery_status && <StatusBadge status={t.delivery_status} />}</span><Link className="font-semibold text-primary hover:underline" to={`/app/d/${t.delivery_id}`}>Open the delivery</Link></div>}
      <Thread id={id} /></div>
  )
}

const DEPARTMENTS = ['Computer Science and Engineering', 'Data Science', 'Electrical and Electronic Engineering', 'Civil Engineering', 'Business Administration', 'Accounting and Information Systems', 'Economics', 'English', 'Media Studies and Journalism', 'Environment and Development Studies', 'Pharmacy', 'Biotechnology and Genetic Engineering', 'Other']

function Apply({ again }: { again?: boolean }) {
  const [file, setFile] = useState<File | null>(null), [src, setSrc] = useState(''), [over, setOver] = useState(false)
  useEffect(() => { if (!file) return setSrc(''); const u = URL.createObjectURL(file); setSrc(u); return () => URL.revokeObjectURL(u) }, [file])
  const apply = useAction((f: FormData) => api.post('/partner/apply', f), { refresh: ['me'], done: 'Application sent' })
  const submit = (e: FormEvent<HTMLFormElement>) => { e.preventDefault(); const f = new FormData(e.currentTarget); f.set('id_card', file!); apply.mutate(f) }
  return (
    <form onSubmit={submit} className="grid gap-5">
      <h2 className="display text-2xl">{again ? 'Apply again' : 'Apply in two minutes'}</h2>
      <div className="grid gap-5 sm:grid-cols-2"><Field label="Student ID" hint="Digits only, as printed on your card"><Input name="student_id" required inputMode="numeric" pattern="[0-9]{6,14}" title="6 to 14 digits" /></Field><Field label="Department"><Select name="department" required defaultValue=""><option value="" disabled>Choose</option>{DEPARTMENTS.map(d => <option key={d}>{d}</option>)}</Select></Field></div>
      <div className="grid gap-1.5"><p className="text-[13.5px] font-semibold">Photo of your student ID card</p>
        <label className={cn('relative grid min-h-44 cursor-pointer place-items-center overflow-hidden rounded-xl border-2 border-dashed p-4 text-center transition-colors has-focus-visible:outline-2 has-focus-visible:outline-primary', over ? 'border-primary bg-primary-soft' : 'border-line hover:border-muted')} onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={e => { e.preventDefault(); setOver(false); const x = e.dataTransfer.files[0]; if (x?.type.startsWith('image/')) setFile(x) }}>
          <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={e => setFile(e.target.files?.[0] ?? null)} />
          {src ? <img src={src} alt="Your ID card" className="max-h-60 rounded-lg" /> : <span className="grid justify-items-center gap-2 text-muted"><ImageUp className="size-7" /><span><span className="font-semibold text-primary">Choose a photo</span> or drop it here</span><span className="text-[13px]">JPG, PNG or WebP. Only administrators can see it.</span></span>}
        </label></div>
      <Field label="Why do you want to deliver?" optional><Textarea name="motivation" maxLength={500} /></Field>
      <Field label="Referral code" optional hint="If a friend sent you, you both get a reward once you are up and running."><Input name="referral_code" maxLength={12} className="uppercase" /></Field>
      <Button type="submit" size="lg" busy={apply.isPending} disabled={!file}>Send application</Button>
    </form>
  )
}
export function Deliver() {
  const me = useMe().data!, cfg = useConfig().data, p = me.partner
  if (p?.status === 'approved') return <Navigate to="/partner" replace />
  const steps = [['Applied', true], ['ID check by an administrator', false], ['Go online and take jobs', false]] as const
  return (
    <div className="grid items-start gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
      <section className="rounded-[20px] bg-[#08392c] p-7 text-[#eef5ec] sm:p-10"><Footprints className="size-9 text-[#ffb81c]" /><h1 className="display mt-6 text-[clamp(2.4rem,5vw,3.8rem)] leading-[.92]">Earn on the walks you already make.</h1>
        <ul className="mt-8 grid gap-4 text-[#b9d0c4] [&_strong]:text-white">{cfg && <><li><strong>You keep {100 - cfg.commission_pct}%</strong> of every delivery price.</li><li><strong>You choose</strong> each job. The reward, distance and stairs show before you accept.</li><li><strong>You withdraw</strong> from {taka(cfg.min_withdrawal)} to bKash, Nagad, Rocket or cash at the desk.</li><li><strong>You carry {cfg.max_active_jobs === 1 ? 'one job' : `up to ${cfg.max_active_jobs} jobs`}</strong> at a time, so nothing goes cold.</li></>}</ul></section>
      <Card className="sm:p-8">
        {p?.status === 'pending' ? <><h2 className="display text-2xl">We are checking your ID</h2><p className="mt-2 text-muted">You will get a notification as soon as an administrator has looked at it. You can keep sending things meanwhile.</p><ol className="mt-7 grid gap-5">{steps.map(([l, done], i) => <li key={l} className="flex items-center gap-3.5"><span className={cn('grid size-8 place-items-center rounded-full border-[3px] font-bold', done ? 'border-primary bg-primary text-on-primary' : i === 1 ? 'animate-pulse border-marigold' : 'border-line text-muted')}>{done ? <CheckCheck className="size-4" /> : i + 1}</span><span className={cn('font-semibold', !done && i !== 1 && 'text-muted')}>{l}</span></li>)}</ol></>
          : p?.status === 'suspended' ? <><h2 className="display text-2xl">Your partner account is suspended</h2><p className="mt-3 rounded-xl bg-signal-soft p-4 font-medium text-signal">{p.review_note}</p><p className="mt-4 text-muted">Money you have already earned is safe. If you think this is a mistake, tell us.</p><Button asChild className="mt-5"><Link to="/app/support?new=1">Contact operations</Link></Button></>
            : <>{p?.status === 'rejected' && <div className="mb-7 rounded-xl bg-signal-soft p-4 text-signal"><p className="font-semibold">Your last application was not approved</p><p>{p.review_note}</p></div>}<Apply again={!!p} /></>}
      </Card>
    </div>
  )
}

export function Account() {
  const me = useMe().data!, dark = useDark()
  const save = useAction((f: FormData) => api.patch<Me>('/me', Object.fromEntries(f)), { refresh: ['me'], done: 'Saved' })
  const initials = me.full_name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()
  return (
    <div className="mx-auto max-w-3xl"><PageHead title="Your account" />
      <div className="grid gap-6">
        <Card><div className="mb-6 flex items-center gap-4"><span className="figure grid size-16 place-items-center rounded-full bg-marigold text-2xl text-on-marigold" aria-hidden>{initials}</span><div className="min-w-0"><p className="truncate text-lg font-semibold">{me.email}</p><p className="text-muted">Member since {fullDay(me.created_at)}</p></div></div>
          <form className="grid gap-4 sm:grid-cols-2" onSubmit={e => { e.preventDefault(); save.mutate(new FormData(e.currentTarget)) }}><Field label="Full name"><Input name="full_name" required minLength={2} maxLength={80} defaultValue={me.full_name} /></Field><Field label="Mobile number" hint="Shown only to the person on your active delivery"><Input name="phone" type="tel" required pattern="\+?[0-9]{10,15}" title="A number like 01712345678" defaultValue={me.phone ?? ''} /></Field><Button type="submit" busy={save.isPending} className="justify-self-start">Save changes</Button></form></Card>
        <PushCard jobs={me.partner?.status === 'approved'} />
        <Card><CardTitle>Appearance</CardTitle><ToggleRow label="Dark theme" hint="Easier on the eyes in the evening" checked={dark} onCheckedChange={setTheme} /></Card>
        <div className="grid gap-4 sm:grid-cols-2"><Link to="/app/wallet" className="flex items-center gap-4 rounded-card border border-line bg-surface p-5 hover:shadow-card"><Wallet className="size-6 text-primary" /><span><span className="block font-semibold">Wallet</span><span className="text-muted">{taka(me.balance)} available</span></span></Link><Link to={me.partner?.status === 'approved' ? '/partner/profile' : '/app/deliver'} className="flex items-center gap-4 rounded-card border border-line bg-surface p-5 hover:shadow-card"><Footprints className="size-6 text-primary" /><span><span className="block font-semibold">Delivery partner</span><span className="text-muted">{{ approved: 'Approved', pending: 'Under review', rejected: 'Not approved', suspended: 'Suspended', none: 'Not applied' }[me.partner?.status ?? 'none']}</span></span></Link></div>
        <Button variant="outline" className="justify-self-start" onClick={signOut}>Sign out</Button>
      </div></div>
  )
}
/** Target of the QR posters around campus: start a delivery from where you stand. */
export const Here = () => { const { code } = useParams(); return <Navigate to={`/app/send?from=${encodeURIComponent(code ?? '')}`} replace /> }
