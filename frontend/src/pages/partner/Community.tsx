import { useInfiniteQuery } from '@tanstack/react-query'
import { Copy, Crown, Gift, Heart, Megaphone, MessageCircle, Pin, Share2, Trash2, Trophy } from 'lucide-react'
import { motion } from 'motion/react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { useSearchParams } from 'react-router'
import { toast } from 'sonner'
import { PageHead } from '@/components/shell'
import { Avatar, Badge, Card, CardTitle, Empty, Failed, Loading } from '@/components/ui/bits'
import { Button } from '@/components/ui/button'
import { Choice, Input, Textarea } from '@/components/ui/form'
import { Dialog, Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/overlay'
import { api, type ApiError } from '@/lib/api'
import { useAction, useApi, useConfig } from '@/lib/hooks'
import { ago, cn, day, plural, taka, when } from '@/lib/utils'

interface Post { id: number; kind: 'post' | 'announcement'; body: string; is_pinned: boolean; created_at: string; author: string; by_staff: boolean; mine: boolean; likes: number; liked: boolean; comments: number }
type Standing = { name: string; score: number; rank: number; me: boolean; deliveries?: number }
export interface Competition { id: number; title: string; metric: 'earnings' | 'deliveries'; starts_at: string; ends_at: string; prizes: number[]; status: 'active' | 'finished'; standings: Standing[] }

function Comments({ id }: { id: number }) {
  const q = useApi<{ id: number; body: string; created_at: string; author: string }[]>(['comments', id], `/community/posts/${id}/comments`), [t, setT] = useState('')
  const add = useAction(() => api.post(`/community/posts/${id}/comments`, { body: t }), { refresh: ['comments', 'feed'], onDone: () => setT('') })
  return (
    <div className="mt-4 grid gap-3 border-t border-line pt-4">{q.data?.map(c => <div key={c.id} className="flex gap-3"><Avatar name={c.author} className="size-8 text-[12px]" /><div className="min-w-0 rounded-2xl rounded-tl-md bg-sunken px-3.5 py-2"><p className="text-[13px]"><strong>{c.author}</strong> <span className="text-muted">{ago(c.created_at)}</span></p><p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{c.body}</p></div></div>)}
      <form className="flex gap-2" onSubmit={(e: FormEvent) => { e.preventDefault(); if (t.trim()) add.mutate() }}><Input aria-label="Write a comment" placeholder="Write a comment" value={t} maxLength={500} onChange={e => setT(e.target.value)} /><Button type="submit" variant="outline" busy={add.isPending} disabled={!t.trim()}>Reply</Button></form></div>
  )
}
function PostCard({ p, admin }: { p: Post; admin?: boolean }) {
  const [open, setOpen] = useState(false), [sure, setSure] = useState(false)
  const like = useAction(() => api.post(`/community/posts/${p.id}/like`), { refresh: ['feed'] }), del = useAction(() => api.del(`/community/posts/${p.id}`), { refresh: ['feed'], done: 'Post removed', onDone: () => setSure(false) }), pin = useAction(() => api.post(`/admin/posts/${p.id}/pin`, { active: !p.is_pinned }), { refresh: ['feed'] })
  const liked = like.isPending ? !p.liked : p.liked, likes = p.likes + (like.isPending ? (p.liked ? -1 : 1) : 0), news = p.kind === 'announcement', act = 'flex h-9 items-center gap-2 rounded-lg px-2.5 text-[14px] font-semibold text-muted hover:bg-sunken hover:text-ink'
  return (
    <Card className={cn(news && 'border-transparent bg-marigold-soft text-marigold-ink')}>
      <div className="flex items-start gap-3">{news ? <span className="grid size-10 shrink-0 place-items-center rounded-full bg-marigold text-on-marigold"><Megaphone className="size-5" /></span> : <Avatar name={p.author} />}<div className="min-w-0 flex-1"><p className="flex flex-wrap items-center gap-2 font-semibold">{news ? 'Campus Delivery team' : p.author}{p.by_staff && !news && <Badge tone="money">Team</Badge>}{p.is_pinned && <Pin className="size-3.5" aria-label="Pinned" />}</p><p className={cn('text-[13px]', !news && 'text-muted')}>{ago(p.created_at)}</p></div>
        {admin && <button type="button" className={act} onClick={() => pin.mutate()}>{p.is_pinned ? 'Unpin' : 'Pin'}</button>}{(p.mine || admin) && <button type="button" aria-label="Remove this post" onClick={() => setSure(true)} className={act}><Trash2 className="size-4" /></button>}</div>
      <p className="mt-3 whitespace-pre-wrap [overflow-wrap:anywhere]">{p.body}</p>
      <div className="-ml-2.5 mt-3 flex gap-1"><button type="button" aria-pressed={liked} onClick={() => !like.isPending && like.mutate()} className={cn(act, liked && 'text-signal')}><motion.span key={String(liked)} initial={{ scale: liked ? .5 : 1 }} animate={{ scale: 1 }} transition={{ type: 'spring', stiffness: 600, damping: 14 }}><Heart className={cn('size-4.5', liked && 'fill-current')} /></motion.span>{likes}<span className="sr-only"> likes</span></button><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={act}><MessageCircle className="size-4.5" />{p.comments}<span className="sr-only"> comments</span></button></div>
      {open && <Comments id={p.id} />}
      <Dialog open={sure} onOpenChange={setSure} title="Remove this post?" description="It disappears for everyone."><Button variant="danger" className="w-full" busy={del.isPending} onClick={() => del.mutate()}>Remove post</Button></Dialog>
    </Card>
  )
}
export function Feed({ admin }: { admin?: boolean }) {
  const q = useInfiniteQuery<Post[], ApiError>({ queryKey: ['feed'], queryFn: ({ pageParam }) => api.get(`/community/feed${pageParam ? `?before=${pageParam}` : ''}`), initialPageParam: 0, getNextPageParam: p => (p.length === 20 ? p[19].id : undefined) }), [t, setT] = useState('')
  const post = useAction(() => api.post('/community/posts', { body: t }), { refresh: ['feed'], onDone: () => setT('') }), posts = q.data?.pages.flat()
  return (
    <div className="grid gap-4">
      {!admin && <Card><form onSubmit={e => { e.preventDefault(); post.mutate() }}><Textarea aria-label="Write a post" value={t} maxLength={2000} onChange={e => setT(e.target.value)} placeholder="Share a shortcut, a warning about a closed staircase, a good story…" className="border-transparent bg-sunken" /><div className="mt-3 flex justify-end"><Button type="submit" busy={post.isPending} disabled={!t.trim()}>Post</Button></div></form></Card>}
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !posts ? <Loading rows={3} h="h-36" /> : posts.length ? posts.map(p => <PostCard key={p.id} p={p} admin={admin} />) : <Empty icon={MessageCircle} title="Quiet in here">Be the first to say something.</Empty>}
      {q.hasNextPage && <Button variant="outline" busy={q.isFetchingNextPage} onClick={() => q.fetchNextPage()}>Older posts</Button>}
    </div>
  )
}

