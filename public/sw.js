/* DBS AIR PWA: cache public static assets and only the static technician iframe shell. Never cache authenticated app routes or API data. */
const CACHE_NAME = "dbs-air-static-v10-sync-ack-signature-layout-20261218";
const STATIC_ASSET = /\.(?:js|css|svg|png|jpe?g|webp|woff2?|ttf|ico)$/i;

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    const assets = [
      "/dbs-control-offline.html",
      "/dbs-control-offline-launcher.js?v=20261204-offline-launcher-1",
      "/dbs-control-offline-secure.js?v=20261204-offline-package-1",
      "/dbs-control.html",
      "/dbs-control-theme.css?v=20261211-day-activities-list-only-1-20261216-company-os-filter-1",
      "/dbs-design-system.css?v=20261123-brand-header-cleanup-1&rev=20261207-filter-ux-1",
      "/dbs-control-employee-days.js?v=20261202-activity-dates-2",
      "/dbs-control-route-planner.js?v=20261125-4",
      "/dbs-control-company-groups.js?v=20261216-company-groups-1",
      "/dbs-control-pmoc-route.js?v=20261201-2",
      "/dbs-control-employee-nav.js?v=20261029-ops-workspace-1",
      "/dbs-control-os-viewer.js?v=20261111-phase3-car-gas-1&recovery=20261117",
      "/dbs-control-ux.js?v=20261114-erp-clean-ui-2&rev=20261209-os-filter-combo-ux-1-20261211-safe-media-url-1",
      "/dbs-control-observations.js?v=20261011-main-1",
      "/dbs-control-technician-route.js?v=20261125-11",
      "/dbs-control-import.js?v=20261006-1",
      "/dbs-control-orcamentos-v2.js?v=20261111-relational-approval-2",
      "/dbs-control-orcamentos-pdf.js?v=20261014-pdf-standard-1",
      "/dbs-control-orcamentos-flex.js?v=20261204-draft-save-2",
      "/dbs-control-offline-evidence.js?v=20261217-offline-signature-order-1",
      "/dbs-control-pdf.js?v=20261207-professional-os-1",
      "/vendor/jspdf.umd.min.js",
      "/vendor/jszip.min.js",
      "/vendor/xlsx.full.min.js"
    ];
    try {
      // These assets are the complete offline entry path. Do not activate a
      // partial cache: the previous worker/cache must remain usable on mobile.
      await Promise.all(assets.map((url) => cache.add(url)));
      self.skipWaiting();
    } catch (error) {
      await caches.delete(CACHE_NAME);
      throw error;
    }
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys.filter((key) => key.startsWith("dbs-air-static-") && key !== CACHE_NAME).map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);

  const technicianShell = url.pathname === "/dbs-control.html";

  // Network-first navigation keeps authenticated pages server-validated.
  // A request for the static iframe shell gets its own cached shell; all other
  // failed navigations receive only the PIN-gated offline entry page.
  const offlineEntry = url.pathname === "/login" || url.pathname === "/dbs-control-offline.html";
  if (request.mode === "navigate" && url.origin === self.location.origin && (technicianShell || offlineEntry)) {
    event.respondWith((async () => {
      try {
        return await fetch(request);
      } catch (_) {
        const cache = await caches.open(CACHE_NAME);
        if (technicianShell) {
          const cachedShell = await cache.match(request) || await cache.match("/dbs-control.html");
          if (cachedShell) return cachedShell;
        }
        const offlineEntry = await cache.match("/dbs-control-offline.html");
        if (offlineEntry) return offlineEntry;
        throw new Error("O modo offline ainda não foi preparado neste aparelho.");
      }
    })());
    return;
  }
  // Vite serves its live module graph here. Mixing it with a PWA cache can
  // combine imports from different dependency installations in the preview.
  if (/^\/(?:node_modules|src|@[^/]*)(?:\/|$)/.test(url.pathname)) return;
  // Cache the public static technician shell as a resource only. This does
  // not provide an offline login or guarantee a cold offline app launch; the
  // authenticated parent route and its API data are deliberately not cached.
  if (url.origin !== self.location.origin || (!STATIC_ASSET.test(url.pathname) && !technicianShell)) return;
  if (url.pathname.startsWith("/api/") || url.pathname.includes("supabase")) return;

  event.respondWith((async () => {
    let cache;
    try { cache = await caches.open(CACHE_NAME); } catch (_) {}
    try {
      const response = await fetch(request);
      if (cache && response.ok && response.type === "basic") {
        // Cache quota must never turn a successful download into stale JS.
        try { await cache.put(request, response.clone()); } catch (_) {}
      }
      return response;
    } catch (error) {
      // Preserve the version query for the technician shell so a new HTML
      // release cannot be shadowed by an older cached iframe document.
      const cached = cache && await cache.match(request, { ignoreSearch: STATIC_ASSET.test(url.pathname) });
      if (cached) return cached;
      throw error;
    }
  })());
});
