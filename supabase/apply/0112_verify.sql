-- Verify 0112 (organizations.tagline). READ-ONLY: sections 3 and 4 make
-- changes only inside transactions that end in ROLLBACK, so nothing is saved.
-- Paste the whole file into the Supabase SQL Editor. Every row should read
-- PASS (or INCONCLUSIVE where the project has no suitable user to test with).
--
-- Run this on dev first, then on prod after applying 0112_combined.sql.

-- ── 1. Catalog ──────────────────────────────────────────────────────────
select 'tagline column exists, text, nullable' as check_name,
       case when exists (
         select 1 from information_schema.columns
          where table_schema = 'public' and table_name = 'organizations'
            and column_name = 'tagline' and data_type = 'text' and is_nullable = 'YES')
            then 'PASS' else '*** FAIL ***' end as result
union all
select 'length/blank check constraint present',
       case when exists (
         select 1 from pg_constraint
          where conname = 'organizations_tagline_check'
            and conrelid = 'public.organizations'::regclass)
            then 'PASS' else '*** FAIL ***' end
union all
-- 0112 adds no policy; updates must still be owner-only (0001).
select 'organizations_update is still owner-only',
       case when exists (
         select 1 from pg_policies
          where schemaname = 'public' and tablename = 'organizations'
            and policyname = 'organizations_update'
            and cmd = 'UPDATE' and qual like '%is_owner%' and with_check like '%is_owner%')
            then 'PASS' else '*** FAIL ***' end;

-- Informational: how many gyms have a tagline. 0 right after applying —
-- the migration never fills one in.
select count(*) filter (where tagline is not null) as gyms_with_tagline,
       count(*)                                    as gyms_total
  from public.organizations;

-- ── 2. Behaviour: an owner can set, reject-over-limit, and clear ─────────
-- The SQL Editor is a superuser and bypasses RLS, so this impersonates a real
-- owner the way PostgREST does. It also proves the gym-identity lock trigger
-- (which locks name/address once set) does not block the tagline.
begin;

select set_config('request.jwt.claims',
         coalesce((select json_build_object('sub', user_id, 'role', 'authenticated')::text
                     from public.staff_memberships where role = 'owner'
                    order by created_at limit 1), '{}'), true) as impersonated_owner,
       set_config('fitdesk.own_org',
         coalesce((select organization_id::text from public.staff_memberships
                    where role = 'owner' order by created_at limit 1), ''), true) as own_org,
       -- Another organization this owner does NOT own, captured as superuser.
       set_config('fitdesk.other_org',
         coalesce((select o.id::text from public.organizations o
                    where o.id not in (select organization_id from public.staff_memberships
                                        where role = 'owner'
                                          and user_id = (select user_id from public.staff_memberships
                                                          where role = 'owner' order by created_at limit 1))
                    limit 1), ''), true) as other_org;

set local role authenticated;

do $$
declare
  own uuid := nullif(current_setting('fitdesk.own_org'), '')::uuid;
  other uuid := nullif(current_setting('fitdesk.other_org'), '')::uuid;
  n int;
begin
  if own is null then
    perform set_config('fitdesk.r_set', 'INCONCLUSIVE — no owner in this project', true);
    return;
  end if;

  begin
    update public.organizations set tagline = 'Unisex Gym • Fully Air-Conditioned' where id = own;
    get diagnostics n = row_count;
    perform set_config('fitdesk.r_set',
      case when n = 1 and (select tagline from public.organizations where id = own)
                         = 'Unisex Gym • Fully Air-Conditioned'
           then 'PASS' else '*** FAIL *** (rows updated: ' || n || ')' end, true);
  exception when others then
    perform set_config('fitdesk.r_set', '*** FAIL *** ' || sqlerrm, true);
  end;

  begin
    update public.organizations set tagline = repeat('x', 121) where id = own;
    perform set_config('fitdesk.r_long', '*** FAIL *** 121 characters were accepted', true);
  exception when check_violation then
    perform set_config('fitdesk.r_long', 'PASS', true);
  when others then
    perform set_config('fitdesk.r_long', '*** FAIL *** ' || sqlerrm, true);
  end;

  begin
    update public.organizations set tagline = null where id = own;
    get diagnostics n = row_count;
    perform set_config('fitdesk.r_clear',
      case when n = 1 and (select tagline from public.organizations where id = own) is null
           then 'PASS' else '*** FAIL ***' end, true);
  exception when others then
    perform set_config('fitdesk.r_clear', '*** FAIL *** ' || sqlerrm, true);
  end;

  if other is null then
    perform set_config('fitdesk.r_other', 'INCONCLUSIVE — only one gym in this project', true);
  else
    begin
      update public.organizations set tagline = 'should not land' where id = other;
      get diagnostics n = row_count;
      perform set_config('fitdesk.r_other',
        case when n = 0 then 'PASS' else '*** FAIL *** another gym''s tagline was changed' end, true);
    exception when insufficient_privilege then
      perform set_config('fitdesk.r_other', 'PASS (refused)', true);
    when others then
      perform set_config('fitdesk.r_other', '*** FAIL *** ' || sqlerrm, true);
    end;
  end if;
end
$$;

select 'owner can set own tagline'                 as check_name, current_setting('fitdesk.r_set')   as result
union all select 'over 120 characters is refused',            current_setting('fitdesk.r_long', true)
union all select 'owner can clear own tagline',               current_setting('fitdesk.r_clear', true)
union all select 'owner cannot change another gym''s tagline', current_setting('fitdesk.r_other', true);

rollback;
reset role;

-- ── 3. Behaviour: a staff member or trainer cannot change the tagline ────
begin;

select set_config('request.jwt.claims',
         coalesce((select json_build_object('sub', user_id, 'role', 'authenticated')::text
                     from public.staff_memberships where role <> 'owner'
                    order by created_at limit 1), '{}'), true) as impersonated_non_owner,
       set_config('fitdesk.their_org',
         coalesce((select organization_id::text from public.staff_memberships
                    where role <> 'owner' order by created_at limit 1), ''), true) as their_org;

set local role authenticated;

do $$
declare
  org uuid := nullif(current_setting('fitdesk.their_org'), '')::uuid;
  n int;
begin
  if org is null then
    perform set_config('fitdesk.r_staff', 'INCONCLUSIVE — no staff or trainer in this project', true);
    return;
  end if;
  update public.organizations set tagline = 'should not land' where id = org;
  get diagnostics n = row_count;
  perform set_config('fitdesk.r_staff',
    case when n = 0 then 'PASS' else '*** FAIL *** a non-owner changed the tagline' end, true);
exception when insufficient_privilege then
  perform set_config('fitdesk.r_staff', 'PASS (refused)', true);
when others then
  perform set_config('fitdesk.r_staff', '*** FAIL *** ' || sqlerrm, true);
end
$$;

select 'staff/trainer cannot change their gym''s tagline' as check_name,
       current_setting('fitdesk.r_staff') as result;

rollback;
reset role;
