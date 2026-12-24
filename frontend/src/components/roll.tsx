import { cn } from '@/lib/utils'

const TEN = '0123456789'.split('')
/** A number whose digits roll to their new value, like a trip meter. */
export function Roll({ text, className }: { text: string; className?: string }) {
  const n = text.length
  return (
    <span className={cn('inline-flex', className)}><span className="sr-only">{text}</span>
      {[...text].map((ch, i) => /\d/.test(ch)
        ? <span key={n - i} className="roll" aria-hidden><span className="invisible">{ch}</span><span className="roll-strip" style={{ transform: `translateY(${-Number(ch) * 10}%)`, transitionDelay: `${(n - i) * 35}ms` }}>{TEN.map(d => <span key={d}>{d}</span>)}</span></span>
        : <span key={n - i} aria-hidden>{ch}</span>)}
    </span>
  )
}
