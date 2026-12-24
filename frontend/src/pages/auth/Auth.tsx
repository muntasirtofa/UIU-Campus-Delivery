import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { Logo } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { Button } from '@/components/ui/button'
import { Field, Input } from '@/components/ui/form'
import geo from '@/data/campus.json'
import { ApiError, useSession, type Session } from '@/lib/api'
import { confirmEmail, pending, requestReset, resendCode, resetPassword, signIn, signUp, type Pending } from '@/lib/auth'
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

const CodeField = ({ bad }: { bad?: string }) => <Field label="6-digit code" error={bad && 'Enter all 6 digits'}><Input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" maxLength={7} required autoFocus className="figure text-[1.5rem] tracking-[.35em]" /></Field>

function useEnter(next: string) {
  const go = useNavigate(), qc = useQueryClient(), set = useSession(s => s.set)
  return (s: Session) => { qc.clear(); set(s); go(next, { replace: true }) }
}

function Resend({ ticket }: { ticket: string }) {
  const [left, setLeft] = useState(45)
  useEffect(() => { if (!left) return; const t = setTimeout(() => setLeft(left - 1), 1000); return () => clearTimeout(t) }, [left])
  const send = async () => { setLeft(45); try { await resendCode(ticket); toast.success('New code sent') } catch (e) { toast.error((e as ApiError).message) } }
  return <button type="button" className={link + ' disabled:text-muted disabled:no-underline'} disabled={left > 0} onClick={send}>{left ? `Send a new code in ${left} s` : 'Send a new code'}</button>
}

export function Login() {
  const [q] = useSearchParams(), next = safeNext(q.get('next')), session = useSession(s => s.session), cfg = useConfig().data, enter = useEnter(next)
  const f = useSubmit(async d => enter(await signIn(d.email, d.password)))
  if (session && !f.busy) return <Navigate to={next} replace />
  return (
    <Frame title="Sign in" sub={<>New here? <Link className={link} to={`/register?next=${encodeURIComponent(next)}`}>Create an account</Link></>}>
      <form onSubmit={f.submit} className="mt-8 grid gap-4">
        <Message>{f.message}</Message>
        <Field label="University email" error={f.fields.email}><Input name="email" type="email" autoComplete="email" required defaultValue={q.get('email') ?? ''} placeholder={`you@bscse.${cfg?.email_domains[0] ?? 'uiu.ac.bd'}`} /></Field>
        <Field label="Password" error={f.fields.password}><Input name="password" type="password" autoComplete="current-password" required /></Field>
        <Button type="submit" size="lg" busy={f.busy} className="mt-1">Sign in</Button>
        {cfg?.email_codes && <Link to="/forgot-password" className={link + ' justify-self-start'}>Forgot your password?</Link>}
      </form>
    </Frame>
  )
}

