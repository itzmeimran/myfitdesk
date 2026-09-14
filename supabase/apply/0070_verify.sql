-- Run this in the Supabase SQL Editor AFTER pasting
-- supabase/migrations/0070_overview_financial_visibility.sql.
--
-- 0070 is a single `add column if not exists`, so there is no function to
-- check for the both-revokes trap here. What is worth confirming is the
-- column's shape (a nullable or default-true column would change the
-- Collected card's behaviour for every existing user) and that the table's
-- own-row-only RLS is still the only way in.

-- 1. The column exists, is NOT NULL, and defaults to false (= amounts
--    visible, exactly how the card behaved before this migration).
--    Expect one row: boolean / NO / false
select column_name, data_type, is_nullable, column_default
from information_schema.columns
where table_schema = 'public'
  and table_name = 'user_preferences'
  and column_name = 'hide_financial_amounts';

-- 2. No existing user was switched to hidden by the migration.
--    Expect hidden_count = 0 immediately after applying.
select count(*) filter (where hide_financial_amounts) as hidden_count,
       count(*)                                       as total_preference_rows
from public.user_preferences;

-- 3. RLS is still own-row-only — three policies, all keyed on auth.uid(),
--    and no owner/organization carve-out. Preferences are not gym data.
--    Expect exactly: user_preferences_insert_own / _select_own / _update_own
select policyname, cmd, qual, with_check
from pg_policies
where schemaname = 'public' and tablename = 'user_preferences'
order by policyname;

-- 4. RLS is enabled AND forced (forced is what stops the table owner
--    bypassing it).  Expect: t / t
select relrowsecurity as rls_enabled, relforcerowsecurity as rls_forced
from pg_class
where oid = 'public.user_preferences'::regclass;
