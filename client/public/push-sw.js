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
      // Buttons such as "On my way", "Need more time", "Can't make it" (where the phone supports them).
      actions: Array.isArray(data.actions) ? data.actions.slice(0, 3).map((a) => ({ action: String(a.action), title: String(a.title) })) : [],
      data: { url, actionUrls: Array.isArray(data.actions) ? Object.fromEntries(data.actions.filter((a) => typeof a.url === 'string' && a.url.startsWith('/')).map((a) => [String(a.action), a.url])) : {} },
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
  // A tapped button opens its own page (for example the pass with "Need more time").
  const path = (event.action && event.notification.data?.actionUrls?.[event.action]) || event.notification.data?.url || '/';
  const target = new URL(path, self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    const open = windows.find((client) => new URL(client.url).origin === self.location.origin);
    if (open) {
      // The open app moves to the page itself, without a reload.
      open.postMessage({ type: 'salbarkain:navigate', url: path });
      return open.focus().catch(() => null);
    }
    return self.clients.openWindow(target);
  }));
});
