// BARAKA KM — mobil test ilovaning service worker'i (test workerda /sw.js shu fayl).
// Telefonga push kelganda — ilova yopiq bo'lsa ham, ochiq bo'lsa ham — tizim bildirishnomasini ko'rsatadi
// (Instagram va boshqa ilovalardagi kabi). Bosilganda kerakli so'rov ochiladi.

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
  event.waitUntil((async () => {
    let items = [];
    try {
      const sub = await self.registration.pushManager.getSubscription();
      const res = await fetch('/api/push/pending', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint: sub && sub.endpoint }),
      });
      items = await res.json();
    } catch { /* tarmoq yo'q — umumiy xabar */ }
    if (!Array.isArray(items) || !items.length) items = [{ title: 'BARAKA KM', body: 'Yangi xabar bor', request_id: null }];
    // iPhone push'ni faqat har safar bildirishnoma ko'rsatilsa qabul qiladi — shuning uchun doim ko'rsatamiz
    for (const n of items.reverse()) {
      await self.registration.showNotification(n.title, {
        body: n.body,
        icon: '/icons/icon-192.png',
        badge: '/icons/icon-96.png',
        tag: n.id ? `km-${n.id}` : `km-${Date.now()}`,
        renotify: true,
        vibrate: [200, 100, 200],
        data: { url: n.request_id ? `/#r${n.request_id}` : '/' },
      });
    }
    try { if (self.navigator.setAppBadge) await self.navigator.setAppBadge(items.length); } catch { /* */ }
  })());
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
    for (const w of windows) {
      w.postMessage({ open: url });
      return w.focus();
    }
    return self.clients.openWindow(url);
  })());
});
