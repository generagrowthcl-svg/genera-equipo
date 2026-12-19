const CACHE = 'genera-equipo-v4';
const STATIC = ['/manifest.json', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(STATIC)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET') return;
  if (e.request.destination === 'document' || e.request.url.endsWith('.html')) {
    e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
    return;
  }
  e.respondWith(caches.match(e.request).then(r => r || fetch(e.request)));
});

self.addEventListener('push', e => {
  let data = {};
  try { data = e.data?.json() || {}; } catch {}
  const jobs = [self.registration.showNotification(data.title || 'Genera · Equipo', {
    body: data.body || '',
    icon: '/icon-192.png',
    badge: '/favicon.png',
    tag: data.tag || 'genera',
    renotify: true,            // vuelve a sonar aunque reemplace un aviso anterior
    requireInteraction: true,  // no desaparece sola (Android y computador)
    vibrate: [400, 150, 400, 150, 800],
    data: { url: data.url || '/' }
  })];
  if (Number.isInteger(data.badge) && self.navigator.setAppBadge) {
    jobs.push((data.badge ? self.navigator.setAppBadge(data.badge) : self.navigator.clearAppBadge()).catch(() => {}));
  }
  e.waitUntil(Promise.all(jobs));
});

self.addEventListener('notificationclick', e => {
  e.notification.close();
  const url = new URL(e.notification.data?.url || '/', self.location.origin);
  e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(cs => {
    const c = cs.find(c => new URL(c.url).origin === self.location.origin);
    if (c) {
      c.postMessage({ type: 'abrir-tarea', id: url.searchParams.get('tarea') });
      return c.focus();
    }
    return clients.openWindow(url.href);
  }));
});
