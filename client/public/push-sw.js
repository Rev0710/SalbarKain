/* Phone alerts for SalbarKain. Loaded into the app's service worker (see
   vite.config.js, workbox.importScripts). Shows each alert, sets the number on
   the app icon, and opens the right page when the alert is tapped. */
self.addEventListener('push', (event) => {
  let data = {};
  try { data = event.data ? event.data.json() : {}; } catch { data = { title: 'SalbarKain', body: event.data ? event.data.text() : '' }; }
  const title = data.title || 'SalbarKain';
  const url = typeof data.url === 'string' && data.url.startsWith('/') ? data.url : '/';
  const tasks = [
    self.registration.showNotification(title, {
      body: data.body || '',
      icon: '/icons/icon-192.png',
      badge: '/icons/badge-96.png',
      tag: data.tag || 'salbarkain',
      renotify: true,
      data: { url },
    }),
    // Tell open tabs to refresh their counts straight away.
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
      windows.forEach((client) => client.postMessage({ type: 'salbarkain:inbox-changed' }));
    }),
  ];
  // The number on the app icon, like a chat app (installed app only, where supported).
  if (Number.isInteger(data.badge) && self.navigator && 'setAppBadge' in self.navigator) {
    tasks.push(data.badge > 0 ? self.navigator.setAppBadge(data.badge).catch(() => {}) : self.navigator.clearAppBadge().catch(() => {}));
  }
  event.waitUntil(Promise.all(tasks));
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) {
      // The open app moves to the page itself, without a reload.
      open.postMessage({ type: 'salbarkain:navigate', url: event.notification.data?.url || '/' });
      return open.focus().catch(() => null);
    }
    return self.clients.openWindow(target);
  }));
});
