import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState, useSyncExternalStore } from 'react'
import { toast } from 'sonner'
import { api, ApiError, useSession } from './api'
import type { Campus, Config, Me } from './types'

export const useMe = () => {
  const session = useSession(s => s.session)
  return useQuery({ queryKey: ['me'], queryFn: () => api.get<Me>('/me'), enabled: !!session, staleTime: 30_000 })
}
export const useConfig = () => useQuery({ queryKey: ['config'], queryFn: () => api.get<Config>('/config'), staleTime: 300_000 })
export const useCampus = () => useQuery({ queryKey: ['campus'], queryFn: () => api.get<Campus>('/campus/map'), staleTime: 300_000 })
export const useApi = <T,>(key: unknown[], path: string, opts: { enabled?: boolean; refetchInterval?: number } = {}) => useQuery({ queryKey: key, queryFn: () => api.get<T>(path), ...opts })

/** A mutation that reports failures and refreshes what it touched. */
export function useAction<V = void, R = unknown>(fn: (v: V) => Promise<R>, o: { done?: string | ((r: R, v: V) => string); refresh?: string[]; onDone?: (r: R, v: V) => void; onFail?: (e: ApiError) => boolean | void } = {}) {
  const qc = useQueryClient()
  return useMutation<R, ApiError, V>({
    mutationFn: fn,
    onSuccess: (r, v) => {
      for (const k of o.refresh ?? []) qc.invalidateQueries({ queryKey: [k] })
      if (o.done) toast.success(typeof o.done === 'function' ? o.done(r, v) : o.done)
      o.onDone?.(r, v)
    },
    onError: e => { if (!o.onFail?.(e)) toast.error(e.message) },
  })
}

export function useNow(ms = 1000) {
  const [now, set] = useState(Date.now)
  useEffect(() => { const t = setInterval(() => set(Date.now()), ms); return () => clearInterval(t) }, [ms])
  return now
}
export function useDebounced<T>(v: T, ms = 250) {
  const [out, set] = useState(v)
  useEffect(() => { const t = setTimeout(() => set(v), ms); return () => clearTimeout(t) }, [v, ms])
  return out
}
export const useMedia = (q: string) => useSyncExternalStore(cb => { const m = matchMedia(q); m.addEventListener('change', cb); return () => m.removeEventListener('change', cb) }, () => matchMedia(q).matches)

const themeSubs = new Set<() => void>()
export const setTheme = (dark: boolean) => { document.documentElement.classList.toggle('dark', dark); localStorage.setItem('cd.theme', dark ? 'dark' : 'light'); themeSubs.forEach(f => f()) }
export const useDark = () => useSyncExternalStore(cb => { themeSubs.add(cb); return () => themeSubs.delete(cb) }, () => document.documentElement.classList.contains('dark'))
