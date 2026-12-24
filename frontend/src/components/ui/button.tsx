import { cva, type VariantProps } from 'class-variance-authority'
import { LoaderCircle } from 'lucide-react'
import { Slot } from 'radix-ui'
import type { ComponentProps } from 'react'
import { cn } from '@/lib/utils'

export const buttonVariants = cva('relative inline-flex shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-[10px] font-semibold transition-[background,color,border,transform,opacity] duration-150 active:scale-[.98] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-[1.15em] [&_svg]:shrink-0', {
  variants: {
    variant: {
      primary: 'bg-primary text-on-primary hover:bg-[color-mix(in_oklab,var(--primary)_88%,var(--ink))]',
      marigold: 'bg-marigold text-on-marigold hover:bg-[color-mix(in_oklab,var(--marigold)_88%,#fff)]',
      ink: 'bg-ink text-ground hover:bg-[color-mix(in_oklab,var(--ink)_86%,var(--ground))]',
      outline: 'border border-line bg-surface text-ink hover:border-[color-mix(in_oklab,var(--line)_60%,var(--ink))]',
      ghost: 'text-ink hover:bg-[color-mix(in_oklab,var(--ink)_7%,transparent)]',
      danger: 'bg-signal-soft text-signal hover:bg-signal hover:text-surface',
    },
    size: { sm: 'h-9 px-3 text-[13.5px]', md: 'h-11 px-4.5 text-[15px]', lg: 'h-13 px-6 text-base', icon: 'size-10' },
  },
  defaultVariants: { variant: 'primary', size: 'md' },
})

export function Button({ className, variant, size, asChild, busy, children, disabled, ...p }: ComponentProps<'button'> & VariantProps<typeof buttonVariants> & { asChild?: boolean; busy?: boolean }) {
  const C = asChild ? Slot.Root : 'button'
  return (
    <C type={asChild ? undefined : 'button'} className={cn(buttonVariants({ variant, size }), className)} disabled={disabled || busy} aria-busy={busy || undefined} {...p}>
      {asChild ? children : <>{busy && <LoaderCircle className="animate-spin" />}{children}</>}
    </C>
  )
}
