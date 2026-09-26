// Codegen tool, not a permanent part of the app: reads every file in
// supabase/migrations/, extracts the DDL "landmarks" each one creates (or
// drops), and emits a single paste-ready SQL script that checks whether each
// landmark exists live. Run manually and regenerate when migrations change —
// mirrors scripts/generate-auth-email-templates.mjs's own "plain codegen,
// not auto-synced" shape.
//
// WHY GENERATE RATHER THAN HAND-WRITE: CLAUDE.md's own migration-history
// notes have been wrong before (0072 was recorded "applied" when it wasn't —
// see the 2026-09-26 entries). A hand-maintained checklist can drift from the
// actual SQL the same way. Deriving the checklist from the migration files
// themselves means it can only be as wrong as the extraction regexes, which
// this script deliberately errs toward under-claiming: anything it can't
// confidently extract is reported as NO AUTOMATIC CHECK rather than skipped
// silently.
//
// USAGE: node gen-migration-check.mjs <path-to-migrations-dir> > out.sql

import { readFileSync, readdirSync } from "node:fs";
import { join, basename } from "node:path";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: node gen-migration-check.mjs <migrations-dir>");
  process.exit(1);
}

const files = readdirSync(dir)
  .filter((f) => f.endsWith(".sql"))
  .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

const SCHEMA = "(?:public|app)";

function stripComments(sql) {
  // Drop -- line comments (not inside $$ bodies, but good enough: comment
  // stripping only affects landmark extraction, never the emitted SQL).
  return sql
    .split("\n")
    .map((line) => line.replace(/--.*$/, ""))
    .join("\n");
}

/** Finds `alter table SCHEMA.NAME ( ... );` blocks so column/constraint
 * extraction can be scoped to the right table even when several `add column`
 * clauses share one statement. */
function findAlterTableBlocks(sql) {
  const blocks = [];
  const re = new RegExp(`alter\\s+table\\s+(?:if\\s+exists\\s+)?${SCHEMA}\\.(\\w+)`, "gi");
  let m;
  while ((m = re.exec(sql))) {
    const start = m.index;
    const end = sql.indexOf(";", start);
    if (end === -1) continue;
    blocks.push({ table: m[1], body: sql.slice(start, end) });
  }
  return blocks;
}

function extractLandmarks(sql) {
  const landmarks = [];
  const seen = new Set();
  const add = (landmark) => {
    const key = JSON.stringify(landmark);
    if (seen.has(key)) return;
    seen.add(key);
    landmarks.push(landmark);
  };

  let m;

  // CREATE TABLE
  let re = new RegExp(`create\\s+table\\s+(?:if\\s+not\\s+exists\\s+)?${SCHEMA}\\.(\\w+)`, "gi");
  while ((m = re.exec(sql))) add({ type: "table", table: m[1] });

  // CREATE TYPE
  re = new RegExp(`create\\s+type\\s+${SCHEMA}\\.(\\w+)`, "gi");
  while ((m = re.exec(sql))) add({ type: "type", name: m[1] });

  // CREATE SEQUENCE
  re = new RegExp(`create\\s+sequence\\s+(?:if\\s+not\\s+exists\\s+)?(?:${SCHEMA}\\.)?(\\w+)`, "gi");
  while ((m = re.exec(sql))) add({ type: "sequence", name: m[1] });

  // CREATE (OR REPLACE) (MATERIALIZED) VIEW
  re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?(?:materialized\\s+)?view\\s+${SCHEMA}\\.(\\w+)`, "gi");
  while ((m = re.exec(sql))) add({ type: "view", name: m[1] });

  // CREATE (OR REPLACE) FUNCTION — schema + name only, overload signature not checked
  re = new RegExp(`create\\s+(?:or\\s+replace\\s+)?function\\s+(public|app)\\.(\\w+)\\s*\\(`, "gi");
  while ((m = re.exec(sql))) add({ type: "function", schema: m[1], name: m[2] });

  // CREATE INDEX
  re = /create\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?(\w+)/gi;
  while ((m = re.exec(sql))) add({ type: "index", name: m[1] });

  // CREATE POLICY "name" ON schema.table  (handles quoted or bare names)
  re = new RegExp(`create\\s+policy\\s+"?([^"\\n(]+?)"?\\s+on\\s+${SCHEMA}\\.(\\w+)`, "gi");
  while ((m = re.exec(sql))) add({ type: "policy", name: m[1].trim(), table: m[2] });

  // storage.buckets seed rows: insert into storage.buckets (id, ...) values ('bucket-id', ...)
  re = /insert\s+into\s+storage\.buckets[\s\S]*?values\s*\(\s*'([^']+)'/gi;
  while ((m = re.exec(sql))) add({ type: "storage_bucket", id: m[1] });

  // cron.schedule('job-name', ...)
  re = /cron\.schedule\(\s*\n?\s*'([^']+)'/gi;
  while ((m = re.exec(sql))) add({ type: "cron_job", name: m[1] });
  // cron.unschedule('job-name') — landmark is that it should be ABSENT
  re = /cron\.unschedule\(\s*'([^']+)'/gi;
  while ((m = re.exec(sql))) add({ type: "cron_job_absent", name: m[1] });

  // alter table blocks: add column / add constraint / drop column
  for (const block of findAlterTableBlocks(sql)) {
    let cm;
    const addCol = /add\s+column\s+(?:if\s+not\s+exists\s+)?(\w+)/gi;
    while ((cm = addCol.exec(block.body))) add({ type: "column", table: block.table, column: cm[1] });

    const addConstraint = /add\s+constraint\s+(\w+)/gi;
    while ((cm = addConstraint.exec(block.body)))
      add({ type: "constraint", table: block.table, name: cm[1] });

    const dropCol = /drop\s+column\s+(?:if\s+exists\s+)?(\w+)/gi;
    while ((cm = dropCol.exec(block.body)))
      add({ type: "column_absent", table: block.table, column: cm[1] });
  }

  // revoke/grant execute on function pairs — landmark for privilege-only migrations.
  // Schema is CAPTURED, not assumed 'public' — app.is_service_role and
  // app.prune_cron_job_run_details are both real, correctly-revoked functions
  // that a schema-hardcoded check would misreport as missing (found by
  // running an earlier draft of this generator against the live project).
  re = /revoke\s+all\s+on\s+function\s+(public|app)\.(\w+)\s*\(([^)]*)\)\s+from\s+public\s*,\s*anon/gi;
  while ((m = re.exec(sql))) add({ type: "priv_revoked_anon", schema: m[1], name: m[2], args: m[3].trim() });

  return landmarks;
}

