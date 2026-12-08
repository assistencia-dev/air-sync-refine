const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const root = path.resolve(__dirname, "..");
const read = (relative) => fs.readFileSync(path.join(root, relative), "utf8");
const migration = read("supabase/migrations/20261208090000_relationship_foundation.sql");
const admin = read("src/routes/_authenticated/admin.tsx");
const mobile = read("src/components/MobileAdminNavigation.tsx");
const portal = read("src/routes/_authenticated/portal.tsx");
const site = read("src/routes/site.tsx");
const server = read("src/lib/relationship.functions.ts");
const publicWidget = read("src/components/RelationshipPublicWidget.tsx");
const notifications = read("src/components/RelationshipPortalNotifications.tsx");
const workspace = read("src/components/RelationshipWorkspace.tsx");
const emailFunction = read("supabase/functions/send-email-notification/index.ts");
const radarFunction = read("supabase/functions/radar-leads-search/index.ts");
const pushFunction = read("supabase/functions/send-relationship-push/index.ts");
const serviceWorker = read("public/relationship-sw.js");
const unsubscribe = read("src/routes/relationship-unsubscribe.tsx");
const setup = read("docs/RELACIONAMENTO_SETUP.md");

const tables = [
  "relationship_contacts", "relationship_threads", "relationship_messages",
  "relationship_search_history", "relationship_blocked_domains",
  "relationship_publications", "relationship_publication_deliveries",
  "relationship_push_subscriptions", "relationship_email_outbox",
  "relationship_module_settings",
];

for (const table of tables) {
  assert.match(migration, new RegExp(`CREATE TABLE IF NOT EXISTS public\\.${table}`), `missing table ${table}`);
  assert.match(migration, new RegExp(`ALTER TABLE public\\.${table} ENABLE ROW LEVEL SECURITY`), `RLS not enabled for ${table}`);
}
assert.doesNotMatch(migration, /\b(DROP|TRUNCATE)\b/i, "migration must be additive");
assert.doesNotMatch(migration, /ALTER\s+TABLE\s+public\.(tickets|ticket_timeline|users|companies|dbs_control_clients)\b/i, "operational tables must remain untouched");
assert.match(migration, /public\.current_role_key\(\).*SUPER_ADMIN/, "relationship tables must be Super Admin protected");
assert.match(migration, /email_opt_in boolean NOT NULL DEFAULT false/, "marketing email consent must default off");
assert.match(migration, /source_type text NOT NULL DEFAULT 'website'/, "lead source must remain traceable");

const desktopRel = admin.indexOf("Relacionamento");
const desktopTraining = admin.indexOf("Dúvidas / Treinamento");
assert.ok(desktopRel >= 0 && desktopRel < desktopTraining, "desktop nav must place Relationship immediately before Training");
assert.match(admin, /role_key !== "SUPER_ADMIN"/, "Relationship route must reject non-Super-Admin roles");
assert.match(admin, /<RelationshipWorkspace \/>/, "admin must render Relationship workspace");

const mobileRel = mobile.indexOf("Relacionamento");
const mobileTraining = mobile.indexOf("goTraining");
assert.ok(mobileRel >= 0 && mobileRel < mobileTraining, "mobile menu must place Relationship before final Training item");
assert.match(mobile, /showRelationship = false/, "Relationship mobile entry must be opt-in by role");

assert.match(site, /<RelationshipPublicWidget \/>/, "public site must expose the chat widget");
assert.match(portal, /<RelationshipPublicWidget customerIdentity=/, "customer portal must expose authenticated chat");
assert.match(portal, /<RelationshipPortalNotifications \/>/, "customer portal must expose notification feed");
assert.match(portal, /createTicket|listMyTickets|reopenTicket/, "existing ticket portal actions must remain present");

assert.match(server, /user\.role_key !== "SUPER_ADMIN"/, "server functions must enforce Super Admin");
assert.match(server, /is_internal_note: data\.internalNote/, "internal note state must be persisted");
assert.match(server, /if \(!data\.internalNote && contact\?\.email/, "internal notes must not trigger transactional email");
assert.match(server, /domainMatches\(domain, item\)/, "Radar import must enforce blocked domains server-side");
assert.match(server, /source_type: "radar_keyword"/, "Radar imports must retain their origin");
assert.match(server, /email_opt_in: false/, "Radar contacts must not be subscribed automatically");
assert.match(server, /relationship_publication_deliveries/, "publication delivery/read tracking must be stored");
assert.match(server, /unsubscribeRelationshipEmail/, "email unsubscribe handler must exist");

assert.match(emailFunction, /Deno\.env\.get\("RESEND_API_KEY"\)/, "Resend key must be read only in Edge Function");
assert.match(emailFunction, /x-relationship-secret/, "email dispatcher must require internal secret");
assert.match(emailFunction, /idempotency-key/i, "Resend dispatch must be idempotent");
assert.match(radarFunction, /Deno\.env\.get\("SEARCH_API_KEY"\)/, "Radar search key must be server-side");
assert.match(radarFunction, /profile\.role_key !== "SUPER_ADMIN"/, "Radar Edge Function must enforce Super Admin");
assert.match(pushFunction, /VAPID_PRIVATE_KEY/, "push private key must be server-side");
assert.match(pushFunction, /x-relationship-secret/, "push dispatcher must require internal secret");

assert.doesNotMatch(publicWidget, /RESEND_API_KEY|SEARCH_API_KEY|VAPID_PRIVATE_KEY|SERVICE_ROLE/i, "private keys must not enter frontend");
assert.doesNotMatch(workspace, /RESEND_API_KEY|SEARCH_API_KEY|VAPID_PRIVATE_KEY|SERVICE_ROLE/i, "admin UI must not expose private keys");
assert.match(publicWidget, /Notification\.requestPermission\(\)/, "push permission must be user-triggered");
assert.match(publicWidget, /emailOptIn/, "email subscriptions must be explicit");
assert.match(notifications, /markMyRelationshipNotificationRead/, "portal read tracking must be active");
assert.match(serviceWorker, /notificationclick/, "service worker must handle push interaction");
assert.match(unsubscribe, /unsubscribeRelationshipEmail/, "unsubscribe page must be wired");
assert.match(setup, /RESEND_API_KEY/);
assert.match(setup, /SEARCH_API_KEY/);
assert.match(setup, /VAPID_PRIVATE_KEY/);

console.log("Relationship contract: OK (additive schema, Super Admin isolation, legacy portal preservation, Radar filtering, consent, Resend outbox and push).");
