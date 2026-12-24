import type { LucideIcon } from 'lucide-react'
import { Star, TriangleAlert } from 'lucide-react'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { Button } from './button'

export const Card = ({ className, ...p }: ComponentProps<'section'>) => <section className={cn('rounded-card border border-line bg-surface p-5 sm:p-6', className)} {...p} />
export const CardTitle = ({ children, action, className }: { children: ReactNode; action?: ReactNode; className?: string }) => <div className={cn('mb-4 flex items-center justify-between gap-4', className)}><h2 className="display text-xl">{children}</h2>{action}</div>
export const Skeleton = ({ className }: { className?: string }) => <div aria-hidden className={cn('skeleton h-5', className)} />
export const Loading = ({ rows = 3, h = 'h-24' }: { rows?: number; h?: string }) => <div className="grid gap-3" role="status" aria-label="Loading">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={h} />)}</div>

const tones = { neutral: 'bg-sunken text-muted', go: 'bg-primary-soft text-primary', money: 'bg-marigold-soft text-marigold-ink', alert: 'bg-signal-soft text-signal', solid: 'bg-marigold text-on-marigold' }
export const Badge = ({ tone = 'neutral', className, ...p }: ComponentProps<'span'> & { tone?: keyof typeof tones }) => <span className={cn('inline-flex h-6 items-center gap-1.5 whitespace-nowrap rounded-md px-2 text-[12.5px] font-semibold [&_svg]:size-3.5', tones[tone], className)} {...p} />

export const Empty = ({ icon: I, title, children, action }: { icon: LucideIcon; title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="grid justify-items-center gap-2 rounded-card border border-dashed border-line px-6 py-12 text-center">
    <I className="mb-1 size-7 text-muted" strokeWidth={1.6} /><p className="display text-xl">{title}</p>
    {children && <p className="max-w-sm text-muted">{children}</p>}{action && <div className="mt-3">{action}</div>}
  </div>
)
export const Failed = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center gap-4 rounded-card bg-signal-soft p-5 text-signal"><TriangleAlert className="size-5" /><p className="flex-1 font-medium">{error.message}</p>{retry && <Button size="sm" variant="outline" onClick={retry}>Try again</Button>}</div>
)
export const Rating = ({ value, count }: { value: number | null; count?: number }) => value == null ? <span className="text-muted">New</span> : <span className="inline-flex items-center gap-1 font-semibold tnum"><Star className="size-3.5 fill-marigold text-marigold" aria-hidden />{value.toFixed(1)}{count != null && <span className="font-normal text-muted">({count})</span>}</span>
export function Avatar({ name, className }: { name: string; className?: string }) {
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 3
  return <span aria-hidden className={cn('grid size-10 shrink-0 place-items-center rounded-full text-[14px] font-bold', ['bg-primary-soft text-primary', 'bg-marigold-soft text-marigold-ink', 'bg-sunken text-ink'][hue], className)}>{name.split(/\s+/).map(w => w[0]).slice(0, 2).join('').toUpperCase()}</span>
}
export const Row = ({ label, children }: { label: ReactNode; children: ReactNode }) => <div className="flex items-baseline justify-between gap-6 py-2"><dt className="text-muted">{label}</dt><dd className="text-right font-medium">{children}</dd></div>
