import { useQuery } from '@tanstack/react-query'
import gsap from 'gsap'
import { ScrollTrigger } from 'gsap/ScrollTrigger'
import { useGSAP } from '@gsap/react'
import { ArrowRight, Check, KeyRound, Menu as MenuIcon, X } from 'lucide-react'
import { lazy, Suspense, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router'
import { Logo, Mark } from '@/components/brand'
import { CampusMap } from '@/components/campus/CampusMap'
import { SIZES, Waybill } from '@/components/job'
import { Roll } from '@/components/roll'
import { Flock, Sky, Skyline } from '@/components/sky'
import { ThemeToggle } from '@/components/theme-toggle'
import { Button } from '@/components/ui/button'
import { Field, Select } from '@/components/ui/form'
import { api, PREVIEW, useSession } from '@/lib/api'
import { useCampus, useConfig, useDark, useDebounced, useMedia } from '@/lib/hooks'
import type { Loc, Quote, Size } from '@/lib/types'
import { cn, floorName, taka } from '@/lib/utils'

gsap.registerPlugin(ScrollTrigger, useGSAP)
const CampusScene = lazy(() => import('@/components/campus/CampusScene'))
const hasWebGL = () => { try { return !!document.createElement('canvas').getContext('webgl2') } catch { return false } }

const STEPS = [
  { title: 'Say where from and where to.', body: 'Pick the gate, wing and floor. The price comes from the real walk and the real stairs, and you see it before you send anything.' },
  { title: 'A student on the way takes it.', body: 'The best-placed partner gets the first offer. If they pass, every partner online can see the job.' },
  { title: 'Watch it cross campus.', body: 'Each step shows on the campus map, and you can message your partner the whole way.' },
  { title: 'No code, no hand-over.', body: 'One code at pickup, a different one at the door. Your payment is held until the item is in the right hands.' },
]

function Nav() {
  const signedIn = useSession(s => !!s.session), [open, setOpen] = useState(false), [solid, setSolid] = useState(false)
  useEffect(() => { const f = () => setSolid(scrollY > 24); f(); addEventListener('scroll', f, { passive: true }); return () => removeEventListener('scroll', f) }, [])
  const links = [['#prices', 'Prices'], ['#earn', 'Deliver and earn'], ['#rules', 'What you can send']]
  return (
    <header className={cn('fixed inset-x-0 top-0 z-40 transition-colors duration-300', solid || open ? 'border-b border-line bg-ground/92 text-ink backdrop-blur-md' : 'text-hero-ink')}>
      <nav className="mx-auto flex h-17 max-w-[1240px] items-center gap-2 px-5" aria-label="Main">
        <Link to="/" aria-label="UIU Campus Delivery home" className={cn('mr-auto', !solid && !open && 'text-hero-ink [--mark:var(--hero-ink)] [&_*]:text-hero-ink dark:[--mark:var(--marigold)]')}><Logo /></Link>
        <div className="hidden items-center md:flex">{links.map(([h, l]) => <a key={h} href={h} className="rounded-lg px-3.5 py-2 font-semibold hover:underline hover:underline-offset-6">{l}</a>)}</div>
        <ThemeToggle sky />
        {!signedIn && <Link to="/login" className="hidden rounded-lg px-3.5 py-2 font-semibold hover:underline hover:underline-offset-6 sm:block">Sign in</Link>}
        <Button asChild variant="ink" size="sm" className="h-10 px-4 max-sm:hidden"><Link to={signedIn ? '/app' : '/register'}>{signedIn ? 'Open the app' : 'Create account'}</Link></Button>
        <button type="button" className="grid size-10 place-items-center md:hidden" aria-expanded={open} aria-label="Menu" onClick={() => setOpen(!open)}>{open ? <X /> : <MenuIcon />}</button>
      </nav>
      {open && <div className="grid gap-1 px-5 pb-5 md:hidden">{links.map(([h, l]) => <a key={h} href={h} onClick={() => setOpen(false)} className="rounded-lg py-2.5 text-lg font-semibold">{l}</a>)}{!signedIn && <Link to="/login" className="py-2.5 text-lg font-semibold">Sign in</Link>}<Button asChild variant="ink" className="mt-2"><Link to={signedIn ? '/app' : '/register'}>{signedIn ? 'Open the app' : 'Create account'}</Link></Button></div>}
    </header>
  )
}

const HeroCopy = () => (
  <>
    <h1 className="display text-[clamp(3.1rem,8.6vw,7.2rem)] font-extrabold leading-[.86]">Someone’s already walking there.</h1>
    <p className="mt-6 max-w-[34ch] text-[clamp(1.05rem,1.5vw,1.3rem)] font-medium leading-snug">Send books, papers and lunch across the UIU campus. A verified student carries it, and gets paid for the walk.</p>
    <div className="mt-7 flex flex-wrap gap-2.5 sm:mt-8 sm:gap-3">
      <Button asChild variant="ink" size="lg" className="max-sm:h-12 max-sm:px-4 max-sm:text-[15px] dark:bg-marigold dark:text-on-marigold"><Link to="/app/send">Send something</Link></Button>
      <Button asChild variant="ghost" size="lg" className="max-sm:h-12 max-sm:px-4 max-sm:text-[15px] border-2 border-hero-ink text-hero-ink hover:bg-hero-ink hover:text-hero"><Link to="/app/deliver">Earn on your walks</Link></Button>
    </div>
  </>
)
const CodeVignette = () => <div className="mt-7 flex items-center gap-3" aria-hidden><KeyRound className="size-6" /><div className="flex gap-1.5">{'402916'.split('').map((d, i) => <span key={i} className="figure grid h-13 w-10 place-items-center rounded-lg bg-hero-ink text-2xl text-hero">{d}</span>)}</div></div>

/** The campus stays pinned while scrolling walks one parcel from the main gate to the third floor. */
function Story() {
  const root = useRef<HTMLElement>(null), progress = useRef(0), dark = useDark()
  const [active, setActive] = useState(true), [ready, setReady] = useState(false)
  useGSAP(() => {
    const panels = gsap.utils.toArray<HTMLElement>('.story-panel'), n = panels.length - 1, fill = root.current!.querySelector<HTMLElement>('.story-fill')!, rail = root.current!.querySelector<HTMLElement>('.story-rail')!, sky = root.current!.querySelector<HTMLElement>('.story-sky')!
    const paint = (p: number) => {
      progress.current = p; sky.style.transform = `translateY(${-Math.min(1, p * n) * 34}vh) scale(1.02)`
      panels.forEach((el, i) => {
        const off = p * n - i, o = Math.max(0, 1 - Math.max(0, Math.abs(off) - .22) * 4)
        el.style.opacity = String(o); el.style.transform = `translateY(${-off * 60}px)`; el.style.visibility = o < .02 ? 'hidden' : 'visible'
      })
      fill.style.transform = `scaleY(${Math.max(0, (p * n - .6) / (n - .6))})`; rail.style.opacity = String(Math.min(1, Math.max(0, p * n * 2.5 - .8)))
    }
    paint(0)
    ScrollTrigger.create({ trigger: root.current, start: 'top top', end: 'bottom bottom', onUpdate: s => paint(s.progress) })
    ScrollTrigger.create({ trigger: root.current, start: 'top bottom', end: 'bottom top', onToggle: s => setActive(s.isActive) })
    gsap.from('.story-panel:first-child > *', { y: 36, opacity: 0, duration: .9, stagger: .09, ease: 'power3.out', delay: .1 })
  }, { scope: root })
  return (
    <section ref={root} className="relative h-[520vh] bg-hero text-hero-ink" aria-label="How it works">
      <div className="sticky top-0 h-dvh overflow-hidden">
        <div className="story-sky absolute inset-x-0 top-0 h-[140vh]"><Sky /></div>
        <div className={cn('absolute inset-0 transition-opacity duration-1000 mask-[linear-gradient(90deg,transparent_20%,#000_54%)] max-lg:mask-[linear-gradient(180deg,transparent_36%,#000_52%)]', ready ? 'opacity-100' : 'opacity-0')}><Suspense fallback={null}><CampusScene progress={progress} dark={dark} active={active} onReady={() => setReady(true)} /></Suspense></div>
        <div className="relative mx-auto h-full max-w-[1240px] px-5">
          <div className="story-panel absolute inset-x-5 top-[max(6.5rem,17vh)] max-w-[620px] lg:top-1/2 lg:-mt-[250px]"><HeroCopy /></div>
          {STEPS.map((s, i) => (
            <div key={s.title} className="story-panel invisible absolute inset-x-5 top-[13vh] max-w-[480px] pl-10 lg:top-1/2 lg:-mt-[150px] lg:pl-14">
              <h2 className="display text-[clamp(2.3rem,5vw,4.2rem)] leading-[.92]">{s.title}</h2><p className="mt-4 max-w-[38ch] text-[clamp(1rem,1.3vw,1.18rem)] font-medium leading-snug">{s.body}</p>{i === 3 && <CodeVignette />}
            </div>
          ))}
          <div className="story-rail absolute left-5 top-[14vh] flex h-[30vh] w-4 flex-col items-center opacity-0 lg:top-1/2 lg:h-[300px] lg:-translate-y-1/2" aria-hidden>
            <span className="size-4 rounded-full border-4 border-hero-ink" /><span className="relative w-1 flex-1 bg-hero-ink/20"><span className="story-fill absolute inset-0 origin-top scale-y-0 bg-hero-ink" /></span><span className="size-4 rounded-[4px] bg-hero-ink" />
          </div>
        </div>
      </div>
    </section>
  )
}

/** Same content without pinning or WebGL. */
const StillStory = () => (
  <section className="relative overflow-hidden bg-hero text-hero-ink"><Sky /><div className="relative mx-auto max-w-[1240px] px-5 pb-16 pt-28"><div className="max-w-[620px]"><HeroCopy /></div>
    <ol className="mt-16 grid gap-10 sm:grid-cols-2 lg:grid-cols-4">{STEPS.map((s, i) => <li key={s.title}><span className="figure grid size-9 place-items-center rounded-full border-3 border-hero-ink text-lg">{i + 1}</span><h2 className="display mt-4 text-3xl">{s.title}</h2><p className="mt-2 font-medium">{s.body}</p></li>)}</ol></div></section>
)

function useEstimate() {
  const campus = useCampus(), locs = campus.data?.locations.filter(l => l.is_active)
  const [form, set] = useState({ from: 'MAIN-GATE', to: 'WEST-WING', floor: 3, size: 'small' as Size })
  const a = locs?.find(l => l.code === form.from), b = locs?.find(l => l.code === form.to)
  const floor = b ? Math.min(b.floor_max, Math.max(b.floor_min, form.floor)) : 0
  const body = useDebounced(useMemo(() => (a && b && a.id !== b.id ? { pickup_location_id: a.id, pickup_floor: a.floor_min, dropoff_location_id: b.id, dropoff_floor: floor, size: form.size } : null), [a, b, floor, form.size]), 150)
  const quote = useQuery({ queryKey: ['public-quote', body], queryFn: () => api.post<Quote>('/quote', body), enabled: !!body, placeholderData: p => p })
  return { locs, form, set, a, b, floor, quote: quote.data, error: quote.error ?? campus.error, same: !!a && a === b }
}
type Estimate = ReturnType<typeof useEstimate>

function Prices({ e }: { e: Estimate }) {
  const { locs, form, set, a, b, quote } = e
  const options = locs?.map(l => <option key={l.id} value={l.code}>{l.name}</option>)
  const pick = (l: Loc) => set(f => (l.code === f.from ? f : { ...f, to: l.code }))
  return (
    <section id="prices" className="scroll-mt-20 px-5 py-24 sm:py-32">
      <div className="mx-auto grid max-w-[1240px] items-stretch gap-10 lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:gap-16">
        <div>
          <h2 className="display text-[clamp(2.4rem,5vw,4rem)]">Priced by the walk, not by a guess.</h2>
          <p className="mt-4 max-w-[46ch] text-lg text-muted">This is the {PREVIEW ? 'real' : 'live'} price list. Choose two places, or tap the map to move the drop-off.</p>
          <div className="mt-8 grid gap-4 sm:grid-cols-2">
            <Field label="From"><Select value={form.from} onChange={x => set(f => ({ ...f, from: x.target.value }))}>{options}</Select></Field>
            <Field label="To"><Select value={form.to} onChange={x => set(f => ({ ...f, to: x.target.value }))}>{options}</Select></Field>
            <Field label="Floor"><Select value={e.floor} disabled={!b || b.floor_min === b.floor_max} onChange={x => set(f => ({ ...f, floor: +x.target.value }))}>{b && Array.from({ length: b.floor_max - b.floor_min + 1 }, (_, i) => b.floor_min + i).map(n => <option key={n} value={n}>{floorName(n)}</option>)}</Select></Field>
            <Field label="Size"><Select value={form.size} onChange={x => set(f => ({ ...f, size: x.target.value as Size }))}>{SIZES.map(s => <option key={s.value} value={s.value}>{s.label}: {s.hint.toLowerCase()}</option>)}</Select></Field>
          </div>
          <div className="mt-7 min-h-[230px]" aria-live="polite">
            {e.same ? <p className="font-medium text-signal">Choose two different places.</p> : e.error ? <p className="font-medium text-signal">{e.error.message}</p> : quote && <>
              <div className="flex items-end gap-6"><p className="figure text-[5.2rem] leading-[.8]"><Roll text={taka(quote.charge)} /></p><p className="pb-0.5 leading-snug text-muted">{quote.distance_m} m{quote.floors ? ` and ${quote.floors} floor${quote.floors > 1 ? 's' : ''}` : ''}<br />about {quote.eta_minutes} minutes</p></div>
              <dl className="mt-6 max-w-sm border-t border-line pt-2 text-[14.5px]">{quote.breakdown.map(l => <div key={l.label} className="flex justify-between py-1"><dt className="text-muted">{l.label}</dt><dd className="font-medium tnum">{taka(l.amount)}</dd></div>)}</dl>
            </>}
          </div>
          <Button asChild size="lg" className="mt-6"><Link to={`/app/send?from=${form.from}&to=${form.to}`}>Send on this route <ArrowRight /></Link></Button>
        </div>
        <CampusMap className="min-h-[460px] border border-line lg:min-h-0" pickup={a} dropoff={b} path={quote?.path} moving locations={locs} selected={b?.id} onPick={pick} label="Campus map. Choose a drop-off point." />
      </div>
    </section>
  )
}

function Earn({ e }: { e: Estimate }) {
  const cfg = useConfig().data, [n, setN] = useState(6), { quote, a, b } = e
  const stop = (l: Loc, floor: number) => ({ x: l.x, y: l.y, location_id: l.id, code: l.code, name: l.name, floor, indoor: l.building_id != null })
  const facts = cfg && [
    [`${100 - cfg.commission_pct}%`, 'of every delivery price is yours. The rest runs the platform.'],
    [cfg.hold_hours ? `${cfg.hold_hours} h` : 'Now', 'is how long earnings take to clear, so problems can be settled first.'],
    [taka(cfg.min_withdrawal), 'is the smallest withdrawal, to bKash, Nagad, Rocket or cash at the desk.'],
  ]
  return (
    <section id="earn" className="relative isolate scroll-mt-16 overflow-hidden bg-[#08392c] px-5 py-24 text-[#eef5ec] sm:py-32">
      <Flock className="earn-flock -z-10 top-[9%]" delay={-13} seconds={44} />
      <div className="mx-auto max-w-[1240px]">
        <div className="grid items-center gap-14 lg:grid-cols-2">
          <div>
            <h2 className="display text-[clamp(2.6rem,6vw,5rem)] leading-[.9]">Get paid between classes.</h2>
            <p className="mt-5 max-w-[44ch] text-lg text-[#b9d0c4]">See the reward, the distance and the stairs before you say yes. Take one job on the way to the library, or ten in exam week. Go offline whenever you like.</p>
            <Button asChild variant="marigold" size="lg" className="mt-8 bg-[#ffb81c]"><Link to="/app/deliver">Apply to deliver</Link></Button>
          </div>
          <div className="lg:pl-6">
            {quote && a && b && a !== b && <>
              <Waybill className="rotate-[-1.2deg] text-ink" job={{ pickup: stop(a, a.floor_min), dropoff: stop(b, e.floor), category: 'document', description: 'The route you just priced', distance_m: quote.distance_m, eta_minutes: quote.eta_minutes, difficulty: quote.difficulty, priority: 'normal' }} amount={quote.reward} amountLabel="to the partner" />
              <div className="mt-9">
                <label htmlFor="jobs" className="flex items-end justify-between gap-4 font-medium"><span>Carry it <strong className="text-[#ffb81c]">{n} times</strong> a week</span><span className="figure text-4xl text-[#ffb81c]"><Roll text={taka(quote.reward * n)} /></span></label>
                <input id="jobs" type="range" min={1} max={30} value={n} onChange={x => setN(+x.target.value)} className="mt-4 h-8 w-full cursor-pointer accent-[#ffb81c]" />
              </div></>}
          </div>
        </div>
        {facts && <dl className="mt-20 grid gap-x-12 gap-y-9 border-t border-white/15 pt-10 sm:grid-cols-3">{facts.map(([k, t]) => <div key={t}><dt className="figure text-5xl">{k}</dt><dd className="mt-2 max-w-[30ch] text-[#b9d0c4]">{t}</dd></div>)}</dl>}
      </div>
    </section>
  )
}

const YES = ['Assignments, forms and printouts', 'Books and notes', 'Stationery and lab kit', 'Packed food and drinks', 'Calculators, chargers, small electronics', 'Clothes and ID cards left behind']
const NO = ['Cash, tickets or bank cards', 'Exam papers or anything that breaks exam rules', 'Tobacco, alcohol or drugs', 'Weapons, fuel or chemicals', 'Live animals', 'Anything you would not open in front of security']
const List = ({ items, ok }: { items: string[]; ok?: boolean }) => <ul className="mt-5 grid gap-3 text-lg">{items.map(i => <li key={i} className="flex gap-3">{ok ? <Check className="mt-1 size-5 shrink-0 text-primary" /> : <X className="mt-1 size-5 shrink-0 text-signal" />}{i}</li>)}</ul>

function Rules() {
  const cfg = useConfig().data
  const faq: [string, ReactNode][] = [
    ['Who are the delivery partners?', 'UIU students. Each one signs up with a university email and a photo of their student ID, and an administrator checks it before they can take a job.'],
    ['What if nobody takes my delivery?', 'It expires and the full amount goes back to your wallet.'],
    ['Can I cancel?', cfg ? `Yes, until the item has been picked up. It is free before a partner is assigned. After that, ${cfg.cancel_fee_pct}% of the partner’s reward goes to them for their time.` : ''],
    ['What if something goes wrong?', 'Report it from the delivery page. The payment is frozen while the operations team looks at the timeline, the codes and the messages, then decides on a refund.'],
    ['How do I pay?', 'From your wallet. Top it up by mobile money or at the campus desk. The delivery price is set aside when you send and released only when you confirm.'],
  ]
  return (
    <section id="rules" className="scroll-mt-16 px-5 py-24 sm:py-32">
      <div className="mx-auto max-w-[1240px]">
        <div className="grid gap-12 md:grid-cols-2 lg:gap-20"><div><h2 className="display text-[clamp(2rem,4vw,3.2rem)]">Yes, we’ll carry that</h2><List items={YES} ok /></div><div><h2 className="display text-[clamp(2rem,4vw,3.2rem)]">Please don’t ask</h2><List items={NO} /></div></div>
        <div className="mt-24 grid gap-8 lg:grid-cols-[1fr_1.6fr] lg:gap-20"><h2 className="display text-[clamp(2rem,4vw,3.2rem)]">Good questions</h2>
          <div className="border-t border-line">{faq.map(([q, a]) => <details key={q} className="group border-b border-line"><summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-lg font-semibold [&::-webkit-details-marker]:hidden">{q}<span className="relative size-4 shrink-0 before:absolute before:inset-x-0 before:top-1/2 before:h-0.5 before:bg-current after:absolute after:inset-y-0 after:left-1/2 after:w-0.5 after:bg-current after:transition-transform group-open:after:scale-y-0" /></summary><p className="max-w-[62ch] pb-6 text-muted">{a}</p></details>)}</div></div>
      </div>
    </section>
  )
}

function Stats() {
  const { data: s } = useQuery({ queryKey: ['stats'], queryFn: () => api.get<{ deliveries: number; partners: number; earned: number; avg_minutes: number | null }>('/stats') })
  if (!s || s.deliveries < 25) return null
  return <dl className="mx-auto grid max-w-[1240px] grid-cols-2 gap-8 border-t border-line px-5 py-14 md:grid-cols-4">{[[s.deliveries.toLocaleString(), 'deliveries completed'], [s.partners.toLocaleString(), 'verified partners'], [taka(s.earned, 0), 'earned by students'], [`${s.avg_minutes ?? 0} min`, 'average delivery']].map(([k, l]) => <div key={l}><dt className="figure text-4xl">{k}</dt><dd className="mt-1 text-muted">{l}</dd></div>)}</dl>
}

function Closing() {
  const ref = useRef<HTMLElement>(null)
  useGSAP(() => { // the sun and moon sink behind the campus as the page ends
    gsap.fromTo('.closing-sky', { yPercent: -16 }, { yPercent: 9, ease: 'none', scrollTrigger: { trigger: ref.current, start: 'top bottom', end: 'bottom bottom', scrub: .6 } })
  }, { scope: ref })
  return (
    <footer ref={ref} className="relative isolate overflow-hidden bg-hero text-hero-ink">
      <div className="closing-sky absolute inset-x-0 -inset-y-[18%] -z-10 [&_.sky]:[--sx:90%] [&_.sky]:[--sy:36%]"><Sky /></div>
      <Flock className="-z-10 top-[16%]" delay={-14} seconds={38} /><Flock className="-z-10 top-[38%] scale-60" delay={-30} seconds={52} />
      <div className="mx-auto max-w-[1240px] px-5 pt-24">
        <h2 className="display max-w-[9ch] text-[clamp(3rem,8vw,6.4rem)] font-extrabold leading-[.86]">Skip the walk. Or get paid for it.</h2>
        <div className="mt-9 flex flex-wrap gap-3"><Button asChild variant="ink" size="lg" className="dark:bg-marigold dark:text-on-marigold"><Link to="/register">Create your account</Link></Button></div>
      </div>
      <Skyline className="-mt-20 h-[clamp(190px,24vw,340px)] w-full max-lg:mt-6" />
      <div className="-mt-px bg-[#0a3a2d] text-[#e6f0e8] transition-colors duration-1000 dark:bg-[#051b18]"><div className="mx-auto flex max-w-[1240px] flex-wrap items-center gap-x-8 gap-y-3 px-5 pb-8 pt-5 text-[14px] font-medium"><Mark className="size-6 [--mark:currentColor]" /><span className="mr-auto">Built for students of United International University. Not an official university service.</span><a className="underline underline-offset-4" href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">Campus geometry © OpenStreetMap contributors</a></div></div>
    </footer>
  )
}

export default function Landing() {
  const calm = useMedia('(prefers-reduced-motion: reduce)'), [gl] = useState(hasWebGL), e = useEstimate()
  return <><Nav /><main>{calm || !gl ? <StillStory /> : <Story />}<Prices e={e} /><Earn e={e} /><Rules /><Stats /></main><Closing /></>
}
