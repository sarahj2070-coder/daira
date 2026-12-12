// عامل الخدمة: يحفظ واجهة التطبيق ليعمل مع الإنترنت الضعيف أو المنقطع
const V = 'daira-v17';
const SHELL = ['/', '/index.html', '/style.css', '/app.js', '/match.js', '/qr.js', '/icon.svg', '/icon-180.png', '/manifest.webmanifest', '/fonts/readex-ar.woff2', '/fonts/lalezar-ar.woff2'];
self.addEventListener('install', e => { e.waitUntil(caches.open(V).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))); self.skipWaiting(); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(k => Promise.all(k.filter(x => x !== V).map(x => caches.delete(x))))); self.clients.claim(); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.pathname.startsWith('/api/')) return; // البيانات يتولاها التطبيق نفسه
  if (u.pathname.startsWith('/photos/')) { // الصور لا تتغير: من الذاكرة أولًا
    e.respondWith(caches.open(V).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  // الواجهة: من الشبكة أولًا، ومن الذاكرة عند الانقطاع
  e.respondWith(fetch(e.request).then(r => { if (r.ok && u.origin === location.origin) caches.open(V).then(c => c.put(e.request, r.clone())); return r; })
    .catch(() => caches.match(e.request).then(r => r || caches.match('/index.html'))));
});

// الإشعارات الفورية
self.addEventListener('push', e => {
  let m = {}; try { m = e.data.json(); } catch { m = { title: 'دائرة', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(m.title || 'دائرة', { body: m.body || '', icon: '/icon.svg', badge: '/icon.svg', dir: 'rtl', lang: 'ar', data: { url: m.url || '/#inbox' } }));
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = e.notification.data?.url || '/';
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => { for (const c of cs) { c.navigate(url); return c.focus(); } return clients.openWindow(url); }));
});
