-- ===========================================================================
-- VERIFY: staff branch payment receipt visibility
--
-- Run after 0094_combined.sql (or after applying migration
-- 20260930125138_staff_branch_payment_receipt_visibility.sql).
--
-- Section 1 checks the policy definitions. Section 2 impersonates real
-- authenticated users against existing data and only reads rows. The whole
-- behavioral section is rolled back. If the project does not have suitable
-- staff/trainer/payment rows, a check reports INCONCLUSIVE instead of a false
-- PASS.
-- ===========================================================================

-- 1. Policy shape and unchanged write boundaries.
with pol as (
  select policyname, cmd, roles, qual, with_check
    from pg_policies
   where schemaname = 'public' and tablename = 'payments'
),
rel as (
  select relrowsecurity
    from pg_class
   where oid = 'public.payments'::regclass
),
checks as (
  select 1 as ord,
         'payments RLS is enabled' as check_name,
         coalesce((select relrowsecurity from rel), false) as ok,
         'the table remains protected by RLS' as detail

  union all select 2,
         'one authenticated SELECT policy exists',
         (select count(*) from pol
           where policyname = 'payments_select'
             and cmd = 'SELECT'
             and 'authenticated' = any (roles)) = 1,
         'no duplicate or public payment-read policy'

  union all select 3,
         'SELECT is organization and branch scoped',
         exists (select 1 from pol
                  where policyname = 'payments_select'
                    and qual ilike '%current_user_org_ids%'
                    and qual ilike '%current_user_branch_ids%'),
         'blocks cross-tenant and cross-branch receipts'

  union all select 4,
         'SELECT requires owner or staff',
         exists (select 1 from pol
                  where policyname = 'payments_select'
                    and qual ilike '%is_owner_or_staff%'),
         'trainers still receive zero payment rows'

  union all select 5,
         'SELECT no longer depends on recorded_by',
         exists (select 1 from pol
                  where policyname = 'payments_select'
                    and qual not ilike '%recorded_by%'),
         'staff can see receipts recorded by a colleague in their branch'

  union all select 6,
         'INSERT still pins recorded_by to auth.uid()',
         exists (select 1 from pol
                  where policyname = 'payments_insert'
                    and cmd = 'INSERT'
                    and with_check ilike '%recorded_by%'
                    and with_check ilike '%auth.uid%'),
         'the SELECT change did not widen payment recording'

  union all select 7,
         'confirmation remains owner-only',
         exists (select 1 from pol
                  where policyname = 'payments_confirm_owner'
                    and cmd = 'UPDATE'
                    and qual ilike '%is_owner%'
                    and with_check ilike '%is_owner%'),
         'staff cannot confirm or reject pending payments'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- Informational: inspect every current policy on payments.
select policyname, cmd, roles, qual, with_check
  from pg_policies
 where schemaname = 'public' and tablename = 'payments'
 order by cmd, policyname;

-- 2. Real RLS behavior using existing rows.
begin;

do $$
declare
  v_payment public.payments%rowtype;
  v_staff uuid;
  v_trainer uuid;
  v_other_branch_staff uuid;
begin
  select p.*
    into v_payment
    from public.payments p
   where exists (
     select 1
       from public.staff_memberships sm
      where sm.organization_id = p.organization_id
        and sm.branch_id = p.branch_id
        and sm.role = 'staff'
        and sm.user_id is distinct from p.recorded_by
        and coalesce(sm.access_status, 'active') = 'active'
   )
   limit 1;

  if v_payment.id is null then
    raise notice 'INCONCLUSIVE -- no payment has a different active staff member in the same branch';
    perform set_config('myfitdesk.verify_0094_ready', 'false', true);
    return;
  end if;

  select sm.user_id
    into v_staff
    from public.staff_memberships sm
   where sm.organization_id = v_payment.organization_id
     and sm.branch_id = v_payment.branch_id
     and sm.role = 'staff'
     and sm.user_id is distinct from v_payment.recorded_by
     and coalesce(sm.access_status, 'active') = 'active'
   limit 1;

  select sm.user_id
    into v_trainer
    from public.staff_memberships sm
   where sm.organization_id = v_payment.organization_id
     and sm.branch_id = v_payment.branch_id
     and sm.role = 'trainer'
     and coalesce(sm.access_status, 'active') = 'active'
   limit 1;

  select sm.user_id
    into v_other_branch_staff
    from public.staff_memberships sm
   where sm.organization_id = v_payment.organization_id
     and sm.branch_id is distinct from v_payment.branch_id
     and sm.role = 'staff'
     and coalesce(sm.access_status, 'active') = 'active'
   limit 1;

  perform set_config('myfitdesk.verify_0094_ready', 'true', true);
  perform set_config('myfitdesk.verify_0094_payment', v_payment.id::text, true);
  perform set_config('myfitdesk.verify_0094_staff', v_staff::text, true);
  perform set_config('myfitdesk.verify_0094_trainer', coalesce(v_trainer::text, ''), true);
  perform set_config('myfitdesk.verify_0094_other_branch_staff', coalesce(v_other_branch_staff::text, ''), true);
end $$;

set local role authenticator;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('myfitdesk.verify_0094_staff', true), 'role', 'authenticated')::text,
  true
) where current_setting('myfitdesk.verify_0094_ready', true) = 'true';
set local role authenticated;

select case
         when current_setting('myfitdesk.verify_0094_ready', true) is distinct from 'true' then 'INCONCLUSIVE'
         when count(*) = 1 then 'PASS'
         else '*** FAIL ***'
       end as result,
       'same-branch staff sees a colleague''s receipt' as check_name
  from public.payments
 where id = nullif(current_setting('myfitdesk.verify_0094_payment', true), '')::uuid;

reset role;
set local role authenticator;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('myfitdesk.verify_0094_trainer', true), 'role', 'authenticated')::text,
  true
) where nullif(current_setting('myfitdesk.verify_0094_trainer', true), '') is not null;
set local role authenticated;

select case
         when nullif(current_setting('myfitdesk.verify_0094_trainer', true), '') is null then 'INCONCLUSIVE'
         when count(*) = 0 then 'PASS'
         else '*** FAIL ***'
       end as result,
       'same-branch trainer sees no receipt' as check_name
  from public.payments
 where id = nullif(current_setting('myfitdesk.verify_0094_payment', true), '')::uuid;

reset role;
set local role authenticator;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('myfitdesk.verify_0094_other_branch_staff', true), 'role', 'authenticated')::text,
  true
) where nullif(current_setting('myfitdesk.verify_0094_other_branch_staff', true), '') is not null;
set local role authenticated;

select case
         when nullif(current_setting('myfitdesk.verify_0094_other_branch_staff', true), '') is null then 'INCONCLUSIVE'
         when count(*) = 0 then 'PASS'
         else '*** FAIL ***'
       end as result,
       'staff in another branch sees no receipt' as check_name
  from public.payments
 where id = nullif(current_setting('myfitdesk.verify_0094_payment', true), '')::uuid;

reset role;
rollback;
