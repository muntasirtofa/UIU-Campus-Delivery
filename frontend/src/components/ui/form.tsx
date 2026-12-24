import { ChevronDown } from 'lucide-react'
import { Switch as S } from 'radix-ui'
import { useId, type ComponentProps, type ReactElement, type ReactNode, cloneElement } from 'react'
import { cn } from '@/lib/utils'

const control = 'w-full rounded-[10px] border border-line bg-surface px-3.5 text-[15px] text-ink placeholder:text-muted/70 transition-[border,box-shadow] outline-none hover:border-[color-mix(in_oklab,var(--line)_60%,var(--ink))] focus:border-primary focus:shadow-[0_0_0_3px_var(--primary-soft)] aria-invalid:border-signal disabled:opacity-60 max-sm:text-base'
export const Input = ({ className, ...p }: ComponentProps<'input'>) => <input className={cn(control, 'h-11', className)} {...p} />
export const Textarea = ({ className, ...p }: ComponentProps<'textarea'>) => <textarea className={cn(control, 'min-h-22 resize-y py-2.5', className)} {...p} />
export const Select = ({ className, children, ...p }: ComponentProps<'select'>) => (
  <span className="relative block">
    <select className={cn(control, 'h-11 appearance-none pr-10', className)} {...p}>{children}</select>
    <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2 text-muted" />
  </span>
)

export function Field({ label, hint, error, optional, children, className }: { label: string; hint?: ReactNode; error?: string; optional?: boolean; children: ReactElement<{ id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean }>; className?: string }) {
  const id = useId()
  return (
    <div className={cn('grid content-start gap-1.5', className)}>
      <label htmlFor={id} className="text-[13.5px] font-semibold">{label}{optional && <span className="font-normal text-muted"> (optional)</span>}</label>
      {cloneElement(children, { id, 'aria-describedby': hint || error ? `${id}-h` : undefined, 'aria-invalid': !!error || undefined })}
      {(error || hint) && <p id={`${id}-h`} className={cn('text-[13px] leading-snug', error ? 'font-medium text-signal' : 'text-muted')}>{error || hint}</p>}
    </div>
  )
}

export const Switch = ({ className, ...p }: ComponentProps<typeof S.Root>) => (
  <S.Root className={cn('relative h-7 w-12 shrink-0 rounded-full bg-[color-mix(in_oklab,var(--ink)_22%,var(--surface))] transition-colors data-[state=checked]:bg-primary disabled:opacity-50', className)} {...p}>
    <S.Thumb className="block size-5.5 translate-x-[3px] rounded-full bg-white shadow transition-transform duration-200 data-[state=checked]:translate-x-[23px]" />
  </S.Root>
)
export const ToggleRow = ({ label, hint, ...p }: ComponentProps<typeof S.Root> & { label: string; hint?: string }) => {
  const id = useId()
  return <div className="flex items-center justify-between gap-6"><label htmlFor={id} className="grid cursor-pointer"><span className="font-semibold">{label}</span>{hint && <span className="text-[13px] text-muted">{hint}</span>}</label><Switch id={id} {...p} /></div>
}

/** Radio cards and segmented choices. Real radios underneath, so arrow keys work. */
export function Choice<T extends string | number>({ name, value, onChange, options, className, itemClass }: { name: string; value: T | null; onChange: (v: T) => void; options: { value: T; label: ReactNode; hint?: ReactNode; icon?: ReactNode }[]; className?: string; itemClass?: string }) {
  const id = useId()
  return (
    <div role="radiogroup" aria-label={name} className={cn('grid gap-2', className)}>
      {options.map(o => (
        <label key={o.value} className={cn('relative flex cursor-pointer items-center gap-3 rounded-[10px] border border-line bg-surface px-3.5 py-2.5 transition-colors hover:border-[color-mix(in_oklab,var(--line)_60%,var(--ink))] has-checked:border-primary has-checked:bg-primary-soft has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary', itemClass)}>
          <input type="radio" name={id} className="sr-only" checked={value === o.value} onChange={() => onChange(o.value)} />
          {o.icon && <span className="text-primary [&_svg]:size-5">{o.icon}</span>}
          <span className="grid min-w-0"><span className="font-semibold leading-snug">{o.label}</span>{o.hint && <span className="text-[13px] leading-snug text-muted">{o.hint}</span>}</span>
        </label>
      ))}
    </div>
  )
}
