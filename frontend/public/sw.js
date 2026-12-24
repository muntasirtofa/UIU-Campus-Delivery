// Shows phone notifications and opens the right page when one is tapped. It does not cache anything.
addEventListener('install', () => skipWaiting())
addEventListener('activate', e => e.waitUntil(clients.claim()))

const windows = () => clients.matchAll({ type: 'window', includeUncontrolled: true }).then(all => all.filter(c => c.url.startsWith(registration.scope)))
// Safari cancels the subscription of a site that receives a message without showing it.
const mustShow = /Safari/.test(navigator.userAgent) && !/Chrom|Edg/.test(navigator.userAgent)

addEventListener('push', e => e.waitUntil((async () => {
  let m
  try { m = e.data.json() } catch { return }
  // Someone looking at the app already sees the update there.
  if (!mustShow && m.tag !== 'test' && (await windows()).some(c => c.visibilityState === 'visible')) return
  await registration.showNotification(m.title, { body: m.body, tag: m.tag, renotify: true, icon: 'icon-192.png', badge: 'badge-96.png', data: { link: m.link } })
})()))

addEventListener('notificationclick', e => {
  e.notification.close()
  e.waitUntil((async () => {
    const link = String(e.notification.data?.link ?? '/app'), url = new URL('.' + link, registration.scope).href
    if (!url.startsWith(registration.scope)) return
    const all = await windows(), open = all.find(c => c.visibilityState === 'visible') ?? all[0]
    if (!open) return clients.openWindow(url)
    open.postMessage({ open: link })
    return open.focus()
  })())
})
