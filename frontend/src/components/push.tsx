import { BellRing, Share, SquarePlus, X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useAction, useMe } from '@/lib/hooks'
import { sendTest, setNewJobs, turnOff, turnOn, usePush } from '@/lib/push'
import { cn } from '@/lib/utils'
import { Card, CardTitle } from './ui/bits'
import { Button } from './ui/button'
import { ToggleRow } from './ui/form'

const useSwitch = () => { const me = useMe().data!; return useAction((on: boolean) => (on ? turnOn(me.id) : turnOff().then(() => false)), { done: undefined }) }
const Install = () => <ol className="mt-3 grid gap-2.5 font-medium"><li className="flex items-center gap-3"><Share className="size-5 shrink-0 text-primary" />In Safari, tap Share</li><li className="flex items-center gap-3"><SquarePlus className="size-5 shrink-0 text-primary" />Choose Add to Home Screen</li><li className="flex items-center gap-3"><BellRing className="size-5 shrink-0 text-primary" />Open Campus from there and turn this on</li></ol>

/** The switch for this browser, with what to do when the browser stands in the way. */
export function PushCard({ jobs }: { jobs?: boolean }) {
  const { state, newJobs } = usePush(), flip = useSwitch(), pick = useAction(setNewJobs), test = useAction(sendTest, { done: 'Sent. It should appear in a few seconds.' })
  const on = flip.isPending ? flip.variables : state === 'on'
  return (
    <Card id="notifications"><CardTitle>Phone notifications</CardTitle>
      {state === 'unsupported' ? <p className="text-muted">This browser cannot show notifications. Chrome, Edge, Firefox and Safari can.</p>
        : state === 'install' ? <><p className="text-muted">On an iPhone or iPad, notifications work once the site is on your Home Screen.</p><Install /></>
        : state === 'blocked' ? <p className="text-muted">Notifications are blocked for this site. Open the site settings next to the address, allow notifications, then reload this page.</p>
        : <div className="grid gap-5">
          <ToggleRow label="Notify me on this device" hint={jobs ? 'Offers, messages and updates, even with the page closed' : 'Delivery updates and messages, even with the page closed'} checked={on} disabled={flip.isPending || state === 'loading'} onCheckedChange={v => flip.mutate(v)} />
          {state === 'on' && jobs && <ToggleRow label="New jobs on campus" hint="While you are online. Direct offers always come through." checked={pick.isPending ? pick.variables : newJobs} disabled={pick.isPending} onCheckedChange={v => pick.mutate(v)} />}
          {state === 'on' && <Button variant="outline" size="sm" className="justify-self-start" busy={test.isPending} onClick={() => test.mutate()}>Send a test</Button>}
        </div>}
    </Card>
  )
}

const HIDE = 'cd.push-later'
/** Offered once, at a moment when an alert would clearly help. */
export function PushNudge({ children, className }: { children: ReactNode; className?: string }) {
  const { state } = usePush(), flip = useSwitch(), [hidden, hide] = useState(() => localStorage.getItem(HIDE) === '1'), [how, setHow] = useState(false)
  if (hidden || (state !== 'off' && state !== 'install')) return null
  const later = () => { localStorage.setItem(HIDE, '1'); hide(true) }
  return (
    <aside className={cn('flex flex-wrap items-center gap-x-4 gap-y-3 rounded-card bg-marigold-soft p-4 text-marigold-ink', className)} aria-label="Phone notifications">
      <BellRing className="size-5 shrink-0" /><p className="min-w-[14rem] flex-1 font-medium">{children}</p>
      <div className="flex items-center gap-1"><Button variant="marigold" size="sm" busy={flip.isPending} onClick={() => (state === 'install' ? setHow(!how) : flip.mutate(true))}>{state === 'install' ? 'Show me how' : 'Turn on'}</Button><Button variant="ghost" size="icon" aria-label="Not now" className="text-marigold-ink" onClick={later}><X /></Button></div>
      {how && <div className="basis-full"><Install /></div>}
    </aside>
  )
}
