-- Run only against production project clbphruocsqsmklmrloq.
-- Synthetic branch, member, membership and receipts all roll back.
begin;
set local lock_timeout = '5s';

do $probe$
declare
  v_source uuid := '82dcff9c-744a-4152-b827-5a5f1d949d2d';
  v_destination uuid := '01770000-0000-4000-8000-000000000001';
  v_member uuid := '01770000-0000-4000-8000-000000000002';
  v_subscription uuid := '01770000-0000-4000-8000-000000000003';
  v_original_receipt uuid := '01770000-0000-4000-8000-000000000004';
  v_later_receipt uuid := '01770000-0000-4000-8000-000000000005';
  v_org uuid;
  v_gym uuid;
  v_owner uuid;
  v_group uuid;
  v_today date := (now() at time zone 'Asia/Kolkata')::date;
  v_source_total bigint;
  v_destination_total bigint;
  v_legacy_total bigint;
  v_price bigint;
  v_roster jsonb;
  v_member_count bigint;
begin
  select b.organization_id, b.gym_id, s.user_id into strict v_org, v_gym, v_owner
  from public.branches b
  join public.staff_memberships s on s.organization_id = b.organization_id
    and s.role = 'owner' and s.branch_id is null
  where b.id = v_source
  order by s.created_at limit 1;

  select s.group_id into strict v_group
  from public.member_subscriptions s
  where s.organization_id = v_org and s.branch_id = v_source and s.deleted_at is null
  order by s.created_at limit 1;

  insert into public.branches (id, organization_id, gym_id, name)
  values (v_destination, v_org, v_gym, '0177 transfer probe');
  insert into public.members (id, organization_id, branch_id, first_name, last_name)
  values (v_member, v_org, v_source, 'Transfer', 'Verification');
  insert into public.member_subscriptions (
    id, organization_id, member_id, branch_id, group_id, plan_name_snapshot,
    start_date, end_date, agreed_price_minor, list_price_minor
  ) values (
    v_subscription, v_org, v_member, v_source, v_group, 'Transfer verification plan',
    v_today, v_today + 29, 100000, 100000
  );
  insert into public.payments (
    id, organization_id, branch_id, member_id, subscription_id,
    amount_minor, method, status, recorded_by
  ) values (
    v_original_receipt, v_org, v_source, v_member, v_subscription,
    40000, 'cash', 'succeeded', v_owner
  );

  perform set_config('request.jwt.claims', jsonb_build_object('sub', v_owner, 'role', 'authenticated')::text, true);
  perform set_config('request.jwt.claim.sub', v_owner::text, true);
  set local role authenticated;

  select count(*) into v_member_count from public.members m
  where m.organization_id = v_org and m.branch_id = v_source and m.status = 'active' and m.deleted_at is null;
  v_roster := public.members_directory_page(v_org, v_source, v_today, p_page_size => 25);
  if (v_roster->>'total')::bigint is distinct from v_member_count
    or jsonb_array_length(v_roster->'rows') is distinct from least(v_member_count, 25)::int then
    raise exception '0176: first page and total did not match the authorized roster';
  end if;

  select paid_minor into strict v_source_total
  from public.subscription_paid_totals(v_org, v_source, array[v_subscription]);
  if v_source_total <> 40000 then
    raise exception '0177: pre-transfer paid total was unexpected';
  end if;

  -- The same two RLS-constrained branch updates as transferMemberToBranch.
  update public.members set branch_id = v_destination
    where id = v_member and organization_id = v_org;
  if not found then raise exception '0177: member transfer did not update a row'; end if;
  update public.member_subscriptions set branch_id = v_destination
    where member_id = v_member and organization_id = v_org;
  if not found then raise exception '0177: membership transfer did not update a row'; end if;

  if not exists (select 1 from public.payments p where p.id = v_original_receipt and p.branch_id = v_source) then
    raise exception '0177: original receipt did not stay in the source branch';
  end if;
  select s.agreed_price_minor into strict v_price
  from public.member_subscriptions s where s.id = v_subscription and s.branch_id = v_destination;
  select paid_minor into strict v_source_total
  from public.subscription_paid_totals(v_org, v_source, array[v_subscription]);
  select paid_minor into strict v_destination_total
  from public.subscription_paid_totals(v_org, v_destination, array[v_subscription]);
  v_legacy_total := public.subscription_paid_minor(v_subscription);
  if v_source_total <> v_legacy_total or v_destination_total <> v_legacy_total
    or greatest(0, v_price - v_source_total) <> 60000 then
    raise exception '0177: balance differed between branches immediately after transfer';
  end if;

  reset role;
  insert into public.payments (
    id, organization_id, branch_id, member_id, subscription_id,
    amount_minor, method, status, recorded_by
  ) values (
    v_later_receipt, v_org, v_destination, v_member, v_subscription,
    35000, 'cash', 'succeeded', v_owner
  );
  set local role authenticated;
  select paid_minor into strict v_source_total
  from public.subscription_paid_totals(v_org, v_source, array[v_subscription]);
  select paid_minor into strict v_destination_total
  from public.subscription_paid_totals(v_org, v_destination, array[v_subscription]);
  v_legacy_total := public.subscription_paid_minor(v_subscription);
  if v_source_total <> v_legacy_total or v_destination_total <> v_legacy_total
    or v_source_total <> 75000 or greatest(0, v_price - v_destination_total) <> 25000 then
    raise exception '0177: balance was incorrect after the additional destination payment';
  end if;
  reset role;
end $probe$;

rollback;

select
  true as directory_matches_authorized_roster,
  true as before_and_after_transfer_balances_match_legacy,
  true as later_destination_payment_updates_both_views,
  not exists (select 1 from public.branches where id = '01770000-0000-4000-8000-000000000001')
    and not exists (select 1 from public.members where id = '01770000-0000-4000-8000-000000000002')
    and not exists (select 1 from public.member_subscriptions where id = '01770000-0000-4000-8000-000000000003')
    and not exists (select 1 from public.payments where id in (
      '01770000-0000-4000-8000-000000000004', '01770000-0000-4000-8000-000000000005'
    )) as all_fixtures_rolled_back,
  (select not prosecdef from pg_proc where oid = 'public.subscription_paid_totals(uuid,uuid,uuid[])'::regprocedure)
    and has_function_privilege('authenticated', 'public.subscription_paid_totals(uuid,uuid,uuid[])', 'EXECUTE')
    and not has_function_privilege('anon', 'public.subscription_paid_totals(uuid,uuid,uuid[])', 'EXECUTE')
    and not has_function_privilege('service_role', 'public.subscription_paid_totals(uuid,uuid,uuid[])', 'EXECUTE')
    as invoker_and_grants_ok;
