const assert = require("node:assert/strict");
const fs = require("node:fs");
(async () => {
  const { scanPublicTableEvents, classifyBackupTables, loadBackupTableCoverage, isMissingOptionalTableError, REQUIRED_BACKUP_TABLES } =
    await import("./backup-table-coverage.mjs");
  assert.equal(isMissingOptionalTableError('PGRST205: table not found'), true);
  assert.equal(isMissingOptionalTableError('GET /rest/v1/example (404): not found'), true);
  assert.equal(isMissingOptionalTableError('GET /rest/v1/example (403): forbidden'), false);
  assert.equal(isMissingOptionalTableError('GET /rest/v1/example (500): server error'), false);
  assert.equal(isMissingOptionalTableError('GET /rest/v1/example (500): upstream message mentioned 404'), false);
  assert.equal(isMissingOptionalTableError('network timeout'), false);
  const repositoryCoverage = await loadBackupTableCoverage();
  assert.equal(repositoryCoverage.required_tables.length, 99);
  assert.equal(repositoryCoverage.classified_table_count, repositoryCoverage.required_tables.length
    + repositoryCoverage.pending_deploy_tables.length + repositoryCoverage.excluded_tables.length);
  const allClassified = [
    ...repositoryCoverage.required_tables,
    ...repositoryCoverage.pending_deploy_tables.map((item) => item.table),
    ...repositoryCoverage.excluded_tables.map((item) => item.table),
  ];
  assert.equal(new Set(allClassified).size, allClassified.length, "every migration table must have exactly one classification");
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
  assert.match(backup, /isMissingOptionalTableError/);
  assert.match(backup, /table_coverage:/);
  assert.doesNotMatch(backup, /tables\.length !== 99/);
  const restore = fs.readFileSync("scripts/restore-backup-json.mjs", "utf8");
  const parity = fs.readFileSync("scripts/backup-parity.sql", "utf8");
  assert.doesNotMatch(restore, /length\s*!==\s*78/);
  assert.doesNotMatch(parity, /table_count\s*<>\s*78|78 tabelas/i);
  console.log("Backup table coverage: REQUIRED/PENDING_DEPLOY/EXCLUDED and dynamic restore validations passed.");
})().catch((error) => { console.error(error); process.exitCode = 1; });
