import fs from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";

const REQUIRED_TABLES = [
  "project",
  "users",
  "companies",
  "units",
  "assets",
  "tickets",
  "ticket_attachments",
  "ticket_timeline",
  "audit_log",
  "rh_employees",
  "rh_topups",
  "rh_benefit_requests",
  "rh_request_attachments",
  "rh_request_audit",
  "rh_ponto_records",
  "rh_ponto_audit",
  "rh_departments",
  "rh_positions",
  "rh_employee_access",
  "rh_employee_contracts",
  "rh_employee_dependents",
  "rh_employee_documents",
  "rh_work_schedules",
  "rh_employee_schedule_assignments",
  "rh_employee_events",
  "rh_audit_log",
  "rh_vacation_periods",
  "rh_vacation_requests",
  "rh_leave_records",
  "rh_payroll_periods",
  "rh_payroll_items",
  "rh_payroll_runs",
  "rh_payroll_rules",
  "rh_time_adjustments",
  "rh_time_closures",
  "rh_admission_processes",
  "rh_termination_processes",
  "rh_medical_exams",
  "rh_safety_events",
  "rh_employee_requests",
  "rh_employee_advances",
  "treasury_snapshots",
  "treasury_viewer_access",
  "dbs_control_bases",
  "dbs_control_base_clients",
  "dbs_control_clients",
  "dbs_control_sites",
  "dbs_control_equipment",
  "dbs_control_service_catalog",
  "dbs_control_parts",
  "dbs_control_suppliers",
  "dbs_control_measure_units",
  "dbs_control_unit_conversions",
  "dbs_control_work_orders",
  "dbs_control_work_order_equipment",
  "dbs_control_work_order_parts",
  "dbs_control_work_order_services",
  "dbs_control_work_order_events",
  "dbs_control_work_order_attachments",
  "dbs_control_snapshots",
  "dbs_control_snapshot_history",
  "dbs_control_integrations",
  "dbs_control_external_refs",
  "dbs_control_sync_runs",
  "dbs_control_sync_commands",
  "dbs_control_entity_records",
  "dbs_control_outbox",
  "dbs_control_outbox_dlq",
  "dbs_control_work_order_status_catalog",
  "dbs_control_legacy_id_map",
  "dbs_control_sync_metrics",
  "dbs_control_backup_manifests",
  "dbs_control_purchases",
  "dbs_control_purchase_items",
  "dbs_control_purchase_approval_history",
  "dbs_control_purchase_receipts",
  "dbs_control_purchase_receipt_items",
  "dbs_control_material_requests",
  "dbs_control_material_request_purchase_links",
  "dbs_control_material_request_fulfillments",
  "dbs_control_supplier_warranties",
  "dbs_control_customer_warranties",
  "dbs_control_customer_warranty_policies",
  "dbs_control_customer_warranty_policy_history",
  "dbs_control_customer_warranty_history",
  "dbs_control_warranty_claims",
  "dbs_control_warranty_claim_history",
  "dbs_control_gas_refill_events",
  "dbs_control_gas_cylinder_movements",
  "dbs_control_tool_assets",
  "dbs_control_tool_asset_movements",
  "dbs_control_work_order_part_receipt_allocations",
  "dbs_control_inventory_movements",
  "dbs_control_inventory_commands",
  "dbs_control_work_order_financials",
  "treasury_accounts",
  "treasury_ledger_entries",
  "treasury_ledger_lines",
  "treasury_ledger_outbox"
];

export function isMissingOptionalTableError(error) {
  const message = String(error?.message ?? error);
  return /\bPGRST205\b|\b404\b/i.test(message);
}
function stripSqlComments(sql) {
  return String(sql).replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*--.*$/gm, "");
}

export function scanPublicTableEvents(sql, fileName = "<memory>") {
  const source = stripSqlComments(sql);
  const events = [];
  const pattern = /\b(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:only\s+)?(?:"?public"?\s*\.\s*)"?([a-z_][a-z0-9_$]*)"?/gi;
  for (const match of source.matchAll(pattern)) {
    events.push({ action: match[1].toLowerCase(), table: match[2].toLowerCase(), file: fileName, offset: match.index });
  }
  return events;
}

export function classifyBackupTables(requiredTables, events) {
  const required = [...new Set(requiredTables.map((name) => String(name).toLowerCase()))].sort();
  const requiredSet = new Set(required);
  const latest = new Map();
  for (const event of events) latest.set(event.table, event);

  const pending = [];
  const excluded = [];
  for (const [table, event] of [...latest.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    if (requiredSet.has(table)) continue;
    if (event.action === "drop") {
      excluded.push({ table, reason: `Tabela removida pela migration ${event.file}; não deve ser consultada no backup.` });
    } else {
      pending.push({
        table,
        reason: "Tabela declarada em migration local; a presença em produção não é presumida. Será incluída quando instalada e tolerará somente PGRST205/404.",
        migration: event.file,
      });
    }
  }

  const groups = [
    ...required.map((table) => ({ table, classification: "REQUIRED" })),
    ...pending.map(({ table }) => ({ table, classification: "PENDING_DEPLOY" })),
    ...excluded.map(({ table }) => ({ table, classification: "EXCLUDED" })),
  ];
  const counts = new Map();
  for (const item of groups) counts.set(item.table, (counts.get(item.table) || 0) + 1);
  const duplicate = [...counts].filter(([, count]) => count !== 1).map(([table]) => table);
  const requiredDropped = required.filter((table) => latest.get(table)?.action === "drop");
  if (duplicate.length || requiredDropped.length) {
    throw new Error([
      duplicate.length ? `Classificação duplicada: ${duplicate.join(", ")}` : "",
      requiredDropped.length ? `Tabela obrigatória marcada como removida: ${requiredDropped.join(", ")}` : "",
    ].filter(Boolean).join("; "));
  }
  return {
    required_tables: required,
    pending_deploy_tables: pending,
    excluded_tables: excluded,
    backup_tables: [...required, ...pending.map(({ table }) => table)].sort(),
    declared_table_count: latest.size,
    classified_table_count: groups.length,
  };
}

export async function loadBackupTableCoverage({
  migrationsDirectory = path.resolve(process.cwd(), "supabase/migrations"),
} = {}) {
  const entries = await fs.readdir(migrationsDirectory, { withFileTypes: true });
  const files = entries.filter((entry) => entry.isFile() && entry.name.endsWith(".sql")).map((entry) => entry.name).sort();
  const events = [];
  for (const file of files) {
    events.push(...scanPublicTableEvents(await fs.readFile(path.join(migrationsDirectory, file), "utf8"), file));
  }
  return classifyBackupTables(REQUIRED_TABLES, events);
}

export const REQUIRED_BACKUP_TABLES = Object.freeze([...REQUIRED_TABLES]);

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    const report = await loadBackupTableCoverage();
    console.log(JSON.stringify({
      ok: report.classified_table_count === report.required_tables.length + report.pending_deploy_tables.length + report.excluded_tables.length,
      required_count: report.required_tables.length,
      pending_deploy_count: report.pending_deploy_tables.length,
      excluded_count: report.excluded_tables.length,
      backup_count: report.backup_tables.length,
      declared_table_count: report.declared_table_count,
      pending_deploy_tables: report.pending_deploy_tables,
      excluded_tables: report.excluded_tables,
    }, null, 2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
