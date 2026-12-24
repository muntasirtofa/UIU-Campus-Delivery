import { api, type Session } from './api'

/** A pending code. The code only works with the ticket this browser was given, so it survives a reload but not the tab. */
export interface Pending { ticket: string; email: string }
const KEY = 'cd.confirm'
export const pending = {
  get: (): Pending | null => { try { return JSON.parse(sessionStorage.getItem(KEY) ?? 'null') } catch { return null } },
  set: (p: Pending | null) => { if (p) sessionStorage.setItem(KEY, JSON.stringify(p)); else sessionStorage.removeItem(KEY) },
}

export const signIn = (email: string, password: string) => api.post<Session>('/auth/login', { email, password })
/** A ticket when the address must be confirmed first, or a session on a development server without email. */
export const signUp = (d: Record<string, string>) => api.post<Session | { ticket: string }>('/auth/signup', { ...d, phone: d.phone.replace(/[\s-]/g, '') })
export const confirmEmail = (ticket: string, code: string) => api.post<Session>('/auth/confirm', { ticket, code: digits(code) })
export const resendCode = (ticket: string) => api.post('/auth/resend', { ticket })
export const requestReset = (email: string) => api.post<{ ticket: string }>('/auth/forgot', { email })
export const resetPassword = (ticket: string, code: string, password: string) => api.post('/auth/reset', { ticket, code: digits(code), password })
const digits = (s: string) => s.replace(/\s/g, '')
