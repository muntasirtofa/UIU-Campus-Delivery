import { Moon, Sun } from 'lucide-react'
import { setTheme, useDark } from '@/lib/hooks'
import { cn } from '@/lib/utils'

export function ThemeToggle({ className }: { className?: string }) {
  const dark = useDark()
  return <button type="button" onClick={() => setTheme(!dark)} aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'} className={cn('grid size-10 place-items-center rounded-[10px] transition-colors hover:bg-[color-mix(in_oklab,currentColor_10%,transparent)]', className)}>{dark ? <Sun className="size-5" /> : <Moon className="size-5" />}</button>
}
