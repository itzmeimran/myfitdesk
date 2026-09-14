-- ===========================================================================
-- PASTE-READY: Overview financial-visibility preference (migration 0070)
--
-- Generated verbatim from
-- supabase/migrations/0070_overview_financial_visibility.sql with a
-- transaction wrapper added. If that migration changes, regenerate this file
-- rather than editing it here -- two copies that can drift is exactly the
-- failure mode this project keeps recording.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0070_verify.sql and read its PASS/FAIL table.
--
-- ORDER MATTERS IF 0069 IS STILL PENDING. Per supabase/apply/0069_combined.sql,
-- 0001-0068 are applied and 0069 was the only outstanding one. If you have not
-- run 0069 yet, run 0069_combined.sql FIRST, then this. They touch entirely
-- different tables (whatsapp_* vs user_preferences), so either order actually
-- works -- but keeping them in number order is what keeps the history readable.
--
-- SAFE TO RE-RUN. The one statement is `add column if not exists`, so running
-- it twice changes nothing the second time (it raises a NOTICE and skips).
--
-- WHAT IT TOUCHES
--   user_preferences  + hide_financial_amounts boolean not null default false
--
-- WHAT IT DOES NOT TOUCH: no RLS policy is added, changed or dropped; no
-- function is created; no data is backfilled. Every existing preference row
-- keeps its other four values and gets `false` here, which is exactly how
-- Overview's Collected card behaved before this migration -- so applying it
-- changes nothing anybody sees until they click the eye toggle themselves.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING HERE (unlike 0046). The app code is already
-- on main and reads this column through `select("*")` with a `?? false`
-- fallback, and its write path retries without the column on a missing-column
-- error. So the deployed app works whether or not you have run this yet -- the
-- only difference is whether the eye toggle survives a reload.
-- ===========================================================================

begin;

alter table public.user_preferences
  add column if not exists hide_financial_amounts boolean not null default false;

comment on column public.user_preferences.hide_financial_amounts is
  'Whether this user has masked the money figures on Overview''s Collected card. '
  'Presentation only — it hides amounts this viewer is already authorised to see '
  '(the card is owner-only via canSeeFinancialReports, and payments_select in '
  'migration 0025 is what actually enforces that). Never treat it as an access '
  'control: a staff member cannot see these numbers whatever this column says.';

commit;
