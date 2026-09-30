-- ===========================================================================
-- VERIFY: migration 0093 (subscription_paid_minor role gate)
--
-- Run this in the Supabase SQL Editor AFTER 0093_combined.sql, on the same
-- (DEV) project.
--
-- Sections 1-2 are read-only catalog/privilege checks. Section 3 is a real
-- behavioural test: it looks for an org in THIS project that already has a
-- trainer and a subscription with real succeeded payments, impersonates
-- that trainer and confirms they now get 0, then impersonates an owner of
-- the same org and confirms they still get the real sum. It reads existing
-- data only -- nothing is inserted, updated or deleted -- and the whole
-- section runs inside a transaction that is always rolled back.
--
-- If this dev project has no org with both a trainer and a real paid
-- subscription, section 3 reports INCONCLUSIVE rather than a false PASS --
-- that is expected on a mostly-empty dev database, not a sign of a problem.
-- Read every result set: every row in section 1 must say PASS.
-- ===========================================================================

-- ── 1. The function's own definition now includes the role check ──────────
with fn as (
  select pg_get_functiondef(oid) as def
    from pg_proc
   where proname = 'subscription_paid_minor'
     and pronamespace = 'public'::regnamespace
),
checks as (
  select 1 as ord,
         'subscription_paid_minor exists' as check_name,
         exists (select 1 from fn) as ok,
         'the function this script patches' as detail

  union all select 2,
         'now checks app.is_owner_or_staff',
         exists (select 1 from fn where def ilike '%is_owner_or_staff%'),
         'this is the actual fix -- was missing before 0093'

  union all select 3,
         'still scopes by org and branch',
         exists (select 1 from fn where def ilike '%current_user_org_ids%' and def ilike '%current_user_branch_ids%'),
         'unchanged from before 0093 -- this script only adds the role check'

  union all select 4,
         'still filters status = succeeded',
         exists (select 1 from fn where def ilike '%succeeded%'),
         'unchanged from before 0093'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Grants: both revokes landed, per this project's own recorded trap ──
select
  has_function_privilege('anon', 'public.subscription_paid_minor(uuid)', 'execute') as anon_can_execute,
  has_function_privilege('authenticated', 'public.subscription_paid_minor(uuid)', 'execute') as authenticated_can_execute,
  has_function_privilege('service_role', 'public.subscription_paid_minor(uuid)', 'execute') as service_role_can_execute;
-- Expect: anon_can_execute = false, the other two = true.

-- ── 3. Behavioural check: impersonate a real trainer, then a real owner ───
begin;

do $$
declare
  v_org uuid;
  v_trainer uuid;
  v_owner uuid;
  v_sub uuid;
  v_real_sum bigint;
begin
  select p.organization_id, sm_t.user_id, p.subscription_id, sum(p.amount_minor)
    into v_org, v_trainer, v_sub, v_real_sum
  from public.payments p
  join public.staff_memberships sm_t
    on sm_t.organization_id = p.organization_id
   and sm_t.branch_id = p.branch_id
   and sm_t.role = 'trainer'
  where p.status = 'succeeded'
    and p.subscription_id is not null
  group by p.organization_id, sm_t.user_id, p.subscription_id
  having sum(p.amount_minor) > 0
  limit 1;

  if v_sub is null then
    raise notice 'INCONCLUSIVE -- no organization in this project has both a trainer and a subscription with real succeeded payments to test against. This is expected on a mostly-empty dev database, not a failure.';
    perform set_config('myfitdesk.verify_0093_ready', 'false', true);
    return;
  end if;

  select user_id into v_owner
    from public.staff_memberships
   where organization_id = v_org and role = 'owner'
   limit 1;

  if v_owner is null then
    raise notice 'INCONCLUSIVE -- found a trainer + paid subscription, but that org has no owner row to compare against.';
    perform set_config('myfitdesk.verify_0093_ready', 'false', true);
    return;
  end if;

  perform set_config('myfitdesk.verify_0093_ready', 'true', true);
  perform set_config('myfitdesk.verify_0093_trainer', v_trainer::text, true);
  perform set_config('myfitdesk.verify_0093_owner', v_owner::text, true);
  perform set_config('myfitdesk.verify_0093_sub', v_sub::text, true);
  perform set_config('myfitdesk.verify_0093_real_sum', v_real_sum::text, true);
  raise notice 'Testing against a real subscription with a paid sum of %', v_real_sum;
end $$;

-- Trainer impersonation -- must now read 0.
set local role authenticator;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('myfitdesk.verify_0093_trainer', true), 'role', 'authenticated')::text,
  true
) where current_setting('myfitdesk.verify_0093_ready', true) = 'true';
set local role authenticated;

select
  case
    when current_setting('myfitdesk.verify_0093_ready', true) is distinct from 'true' then 'INCONCLUSIVE'
    when public.subscription_paid_minor(current_setting('myfitdesk.verify_0093_sub', true)::uuid) = 0 then 'PASS'
    else '*** FAIL ***'
  end as result,
  'trainer now gets 0' as check_name,
  case
    when current_setting('myfitdesk.verify_0093_ready', true) is distinct from 'true' then 'no suitable test data -- see the NOTICE above'
    else 'trainer sees: ' || public.subscription_paid_minor(current_setting('myfitdesk.verify_0093_sub', true)::uuid)::text
       || ' (real sum on the row is ' || coalesce(current_setting('myfitdesk.verify_0093_real_sum', true), 'n/a') || ')'
  end as detail
where current_setting('myfitdesk.verify_0093_ready', true) is not null;

-- Back to the SQL Editor's own (superuser) role before impersonating again.
reset role;

-- Owner impersonation -- must still read the real sum.
set local role authenticator;
select set_config(
  'request.jwt.claims',
  json_build_object('sub', current_setting('myfitdesk.verify_0093_owner', true), 'role', 'authenticated')::text,
  true
) where current_setting('myfitdesk.verify_0093_ready', true) = 'true';
set local role authenticated;

select
  case
    when current_setting('myfitdesk.verify_0093_ready', true) is distinct from 'true' then 'INCONCLUSIVE'
    when public.subscription_paid_minor(current_setting('myfitdesk.verify_0093_sub', true)::uuid)
         = coalesce(current_setting('myfitdesk.verify_0093_real_sum', true), '-1')::bigint then 'PASS'
    else '*** FAIL ***'
  end as result,
  'owner still gets the real sum' as check_name,
  case
    when current_setting('myfitdesk.verify_0093_ready', true) is distinct from 'true' then 'no suitable test data -- see the NOTICE above'
    else 'owner sees: ' || public.subscription_paid_minor(current_setting('myfitdesk.verify_0093_sub', true)::uuid)::text
       || ' (real sum is ' || coalesce(current_setting('myfitdesk.verify_0093_real_sum', true), 'n/a') || ')'
  end as detail
where current_setting('myfitdesk.verify_0093_ready', true) is not null;

reset role;
rollback;
