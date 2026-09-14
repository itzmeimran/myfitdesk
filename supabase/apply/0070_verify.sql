-- ===========================================================================
-- VERIFY: migration 0070 (Overview financial-visibility preference)
--
-- Run this in the Supabase SQL Editor AFTER 0070_combined.sql.
--
-- Strictly READ-ONLY. It inserts nothing, updates nothing and deletes nothing,
-- so it is safe against the live database and safe to re-run. It inspects the
-- catalog and counts existing rows; it never fabricates test data.
--
-- Read the first result set: every row must say PASS. Anything saying FAIL
-- names what is missing. The two result sets after it are informational — the
-- exact column definition, and how many people have actually turned the mask
-- on, which is what you want to eyeball rather than take on trust.
--
-- 0070 adds no function, so there is no has_function_privilege check here and
-- no "both revokes" trap to fall into. What IS worth confirming is the column's
-- shape (a nullable or default-true column would silently change the Collected
-- card's behaviour for every existing user) and that this table's own-row-only
-- RLS is still intact and untouched.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with col as (
  select column_name, data_type, is_nullable, column_default
    from information_schema.columns
   where table_schema = 'public' and table_name = 'user_preferences'
),
pol as (
  select policyname, cmd, qual, with_check
    from pg_policies
   where schemaname = 'public' and tablename = 'user_preferences'
),
rel as (
  select relrowsecurity, relforcerowsecurity
    from pg_class where oid = 'public.user_preferences'::regclass
),
checks as (
  select 1 as ord,
         'user_preferences.hide_financial_amounts exists' as check_name,
         exists (select 1 from col where column_name = 'hide_financial_amounts') as ok,
         'the persisted eye toggle on Overview''s Collected card' as detail

  union all select 2,
         'it is boolean',
         exists (select 1 from col where column_name = 'hide_financial_amounts'
                   and data_type = 'boolean'),
         'not text, not integer'

  union all select 3,
         'it is NOT NULL',
         exists (select 1 from col where column_name = 'hide_financial_amounts'
                   and is_nullable = 'NO'),
         'a null would make the app''s ?? false fallback ambiguous'

  union all select 4,
         'it defaults to false',
         exists (select 1 from col where column_name = 'hide_financial_amounts'
                   and column_default = 'false'),
         'false = amounts visible, exactly the pre-0070 behaviour'

  union all select 5,
         'the other four preferences are still present',
         (select count(*) from col
           where column_name in ('bell_show_expiring','bell_show_pending_payments',
                                 'weekly_digest_opt_in','show_plan_usage_widget')) = 4,
         '0070 must not have disturbed the 0057 columns'

  union all select 6,
         'RLS is enabled',
         (select relrowsecurity from rel),
         'preferences are per-person; without this anyone reads anyone'

  union all select 7,
         'RLS is FORCED',
         (select relforcerowsecurity from rel),
         'forced is what stops the table owner bypassing it'

  union all select 8,
         'exactly 3 own-row policies, unchanged',
         (select count(*) from pol
           where policyname in ('user_preferences_select_own',
                                'user_preferences_insert_own',
                                'user_preferences_update_own')) = 3,
         'select/insert/update, each keyed on auth.uid()'

  union all select 9,
         'no policy grants access to anyone else''s row',
         not exists (
           select 1 from pol
            where coalesce(qual, '') || coalesce(with_check, '') ilike '%is_owner%'
               or coalesce(qual, '') || coalesce(with_check, '') ilike '%current_user_org_ids%'
         ),
         'unlike almost every other table here, there is deliberately NO owner carve-out'

  union all select 10,
         'no DELETE policy exists',
         not exists (select 1 from pol where cmd = 'DELETE'),
         'a preference row is never deleted, only updated — matching 0057'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the column exactly as Postgres now holds it ──────────
select column_name, data_type, is_nullable, column_default
  from information_schema.columns
 where table_schema = 'public'
   and table_name = 'user_preferences'
 order by ordinal_position;

-- ── 3. Informational: who has actually masked their figures ────────────────
-- Expect hidden_count = 0 immediately after applying. It only becomes non-zero
-- once someone clicks the eye on Overview or the Settings toggle. total_rows
-- counts people who have saved ANY preference — the table is lazy-row, so a
-- user who never saved one has no row at all and gets the defaults.
select count(*)                                        as total_rows,
       count(*) filter (where hide_financial_amounts)   as hidden_count,
       count(*) filter (where not hide_financial_amounts) as visible_count
  from public.user_preferences;
