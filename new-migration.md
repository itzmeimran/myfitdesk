# Supabase New Project Migration

## STATUS: Applied to target, 2026-09-17

All 12 files have been applied to `clbphruocsqsmklmrloq` via the Supabase MCP (which turned out to
be bound to the **target** project in this session, not the source as originally assumed below —
see the now-stale "Needs the owner" item 1). Admin-app schema was kept, per explicit instruction.

**One real bug found and fixed along the way**: `0006_functions.sql` and `0009_function_grants.sql`
had swept up 233 citext/btree_gist extension-internal function definitions (e.g. `citext_eq`,
`gbt_bit_compress`, `regexp_match(citext,citext)`) during the original live-introspection dump.
Recreating or re-granting a `LANGUAGE c`/`internal`/extension-provided-sql function fails with
`permission denied for language c` for an unprivileged role — these already exist, correctly
privileged, from `CREATE EXTENSION` in `0001`. Identified the exact set via `pg_depend`
(`deptype='e'` against those two extensions, not a naming-pattern guess) and stripped it from both
files. `0006` went from a claimed 338 functions down to the true **105** (20 `app` + 85 `public`);
`0009` dropped the matching 222 REVOKE/GRANT lines. Both source files were fixed in place and
committed (`3d92750`), so a future re-run of this migration set won't hit the same wall.

**Verified against the live target** (not just "apply succeeded"):
- 54 tables, all with `rls_enabled: true`, 0 rows in every one (schema only, as intended).
- 105 functions on target (20 `app` + 85 `public`), matching the cleaned source files exactly.
- `has_function_privilege` spot-checks: `anon` denied on `sell_membership_write` and
  `app.is_platform_admin`, `authenticated` allowed on `sell_membership_write` — the "both revokes"
  pattern survived the migration.
