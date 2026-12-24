import { useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Logo } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import geo from '@/data/campus.json'
import { api, ApiError, useSession } from '@/lib/api'
import { useConfig } from '@/lib/hooks'

const N = geo.nodes as unknown as Record<string, [number, number]>
const pt = (id: string) => ({ x: N[id][0], y: N[id][1] })
const route = ['main-gate', 'loop-4', 'loop-3', 'loop-2', 'hall-w', 'hall-c', 'wing-c'].map(pt)
const safeNext = (v: string | null) => (v?.startsWith('/') && !v.startsWith('//') ? v : '/app')

function Frame({ title, sub, children }: { title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <main className="flex flex-col px-5 py-6 sm:px-10"><Link to="/" aria-label="Home" className="self-start"><Logo /></Link><div className="m-auto w-full max-w-[400px] py-10"><h1 className="display text-[2.9rem]">{title}</h1><p className="mt-3 text-muted">{sub}</p>{children}</div></main>
      <div className="relative hidden bg-hero p-5 lg:block" aria-hidden inert><CampusMap className="h-full rounded-2xl" fit="campus" pickup={pt('main-gate')} dropoff={pt('wing-c')} live={pt('loop-2')} path={route} moving /></div>
    </div>
  )
}
const link = 'font-semibold text-primary underline underline-offset-4'

function useSubmit(run: (data: Record<string, string>) => Promise<unknown>) {
  const [busy, setBusy] = useState(false), [error, setError] = useState<ApiError | null>(null)
  const submit = async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault(); setBusy(true); setError(null)
    try { await run(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>) } catch (x) { setError(x as ApiError) } finally { setBusy(false) }
  }
  const fields = (error?.data.fields ?? {}) as Record<string, string>
  return { busy, submit, fields, message: error && !Object.keys(fields).length ? error.message : null }
}
const Message = ({ children }: { children: ReactNode }) => children ? <p role="alert" className="rounded-[10px] bg-signal-soft px-3.5 py-2.5 font-medium text-signal">{children}</p> : null

export function Login() {
  const [q] = useSearchParams(), go = useNavigate(), qc = useQueryClient(), next = safeNext(q.get('next')), { session, set } = useSession(), cfg = useConfig().data
  const f = useSubmit(async d => { const s = await api.post<{ access_token: string; refresh_token: string }>('/auth/login', d); qc.clear(); set(s); go(next, { replace: true }) })
  if (session && !f.busy) return <Navigate to={next} replace />
  return (
    <Frame title="Sign in" sub={<>New here? <Link className={link} to={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link></>}>
      <form onSubmit={f.submit} className="mt-8 grid gap-4">
        <Message>{f.message}</Message>
        <Field label="University email" error={f.fields.email}><Input name="email" type="email" autoComplete="email" required placeholder={`you@bscse.${cfg?.email_domains[0] ?? 'uiu.ac.bd'}`} /></Field>
        <Field label="Password" error={f.fields.password}><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button type="submit" size="lg" busy={f.busy} className="mt-1">Sign in</Button>
        {cfg?.password_reset && <Link to="/forgot-password" className={link + ' justify-self-start'}>Forgot your password?</Link>}
      </form>
    </Frame>
  )
}
export function Register() {
  const [q] = useSearchParams(), go = useNavigate(), qc = useQueryClient(), next = safeNext(q.get('next')), { session, set } = useSession(), cfg = useConfig().data, [sent, setSent] = useState(false)
  const f = useSubmit(async d => { const s = await api.post<{ access_token: string; refresh_token: string; confirmation_required?: boolean }>('/auth/signup', d); if (s.confirmation_required) return setSent(true); qc.clear(); set(s); go(next, { replace: true }) })
  if (session && !f.busy) return <Navigate to={next} replace />
  if (sent) return <Frame title="Check your email" sub="We sent you a link. Open it to confirm your address, then sign in."><Button asChild className="mt-6"><Link to="/login">Go to sign in</Link></Button></Frame>
  return (
    <Frame title="Create your account" sub={<>Already have one? <Link className={link} to={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></>}>
      <form onSubmit={f.submit} className="mt-8 grid gap-4">
        <Message>{f.message}</Message>
        <Field label="Full name" error={f.fields.full_name}><Input name="full_name" autoComplete="name" required minLength={2} maxLength={80} /></Field>
        <Field label="University email" error={f.fields.email} hint={cfg?.email_domains.length ? `Any address ending in ${cfg.email_domains.join(' or ')}` : undefined}><Input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Mobile number" error={f.fields.phone && 'Enter a number like 01712345678'} hint="Shared only with the person on your active delivery"><Input name="phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="01712345678" /></Field>
        <Field label="Password" error={f.fields.password} hint="At least 8 characters"><Input name="password" type="password" autoComplete="new-password" required minLength={8} /></Field>
        <Button type="submit" size="lg" busy={f.busy} className="mt-1">Create account</Button>
      </form>
    </Frame>
  )
}
export function Forgot() {
  const [sent, setSent] = useState(false), f = useSubmit(async d => { await api.post('/auth/recover', d); setSent(true) })
  return <Frame title="Reset your password" sub={sent ? 'If that address has an account, a reset link is on its way.' : 'Enter your university email and we will send you a link.'}>{!sent && <form onSubmit={f.submit} className="mt-8 grid gap-4"><Message>{f.message}</Message><Field label="University email" error={f.fields.email}><Input name="email" type="email" required /></Field><Button type="submit" size="lg" busy={f.busy}>Send the link</Button></form>}</Frame>
}
export function Reset() {
  const go = useNavigate(), [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('access_token'))
  const f = useSubmit(async d => { await api.post('/auth/reset-password', { access_token: token, password: d.password }); toast.success('Password changed. Sign in with the new one.'); go('/login', { replace: true }) })
  if (!token) return <Frame title="This link has expired" sub="Ask for a new one."><Button asChild className="mt-6"><Link to="/forgot-password">Send a new link</Link></Button></Frame>
  return <Frame title="Choose a new password" sub="At least 8 characters."><form onSubmit={f.submit} className="mt-8 grid gap-4"><Message>{f.message}</Message><Field label="New password" error={f.fields.password}><Input name="password" type="password" autoComplete="new-password" required minLength={8} /></Field><Button type="submit" size="lg" busy={f.busy}>Save password</Button></form></Frame>
}