const score = (m: string, n: number) => (m === 'earnings' ? taka(n, 0) : plural(n, 'delivery', 'deliveries'))
/** First three on a podium, everyone else in a list. */
function Leaderboard() {
  const [p, setP] = useState<'week' | 'month' | 'all'>('month'), q = useApi<Standing[]>(['leaderboard', p], `/community/leaderboard?period=${p}`), top = q.data?.slice(0, 3) ?? [], order = [1, 0, 2].filter(i => top[i])
  return (
    <div><Choice name="Period" value={p} onChange={setP} className="mb-8 w-full max-w-md grid-cols-3" itemClass="justify-center py-1.5 text-center text-[14px]" options={[{ value: 'week', label: '7 days' }, { value: 'month', label: 'This month' }, { value: 'all', label: 'All time' }]} />
      {q.error ? <Failed error={q.error} retry={q.refetch} /> : !q.data ? <Loading rows={4} h="h-14" /> : !top.length ? <Empty icon={Crown} title="No deliveries in this period">Finish one and the top spot is yours.</Empty> : <>
        <div key={p} className="mx-auto flex max-w-xl items-end justify-center gap-3">{order.map(i => <motion.div key={i} initial={{ opacity: 0, y: 40 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: (2 - i) * .1, type: 'spring', stiffness: 200, damping: 22 }} className="grid min-w-0 flex-1 justify-items-center text-center">{i === 0 && <Crown className="mb-1.5 size-7 fill-marigold text-marigold" />}<Avatar name={top[i].name} className={cn(i === 0 ? 'size-18 text-2xl' : 'size-14 text-lg', top[i].me && 'ring-3 ring-primary')} /><p className="mt-2 w-full truncate font-semibold">{top[i].me ? 'You' : top[i].name.split(' ')[0]}</p><p className="mb-3 text-[13px] text-muted">{plural(top[i].deliveries!, 'job')}</p><div className={cn('grid w-full place-items-center rounded-t-2xl', ['h-36 bg-marigold text-on-marigold', 'h-26 bg-primary-soft text-primary', 'h-20 bg-sunken'][i])}><span><span className="figure block text-[1.7rem]">{taka(top[i].score, 0)}</span><span className="mt-1 block text-[13px] font-semibold">{['1st', '2nd', '3rd'][i]}</span></span></div></motion.div>)}</div>
        {q.data.length > 3 && <ol className="mx-auto mt-6 max-w-xl divide-y divide-line border-y border-line">{q.data.slice(3).map(r => <li key={r.rank + r.name} className={cn('flex items-center gap-4 px-2 py-3', r.me && 'bg-primary-soft')}><span className="figure w-8 text-center text-lg text-muted">{r.rank}</span><Avatar name={r.name} className="size-9" /><span className="min-w-0 flex-1 truncate font-semibold">{r.me ? 'You' : r.name}</span><span className="text-[14px] text-muted">{plural(r.deliveries!, 'job')}</span><span className="w-20 text-right font-semibold tnum">{taka(r.score, 0)}</span></li>)}</ol>}</>}
    </div>
  )
}
export function Competitions({ action }: { action?: (c: Competition) => ReactNode }) {
  const q = useApi<Competition[]>(['competitions'], '/community/competitions')
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={2} h="h-52" />
  if (!q.data.length) return <Empty icon={Trophy} title="No competitions yet">When the team starts one, it shows here with its prizes and live standings.</Empty>
  return <div className="grid items-start gap-5 md:grid-cols-2">{q.data.map(c => <Card key={c.id}><div className="flex items-start justify-between gap-3"><div><h3 className="display text-2xl">{c.title}</h3><p className="mt-1.5 text-[14px] text-muted">{c.metric === 'earnings' ? 'Highest earnings' : 'Most deliveries'}, {day(c.starts_at)} to {when(c.ends_at)}</p></div><Badge tone={c.status === 'active' ? 'solid' : 'neutral'}>{c.status === 'active' ? 'Live' : 'Finished'}</Badge></div>
    <ul className="mt-5 flex flex-wrap gap-2">{c.prizes.map((p, i) => <li key={i} className="rounded-lg bg-marigold-soft px-3 py-1.5 text-[14px] font-semibold text-marigold-ink">{['1st', '2nd', '3rd'][i] ?? `${i + 1}th`} {taka(p, 0)}</li>)}</ul>
    <ol className="mt-5 grid gap-1">{c.standings.length ? c.standings.map(s => <li key={s.rank + s.name} className={cn('flex items-center gap-3 rounded-lg px-2 py-1.5', s.me && 'bg-primary-soft font-semibold')}><span className="figure w-6 text-muted">{s.rank}</span><span className="flex-1 truncate">{s.me ? 'You' : s.name}</span><span className="tnum">{score(c.metric, s.score)}</span></li>) : <li className="text-muted">Nobody has scored yet.</li>}</ol>{action?.(c)}</Card>)}</div>
}
function Referrals() {
  const q = useApi<{ code: string; referrer_bonus: number; referee_bonus: number; referral_deliveries: number; friends: { name: string; status: 'pending' | 'rewarded'; completed: number; created_at: string }[] }>(['referrals'], '/community/referrals')
  if (q.error) return <Failed error={q.error} retry={q.refetch} />
  if (!q.data) return <Loading rows={2} h="h-40" />
  const r = q.data, text = `Deliver on campus and get paid between classes. Join UIU Campus Delivery with my code ${r.code}: ${location.origin}/app/deliver`
  const share = () => (navigator.share ? navigator.share({ text }).catch(() => {}) : navigator.clipboard.writeText(text).then(() => toast.success('Invitation copied'), () => toast.error('Copying was blocked. Share the code instead.')))
  return (
    <div className="grid items-start gap-6 lg:grid-cols-2">
      <section className="rounded-[20px] bg-marigold p-7 text-on-marigold"><Gift className="size-8" /><h2 className="display mt-4 text-4xl">Bring a friend, get {taka(r.referrer_bonus, 0)}</h2><p className="mt-3 max-w-[42ch]">They get {taka(r.referee_bonus, 0)} too. Both are paid once your friend finishes {plural(r.referral_deliveries, 'delivery', 'deliveries')}.</p><p className="figure mt-7 select-all text-5xl tracking-[.06em]">{r.code}</p><div className="mt-6 flex flex-wrap gap-2.5"><Button className="bg-on-marigold text-marigold hover:bg-black" onClick={share}><Share2 />Share invitation</Button><Button variant="ghost" className="text-on-marigold hover:bg-black/10" onClick={() => navigator.clipboard.writeText(r.code).then(() => toast.success('Code copied'))}><Copy />Copy code</Button></div></section>
      <Card><CardTitle>Your friends</CardTitle>{r.friends.length ? <ul className="grid gap-4">{r.friends.map(f => <li key={f.name + f.created_at} className="flex items-center gap-3"><Avatar name={f.name} /><span className="min-w-0 flex-1"><span className="block truncate font-semibold">{f.name}</span><span className="block text-[13px] text-muted">{f.status === 'rewarded' ? 'Reward paid' : `${Math.min(f.completed, r.referral_deliveries)} of ${r.referral_deliveries} deliveries`}</span></span>{f.status === 'rewarded' ? <Badge tone="go">{taka(r.referrer_bonus, 0)}</Badge> : <span className="h-2 w-20 overflow-hidden rounded-full bg-sunken"><span className="block h-full bg-primary" style={{ width: `${Math.min(1, f.completed / r.referral_deliveries) * 100}%` }} /></span>}</li>)}</ul> : <p className="text-muted">Nobody has used your code yet.</p>}</Card>
    </div>
  )
}
function Handbook() {
  const c = useConfig().data
  const parts: [string, ReactNode][] = [
    ['Before you accept', <>Read the whole ticket: the route, the stairs and the size. If you are unsure, hold the job for a moment. Giving a job back later costs you reliability.</>],
    ['At the pickup', <>Look at the item before you enter the code. If it is damaged, leaking, or something we do not carry, do not take it. Give the job back and say why.</>],
    ['The two codes', <>The sender shares the pickup code. The recipient shares a different code at the door. Never ask for a code by message before you arrive, and never accept one “to save time”. Matching codes too early gets an account reviewed.</>],
    ['At the door', <>Enter the code first, then hand over. If the recipient is missing, call them, wait a few minutes, then use “I can’t deliver this”. Keep the item safe until operations reply.</>],
    ['Getting paid', <>{c ? `You keep ${100 - c.commission_pct}% of the price. ` : ''}The reward is added when the sender confirms{c ? `, or by itself after ${c.auto_confirm_minutes} minutes. It clears after ${c.hold_hours} hours.` : '.'}</>],
    ['Stay safe', <>Walk, don’t run on the stairs. Never carry cash, medicine, exam papers or anything you would not open in front of security. Class comes first.</>],
  ]
  return <div className="mx-auto grid max-w-3xl gap-8">{parts.map(([t, b]) => <section key={t} className="grid gap-2 border-t border-line pt-6 sm:grid-cols-[200px_1fr] sm:gap-8"><h2 className="display text-xl">{t}</h2><p className="text-[16px]">{b}</p></section>)}</div>
}
export function CommunityPage() {
  const [q, setQ] = useSearchParams(), tab = q.get('tab') ?? 'feed'
  return (
    <><PageHead title="Community" />
      <Tabs value={tab} onValueChange={t => setQ(t === 'feed' ? {} : { tab: t }, { replace: true })}><TabsList className="mb-7 max-w-3xl">{[['feed', 'Feed'], ['leaderboard', 'Leaderboard'], ['competitions', 'Competitions'], ['referrals', 'Invite friends'], ['handbook', 'Handbook']].map(([v, l]) => <TabsTrigger key={v} value={v}>{l}</TabsTrigger>)}</TabsList>
        <TabsContent value="feed" className="mx-auto max-w-2xl"><Feed /></TabsContent><TabsContent value="leaderboard"><Leaderboard /></TabsContent><TabsContent value="competitions"><Competitions /></TabsContent><TabsContent value="referrals"><Referrals /></TabsContent><TabsContent value="handbook"><Handbook /></TabsContent></Tabs></>
  )
}
