import { useQueryClient } from '@tanstack/react-query'
import { Bell, ChevronDown, Footprints, LogOut, Send, ShieldCheck, UserRound, type LucideIcon } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type ReactNode } from 'react'
import { Link, NavLink, Navigate, useLocation, useNavigate } from 'react-router'
import { api, signOut, useSession, type ApiError } from '@/lib/api'
import { useAction, useApi, useMe } from '@/lib/hooks'
import { useLive, useLiveUpdates } from '@/lib/live'
import { syncPush } from '@/lib/push'
import type { Me } from '@/lib/types'
import { ago, cn } from '@/lib/utils'
import { Logo, Mark } from './brand'
import { ThemeToggle } from './theme-toggle'
import { Avatar, Failed } from './ui/bits'
import { Button } from './ui/button'
import { Dialog, Menu, MenuContent, MenuItem, MenuSeparator, MenuTrigger } from './ui/overlay'

export type NavItem = { to: string; label: string; icon: LucideIcon; end?: boolean; count?: number }
type Note = { id: number; kind: string; title: string; body: string; link: string | null; read_at: string | null; created_at: string }

function Notifications({ unread }: { unread: number }) {
  const [open, setOpen] = useState(false), go = useNavigate()
  const list = useApi<Note[]>(['notifications'], '/me/notifications', { enabled: open })
  const read = useAction(() => api.post('/me/notifications/read'), { refresh: ['me'] })
  const toggle = (o: boolean) => { setOpen(o); if (o && unread) read.mutate() }
  return (
    <>
      <button type="button" onClick={() => toggle(true)} aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'} className="relative grid size-10 place-items-center rounded-[10px] hover:bg-[color-mix(in_oklab,currentColor_10%,transparent)]"><Bell className="size-5" />{unread > 0 && <span className="absolute right-1 top-1 grid h-4.5 min-w-4.5 place-items-center rounded-full bg-signal px-1 text-[11px] font-bold text-surface">{unread > 9 ? '9+' : unread}</span>}</button>
      <Dialog open={open} onOpenChange={toggle} title="Notifications">
        {list.data?.length ? <ul className="-mx-3">{list.data.map(n => <li key={n.id}><button type="button" disabled={!n.link} onClick={() => { setOpen(false); go(n.link!) }} className="grid w-full gap-0.5 rounded-xl px-3 py-3 text-left enabled:hover:bg-sunken"><span className="flex items-baseline justify-between gap-3"><span className="font-semibold">{!n.read_at && <span className="mr-2 inline-block size-2 rounded-full bg-marigold" aria-label="New" />}{n.title}</span><span className="shrink-0 text-[12.5px] text-muted">{ago(n.created_at)}</span></span><span className="text-[14px] text-muted">{n.body}</span></button></li>)}</ul> : <p className="py-6 text-center text-muted">{list.isLoading ? 'Loading…' : 'Nothing yet. Updates about your deliveries land here.'}</p>}
      </Dialog>
    </>
  )
}

function Account({ me, mode }: { me: Me; mode: Mode }) {
  const go = useNavigate(), qc = useQueryClient()
  const leave = async () => { await signOut(); qc.clear(); go('/') }
  const modes: { m: Mode; to: string; label: string; icon: LucideIcon; show: boolean }[] = [
    { m: 'customer', to: '/app', label: 'Send things', icon: Send, show: true }, { m: 'partner', to: me.partner?.status === 'approved' ? '/partner' : '/app/deliver', label: 'Deliver and earn', icon: Footprints, show: true }, { m: 'admin', to: '/admin', label: 'Operations', icon: ShieldCheck, show: me.role === 'admin' },
  ]
  return (
    <Menu>
      <MenuTrigger className="flex items-center gap-1.5 rounded-full p-0.5 pr-1.5 hover:bg-[color-mix(in_oklab,currentColor_10%,transparent)]" aria-label="Account and modes"><Avatar name={me.full_name} className="size-9" /><ChevronDown className="size-4 opacity-70" /></MenuTrigger>
      <MenuContent>
        <div className="px-3 pb-2 pt-1.5"><p className="font-semibold">{me.full_name}</p><p className="text-[13px] text-muted">{me.email}</p></div><MenuSeparator />
        {modes.filter(x => x.show && x.m !== mode).map(x => <MenuItem key={x.m} onSelect={() => go(x.to)}><x.icon />{x.label}</MenuItem>)}
        <MenuItem onSelect={() => go('/app/account')}><UserRound />Your account</MenuItem><MenuSeparator /><MenuItem onSelect={leave}><LogOut />Sign out</MenuItem>
      </MenuContent>
    </Menu>
  )
}

