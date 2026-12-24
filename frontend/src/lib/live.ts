import { useQueryClient, type QueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { toast } from 'sonner'
import { create } from 'zustand'
import { refreshSession, useSession, WS_URL } from './api'
import type { DeliveryDetail } from './types'

export const useLive = create<{ connected: boolean }>(() => ({ connected: false }))
type Msg = { type: string; data: Record<string, never> & { id?: string; x?: number; y?: number; title?: string; body?: string; link?: string; from?: string; to?: string; kind?: string; source?: string } }

const REFRESH: Record<string, string[]> = {
  'delivery.updated': ['deliveries', 'partner-deliveries', 'live', 'jobs', 'wallet', 'earnings', 'overview', 'admin-deliveries'],
  'market.changed': ['jobs', 'live'],
  'partner.availability': ['live', 'jobs', 'me', 'partner-me'],
  'feed.changed': ['feed', 'comments'],
  'campus.changed': ['campus'],
  'account.changed': ['me', 'partner-me'],
  notification: ['me', 'notifications', 'overview', 'finance', 'admin-partners', 'risk', 'wallet', 'earnings', 'txns', 'partner-me', 'referrals', 'competitions'],
}

function handle(qc: QueryClient, m: Msg, go: (to: string) => void) {
  if (m.type === 'resync') { qc.invalidateQueries(); return }
  for (const k of REFRESH[m.type] ?? []) qc.invalidateQueries({ queryKey: [k] })
  if (m.type === 'delivery.updated') qc.invalidateQueries({ queryKey: ['delivery', m.data.id] })
  if (m.type === 'tracking') {
    qc.setQueryData<DeliveryDetail>(['delivery', m.data.id], d => d && { ...d, position: { x: m.data.x!, y: m.data.y!, source: m.data.source!, created_at: new Date().toISOString() } })
    qc.invalidateQueries({ queryKey: ['live'] })
  }
  if (m.type === 'ticket.updated') { qc.invalidateQueries({ queryKey: ['ticket', String(m.data.id)] }); qc.invalidateQueries({ queryKey: ['tickets'] }); qc.invalidateQueries({ queryKey: ['cases'] }) }
  if (m.type === 'message') {
    qc.invalidateQueries({ queryKey: ['messages', m.data.id] })
    const me = qc.getQueryData<{ id: string }>(['me'])
    if (m.data.to === me?.id && !location.pathname.includes(m.data.id!)) toast(m.data.from, { description: m.data.body })
  }
  if (m.type === 'notification' && m.data.link !== location.pathname)
    toast(m.data.title, { description: m.data.body, action: m.data.link ? { label: 'Open', onClick: () => go(m.data.link!) } : undefined })
}

/** One socket per signed-in tab. Reconnects with backoff and refetches what it missed. */
export function useLiveUpdates(go: (to: string) => void) {
  const qc = useQueryClient(), token = useSession(s => s.session?.access_token)
  useEffect(() => {
    if (!token) return
    let ws: WebSocket, beat = 0, retry = 0, timer = 0, stopped = false, first = true
    const open = () => {
      ws = new WebSocket(WS_URL)
      ws.onopen = () => ws.send(JSON.stringify({ token }))
      ws.onmessage = e => {
        const m: Msg = JSON.parse(e.data)
        if (m.type === 'ready') {
          retry = 0; useLive.setState({ connected: true })
          beat = window.setInterval(() => ws.readyState === 1 && ws.send('.'), 25_000)
          if (!first) qc.invalidateQueries()
          first = false
        } else handle(qc, m, go)
      }
      ws.onclose = e => {
        clearInterval(beat); useLive.setState({ connected: false })
        if (stopped) return
        if (e.code === 4403) { qc.invalidateQueries({ queryKey: ['me'] }); return }
        if (e.code === 4401) { refreshSession(); return } // a new token restarts this effect
        timer = window.setTimeout(open, Math.min(1000 * 2 ** retry++, 20_000))
      }
    }
    open()
    return () => { stopped = true; clearInterval(beat); clearTimeout(timer); ws.close(); useLive.setState({ connected: false }) }
  }, [token]) // eslint-disable-line
}
