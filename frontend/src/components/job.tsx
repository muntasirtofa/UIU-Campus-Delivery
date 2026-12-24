import { BookOpen, Cpu, FileText, Footprints, Package, PencilRuler, Shirt, Timer, UtensilsCrossed, Zap, type LucideIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import type { Category, Delivery, Size, Status } from '@/lib/types'
import { cn, floorName, taka } from '@/lib/utils'
import { RouteStops } from './brand'
import { Badge } from './ui/bits'

export const CATEGORIES: Record<Category, { label: string; icon: LucideIcon }> = {
  document: { label: 'Documents', icon: FileText }, book: { label: 'Books', icon: BookOpen }, stationery: { label: 'Stationery', icon: PencilRuler }, food: { label: 'Food', icon: UtensilsCrossed },
  electronics: { label: 'Electronics', icon: Cpu }, clothing: { label: 'Clothing', icon: Shirt }, other: { label: 'Something else', icon: Package },
}
export const SIZES: { value: Size; label: string; hint: string }[] = [
  { value: 'envelope', label: 'Envelope', hint: 'Papers, a card' }, { value: 'small', label: 'Small', hint: 'Fits in one hand' }, { value: 'medium', label: 'Medium', hint: 'Fits in a backpack' }, { value: 'large', label: 'Large', hint: 'Needs both arms' },
]
export const STATUS: Record<Status, { label: string; tone: 'neutral' | 'go' | 'money' | 'alert' | 'solid' }> = {
  scheduled: { label: 'Scheduled', tone: 'neutral' }, open: { label: 'Finding a partner', tone: 'money' }, assigned: { label: 'Heading to pickup', tone: 'go' }, at_pickup: { label: 'At pickup', tone: 'go' }, in_transit: { label: 'On the way', tone: 'go' }, at_dropoff: { label: 'At the door', tone: 'go' },
  delivered: { label: 'Delivered', tone: 'solid' }, completed: { label: 'Complete', tone: 'go' }, cancelled: { label: 'Cancelled', tone: 'neutral' }, expired: { label: 'No partner found', tone: 'neutral' }, failed: { label: 'Could not deliver', tone: 'alert' }, disputed: { label: 'In dispute', tone: 'alert' }, refunded: { label: 'Refunded', tone: 'neutral' },
}
export const StatusBadge = ({ status }: { status: Status }) => <Badge tone={STATUS[status].tone}>{STATUS[status].label}</Badge>
export const EFFORT = ['', 'Easy walk', 'Some stairs', 'Real workout']

const hint = (s: { indoor: boolean; floor: number; room?: string | null }) => (s.indoor ? [floorName(s.floor), s.room].filter(Boolean).join(', ') : undefined)
type Ticket = Pick<Delivery, 'pickup' | 'dropoff' | 'category' | 'description' | 'distance_m' | 'eta_minutes' | 'difficulty' | 'priority'>

/** A job as a paper ticket: route on the left, money on the stub. */
export function Waybill({ job, amount, amountLabel, badge, actions, className, note }: { job: Ticket; amount: number; amountLabel: string; badge?: ReactNode; actions?: ReactNode; note?: ReactNode; className?: string }) {
  const C = CATEGORIES[job.category]
  return (
    <article className={cn('waybill', className)}>
      <div className="waybill-in flex">
        <div className="min-w-0 flex-1 p-4 sm:p-5">
          <div className="mb-3.5 flex flex-wrap items-center gap-x-2.5 gap-y-1.5"><C.icon className="size-4.5 shrink-0 text-primary" aria-label={C.label} /><h3 className="min-w-0 truncate font-semibold">{job.description}</h3>
            {job.priority !== 'normal' && <Badge tone={job.priority === 'urgent' ? 'alert' : 'money'}><Zap />{job.priority === 'urgent' ? 'Urgent' : 'Express'}</Badge>}{badge}</div>
          <RouteStops from={job.pickup.name} fromHint={hint(job.pickup)} to={job.dropoff.name} toHint={hint(job.dropoff)} />
          <ul className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted tnum">
            <li className="flex items-center gap-1.5"><Footprints className="size-3.5" />{job.distance_m} m</li><li className="flex items-center gap-1.5"><Timer className="size-3.5" />{job.eta_minutes} min</li><li>{EFFORT[job.difficulty]}</li>
          </ul>
          {note}
        </div>
        <span className="perforation my-4" aria-hidden />
        <div className="flex w-[127px] shrink-0 flex-col items-center justify-center gap-3 px-2.5 py-4 text-center">
          <div><p className="figure text-[2rem]">{taka(amount)}</p><p className="mt-1 text-[12.5px] text-muted">{amountLabel}</p></div>{actions}
        </div>
      </div>
    </article>
  )
}
