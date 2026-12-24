import { X } from 'lucide-react'
import { Dialog as D, DropdownMenu as M, Tabs as T } from 'radix-ui'
import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** Centred dialog on desktop, bottom sheet on phones. */
export function Dialog({ open, onOpenChange, title, description, children, wide }: { open: boolean; onOpenChange: (o: boolean) => void; title: string; description?: ReactNode; children: ReactNode; wide?: boolean }) {
  return (
    <D.Root open={open} onOpenChange={onOpenChange}>
      <D.Portal>
        <D.Overlay className="fixed inset-0 z-50 bg-[#04100c]/55 [animation:fade-in_.18s]" />
        <D.Content aria-describedby={undefined} className={cn('fixed z-50 max-h-[92dvh] w-full overflow-y-auto bg-surface p-6 shadow-2xl outline-none [animation:pop-in_.22s_cubic-bezier(.2,.8,.2,1)] max-sm:inset-x-0 max-sm:bottom-0 max-sm:rounded-t-3xl max-sm:pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:inset-0 sm:m-auto sm:h-fit sm:rounded-2xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-md')}>
          <div className="mb-5 flex items-start justify-between gap-4">
            <div><D.Title className="display text-2xl">{title}</D.Title>{description && <div className="mt-1.5 text-muted">{description}</div>}</div>
            <D.Close className="-mr-2 -mt-1 grid size-9 shrink-0 place-items-center rounded-lg text-muted hover:bg-sunken hover:text-ink" aria-label="Close"><X className="size-5" /></D.Close>
          </div>
          {children}
        </D.Content>
      </D.Portal>
    </D.Root>
  )
}

export const Menu = M.Root, MenuTrigger = M.Trigger
export const MenuContent = ({ className, ...p }: ComponentProps<typeof M.Content>) => <M.Portal><M.Content sideOffset={8} align="end" className={cn('z-50 min-w-56 rounded-xl border border-line bg-surface p-1.5 shadow-xl [animation:pop-in_.16s]', className)} {...p} /></M.Portal>
export const MenuItem = ({ className, ...p }: ComponentProps<typeof M.Item>) => <M.Item className={cn('flex cursor-pointer select-none items-center gap-2.5 rounded-lg px-3 py-2 text-[14.5px] font-medium outline-none data-highlighted:bg-sunken [&_svg]:size-4.5 [&_svg]:text-muted', className)} {...p} />
export const MenuSeparator = () => <M.Separator className="my-1.5 h-px bg-line" />

export const Tabs = T.Root, TabsContent = T.Content
export const TabsList = ({ className, ...p }: ComponentProps<typeof T.List>) => <T.List className={cn('no-scrollbar flex gap-1 overflow-x-auto rounded-xl bg-sunken p-1', className)} {...p} />
export const TabsTrigger = ({ className, ...p }: ComponentProps<typeof T.Trigger>) => <T.Trigger className={cn('h-9 flex-1 whitespace-nowrap rounded-lg px-4 text-[14px] font-semibold text-muted transition-colors hover:text-ink data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-sm', className)} {...p} />
