const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const { scanPublicTableEvents, classifyBackupTables, REQUIRED_BACKUP_TABLES } =
    await import("./backup-table-coverage.mjs");
  const events = scanPublicTableEvents(`
-- CREATE TABLE public.commented_out (id int);
CREATE TABLE IF NOT EXISTS public.core_table (id int);
CREATE TABLE public.future_table (id int);
DROP TABLE IF EXISTS public.retired_table;
CREATE TABLE public.retired_table (id int);
DROP TABLE public.future_table;
`, "fixture.sql");
  const coverage = classifyBackupTables(["core_table"], events);
  assert.deepEqual(coverage.required_tables, ["core_table"]);
  assert.deepEqual(coverage.pending_deploy_tables.map((item) => item.table), ["retired_table"]);
  assert.deepEqual(coverage.excluded_tables.map((item) => item.table), ["future_table"]);
  assert.deepEqual(coverage.backup_tables, ["core_table", "retired_table"]);
  assert.equal(coverage.classified_table_count, coverage.required_tables.length
    + coverage.pending_deploy_tables.length + coverage.excluded_tables.length);
  assert.equal(REQUIRED_BACKUP_TABLES.length, 99);
  assert.equal(new Set(REQUIRED_BACKUP_TABLES).size, 99);

  const backup = fs.readFileSync("scripts/backup-supabase.mjs", "utf8");
  assert.match(backup, /loadBackupTableCoverage/);
  assert.match(backup, /PGRST205/);
  assert.match(backup, /table_coverage:/);
  assert.doesNotMatch(backup, /tables\.length !== 99/);
  const restore = fs.readFileSync("scripts/restore-backup-json.mjs", "utf8");
  const parity = fs.readFileSync("scripts/backup-parity.sql", "utf8");
  assert.doesNotMatch(restore, /length\s*!==\s*78/);
  assert.doesNotMatch(parity, /table_count\s*<>\s*78|78 tabelas/i);
  console.log("Backup table coverage: REQUIRED/PENDING_DEPLOY/EXCLUDED and dynamic restore validations passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
