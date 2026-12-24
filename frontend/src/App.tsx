import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { lazy, Suspense, useEffect } from 'react'
import { MotionConfig } from 'motion/react'
import { BrowserRouter, Navigate, Route, Routes, useLocation, useNavigate } from 'react-router'
import { Toaster } from 'sonner'
import { Mark } from './components/brand'
import { ApiError, PREVIEW } from './lib/api'
import { useDark, useMedia } from './lib/hooks'

const pick = <T extends Record<string, unknown>>(load: () => Promise<T>) => (name: keyof T & string) => lazy(async () => ({ default: (await load())[name] as React.ComponentType }))
const Landing = lazy(() => import('./pages/landing/Landing'))
const auth = pick(() => import('./pages/auth/Auth')), Login = auth('Login'), Register = auth('Register'), Forgot = auth('Forgot'), NotOpen = auth('NotOpen')
const cust = pick(() => import('./pages/customer/Customer')), CustomerLayout = cust('CustomerLayout'), Home = cust('Home'), SendPage = cust('SendPage'), Track = cust('Track'), HistoryPage = cust('HistoryPage'), WalletPage = cust('WalletPage'), NotFound = cust('NotFound')
const more = pick(() => import('./pages/customer/More')), Support = more('Support'), SupportThread = more('SupportThread'), Deliver = more('Deliver'), Account = more('Account'), Here = more('Here')
const work = pick(() => import('./pages/partner/Work')), PartnerLayout = work('PartnerLayout'), Today = work('Today'), Jobs = work('Jobs'), JobPage = work('JobPage')
const EarningsPage = pick(() => import('./pages/partner/Money'))('EarningsPage'), CommunityPage = pick(() => import('./pages/partner/Community'))('CommunityPage'), ProfilePage = pick(() => import('./pages/partner/Profile'))('ProfilePage')
const ops = pick(() => import('./pages/admin/Operations')), AdminLayout = ops('AdminLayout'), Overview = ops('Overview'), Operations = ops('Operations'), Cases = ops('Cases'), CasePage = ops('CasePage'), Risk = ops('Risk')
const ppl = pick(() => import('./pages/admin/People')), Partners = ppl('Partners'), People = ppl('People'), Finance = ppl('Finance')
const cfg = pick(() => import('./pages/admin/Config')), CampusEditor = cfg('CampusEditor'), Rules = cfg('Rules'), AdminCommunity = cfg('AdminCommunity'), Reports = cfg('Reports'), Posters = cfg('Posters')

const qc = new QueryClient({ defaultOptions: { queries: { staleTime: 10_000, retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2 } } })
const Wait = () => <div className="grid min-h-dvh place-items-center" role="status" aria-label="Loading"><Mark className="size-12 animate-pulse text-primary" /></div>
function ScrollTop() { const { pathname, hash } = useLocation(); useEffect(() => { if (!hash) scrollTo(0, 0) }, [pathname, hash]); return null }
/** A tapped notification opens its page in the tab that is already there. */
function NotificationLinks() {
  const go = useNavigate()
  useEffect(() => {
    const f = (e: MessageEvent) => { if (typeof e.data?.open === 'string' && e.data.open.startsWith('/')) go(e.data.open) }
    navigator.serviceWorker?.addEventListener('message', f); return () => navigator.serviceWorker?.removeEventListener('message', f)
  }, [go])
  return null
}
const Toasts = () => { const dark = useDark(), wide = useMedia('(min-width: 768px)'); return <Toaster theme={dark ? 'dark' : 'light'} position={wide ? 'bottom-right' : 'bottom-center'} mobileOffset={{ bottom: 'calc(76px + env(safe-area-inset-bottom))', left: 12, right: 12 }} duration={3500} toastOptions={{ style: { background: 'var(--surface)', color: 'var(--ink)', borderColor: 'var(--line)', borderRadius: 12, fontFamily: 'var(--font-sans)', fontSize: 14.5 }, actionButtonStyle: { background: 'var(--primary)', color: 'var(--on-primary)' } }} /> }

export default function App() {
  return (
    <QueryClientProvider client={qc}><MotionConfig reducedMotion="user"><BrowserRouter basename={import.meta.env.BASE_URL}><ScrollTop /><NotificationLinks /><Suspense fallback={<Wait />}>{PREVIEW ? <Routes><Route index element={<Landing />} /><Route path="*" element={<NotOpen />} /></Routes> : <Routes>
      <Route index element={<Landing />} /><Route path="login" element={<Login />} /><Route path="register" element={<Register />} /><Route path="forgot-password" element={<Forgot />} /><Route path="here/:code" element={<Here />} />
      <Route path="app" element={<CustomerLayout />}><Route index element={<Home />} /><Route path="send" element={<SendPage />} /><Route path="d/:id" element={<Track />} /><Route path="history" element={<HistoryPage />} /><Route path="wallet" element={<WalletPage />} /><Route path="support" element={<Support />} /><Route path="support/:id" element={<SupportThread />} /><Route path="deliver" element={<Deliver />} /><Route path="account" element={<Account />} /></Route>
      <Route path="partner" element={<PartnerLayout />}><Route index element={<Today />} /><Route path="jobs" element={<Jobs />} /><Route path="job/:id" element={<JobPage />} /><Route path="earnings" element={<EarningsPage />} /><Route path="community" element={<CommunityPage />} /><Route path="profile" element={<ProfilePage />} /></Route>
      <Route path="admin" element={<AdminLayout />}><Route index element={<Overview />} /><Route path="operations" element={<Operations />} /><Route path="partners" element={<Partners />} /><Route path="people" element={<People />} /><Route path="finance" element={<Finance />} /><Route path="cases" element={<Cases />} /><Route path="cases/:id" element={<CasePage />} /><Route path="risk" element={<Risk />} /><Route path="campus" element={<CampusEditor />} /><Route path="community" element={<AdminCommunity />} /><Route path="rules" element={<Rules />} /><Route path="reports" element={<Reports />} /></Route>
      <Route path="admin/posters" element={<Posters />} /><Route path="partner/*" element={<Navigate to="/partner" replace />} /><Route path="*" element={<NotFound />} />
    </Routes>}</Suspense><Toasts /></BrowserRouter></MotionConfig></QueryClientProvider>
  )
}