type Mode = 'customer' | 'partner' | 'admin'
export function Shell({ mode, items, children, tools, need }: { mode: Mode; items: NavItem[]; children: ReactNode; tools?: ReactNode; need?: (me: Me) => string | null }) {
  const loc = useLocation(), go = useNavigate(), session = useSession(s => s.session), me = useMe(), live = useLive(s => s.connected)
  useLiveUpdates(go)
  const id = me.data?.id
  useEffect(() => { if (id) syncPush(id) }, [id])
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  if (me.error) return <div className="grid min-h-dvh place-items-center p-5"><div className="w-full max-w-md"><Logo /><h1 className="display mb-5 mt-8 text-4xl">{(me.error as ApiError).status === 403 ? 'You can’t use this account' : 'We can’t reach your account'}</h1><Failed error={me.error} retry={(me.error as ApiError).status === 403 ? undefined : () => me.refetch()} /><Button variant="outline" className="mt-5" onClick={signOut}>Sign out</Button></div></div>
  if (!me.data) return <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading"><Mark className="size-12 animate-pulse text-primary" /></div>
  const away = need?.(me.data)
  if (away) return <Navigate to={away} replace />
  const side = mode === 'admin'
  const link = (i: NavItem, cls: (on: boolean) => string, icon = true) => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cls(isActive)}>{icon && <i.icon className="size-5 shrink-0" strokeWidth={2} />}<span>{i.label}</span>{!!i.count && <span className="ml-auto grid h-5 min-w-5 place-items-center rounded-full bg-marigold px-1.5 text-[12px] font-bold text-on-marigold tnum">{i.count}</span>}</NavLink>
  const actions = <div className="ml-auto flex items-center gap-1">{tools}{!live && <span className="hidden items-center gap-1.5 px-2 text-[13px] opacity-75 sm:flex" role="status"><span className="size-2 animate-pulse rounded-full bg-marigold" />Reconnecting</span>}<ThemeToggle className="max-sm:hidden" /><Notifications unread={me.data.unread} /><Account me={me.data} mode={mode} /></div>
  return (
    <div className={cn('min-h-dvh', side && 'lg:grid lg:grid-cols-[236px_1fr]')}>
      <a href="#main" className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-50 focus:rounded-lg focus:bg-surface focus:p-3">Skip to content</a>
      {side && <aside className="sticky top-0 hidden h-dvh flex-col gap-0.5 overflow-y-auto border-r border-line bg-surface p-4 lg:flex"><Link to="/admin" className="mb-5 px-2 pt-1"><Logo /></Link>{items.map(i => link(i, on => cn('flex h-10 items-center gap-3 rounded-[10px] px-3 text-[14.5px] font-semibold transition-colors', on ? 'bg-primary-soft text-primary' : 'text-muted hover:bg-sunken hover:text-ink')))}</aside>}
      <div className="min-w-0">
        <header className={cn('sticky top-0 z-30 border-b', mode === 'partner' ? 'border-transparent bg-[#08392c] text-[#eef5ec] dark:border-line dark:bg-[#0d2119]' : 'border-line bg-ground/90 backdrop-blur-md')}>
          <div className={cn('mx-auto flex h-16 items-center gap-3 px-4 sm:px-6', !side && 'max-w-[1240px]')}>
            <Link to="/" className={cn(side && 'lg:hidden', mode === 'partner' && 'text-white [&_*]:text-white')} aria-label="UIU Campus Delivery home"><Logo className="max-sm:hidden" /><Mark className="size-8 text-primary sm:hidden" /></Link>
            {!side && <nav className="ml-6 hidden items-center gap-1 md:flex" aria-label="Main">{items.map(i => link(i, on => cn('relative flex h-10 items-center gap-2 rounded-[10px] px-3.5 font-semibold transition-colors', mode === 'partner' ? (on ? 'bg-white/14' : 'text-[#b9d0c4] hover:text-white') : on ? 'bg-primary-soft text-primary' : 'text-muted hover:text-ink'), false))}</nav>}
            {actions}
          </div>
          {side && <nav className="no-scrollbar flex gap-1 overflow-x-auto px-3 pb-2 lg:hidden" aria-label="Main">{items.map(i => link(i, on => cn('flex h-9 shrink-0 items-center gap-2 rounded-lg px-3 text-[14px] font-semibold', on ? 'bg-primary-soft text-primary' : 'text-muted'), false))}</nav>}
        </header>
        <AnimatePresence mode="wait" initial={false}><motion.main id="main" key={loc.pathname} initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: .2, ease: [.2, .8, .2, 1] }} className={cn('mx-auto px-4 pt-7 sm:px-6 sm:pt-9', side ? 'max-w-[1400px] pb-16' : 'max-w-[1240px] pb-28 md:pb-16')}>{children}</motion.main></AnimatePresence>
      </div>
      {!side && <nav className="fixed inset-x-0 bottom-0 z-30 flex border-t border-line bg-surface pb-[env(safe-area-inset-bottom)] md:hidden" aria-label="Main">{items.map(i => <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cn('relative grid flex-1 justify-items-center gap-1 pb-2 pt-2.5 text-[12px] font-semibold', isActive ? 'text-primary' : 'text-muted')}><i.icon className="size-5.5" />{i.label}{!!i.count && <span className="absolute left-1/2 top-1.5 ml-1.5 size-2.5 rounded-full bg-marigold ring-2 ring-surface" />}</NavLink>)}</nav>}
    </div>
  )
}
export const PageHead = ({ title, children, sub }: { title: string; sub?: ReactNode; children?: ReactNode }) => <div className="mb-7 flex flex-wrap items-end justify-between gap-4"><div><h1 className="display text-[clamp(2rem,4vw,2.9rem)]">{title}</h1>{sub && <p className="mt-2 max-w-[60ch] text-muted">{sub}</p>}</div>{children && <div className="flex flex-wrap items-center gap-2">{children}</div>}</div>
