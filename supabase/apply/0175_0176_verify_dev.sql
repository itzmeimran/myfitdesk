-- Dev-only verifier. Select project pgedlnxuuelmtpmbkdwm explicitly.
-- Checks real dev roster and payments without modifying business records.
do $verification$
declare
  v_branch_id uuid := 'e132624a-47c3-41b3-befe-1c83683ce584';
  org_id uuid;
  owner_id uuid;
  roster jsonb;
  expected bigint;
  ids uuid[];
  tested integer;
  balances_match boolean;
begin
  select b.organization_id, s.user_id into strict org_id, owner_id
    from public.branches b join public.staff_memberships s on s.organization_id=b.organization_id and s.role='owner'
    where b.id=v_branch_id order by s.created_at limit 1;
  perform set_config('request.jwt.claims', jsonb_build_object('sub',owner_id,'role','authenticated')::text,true);
  perform set_config('request.jwt.claim.sub',owner_id::text,true);
  set local role authenticated;
  select count(*) into expected from public.members m where m.organization_id=org_id and m.branch_id=v_branch_id and m.deleted_at is null and m.status='active';
  roster := public.members_directory_page(org_id,v_branch_id,(now() at time zone 'Asia/Kolkata')::date,p_page_size=>25);
  if expected=0 or (roster->>'total')::bigint is distinct from expected or jsonb_array_length(roster->'rows') is distinct from least(expected,25)::integer then
    raise exception '0176 compare against authorized roster failed';
  end if;
  select array_agg(s.id) into ids from (select id from public.member_subscriptions s where s.organization_id=org_id and s.branch_id=v_branch_id limit 25) s;
  select count(*), bool_and(b.paid_minor=public.subscription_paid_minor(b.subscription_id)) into tested, balances_match
    from public.subscription_paid_totals(org_id,v_branch_id,ids) b;
  if tested=0 or tested is distinct from cardinality(ids) or balances_match is distinct from true then
    raise exception '0175 compare against legacy paid totals failed';
  end if;
  reset role;
end $verification$;
select
 (select count(*)=2 and bool_and(not p.prosecdef and has_function_privilege('authenticated',p.oid,'execute') and not has_function_privilege('anon',p.oid,'execute'))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('subscription_paid_totals','members_directory_page')) as invoker_and_grants_ok,
 (select i.indisvalid from pg_index i where i.indexrelid=to_regclass('public.member_subscriptions_directory_term_idx')) as directory_index_valid,
 true as owner_roster_and_paid_totals_match;
