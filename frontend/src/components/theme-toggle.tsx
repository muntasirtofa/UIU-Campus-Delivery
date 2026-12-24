import { flushSync } from 'react-dom'
import { setTheme, useDark, useMedia } from '@/lib/hooks'
import { cn } from '@/lib/utils'

/** The sun folds into a crescent. In the app the new theme opens out from the button; a page with its own sky passes `sky`. */
export function ThemeToggle({ className, sky }: { className?: string; sky?: boolean }) {
  const dark = useDark(), calm = useMedia('(prefers-reduced-motion: reduce)')
  const flip = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (sky || calm || !document.startViewTransition) return setTheme(!dark)
    const b = e.currentTarget.getBoundingClientRect(), x = b.x + b.width / 2, y = b.y + b.height / 2, r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y))
    document.startViewTransition(() => flushSync(() => setTheme(!dark))).ready.then(() => document.documentElement.animate({ clipPath: [`circle(0 at ${x}px ${y}px)`, `circle(${r}px at ${x}px ${y}px)`] }, { duration: 620, easing: 'cubic-bezier(.5,0,.2,1)', pseudoElement: '::view-transition-new(root)' }), () => {})
  }
  return (
    <button type="button" onClick={flip} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} className={cn('grid size-10 place-items-center rounded-[10px] transition-colors hover:bg-[color-mix(in_oklab,currentColor_10%,transparent)]', className)}>
      <svg viewBox="0 0 24 24" className="orb size-[22px]" aria-hidden><mask id="orb-bite"><path fill="#fff" d="M0 0h24v24H0z" /><circle className="orb-bite" cx="17" cy="8" r="7.500" fill="#000" /></mask><circle className="orb-disc" cx="12" cy="12" r="8.500" fill="currentColor" mask="url(#orb-bite)" /><g className="orb-rays" stroke="currentColor" strokeWidth="2" strokeLinecap="round">{Array.from({ length: 8 }, (_, i) => <path key={i} d="M12 1.800v2.200" transform={`rotate(${i * 45} 12 12)`} />)}</g></svg>
    </button>
  )
}
