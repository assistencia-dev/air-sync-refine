self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text?.() ?? "" }; }
  const title = payload.title || "Novidade da DBS Air";
  const options = {
    body: payload.body || "Você tem uma nova comunicação da DBS Air.",
    icon: "/pwa-icon-192.svg",
    badge: "/pwa-icon-192.svg",
    data: { url: payload.url || "/site" },
    tag: payload.tag || "dbs-relationship",
    renotify: false,
  };
  event.waitUntil(self.registration.showNotification(title, options));
});
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "/site", self.location.origin).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url === target);
    if (existing) return existing.focus();
    return self.clients.openWindow(target);
  })());
});