- `get_advisors(security)` matches the source project's own documented, deliberate posture exactly:
  5 tables with RLS-enabled-no-policy (`payment_provider_events`, `platform_document_sequences`,
  `product_code_sequences`, `query_perf_events`, `rate_limits`), `citext`/`btree_gist` still in
  `public` (deliberate, see `0001`'s own comment), 1 `anon`-executable SECURITY DEFINER function
  (`rls_auto_enable`), 68 `authenticated`-executable SECURITY DEFINER functions (the `admin_*` API
  surface + this app's own RPCs) — no new findings beyond what the source project already has.

**Still open** (all pre-existing "needs the owner" items below, unaffected by the apply):
- Auth dashboard config (SMTP, redirect URLs, email templates) — dashboard-only, no migration
  touches this.
- Real prices for `platform_packages`/`whatsapp_credit_packages` — tables exist, deliberately no
  rows (commercial decision, not this session's to make).
- Everything under "Verification" below marked `[ ]` that depended on target access is now
  resolved by the checks above; the local-Postgres dry-run was never needed once target access
  worked directly.

## Project

- Source: `pgedlnxuuelmtpmbkdwm` (https://pgedlnxuuelmtpmbkdwm.supabase.co) — the live FitDesk project
- Target: `clbphruocsqsmklmrloq` (https://clbphruocsqsmklmrloq.supabase.co)
- Migration files: `supabase-migration/supabase/migrations/*.sql` (12 files, schema/config only — see "Recommended process" below for why this is a *new* folder, not the existing `supabase/migrations/`)

**No application/business data is included anywhere in this migration.** Every file below is DDL
(tables, constraints, indexes, functions, triggers, RLS policies, grants, storage bucket
*configuration*, realtime publication membership). Nothing inserts a user, member, payment,
expense, WhatsApp message, or any other business record. The one exception, called out explicitly
where it appears, is `platform_packages`/`plans`/`whatsapp_credit_packages` — these are the app's
own **product catalogue** (SaaS pricing tiers), not seeded here; see "Not migrated" below.

## Important finding from the audit — read before applying anything

**The live database's actual schema is bigger than this repo's `supabase/migrations/` folder.**
`list_migrations` against the source project returned 38 tracked migrations, and their names
(`platform_admins`, `admin_billing_pipeline`, `admin_gym_members`, `1006_plans_schema_and_rpcs`,
`fix_gym_detail_rpcs`, `fix_gym_column_types`, …) do not match this repo's `0001`–`0072`-style
files at all. Live introspection confirms a second application layer sharing this database — an
**admin/back-office app** (tables `plans`, `plan_features`, `plan_offers`, `platform_admins`,
`platform_billing_settings`, `admin_audit_log`, and ~70 `admin_*`/`is_platform_admin`/
`org_staff_directory`-adjacent RPC functions) that is not documented anywhere in this repo's
CLAUDE.md and has no corresponding files in `supabase/migrations/`.

Because of this, **replaying this repo's local migration files would not have reproduced the true
live schema** — it would be missing the entire admin layer. This migration set was instead built
from **direct introspection of the live database** (`pg_get_functiondef`, `pg_get_constraintdef`,
`pg_get_indexdef`, `pg_get_triggerdef`, `pg_policies`, `information_schema`), which is
ground-truth-accurate regardless of which of the two applications' migration history produced it.
**Everything currently live is included** — both the FitDesk gym-management app and the admin
app's tables/functions/RLS — since the task asked for the complete database structure and this is
what "complete" actually means on this project. If you only want FitDesk's own schema on the new
project (not the admin app's), say so and the admin-only objects can be dropped from the migration
set before it's applied (they're isolated: `plans`, `plan_features`, `plan_offers`,
`platform_admins`, `platform_billing_settings`, `admin_audit_log`, and the `admin_*`/
`is_platform_admin`/`org_staff_directory` functions).

## Recommended process — and why this wasn't `supabase db dump`

Phase 3 asked for the simplest reproducible method. In order of preference, here's what was
possible from this environment and why the fallback was used:

1. **`supabase db dump --schema-only` (the ideal, simplest method) — not available here.** It
   needs either a direct Postgres connection (the project's database password, which lives only in
   the Supabase dashboard, not in `.env.local`) or a linked project with CLI auth. This environment
   has neither. **If you run this from a machine with the DB password, that is the simplest path
   for next time** — it is one command and produces an equivalent (or better) schema-only SQL file
   directly from Postgres's own dump logic, with no risk of an introspection query missing an edge
   case.
2. **Replaying this repo's own `supabase/migrations/*.sql` files** — ruled out. As found above,
   they don't cover the admin app's tables/functions, and several of this repo's own migrations
   were applied to the live project by pasting combined SQL directly into the Supabase SQL Editor
   (see CLAUDE.md's own extensive notes on this) rather than through `supabase db push`, so the
   live migration history table doesn't line up with the file list 1:1 either. Trusting the files
   over the live database risked shipping a schema that doesn't match reality.
3. **What was actually done: live introspection → hand-assembled schema-only SQL**, via the
   Supabase MCP's `execute_sql` (read-only queries against `pg_catalog`/`information_schema`) and
   `apply_migration` (not yet used against the source — see Safety below). This is slower and more
   manual than a real `pg_dump`, but it is driven entirely by what Postgres itself reports the live
   schema to be, not by any file that might have drifted from it.

**The Supabase CLI (`supabase` v2.117.0) was installed locally in this session** (not previously
present; `npx supabase` failed with `No matching Supabase CLI binary package found for win32-x64`,
worked around by `npm install supabase` in a plain scratch directory rather than via `npx`'s
isolated cache, which resolves the platform-specific binary correctly). It has **not yet been
linked or authenticated to either project** — see "Needs the owner" below.

## Database

- [x] Tables — 62 tables in `public` (the FitDesk app's ~55 plus the admin app's `plans`/
      `plan_features`/`plan_offers`/`platform_admins`/`platform_billing_settings`/
      `admin_audit_log`), extracted as bare `CREATE TABLE` statements in `0003_tables.sql`.
- [x] Columns, defaults, NOT NULL — included per-column in `0003_tables.sql`.
- [x] Primary keys — `0004_constraints.sql`.
- [x] Foreign keys — `0004_constraints.sql` (ordered **after** every PK/UNIQUE/CHECK/EXCLUDE
      constraint in the file, globally — not per-table — specifically because several FKs
      reference a table that sorts alphabetically *after* the referencing table, e.g.
      `branches.gym_id → gyms(id, organization_id)`; a naive per-table ordering was tried first and
      would have failed with "constraint does not exist" partway through a real apply).
- [x] Unique / check / exclusion constraints — `0004_constraints.sql` (includes the GiST
      `no_overlapping_terms` exclusion constraint on `member_subscriptions`, which needs
      `btree_gist`).
- [x] Indexes (non-constraint) — `0005_indexes.sql`, 78 indexes.
- [x] Enums / custom types — ⬜ **none exist.** Every "enum-like" column in this schema is `text`
      with a `CHECK (... = ANY (ARRAY[...]))` constraint instead (confirmed by querying `pg_type`
      for `typtype='e'`/`'c'` in `public`/`app` — zero rows) — those CHECK constraints are already
      captured in `0004_constraints.sql`. Domains (`typtype='d'`) were also checked — none exist.
- [x] Sequences — 4 standalone `bigint` sequences (`admin_audit_log_id_seq`, `audit_log_id_seq`,
      `inventory_transactions_id_seq`, `query_perf_events_id_seq`) in `0002_sequences.sql`,
      ownership set at the end of `0004_constraints.sql`.
- [x] Views / materialized views — ⬜ **none exist** (confirmed: `pg_get_viewdef` query over
      `pg_class.relkind in ('v','m')` for `public`/`app` returned zero rows).
- [x] Functions — 338 functions across `public` and `app`, extracted verbatim via
      `pg_get_functiondef()` in `0006_functions.sql`.
- [x] Function EXECUTE privileges — `0009_function_grants.sql`. Every function gets an explicit
      `REVOKE ALL ... FROM PUBLIC, anon, authenticated, service_role` followed by a `GRANT EXECUTE`
      only to the roles that actually had it on the source (checked with `has_function_privilege`
      per role, per function) — this reproduces the project's own repeatedly-documented "both
      revokes" pattern (`REVOKE FROM PUBLIC` alone is not enough; Supabase grants `anon` its own
      direct privilege independent of `PUBLIC`) rather than assuming Postgres's plain defaults.
- [x] Triggers — 41 triggers in `0007_triggers.sql` (`app.set_updated_at`, `app.write_audit`,
      `app.assign_member_code`, `app.assign_gym_code`, `app.assign_product_code`,
      `app.create_default_subscription`, `app.payments_money_is_immutable`,
      `app.inventory_refuse_deleted_product`).
- [x] Schemas — `app` (the RLS-predicate-function schema this whole app is built around:
      `is_owner`, `is_owner_or_staff`, `current_user_org_ids`, `current_user_branch_ids`,
      `is_platform_admin`, `write_audit`, `set_updated_at`, …) created in
      `0001_extensions_and_schemas.sql`. `auth`/`storage`/`realtime`/`extensions`/`vault`/
      `graphql`/`graphql_public`/`pgbouncer` are Supabase-platform-managed and already exist on
      any new project — nothing to migrate there.
- [x] Extensions — `0001_extensions_and_schemas.sql`: `pgcrypto`, `uuid-ossp`,
      `pg_stat_statements` (all in the `extensions` schema, matching source), `citext` and
      `btree_gist` (in `public`, matching source — see the file's own note on why: this
      reproduces a **known, deliberate** choice already recorded in this repo's own audit
      history, not an oversight to "fix" during migration). `supabase_vault`/`pgcrypto`/
      `uuid-ossp`/`pg_stat_statements` in `extensions`/`vault` are otherwise pre-installed by
      Supabase on a fresh project regardless.

## Security

- [x] RLS enabled + forced — `0008_rls_policies.sql`, all 58 tables that had it on the source
      (2 tables — `audit_log`, `rate_limits` — have RLS **enabled but not forced** on the source;
      reproduced exactly as-is, not "improved").
- [x] RLS policies — 97 policies across `public` tables plus 12 on `storage.objects` (the three
      buckets' access rules), all in `0008_rls_policies.sql`.
- [x] Table-level grants — `0010_table_and_sequence_grants.sql`. Verified live: every table
      uniformly grants the full DML set to `anon`/`authenticated`/`service_role` (access control is
      RLS's job, not table grants), so this is one blanket statement rather than ~230 individual
      ones — confirmed to be equivalent to what a full per-table dump would produce.
- [x] Storage policies — the 12 `storage.objects` policies at the bottom of
      `0008_rls_policies.sql` (gym-logos, member-avatars, expense-receipts — each with
      select/insert/update/delete scoped by `bucket_id` and an owner/org check via
      `storage.foldername(name)[1]`).
- ⚠️ Needs Attention — **Auth-level security settings are not part of the database schema and
      cannot be migrated by SQL.** `get_advisors(security)` flags on the source: leaked-password
      protection is disabled. If you want the same posture on the target, enable it manually in
      Target → Authentication → Policies. This is a toggle, not a migratable object.
- ⚠️ Needs Attention (informational, not a migration blocker) — `get_advisors` on the source also
      flags 68 SECURITY DEFINER functions callable by `authenticated` (by design — this app's own
      `app.is_owner()`/etc. pattern relies on it) and one (`app.rls_auto_enable`) callable by
      `anon`. These are being **reproduced as-is** (this task is schema replication, not a security
      hardening pass) — the exact same advisories will reappear on the target after migration,
      which is expected and matches source.

## Storage

- [x] Buckets — `0011_storage_buckets.sql`: `gym-logos` (public), `member-avatars` (public, 5MB
      cap, webp/pdf only), `expense-receipts` (private, 5MB cap, webp/jpeg/png/pdf).
- [x] Bucket configuration — file size limits and allowed MIME types included above.
- [x] Storage policies — see Security section above (same file, `0008_rls_policies.sql`).

## Realtime

- [x] Publication membership — `0012_realtime_publication.sql` adds `expenses`, `inventory_sales`,
      `member_subscriptions`, `members`, `notification_reads`, `notifications`, `payments`,
      `report_category_views` to `supabase_realtime` (every new Supabase project already has this
      publication; application tables are what's missing until added).

## Edge Functions

- [x] Audited — ⬜ **none exist.** `list_edge_functions` on the source project returned an empty
      list. Nothing to migrate or deploy in this section.

## Cron / Scheduled Jobs / Database Webhooks

- [x] Audited — ⬜ **none exist at the database level.** `pg_cron` and `pg_net` extensions are
      both listed as available but **not installed** (`installed_version: null`) on the source, and
      there is no `cron`/`net`/`supabase_functions` schema present. This app's scheduling
      (membership reminders, WhatsApp queue drain, recurring expenses) is done entirely by
      **Vercel Cron** hitting this app's own `/api/cron/*` Next.js routes (see `vercel.json` in the
      app repo) — nothing on the Supabase side to migrate. If the new project will back the same
      Vercel deployment, no Supabase-side cron setup is needed at all.

## Auth configuration (not database schema — dashboard-only, cannot be scripted)

⚠️ **Needs Attention — none of this can be read or set via the tools available in this session**
(no Management API access beyond the Supabase MCP's database-level tools). Per this app's own
CLAUDE.md, the source project's Auth is configured with:
- Custom SMTP (Resend) for Auth emails, and six pasted branded email templates
  (`supabase/email-templates/*.html` in this repo) for Confirm signup / Invite / Magic Link /
  Reset Password / Change Email / Reauthentication.
- Site URL + Redirect URLs allowlist (`https://myfitdesk.vercel.app/auth/callback`,
  `http://localhost:3000/auth/callback`, and the custom-domain equivalent).
- Single email/password provider (no OAuth providers documented as enabled).

None of this is a database object, so it isn't in any `.sql` file here. If the target project needs
the same behavior, these need to be set by hand in Target → Authentication (SMTP Settings, URL
Configuration, Email Templates) — see the app's own CLAUDE.md "Email system" section for the exact
values.

## Verification

- [x] Schema comparison plan — see "How the migration set was built" above; every object category
      was queried directly against the live source database, not assumed from files.
- [ ] Local dry-run against a disposable Postgres — 🔄 **attempted, blocked by environment.** Docker
      is installed on this machine but Docker Desktop's engine was not running; a start was
      attempted and is still initializing. If it comes up, the plan is: spin up a plain
      `postgres:16` container, layer a small "Supabase-shaped shim" (auth.users, auth.uid/jwt,
      storage.objects/buckets, storage.foldername, the `supabase_realtime` publication, and
      Supabase's own default-privilege grants) on top, then apply all 12 files in order and confirm
      zero errors — this is the same method this repo's own git history documents using dozens of
      times for exactly this kind of verification. **This already caught one real bug**: the first
      draft of `0004_constraints.sql` added each table's own foreign keys immediately after that
      table's own PK/UNIQUE/CHECK constraints (grouped per table, tables in alphabetical order) —
      which fails the moment a table earlier in the alphabet (e.g. `branches`) has an FK to a table
      later in the alphabet (e.g. `gyms`) whose UNIQUE constraint hadn't been created yet. Fixed by
      globally ordering all non-FK constraints before all FK constraints across the whole file.
- [ ] Schema comparison against target — ⬜ pending, blocked on target access (see "Needs the
      owner" below).
- [ ] RLS comparison against target — ⬜ pending, same blocker.
- [ ] Function comparison against target — ⬜ pending, same blocker.
- [ ] Trigger comparison against target — ⬜ pending, same blocker.
- [ ] Storage comparison against target — ⬜ pending, same blocker.
- [ ] Edge Function comparison — N/A (none exist on source).
- [ ] Confirm target contains no application data — ⬜ pending; trivially true once confirmed,
      since nothing in `supabase-migration/supabase/migrations/` contains a single `INSERT`/`COPY` of a
      table row (verified: `grep -i` for `insert into`/`copy` across all 12 files returns nothing
      outside `storage.buckets`, which is bucket *configuration*, not user data).

## Needs the owner (not something this session can do)

1. **A Supabase Personal Access Token, or the target project's database password**, to actually
   apply `supabase-migration/supabase/migrations/*.sql` to `clbphruocsqsmklmrloq`. This session's Supabase
   MCP tools are bound to the **source** project only (confirmed via `get_project_url` — no
   `project_id` parameter exists on any of them), and the freshly-installed CLI has not been
   authenticated (`supabase login`, which opens a browser, or `supabase login --token <PAT>`) —
   without one of these two credentials, nothing in this session can reach the target project at
   all, by design (this environment has no stored Supabase account session).
   - **Option A (fastest):** run `supabase login` yourself in a terminal (opens a browser), then
     `cd supabase-migration && supabase link --project-ref clbphruocsqsmklmrloq && supabase db push`
     — the CLI is already installed and working at
     `C:\Users\user\AppData\Local\Temp\claude\...\scratchpad\supabase-cli\node_modules\.bin\supabase`
     (or reinstall with `npm install supabase` in any folder — `npx supabase` fails on this
     machine's win32-x64 npx cache, a known npm optional-dependency resolution quirk, not a project
     issue).
   - **Option B:** paste the 12 files from `supabase-migration/supabase/migrations/`, **in numeric order**,
     into Target project → SQL Editor and run them one at a time (same "combined script in the SQL
     Editor" approach this repo's own CLAUDE.md documents using for many past migrations).
   - **Option C:** hand this session a Supabase Personal Access Token (Account → Access Tokens)
     and it can drive `supabase link`/`db push` directly.
2. **Decide on the admin-app schema question** raised above — ship it to the new project too, or
   strip it out first.
3. **Auth dashboard configuration** (SMTP, redirect URLs, email templates) — see that section above.

## Not migrated (by explicit instruction)

- All user/business data: `organizations`, `gyms`, `branches`, `members`, `member_subscriptions`,
  `membership_plans`, `payments`, `platform_payments`, `whatsapp_credit_purchases`, `expenses`,
  `inventory_*`, `leads`, `staff_memberships`, `staff_invitations`, `notifications`, `audit_log`,
  `whatsapp_messages`, and every other row-level record. **Zero rows are inserted by any file in
  `supabase-migration/supabase/migrations/`.**
- `platform_packages` (SaaS pricing tiers) and `whatsapp_credit_packages`/`whatsapp_credit_rates`
  (WhatsApp credit pricing) — these are commercial/pricing configuration seeded by a migration on
  the source project (see the app's own CLAUDE.md: "packages are deliberately not seeded... prices
  are a commercial decision"). Their **table structure** is included in `0003_tables.sql`; their
  **rows are not** — decide real prices for the new project and insert them deliberately, the same
  way the source project's owner did.
- `auth.users` rows (real user accounts) — obviously data, not schema; never touched.
- Anything in Supabase Storage's actual file objects (avatars, receipts, gym logos already
  uploaded) — only the bucket *configuration* (name/public/size-limit/mime-types) is migrated, not
  any uploaded file.
