import jsQR from 'jsqr'
import { Camera, Keyboard, LocateFixed, LocateOff } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { create } from 'zustand'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/form'
import { Dialog } from '@/components/ui/overlay'
import { api, ApiError } from '@/lib/api'
import { useAction, useMe, useNow } from '@/lib/hooks'
import type { Category, Job, Size } from '@/lib/types'
import { cn } from '@/lib/utils'

export type Metrics = { completed: number; distance_km: number; distance_m: number; express: number; on_time: number; on_time_streak: number; five_star: number; referrals: number }
export interface PartnerMe {
  student_id: string; department: string; is_online: boolean; online_since: string | null; categories: Category[]; preferred_zones: number[]; working_hours: { day: number; start: string; end: string }[]; accepts_offers: boolean; referral_code: string; completed_count: number; last_x: number | null; last_y: number | null; last_node_id: string | null
  max_size: Size; rating: number | null; rating_count: number; metrics: Metrics; performance: { score: number; reliability: number; rating: number; punctuality: number; let_down: number }
  achievements: { code: string; name: string; description: string; icon: string; threshold: number; reward: number; earned_at: string | null; progress: number }[]; reviews: { stars: number; comment: string | null; created_at: string }[]
}
export interface Earnings {
  available: number; pending: number; today: number; week: number; month: number; lifetime: number; series: { day: string; delivery: number; bonus: number }[]; clearing: { amount: number; status: 'pending' | 'held'; clears_at: string; code: string }[]
  by_hour: { hour: number; jobs: number; earned: number }[]; withdrawals: { id: number; amount: number; method: string; account_number: string | null; status: string; payout_reference: string | null; review_note: string | null; created_at: string }[]; min_withdrawal: number; max_withdrawal: number; hold_hours: number
}
export interface Market { mode: 'hybrid' | 'marketplace' | 'auto'; online: boolean; jobs: Job[] }
export const REFRESH = ['jobs', 'partner-deliveries', 'delivery', 'me', 'partner-me', 'earnings']

export function useAvailability() {
  return useAction((online: boolean) => api.post('/partner/availability', { online }), { refresh: ['me', 'partner-me', 'jobs'], done: (_, on) => (on ? 'You are online. Offers will come to you.' : 'You are offline.') })
}
export function AvailabilitySwitch() {
  const on = !!useMe().data?.partner?.is_online, set = useAvailability(), shown = set.isPending ? set.variables! : on
  return <label className="flex cursor-pointer items-center gap-2.5 rounded-full py-1 pl-3 pr-1 font-semibold"><span className="text-[14px]">{shown ? 'Online' : 'Offline'}</span><Switch checked={shown} disabled={set.isPending} onCheckedChange={v => set.mutate(v)} aria-label="Available for jobs" className="bg-white/25 data-[state=checked]:bg-[#ffb81c]" /></label>
}

/** Opt-in GPS. Positions go to the server at most every eight seconds, and only while online. */
type Geo = { on: boolean; state: 'off' | 'asking' | 'live' | 'away' | 'blocked'; toggle: (on: boolean) => void }
const GEO = 'cd.share-location'
export const useGeo = create<Geo>(set => ({ on: localStorage.getItem(GEO) === '1', state: 'off', toggle: on => { localStorage.setItem(GEO, on ? '1' : '0'); set({ on, state: on ? 'asking' : 'off' }) } }))
export function useShareLocation(online: boolean) {
  const on = useGeo(s => s.on)
  useEffect(() => {
    if (!on || !online) { useGeo.setState({ state: 'off' }); return }
    if (!navigator.geolocation) { useGeo.setState({ state: 'blocked' }); return }
    let last = 0, busy = false; useGeo.setState({ state: 'asking' })
    const id = navigator.geolocation.watchPosition(async p => {
      if (busy || Date.now() - last < 8000) return
      busy = true; last = Date.now()
      try { await api.post('/partner/position', { lat: p.coords.latitude, lng: p.coords.longitude }); useGeo.setState({ state: 'live' }) }
      catch (e) { if (e instanceof ApiError && e.status === 422) useGeo.setState({ state: 'away' }) } finally { busy = false }
    }, () => useGeo.setState({ state: 'blocked' }), { enableHighAccuracy: true, maximumAge: 5000, timeout: 20_000 })
    return () => navigator.geolocation.clearWatch(id)
  }, [on, online])
}
const GEO_TEXT = { off: 'Starts when you go online', asking: 'Waiting for your location', live: 'Customers can follow you live', away: 'You are outside the campus map', blocked: 'Your browser blocked location access. Check in at landmarks instead.' }
export function ShareLocation({ className }: { className?: string }) {
  const { on, state, toggle } = useGeo(), I = on && state !== 'blocked' ? LocateFixed : LocateOff
  return <div className={cn('flex items-center gap-3.5', className)}><I className={cn('size-5 shrink-0', on && state === 'live' ? 'text-primary' : 'text-muted')} /><label className="flex flex-1 cursor-pointer items-center justify-between gap-4"><span><span className="block font-semibold">Share my location</span><span className="block text-[13.5px] text-muted">{on ? GEO_TEXT[state] : 'Off. You can check in at landmarks instead.'}</span></span><Switch checked={on} onCheckedChange={toggle} /></label></div>
}

