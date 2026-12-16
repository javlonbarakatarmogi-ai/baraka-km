// BARAKA KM — service worker.
// 1) Telefon/planshet/kompyuterga push kelganda bildirishnoma ko'rsatadi (ilova yopiq bo'lsa ham).
// 2) Bildirishnoma bosilganda ilovani ochadi.
// Ma'lumotlar keshlanmaydi: so'rovlar har doim serverdan yangi olinadi.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    // Xabar matni push ichida emas — serverdan olamiz (qurilma obuna manzili orqali)
    let items = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const res = await fetch('/api/push/pending', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub && sub.endpoint }),
      });
      items = await res.json();
    } catch { /* tarmoq yo'q — umumiy xabar ko'rsatamiz */ }

    // Ilova ochiq va ko'rinib turgan bo'lsa — u o'zi ovoz va xabar beradi, takrorlamaymiz.
    // iPhone/iPad bundan mustasno: u yerda har bir push bildirishnoma ko'rsatishi shart, aks holda
    // iOS bir necha «jim» pushdan keyin obunani bekor qiladi va bildirishnomalar butunlay to'xtaydi.
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (!/iPhone|iPad|iPod/.test(self.navigator.userAgent) && windows.some((w) => w.visibilityState === 'visible')) return;

    if (!items.length) items = [{ title: 'BARAKA KM', body: 'Yangi xabar bor', request_id: null }];
    for (const n of items.reverse()) {
      await self.registration.showNotification(n.title, {
        body: n.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-96.png',
        tag: n.request_id ? `req-${n.request_id}` : `km-${n.id || Date.now()}`, // renotify uchun tag shart
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: '/' },
      });
    }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    if (windows.length) return windows[0].focus();
    return self.clients.openWindow('/');
  })());
});
