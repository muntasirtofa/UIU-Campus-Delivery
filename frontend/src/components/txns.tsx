import { useInfiniteQuery } from '@tanstack/react-query'
import { ArrowDownLeft, ArrowUpRight, Download, ReceiptText } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api, type ApiError } from '@/lib/api'
import type { Txn } from '@/lib/types'
import { cn, isoToDhaka, taka, when } from '@/lib/utils'
import { Card, CardTitle, Empty, Failed, Loading } from './ui/bits'
import { Button } from './ui/button'
import { Menu, MenuContent, MenuItem, MenuTrigger } from './ui/overlay'

export const KIND: Record<string, string> = { topup: 'Top-up', hold: 'Delivery payment', refund: 'Refund', resolution: 'Case settled', cancellation_fee: 'Cancelled delivery', clearance: 'Earnings cleared', bonus: 'Bonus', withdrawal_request: 'Withdrawal', withdrawal_returned: 'Withdrawal returned', adjustment: 'Adjustment', settlement: 'Delivery settled', withdrawal_paid: 'Withdrawal paid', settlement_reversal: 'Payment pulled back' }

export function Statement({ side }: { side: 'customer' | 'partner' }) {
  const now = isoToDhaka(Date.now()).slice(0, 7), [busy, setBusy] = useState(false)
  const months = Array.from({ length: 6 }, (_, i) => { const d = new Date(Date.UTC(+now.slice(0, 4), +now.slice(5) - 1 - i, 1)); return { v: d.toISOString().slice(0, 7), l: d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' }) } })
  const get = (m: string, f: string) => { setBusy(true); api.download(`/wallet/statement?side=${side}&month=${m}&format=${f}`, `statement-${m}.${f}`).catch((e: ApiError) => toast.error(e.message)).finally(() => setBusy(false)) }
  return <Menu><MenuTrigger asChild><Button variant="outline" size="sm" busy={busy}>{!busy && <Download />}Statement</Button></MenuTrigger><MenuContent>{months.map(m => <div key={m.v} className="flex items-center"><MenuItem className="flex-1" onSelect={() => get(m.v, 'pdf')}>{m.l}</MenuItem><MenuItem className="text-[13px] text-muted" onSelect={() => get(m.v, 'csv')} aria-label={`${m.l} as CSV`}>CSV</MenuItem></div>)}</MenuContent></Menu>
}
export function Txns({ side }: { side: 'customer' | 'partner' }) {
  const q = useInfiniteQuery<Txn[], ApiError>({ queryKey: [side === 'partner' ? 'earnings' : 'wallet', 'txns'], queryFn: ({ pageParam }) => api.get(`/wallet/transactions?side=${side}${pageParam ? `&before=${pageParam}` : ''}`), initialPageParam: 0, getNextPageParam: p => (p.length === 30 ? p[29].id : undefined) })
  const rows = q.data?.pages.flat()
  return (
    <Card><CardTitle action={<Statement side={side} />}>Transactions</CardTitle>
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !rows ? <Loading rows={4} h="h-12" /> : !rows.length ? <Empty icon={ReceiptText} title="No transactions yet" /> : <ul className="divide-y divide-line">{rows.map(t => <li key={t.id} className="flex items-center gap-3.5 py-3"><span className={cn('grid size-9 shrink-0 place-items-center rounded-full', t.amount > 0 ? 'bg-primary-soft text-primary' : 'bg-sunken text-muted')}>{t.amount > 0 ? <ArrowDownLeft className="size-4.5" /> : <ArrowUpRight className="size-4.5" />}</span><div className="min-w-0 flex-1"><p className="font-medium">{KIND[t.kind] ?? t.kind}</p><p className="truncate text-[13px] text-muted">{t.memo}, {when(t.created_at)}</p></div><div className="text-right tnum"><p className={cn('font-semibold', t.amount > 0 && 'text-primary')}>{t.amount > 0 ? '+' : ''}{taka(t.amount)}</p><p className="text-[12.5px] text-muted">{taka(t.balance_after)}</p></div></li>)}</ul>}
      {q.hasNextPage && <Button variant="outline" size="sm" className="mt-4" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Show more</Button>}
    </Card>
  )
}