/** Time left on an offer, as a ring that empties. */
export function Countdown({ until, total, className, onEnd }: { until: string; total: number; className?: string; onEnd?: () => void }) {
  const left = Math.max(0, (+new Date(until) - useNow(250)) / 1000), C = 2 * Math.PI * 19, ended = left <= 0
  const end = useRef(onEnd); end.current = onEnd
  useEffect(() => { if (ended) end.current?.() }, [ended])
  return <span className={cn('relative grid size-12 place-items-center', className)} role="timer" aria-label={`${Math.ceil(left)} seconds left`}><svg viewBox="0 0 44 44" className="absolute inset-0 -rotate-90"><circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeOpacity=".18" strokeWidth="4" /><circle cx="22" cy="22" r="19" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" strokeDasharray={`${C * Math.min(1, left / total)} ${C}`} /></svg><span className="figure text-lg">{Math.ceil(left)}</span></span>
}

/** Six boxes over one real input, so paste, autofill and screen readers all work. */
export function CodeInput({ onCode, busy, error, wrong }: { onCode: (c: string) => void; busy: boolean; error?: string | null; wrong: number }) {
  const [v, setV] = useState(''), ref = useRef<HTMLInputElement>(null)
  useEffect(() => { if (wrong) { setV(''); ref.current?.focus() } }, [wrong])
  const change = (x: string) => { const c = x.replace(/\D/g, '').slice(0, 6); setV(c); if (c.length === 6 && !busy) onCode(c) }
  return (
    <div>
      <div key={wrong} className={cn('relative grid grid-cols-6 gap-2', wrong > 0 && '[animation:nudge_.36s]')}>
        {Array.from({ length: 6 }, (_, i) => <span key={i} aria-hidden className={cn('figure grid aspect-[4/5] max-h-20 place-items-center rounded-xl border-2 bg-surface text-[clamp(1.8rem,8vw,2.6rem)] transition-colors', error && !v ? 'border-signal' : i === v.length ? 'border-primary shadow-[0_0_0_3px_var(--primary-soft)]' : 'border-line')}>{v[i] ?? ''}</span>)}
        <input ref={ref} value={v} onChange={e => change(e.target.value)} disabled={busy} inputMode="numeric" autoComplete="one-time-code" aria-label="Six-digit code" aria-invalid={!!error || undefined} className="absolute inset-0 size-full cursor-text text-transparent opacity-0" />
      </div>
      {error && <p role="alert" className="mt-3 font-medium text-signal">{error}</p>}
    </div>
  )
}

export function Scanner({ open, onOpenChange, id, stage, onCode }: { open: boolean; onOpenChange: (o: boolean) => void; id: string; stage: 'pickup' | 'dropoff'; onCode: (c: string) => void }) {
  const video = useRef<HTMLVideoElement>(null), [msg, setMsg] = useState(''), hit = useRef(onCode); hit.current = onCode
  useEffect(() => {
    if (!open) return
    let stream: MediaStream | null = null, raf = 0, dead = false; setMsg('')
    const canvas = document.createElement('canvas'), x = canvas.getContext('2d', { willReadFrequently: true })!
    let lastScan = 0
    const tick = (t: number) => {
      const v = video.current; if (dead) return
      if (v && v.readyState >= 2 && t - lastScan > 120) {
        lastScan = t; const k = Math.min(1, 640 / v.videoWidth); canvas.width = v.videoWidth * k; canvas.height = v.videoHeight * k; x.drawImage(v, 0, 0, canvas.width, canvas.height)
        const found = jsQR(x.getImageData(0, 0, canvas.width, canvas.height).data, canvas.width, canvas.height)?.data
        if (found) {
          const [p, d, s, c] = found.split(':')
          if (p === 'cd' && d === id && s === stage && /^\d{6}$/.test(c)) { dead = true; hit.current(c); return }
          setMsg(p !== 'cd' ? 'That is not a Campus Delivery code.' : d !== id ? 'That code belongs to another delivery.' : `That is the ${s === 'pickup' ? 'pickup' : 'drop-off'} code. You need the other one.`)
        }
      }
      raf = requestAnimationFrame(tick)
    }
    if (!navigator.mediaDevices) { setMsg('This browser cannot open the camera here. Type the code instead.'); return }
    navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } }).then(s => { if (dead) { s.getTracks().forEach(t => t.stop()); return } stream = s; video.current!.srcObject = s; video.current!.play().catch(() => {}); raf = requestAnimationFrame(tick) }, () => setMsg('The camera is blocked. Allow it in your browser, or type the code instead.'))
    return () => { dead = true; cancelAnimationFrame(raf); stream?.getTracks().forEach(t => t.stop()) }
  }, [open, id, stage])
  return (
    <Dialog open={open} onOpenChange={onOpenChange} title={stage === 'pickup' ? 'Scan the pickup code' : 'Scan the drop-off code'}>
      <div className="relative aspect-square overflow-hidden rounded-2xl bg-black"><video ref={video} muted playsInline className="size-full object-cover" /><span className="absolute inset-[16%] rounded-2xl border-4 border-[#ffb81c]" aria-hidden /></div>
      <p className="mt-4 min-h-6 text-center font-medium" role="status">{msg || 'Hold the code inside the frame.'}</p><Button variant="outline" className="mt-3 w-full" onClick={() => onOpenChange(false)}><Keyboard />Type it instead</Button>
    </Dialog>
  )
}
export const ScanButton = (p: { onClick: () => void }) => <Button variant="outline" size="lg" className="w-full" {...p}><Camera />Scan the QR instead</Button>