export function Register() {
  const [q] = useSearchParams(), next = safeNext(q.get('next')), session = useSession(s => s.session), cfg = useConfig().data, enter = useEnter(next), [wait, setWait] = useState(pending.get)
  const hold = (p: Pending | null) => { pending.set(p); setWait(p) }
  const f = useSubmit(async d => { const r = await signUp(d); if ('ticket' in r) hold({ ticket: r.ticket, email: d.email.trim() }); else enter(r) })
  const c = useSubmit(async d => { const s = await confirmEmail(wait!.ticket, d.code); pending.set(null); enter(s) })
  if (session && !f.busy && !c.busy) return <Navigate to={next} replace />
  if (wait) return (
    <Frame title="Check your email" sub={<>We sent a code to <b className="font-semibold text-ink">{wait.email}</b>. It works for 10 minutes. Look in spam if you cannot see it.</>}>
      <form onSubmit={c.submit} className="mt-8 grid gap-4">
        <Message>{c.message}</Message><CodeField bad={c.fields.code} />
        <Button type="submit" size="lg" busy={c.busy}>Confirm</Button>
        <div className="flex flex-wrap items-center justify-between gap-3 text-[15px]"><Resend ticket={wait.ticket} /><button type="button" className={link} onClick={() => hold(null)}>Change my details</button></div>
      </form>
    </Frame>
  )
  return (
    <Frame title="Create your account" sub={<>Already have one? <Link className={link} to={`/login?next=${encodeURIComponent(next)}`}>Sign in</Link></>}>
      <form onSubmit={f.submit} className="mt-8 grid gap-4">
        <Message>{f.message}</Message>
        <Field label="Full name" error={f.fields.full_name}><Input name="full_name" autoComplete="name" required minLength={2} maxLength={80} /></Field>
        <Field label="University email" error={f.fields.email} hint={cfg?.email_domains.length ? `Any address ending in ${cfg.email_domains.join(' or ')}` : undefined}><Input name="email" type="email" autoComplete="email" required /></Field>
        <Field label="Mobile number" error={f.fields.phone && 'Enter a number like 01712345678'} hint="Shared only with the person on your active delivery"><Input name="phone" type="tel" inputMode="tel" autoComplete="tel" required placeholder="01712345678" /></Field>
        <Field label="Password" error={f.fields.password} hint="At least 8 characters"><Input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></Field>
        <Button type="submit" size="lg" busy={f.busy} className="mt-1">Create account</Button>
      </form>
    </Frame>
  )
}

export function Forgot() {
  const [q] = useSearchParams(), go = useNavigate(), cfg = useConfig().data, [wait, setWait] = useState<Pending | null>(null)
  const ask = useSubmit(async d => setWait({ ticket: (await requestReset(d.email)).ticket, email: d.email.trim() }))
  const save = useSubmit(async d => { await resetPassword(wait!.ticket, d.code, d.password); toast.success('Password changed. Sign in with the new one.'); go(`/login?email=${encodeURIComponent(wait!.email)}`, { replace: true }) })
  if (cfg && !cfg.email_codes) return <Frame title="Reset your password" sub="This development server has no email. Ask an administrator."><Button asChild className="mt-6"><Link to="/login">Back to sign in</Link></Button></Frame>
  if (wait) return (
    <Frame title="Choose a new password" sub={<>If <b className="font-semibold text-ink">{wait.email}</b> has an account, a code is on its way. Changing the password signs you out everywhere else.</>}>
      <form onSubmit={save.submit} className="mt-8 grid gap-4"><Message>{save.message}</Message><CodeField bad={save.fields.code} /><Field label="New password" hint="At least 8 characters"><Input name="password" type="password" autoComplete="new-password" required minLength={8} maxLength={128} /></Field><Button type="submit" size="lg" busy={save.busy}>Save password</Button><div className="flex flex-wrap items-center justify-between gap-3 text-[15px]"><Resend ticket={wait.ticket} /><button type="button" className={link} onClick={() => setWait(null)}>Use another email</button></div></form>
    </Frame>
  )
  return <Frame title="Reset your password" sub="Enter your university email and we will send you a code."><form onSubmit={ask.submit} className="mt-8 grid gap-4"><Message>{ask.message}</Message><Field label="University email"><Input name="email" type="email" autoComplete="email" required defaultValue={q.get('email') ?? ''} /></Field><Button type="submit" size="lg" busy={ask.busy || !cfg}>Send the code</Button></form></Frame>
}

/** Every page behind the landing page, in the static preview. */
export function NotOpen() {
  const repo = import.meta.env.VITE_REPO_URL
  return (
    <Frame title="Not open yet" sub="This is a preview. The campus, the prices and the rules are real, but accounts and deliveries start when the service launches.">
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-4"><Button asChild size="lg"><Link to="/">Back to the campus</Link></Button>{repo && <a className={link} href={repo}>Run the full app from GitHub</a>}</div>
    </Frame>
  )
}
