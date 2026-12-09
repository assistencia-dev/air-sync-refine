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
  const requested = new URL(event.notification.data?.url || "/site", self.location.origin);
  const target = (requested.origin === self.location.origin ? requested : new URL("/site", self.location.origin)).href;
  event.waitUntil((async () => {
    const windows = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const existing = windows.find((client) => {
      const current = new URL(client.url);
      return current.origin === self.location.origin && current.pathname === "/site";
    });
    if (existing) {
      const navigated = typeof existing.navigate === "function" ? await existing.navigate(target) : existing;
      return (navigated || existing).focus();
    }
    return self.clients.openWindow(target);
  })());
});
