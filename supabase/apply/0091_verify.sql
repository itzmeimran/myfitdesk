-- ===========================================================================
-- VERIFY: migration 0091 (whatsapp_messages gets its missing UPDATE policy)
--
-- Run this in the Supabase SQL Editor AFTER 0091_combined.sql.
--
-- Sections 1-3 are strictly READ-ONLY (catalog checks + informational
-- counts) -- safe to re-run any time. Section 4 does temporarily
-- `set local role authenticated` inside a transaction it always rolls back
-- afterward, on purpose: the SQL Editor runs as a superuser, which BYPASSES
-- RLS, so a plain update from here would prove nothing about what a real
-- signed-in session can do.
--
-- Read the first result set: every row must say PASS.
-- ===========================================================================

-- ── 1. The checks ──────────────────────────────────────────────────────────
with pol as (
  select policyname, cmd, roles, qual, with_check
    from pg_policies
   where schemaname = 'public' and tablename = 'whatsapp_messages'
),
rel as (
  select relrowsecurity, relforcerowsecurity
    from pg_class where oid = 'public.whatsapp_messages'::regclass
),
checks as (
  select 1 as ord,
         'whatsapp_messages_update policy exists' as check_name,
         exists (select 1 from pol where policyname = 'whatsapp_messages_update') as ok,
         'the policy this migration adds' as detail

  union all select 2,
         'it is an UPDATE policy',
         exists (select 1 from pol where policyname = 'whatsapp_messages_update' and cmd = 'UPDATE'),
         'not accidentally SELECT/INSERT/ALL'

  union all select 3,
         'it applies to the authenticated role',
         exists (select 1 from pol where policyname = 'whatsapp_messages_update'
                   and 'authenticated' = any (roles)),
         'not anon, not public'

  union all select 4,
         'USING matches the org-membership + owner-or-staff predicate',
         exists (select 1 from pol where policyname = 'whatsapp_messages_update'
                   and qual ilike '%current_user_org_ids%'
                   and qual ilike '%is_owner_or_staff%'),
         'same predicate as the existing insert/select policies'

  union all select 5,
         'WITH CHECK matches the same predicate',
         exists (select 1 from pol where policyname = 'whatsapp_messages_update'
                   and with_check ilike '%current_user_org_ids%'
                   and with_check ilike '%is_owner_or_staff%'),
         'stops a row being re-pointed at a different organization'

  union all select 6,
         'the existing select policy is untouched',
         exists (select 1 from pol where policyname = 'whatsapp_messages_select' and cmd = 'SELECT'),
         '0091 must not have disturbed migration 0006''s policies'

  union all select 7,
         'the existing insert policy is untouched',
         exists (select 1 from pol where policyname = 'whatsapp_messages_insert' and cmd = 'INSERT'),
         '0091 must not have disturbed migration 0006''s policies'

  union all select 8,
         'RLS is still enabled',
         (select relrowsecurity from rel),
         'unchanged from 0006'

  union all select 9,
         'RLS is still FORCED',
         (select relforcerowsecurity from rel),
         'forced is what stops the table owner bypassing it -- and what made the missing policy a real no-op instead of a warning'

  union all select 10,
         'exactly one UPDATE policy (no duplicate from a re-run)',
         (select count(*) from pol where cmd = 'UPDATE') = 1,
         'the combined script drops-then-creates, so a second run must not leave two'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: every policy currently on whatsapp_messages ──────────
select policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'whatsapp_messages'
 order by cmd, policyname;

-- ── 3. Informational: real evidence of the bug on this project's own data ──
-- Rows genuinely stranded by the missing policy: inserted by the inline
-- auto-receipt path (which uses the caller's own RLS-scoped client), stuck
-- at 'processing', locked more than 5 minutes ago -- long past both the
-- 2-minute stale-lock window AND a normal Graph round trip, so these are not
-- "still sending", they are stuck. Expect this to be non-zero if the bug
-- described in 0091's header has actually happened on this project, and
-- expect NO NEW rows here once 0091 is applied and the app keeps running.
select id, organization_id, member_id, status, origin, locked_at, created_at,
       now() - locked_at as stuck_for
  from public.whatsapp_messages
 where direction = 'outbound'
   and status = 'processing'
   and locked_at is not null
   and locked_at < now() - interval '5 minutes'
 order by created_at desc
 limit 20;

-- ── 4. The real behavioural check: impersonate a live owner/staff session ──
-- The SQL Editor runs as a superuser, which BYPASSES RLS -- so a plain
-- update here would prove nothing about what the app itself can do. This
-- sets the JWT claims and role the way PostgREST does, attempts a real
-- UPDATE against a real row, measures whether it actually changed anything,
-- and rolls back either way -- nothing is left modified.
begin;

-- Pick a real owner-or-staff person and a whatsapp_messages row that
-- actually belongs to their organization. Captured BEFORE the role switch,
-- while every table is still fully readable.
select set_config(
         'request.jwt.claims',
         coalesce(
           (select json_build_object('sub', m.user_id, 'role', 'authenticated')::text
              from public.staff_memberships m
              join public.whatsapp_messages w on w.organization_id = m.organization_id
             where m.role in ('owner', 'staff')
             order by m.created_at
             limit 1),
           '{}'),
         true) as impersonated_claims,
       -- The target row's id, captured the same way, so section 4 below can
       -- attempt to update the exact same row the impersonated person
       -- actually has access to.
       set_config(
         'fitdesk.target_message_id',
         coalesce(
           (select w.id::text
              from public.staff_memberships m
              join public.whatsapp_messages w on w.organization_id = m.organization_id
             where m.role in ('owner', 'staff')
             order by m.created_at
             limit 1),
           ''),
         true) as target_message_id;

set local role authenticated;

do $$
declare
  v_id uuid := nullif(current_setting('fitdesk.target_message_id', true), '')::uuid;
  v_rows integer;
begin
  if v_id is null then
    raise notice 'INCONCLUSIVE -- no owner-or-staff person with at least one whatsapp_messages row in their organization to test with';
    return;
  end if;

  update public.whatsapp_messages
     set error_message = 'migration-0091-verify-probe'
   where id = v_id;
  get diagnostics v_rows = row_count;

  if v_rows = 1 then
    raise notice 'PASS -- an owner/staff session updated its own organization''s whatsapp_messages row (this is exactly what the auto-receipt send path needs to do)';
  else
    raise notice '*** FAIL *** -- an owner/staff session could not update its own organization''s row (% rows affected) -- 0091 has not taken effect', v_rows;
  end if;
end $$;

rollback;

-- Belt and braces: the rollback above already dropped the role change, but if
-- you ran only part of this file, make sure you are yourself again.
reset role;
