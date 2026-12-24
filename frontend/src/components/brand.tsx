import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The mark is a route bent into a U: dot for pickup, square for drop-off. */
export const Mark = ({ className }: { className?: string }) => (
  <svg viewBox="0 0 26 26" className={cn('size-8', className)} aria-hidden>
    <path d="M5 7v7a8 8 0 0 0 16 0V7" fill="none" stroke="currentColor" strokeWidth="4.2" />
    <circle cx="5" cy="5.2" r="4.4" fill="var(--mark, var(--marigold))" /><rect x="16.8" y="1" width="8.4" height="8.4" rx="1.5" fill="var(--mark, var(--marigold))" />
  </svg>
)
export const Logo = ({ className }: { className?: string }) => (
  <span className={cn('inline-flex items-center gap-2.5 text-primary', className)}><Mark /><span className="display text-[1.2rem] leading-[.95] text-ink"><span className="sr-only">UIU </span>Campus<br />Delivery</span></span>
)

/** Vertical pickup-to-drop-off line used on every job and tracking view. */
export const RouteStops = ({ from, to, fromHint, toHint, className }: { from: string; to: string; fromHint?: ReactNode; toHint?: ReactNode; className?: string }) => (
  <div className={cn('grid grid-cols-[14px_1fr] gap-x-3', className)}>
    <span className="mt-[4px] flex flex-col items-center"><span className="size-3.5 shrink-0 rounded-full border-[3.5px] border-primary" /><span className="-mb-1 w-[3px] flex-1 bg-primary/30" /></span>
    <div className="min-w-0 pb-3.5 font-semibold leading-snug"><span className="sr-only">From </span>{from}{fromHint && <span className="block text-[13px] font-normal text-muted">{fromHint}</span>}</div>
    <span className="mt-[4px] size-3.5 rounded-[3px] bg-primary" />
    <div className="min-w-0 font-semibold leading-snug"><span className="sr-only">To </span>{to}{toHint && <span className="block text-[13px] font-normal text-muted">{toHint}</span>}</div>
  </div>
)
