const ALLOWED_PUSH_HOSTS = new Set([
  "fcm.googleapis.com",
  "web.push.apple.com",
  "push.services.mozilla.com",
  "updates.push.services.mozilla.com",
  "notify.windows.com",
]);

export function isAllowedPushEndpoint(value: unknown): value is string {
  if (typeof value !== "string" || value.length < 20 || value.length > 4096) return false;
  try {
    const url = new URL(value);
    const host = url.hostname.toLowerCase();
    const trustedHost = ALLOWED_PUSH_HOSTS.has(host) ||
      host.endsWith(".push.services.mozilla.com") ||
      host.endsWith(".notify.windows.com");
    return url.protocol === "https:" &&
      trustedHost &&
      !url.username &&
      !url.password &&
      (!url.port || url.port === "443") &&
      !url.hash;
  } catch {
    return false;
  }
}
