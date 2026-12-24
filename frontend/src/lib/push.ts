import { create } from 'zustand'
import { api, ApiError, PREVIEW, useSession } from './api'

/** install: iPhones only allow notifications for sites on the Home Screen. */
type State = 'loading' | 'unsupported' | 'install' | 'blocked' | 'off' | 'on'
export const usePush = create<{ state: State; newJobs: boolean }>(() => ({ state: 'loading', newJobs: true }))

const BASE = import.meta.env.BASE_URL, OWNER = 'cd.push' // whose notifications this browser was asked to show
const apple = /iPad|iPhone|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const supported = () => !PREVIEW && isSecureContext && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window
const b64 = (b: ArrayBuffer | null) => btoa(String.fromCharCode(...new Uint8Array(b ?? new ArrayBuffer(0)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
const current = async () => (await navigator.serviceWorker.getRegistration(BASE))?.pushManager.getSubscription() ?? null

/** Subscribe if needed and tell the server. Repeating it is harmless and repairs a changed key or a lost row. */
async function connect(newJobs: boolean | null) {
  const { key } = await api.get<{ key: string }>('/me/push')
  await navigator.serviceWorker.register(`${BASE}sw.js`, { scope: BASE, updateViaCache: 'none' })
  const { pushManager } = await navigator.serviceWorker.ready
  let sub = await pushManager.getSubscription()
  if (sub && b64(sub.options.applicationServerKey) !== key) { await sub.unsubscribe(); sub = null }
  try { sub ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key }) }
  catch { throw new ApiError(0, 'push_failed', 'Your browser could not reach its notification service. Try again, or use another browser.') }
  const r = await api.put<{ new_jobs: boolean }>('/me/push', { endpoint: sub.endpoint, p256dh: b64(sub.getKey('p256dh')), auth: b64(sub.getKey('auth')), new_jobs: newJobs })
  usePush.setState({ state: 'on', newJobs: r.new_jobs })
}

/** On every signed-in start: find out where we stand and refresh the registration. */
export async function syncPush(userId: string) {
  if (!supported()) { usePush.setState({ state: apple && !PREVIEW && isSecureContext ? 'install' : 'unsupported' }); return }
  if (Notification.permission === 'denied') { usePush.setState({ state: 'blocked' }); return }
  if (Notification.permission !== 'granted' || localStorage.getItem(OWNER) !== userId) { await current().then(s => s?.unsubscribe()).catch(() => {}); usePush.setState({ state: 'off' }); return }
  await connect(null).catch(() => usePush.setState({ state: 'off' }))
}

export async function turnOn(userId: string) {
  const p = await Notification.requestPermission() // first, while the tap still counts as the reason
  if (p === 'denied') { usePush.setState({ state: 'blocked' }); return false }
  if (p !== 'granted') return false
  await connect(null)
  localStorage.setItem(OWNER, userId)
  return true
}
export async function turnOff() {
  const sub = await current()
  if (sub) { await api.post('/me/push/off', { endpoint: sub.endpoint }); await sub.unsubscribe() }
  localStorage.removeItem(OWNER); usePush.setState({ state: 'off' })
}
export const setNewJobs = (on: boolean) => connect(on)
export async function sendTest() { const sub = await current(); await api.post('/me/push/test', { endpoint: sub?.endpoint ?? 'missing-endpoint-address' }) }

// Signed out here, in another tab, or by an ended session: this browser must stop showing that person's messages.
useSession.subscribe((s, was) => { if (was.session && !s.session && supported()) { usePush.setState({ state: 'loading' }); current().then(x => x?.unsubscribe()).catch(() => {}) } })
