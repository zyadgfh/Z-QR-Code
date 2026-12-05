/* Service Worker إشعارات الطلبات والتنبيهات (NOTIF-01) — Web Push بسيط بلا اعتماديات */
self.addEventListener('push', (event) => {
  let data = {};
  try {
    data = event.data ? event.data.json() : {};
  } catch (e) {
    data = { title: 'تنبيه جديد', body: '' };
  }
  event.waitUntil(
    Promise.all([
      self.registration.showNotification(data.title || 'تنبيه جديد', {
        body: data.body || '',
        tag: data.tag || undefined,
        renotify: !!data.tag,
        silent: false,
        vibrate: [200, 100, 200],
        data: { url: data.url || '/dash', event: data.event || null },
      }),
      self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
        for (const client of list) {
          try {
            client.postMessage({ type: 'qm-push-sound', event: data.event || null });
          } catch (e) {
            /* نافذة مغلقة */
          }
        }
      }),
    ])
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = (event.notification.data && event.notification.data.url) || '/dash';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if (client.url.includes(url) && 'focus' in client) return client.focus();
      }
      return self.clients.openWindow(url);
    })
  );
});
