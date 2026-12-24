import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'

export const cn = (...v: ClassValue[]) => twMerge(clsx(v))

const DHAKA = 'Asia/Dhaka'
export const taka = (poisha: number, digits = poisha % 100 ? 2 : 0) => `${poisha < 0 ? '−' : ''}৳${(Math.abs(poisha) / 100).toLocaleString('en-BD', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`
const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('en-GB', { timeZone: DHAKA, ...o })
const T = f({ hour: 'numeric', minute: '2-digit', hour12: true }), D = f({ day: 'numeric', month: 'short' }), DY = f({ day: 'numeric', month: 'short', year: 'numeric' }), KEY = f({ year: 'numeric', month: '2-digit', day: '2-digit' })
export const time = (v: string) => T.format(new Date(v))
export const day = (v: string) => D.format(new Date(v))
export const fullDay = (v: string) => DY.format(new Date(v))
export function when(v: string) {
  const d = new Date(v), key = KEY.format(d), now = Date.now()
  if (key === KEY.format(now)) return `Today, ${T.format(d)}`
  if (key === KEY.format(now - 864e5)) return `Yesterday, ${T.format(d)}`
  if (key === KEY.format(now + 864e5)) return `Tomorrow, ${T.format(d)}`
  return `${D.format(d)}, ${T.format(d)}`
}
export function ago(v: string) {
  const s = Math.max(0, (Date.now() - +new Date(v)) / 1000)
  return s < 60 ? 'just now' : s < 3600 ? `${Math.floor(s / 60)} min ago` : s < 86400 ? `${Math.floor(s / 3600)} h ago` : when(v)
}
export const floorName = (n: number) => (n === 0 ? 'Ground floor' : n < 0 ? `Basement ${-n}` : `Floor ${n}`)
export const plural = (n: number, one: string, many = one + 's') => `${n.toLocaleString()} ${n === 1 ? one : many}`
export const place = (s: { name: string; floor: number; room?: string | null; indoor: boolean }) => [s.name, s.indoor ? floorName(s.floor) : null, s.room].filter(Boolean).join(', ')
export const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
/** Interpret a datetime-local value as Dhaka time, whatever zone the device is in. */
export const dhakaToIso = (local: string) => new Date(`${local}:00+06:00`).toISOString()
export const isoToDhaka = (t: number) => new Date(t + 6 * 36e5).toISOString().slice(0, 16)
