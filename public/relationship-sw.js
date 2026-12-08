/* DBS Air Relationship notifications service worker. */
self.addEventListener("push", (event) => {
  let payload = {};
  try { payload = event.data ? event.data.json() : {}; } catch { payload = { body: event.data?.text() || "" }; }
  const title = String(payload.title || "DBS Air");
  const options = {
    body: String(payload.body || "Você recebeu uma nova informação da DBS."),
    icon: "/favicon.ico",
    badge: "/favicon.ico",
    data: { url: typeof payload.url === "string" ? payload.url : "/site" },
    renotify: false,
    tag: payload.tag || "dbs-relationship",
  };
  event.waitUntil(self.registration.showNotification(title, options));
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const raw = event.notification?.data?.url || "/site";
  const target = new URL(raw, self.location.origin);
  if (target.origin !== self.location.origin) return;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => client.url.startsWith(self.location.origin));
    if (existing) {
      await existing.navigate(target.href);
      return existing.focus();
    }
    return self.clients.openWindow(target.href);
  })());
});