function sqlLit(s) {
  return `'${String(s).replace(/'/g, "''")}'`;
}

function checkSqlFor(landmark) {
  switch (landmark.type) {
    case "table":
      return `exists (select 1 from information_schema.tables where table_schema in ('public','app') and table_name = ${sqlLit(landmark.table)})`;
    case "type":
      return `exists (select 1 from pg_type t join pg_namespace n on n.oid = t.typnamespace where n.nspname in ('public','app') and t.typname = ${sqlLit(landmark.name)})`;
    case "sequence":
      return `exists (select 1 from information_schema.sequences where sequence_schema in ('public','app') and sequence_name = ${sqlLit(landmark.name)})`;
    case "view":
      return `exists (select 1 from information_schema.views where table_schema in ('public','app') and table_name = ${sqlLit(landmark.name)})`;
    case "function":
      return `exists (select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = ${sqlLit(landmark.schema)} and p.proname = ${sqlLit(landmark.name)})`;
    case "index":
      return `exists (select 1 from pg_indexes where schemaname in ('public','app') and indexname = ${sqlLit(landmark.name)})`;
    case "policy":
      return `exists (select 1 from pg_policies where schemaname in ('public','app') and tablename = ${sqlLit(landmark.table)} and policyname = ${sqlLit(landmark.name)})`;
    case "storage_bucket":
      return `exists (select 1 from storage.buckets where id = ${sqlLit(landmark.id)})`;
    case "cron_job":
      return `exists (select 1 from cron.job where jobname = ${sqlLit(landmark.name)})`;
    case "cron_job_absent":
      return `not exists (select 1 from cron.job where jobname = ${sqlLit(landmark.name)})`;
    case "column":
      return `exists (select 1 from information_schema.columns where table_schema in ('public','app') and table_name = ${sqlLit(landmark.table)} and column_name = ${sqlLit(landmark.column)})`;
    case "column_absent":
      return `not exists (select 1 from information_schema.columns where table_schema in ('public','app') and table_name = ${sqlLit(landmark.table)} and column_name = ${sqlLit(landmark.column)})`;
    case "constraint":
      return `exists (select 1 from information_schema.table_constraints where table_schema in ('public','app') and table_name = ${sqlLit(landmark.table)} and constraint_name = ${sqlLit(landmark.name)})`;
    case "priv_revoked_anon":
      return `coalesce((select not has_function_privilege('anon', p.oid, 'execute') from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = ${sqlLit(landmark.schema)} and p.proname = ${sqlLit(landmark.name)} limit 1), false)`;
    default:
      return "null";
  }
}

function describeLandmark(landmark) {
  switch (landmark.type) {
    case "table": return `table ${landmark.table}`;
    case "type": return `type ${landmark.name}`;
    case "sequence": return `sequence ${landmark.name}`;
    case "view": return `view ${landmark.name}`;
    case "function": return `function ${landmark.schema}.${landmark.name}`;
    case "index": return `index ${landmark.name}`;
    case "policy": return `policy "${landmark.name}" on ${landmark.table}`;
    case "storage_bucket": return `storage bucket ${landmark.id}`;
    case "cron_job": return `cron job ${landmark.name}`;
    case "cron_job_absent": return `cron job ${landmark.name} (should be gone)`;
    case "column": return `column ${landmark.table}.${landmark.column}`;
    case "column_absent": return `column ${landmark.table}.${landmark.column} (should be gone)`;
    case "constraint": return `constraint ${landmark.name} on ${landmark.table}`;
    case "priv_revoked_anon": return `anon revoked on ${landmark.schema}.${landmark.name}(${landmark.args})`;
    default: return "?";
  }
}

