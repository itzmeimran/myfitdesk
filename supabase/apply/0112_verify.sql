-- Verify 0112 (organizations.tagline). READ-ONLY: the behaviour checks run
-- inside a block that is always rolled back, so nothing is saved.
-- Paste the whole file into the Supabase SQL Editor and run it. It ends in ONE
-- result table (the editor only shows the last one). Every row should read
-- PASS, or INCONCLUSIVE where the project has no suitable user to test with.
--
-- Run on dev first, then on prod after applying 0112_combined.sql.

drop table if exists pg_temp.verify_0112;
create temp table verify_0112 (ord int, check_name text, result text);

do $verify$
declare
  owner_user uuid;
  own_org uuid;
  other_org uuid;
  staff_user uuid;
  staff_org uuid;
  has_column boolean;
  n int;
  r_set text; r_long text; r_clear text; r_other text; r_staff text;
  fingerprint_before text;
  fingerprint_after text;
begin
  -- ── 1. Catalog ─────────────────────────────────────────────────────────
  select exists (select 1 from information_schema.columns
                  where table_schema = 'public' and table_name = 'organizations'
                    and column_name = 'tagline' and data_type = 'text' and is_nullable = 'YES')
    into has_column;
  insert into verify_0112 values
    (1, 'tagline column exists, text, nullable', case when has_column then 'PASS' else '*** FAIL ***' end),
    (2, 'length/blank check constraint present',
      case when exists (select 1 from pg_constraint
                         where conname = 'organizations_tagline_check'
                           and conrelid = 'public.organizations'::regclass)
           then 'PASS' else '*** FAIL ***' end),
    -- 0112 adds no policy; updates must still be owner-only (0001).
    (3, 'organizations_update is still owner-only',
      case when exists (select 1 from pg_policies
                         where schemaname = 'public' and tablename = 'organizations'
                           and policyname = 'organizations_update' and cmd = 'UPDATE'
                           and qual like '%is_owner%' and with_check like '%is_owner%')
           then 'PASS' else '*** FAIL ***' end);

  if not has_column then
    insert into verify_0112 values (4, 'behaviour checks', 'SKIPPED — apply 0112_combined.sql first');
    return;
  end if;

  execute 'select count(*) filter (where tagline is not null) from public.organizations' into n;
  insert into verify_0112 values (4, 'gyms that already have a tagline (0 right after applying)', n::text);

  execute 'select md5(coalesce(string_agg(id::text || ''='' || coalesce(tagline, ''''), '','' order by id), '''')) from public.organizations'
    into fingerprint_before;

  -- People to impersonate, picked while still a superuser.
  select user_id, organization_id into owner_user, own_org
    from public.staff_memberships where role = 'owner' order by created_at limit 1;
  select o.id into other_org from public.organizations o
   where not exists (select 1 from public.staff_memberships m
                      where m.organization_id = o.id and m.user_id = owner_user and m.role = 'owner')
   limit 1;
  select user_id, organization_id into staff_user, staff_org
    from public.staff_memberships where role <> 'owner' order by created_at limit 1;

  -- ── 2. Owner: set, over-limit, clear, another gym ──────────────────────
  -- The SQL Editor bypasses RLS, so act as the owner the way PostgREST does.
  -- This also proves the gym-identity lock (name/address) does not block it.
  if owner_user is null then
    r_set := 'INCONCLUSIVE — no owner in this project';
  else
    begin
      perform set_config('request.jwt.claims',
        json_build_object('sub', owner_user, 'role', 'authenticated')::text, true);
      execute 'set local role authenticated';

      begin
        execute 'update public.organizations set tagline = $1 where id = $2'
          using 'Unisex Gym • Fully Air-Conditioned', own_org;
        get diagnostics n = row_count;
        r_set := case when n = 1 then 'PASS' else '*** FAIL *** rows updated: ' || n end;
      exception when others then r_set := '*** FAIL *** ' || sqlerrm;
      end;

      begin
        execute 'update public.organizations set tagline = repeat(''x'', 121) where id = $1' using own_org;
        r_long := '*** FAIL *** 121 characters were accepted';
      exception when check_violation then r_long := 'PASS';
      when others then r_long := '*** FAIL *** ' || sqlerrm;
      end;

      begin
        execute 'update public.organizations set tagline = null where id = $1' using own_org;
        get diagnostics n = row_count;
        r_clear := case when n = 1 then 'PASS' else '*** FAIL *** rows updated: ' || n end;
      exception when others then r_clear := '*** FAIL *** ' || sqlerrm;
      end;

      if other_org is null then
        r_other := 'INCONCLUSIVE — only one gym in this project';
      else
        begin
          execute 'update public.organizations set tagline = ''should not land'' where id = $1' using other_org;
          get diagnostics n = row_count;
          r_other := case when n = 0 then 'PASS' else '*** FAIL *** another gym''s tagline was changed' end;
        exception when insufficient_privilege then r_other := 'PASS (refused)';
        when others then r_other := '*** FAIL *** ' || sqlerrm;
        end;
      end if;

      raise exception using errcode = 'P0001', message = 'verify_0112_rollback';
    exception when sqlstate 'P0001' then
      if sqlerrm <> 'verify_0112_rollback' then raise; end if;
    end;
  end if;

  -- ── 3. Staff/trainer cannot change their gym's tagline ─────────────────
  if staff_user is null then
    r_staff := 'INCONCLUSIVE — no staff or trainer in this project';
  else
    begin
      perform set_config('request.jwt.claims',
        json_build_object('sub', staff_user, 'role', 'authenticated')::text, true);
      execute 'set local role authenticated';
      begin
        execute 'update public.organizations set tagline = ''should not land'' where id = $1' using staff_org;
        get diagnostics n = row_count;
        r_staff := case when n = 0 then 'PASS' else '*** FAIL *** a non-owner changed the tagline' end;
      exception when insufficient_privilege then r_staff := 'PASS (refused)';
      when others then r_staff := '*** FAIL *** ' || sqlerrm;
      end;
      raise exception using errcode = 'P0001', message = 'verify_0112_rollback';
    exception when sqlstate 'P0001' then
      if sqlerrm <> 'verify_0112_rollback' then raise; end if;
    end;
  end if;

  execute 'select md5(coalesce(string_agg(id::text || ''='' || coalesce(tagline, ''''), '','' order by id), '''')) from public.organizations'
    into fingerprint_after;

  insert into verify_0112 values
    (5, 'owner can set own tagline', coalesce(r_set, 'INCONCLUSIVE')),
    (6, 'over 120 characters is refused', coalesce(r_long, 'INCONCLUSIVE')),
    (7, 'owner can clear own tagline', coalesce(r_clear, 'INCONCLUSIVE')),
    (8, 'owner cannot change another gym''s tagline', coalesce(r_other, 'INCONCLUSIVE')),
    (9, 'staff/trainer cannot change their gym''s tagline', r_staff),
    (10, 'nothing was saved by this script (every tagline unchanged)',
      case when fingerprint_before = fingerprint_after then 'PASS' else '*** FAIL ***' end);
end
$verify$;

select check_name, result from verify_0112 order by ord;
