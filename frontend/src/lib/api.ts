import { create } from 'zustand'

/** The static preview has no server: see preview.ts. */
export const PREVIEW = import.meta.env.VITE_PREVIEW === '1'
/** Where the app lives, for links people share or scan. It may be a folder, as on GitHub Pages. */
export const HOME = location.origin + import.meta.env.BASE_URL.replace(/\/$/, '')
const BASE = (import.meta.env.VITE_API_URL ?? '') + '/api/v1'
export const WS_URL = (BASE.startsWith('http') ? BASE : location.origin + BASE).replace(/^http/, 'ws') + '/ws'

export interface Session { access_token: string; refresh_token: string }
const KEY = 'cd.session'
const stored = (): Session | null => { try { return JSON.parse(localStorage.getItem(KEY) ?? 'null') } catch { return null } }

export const useSession = create<{ session: Session | null; set: (s: Session | null) => void }>(set => ({
  session: stored(),
  set: session => {
    if (session) localStorage.setItem(KEY, JSON.stringify(session)); else localStorage.removeItem(KEY)
    set({ session })
  },
}))
// Signing in or out in one tab applies to the others.
addEventListener('storage', e => { if (e.key === KEY) useSession.setState({ session: stored() }) })

export class ApiError extends Error {
  status: number; code: string; data: Record<string, unknown>
  constructor(status: number, code: string, message: string, data: Record<string, unknown> = {}) { super(message); this.status = status; this.code = code; this.data = data }
}

let refreshing: Promise<boolean> | null = null
async function doRefresh() {
  const run = async () => {
    const s = stored()
    if (!s) return false
    if (s.access_token !== useSession.getState().session?.access_token) { useSession.setState({ session: s }); return true } // another tab already did it
    const r = await fetch(BASE + '/auth/refresh', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ refresh_token: s.refresh_token }) })
    if (r.ok) { useSession.getState().set(await r.json()); return true }
    if (r.status === 401) useSession.getState().set(null)
    return false
  }
  // Refresh tokens work once, so tabs take turns.
  return navigator.locks ? navigator.locks.request('cd-refresh', run) : run()
}
export const refreshSession = () => (refreshing ??= doRefresh().catch(() => false).finally(() => { refreshing = null }))

async function send(path: string, init: RequestInit, retry = true): Promise<Response> {
  const token = useSession.getState().session?.access_token
  const headers = new Headers(init.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (init.body && !(init.body instanceof FormData)) headers.set('Content-Type', 'application/json')
  let r: Response
  try { r = await fetch(BASE + path, { ...init, headers }) } catch { throw new ApiError(0, 'offline', 'Cannot reach the server. Check your connection and try again.') }
  if (r.status === 401 && token && retry && (await refreshSession())) return send(path, init, false)
  if (!r.ok) {
    const e = (await r.json().catch(() => null))?.error
    throw new ApiError(r.status, e?.code ?? 'error', e?.message ?? 'Something went wrong. Try again.', e ?? {})
  }
  return r
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  if (import.meta.env.VITE_PREVIEW === '1') return (await import('./preview')).answer(path, body) as T
  const r = await send(path, { method, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) })
  return r.status === 204 ? (undefined as T) : r.json()
}
export const api = {
  get: <T,>(p: string) => call<T>('GET', p),
  post: <T = void,>(p: string, b?: unknown) => call<T>('POST', p, b ?? {}),
  put: <T = void,>(p: string, b: unknown) => call<T>('PUT', p, b),
  patch: <T = void,>(p: string, b: unknown) => call<T>('PATCH', p, b),
  del: (p: string) => call<void>('DELETE', p),
  blob: async (p: string) => (await send(p, {})).blob(),
  async download(p: string, fallback: string) {
    const r = await send(p, {})
    const url = URL.createObjectURL(await r.blob())
    const a = Object.assign(document.createElement('a'), { href: url, download: /filename="(.+?)"/.exec(r.headers.get('Content-Disposition') ?? '')?.[1] ?? fallback })
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 5000)
  },
}
export async function signOut() {
  const s = useSession.getState().session
  // This browser stops getting this person's notifications. push.ts then drops the subscription itself.
  const sub = await navigator.serviceWorker?.getRegistration(import.meta.env.BASE_URL).then(r => r?.pushManager?.getSubscription()).catch(() => null)
  if (s && sub) await api.post('/me/push/off', { endpoint: sub.endpoint }).catch(() => {})
  if (s) await api.post('/auth/logout', { refresh_token: s.refresh_token }).catch(() => {})
  useSession.getState().set(null)
}