const rows = [];
let ord = 0;
for (const file of files) {
  const raw = readFileSync(join(dir, file), "utf8");
  const sql = stripComments(raw);
  const landmarks = extractLandmarks(sql);
  const migrationName = basename(file, ".sql");

  if (landmarks.length === 0) {
    ord += 1;
    rows.push({
      ord,
      migration: migrationName,
      check: "null",
      detail: "NO AUTOMATIC CHECK — inspect this file by hand",
      manual: true,
    });
    continue;
  }

  for (const landmark of landmarks) {
    ord += 1;
    rows.push({
      ord,
      migration: migrationName,
      check: checkSqlFor(landmark),
      detail: describeLandmark(landmark),
      manual: false,
    });
  }
}

const header = `-- ===========================================================================
-- GENERATED — do not hand-edit. Regenerate with:
--   node scripts/gen-migration-check.mjs supabase/migrations > supabase/apply/check_migrations_landed.sql
--
-- Checks whether each migration file's own DDL landmarks (tables, columns,
-- functions, indexes, policies, constraints, cron jobs, storage buckets) are
-- actually present on THIS database, straight from the migration files —
-- never from list_migrations (which only reflects the CLI/MCP-tracked
-- history and misses anything applied by pasting raw SQL into the SQL
-- Editor — see CLAUDE.md's own "Migration reconciliation" notes) and never
-- from a hand-written checklist that can go stale the same way a claim in a
-- doc can.
--
-- LIMITATIONS, stated rather than hidden:
--   - A function landmark checks the function NAME exists in the schema, not
--     its exact argument signature — an overload with a different signature
--     than the migration actually defines will still read as landed.
--   - A migration whose only work is an ALTER COLUMN (type/default/
--     nullability change), a data backfill/UPDATE, or something else this
--     script's regexes don't recognise is reported "NO AUTOMATIC CHECK" —
--     that is a deliberate under-claim, not a bug: it is safer for this
--     script to admit it can't tell than to silently report PASS.
--   - A landmark that also gets created by a LATER migration (e.g. a column
--     added here and then dropped and re-added there) will still show
--     "landed" once either version exists — this proves the OBJECT is
--     present, not that this specific migration's version of it is.
--   - The reverse also happens and is CORRECT, not a bug: if a later
--     migration intentionally drops something an earlier one created (e.g.
--     0045 drops the notifications_update policy 0016 created), the
--     earlier migration legitimately shows "MISSING SOMETHING" forever —
--     that landmark really is gone, on purpose. Read the per-row detail
--     before assuming a "MISSING SOMETHING" summary line means a problem.
--   - Order matters for readability only; PASS/FAIL per row does not depend
--     on migrations being applied in order.
--
-- Run in the Supabase SQL Editor. Strictly READ-ONLY.
-- ===========================================================================

-- TWO independent statements follow, each with its OWN copy of the "checks"
-- CTE -- a WITH clause only scopes to the single statement it is attached
-- to, so a CTE defined in one semicolon-terminated statement is NOT visible
-- to the next one. Paste the whole file and Run once; both result sets
-- appear.
`;

const valueLines = rows
  .map((r) => {
    const okExpr = r.manual ? "null::boolean" : `(${r.check})`;
    return `    (${r.ord}, ${sqlLit(r.migration)}, ${okExpr}, ${sqlLit(r.detail)})`;
  })
  .join(",\n");

const checksCte = `with checks(ord, migration, ok, detail) as (\n  values\n${valueLines}\n)`;

const footer = `
${checksCte}
select migration,
       case when ok is null then '?  MANUAL' when ok then 'PASS' else '*** MISSING ***' end as result,
       detail
  from checks
 order by ord;

-- Per-migration summary: a migration is "LANDED" only if every one of its
-- extracted landmarks is present; "MISSING SOMETHING" if at least one isn't;
-- "MANUAL" if this script found nothing it could check automatically.
${checksCte}
select migration,
       case
         when bool_and(ok) filter (where ok is not null) is null and count(*) filter (where ok is null) = count(*)
           then '?  MANUAL — inspect the file'
         when count(*) filter (where ok is false) > 0
           then '*** MISSING SOMETHING *** (' || count(*) filter (where ok is false) || ' of ' || count(*) || ' landmarks absent)'
         else 'LANDED (' || count(*) || ' landmark' || (case when count(*) = 1 then '' else 's' end) || ' confirmed)'
       end as status
  from checks
 group by migration
 order by min(ord);
`;

process.stdout.write(header + valueLines + footer);
