-- DEV acceptance probe for migration 0170. Every fixture write is rolled back.
-- Proves a 501st, older overdue lead remains reachable through the server
-- filter and that aggregate totals describe the full branch, not one page.

begin;

do $$
declare
  v_organization_id uuid;
  v_branch_id uuid;
  v_prefix text := 'c2-rollback-' || substr(gen_random_uuid()::text, 1, 8);
  v_old_lead_id uuid := gen_random_uuid();
  v_payload jsonb;
  v_branch_total bigint;
begin
  select b.organization_id, b.id
  into v_organization_id, v_branch_id
  from public.branches b
  order by b.created_at, b.id
  limit 1;

  if v_branch_id is null then
    raise exception '0170 behavior test needs at least one branch.';
  end if;

  insert into public.leads (
    id, organization_id, branch_id, name, source, status,
    follow_up_date, created_at, updated_at
  )
  select
    case when n = 501 then v_old_lead_id else gen_random_uuid() end,
    v_organization_id,
    v_branch_id,
    v_prefix || '-' || lpad(n::text, 3, '0'),
    'other',
    'follow_up',
    current_date - case when n = 501 then 45 else 2 end,
    clock_timestamp() - case when n = 501 then interval '2 years' else interval '1 minute' end,
    clock_timestamp()
  from generate_series(1, 501) n;

  v_payload := public.lead_board_page(
    v_organization_id,
    v_branch_id,
    'due_follow_up',
    'other',
    v_prefix,
    current_date,
    25,
    500
  );

  select count(*) into v_branch_total
  from public.leads
  where organization_id = v_organization_id and branch_id = v_branch_id;

  if (v_payload ->> 'filteredTotal')::integer <> 501 then
    raise exception 'Expected 501 filtered leads, got %', v_payload ->> 'filteredTotal';
  end if;
  if (v_payload ->> 'offset')::integer <> 500 then
    raise exception 'Expected offset 500, got %', v_payload ->> 'offset';
  end if;
  if not exists (
    select 1
    from jsonb_array_elements(v_payload -> 'rows') row_data
    where row_data ->> 'id' = v_old_lead_id::text
      and (row_data ->> 'follow_up_date')::date = current_date - 45
  ) then
    raise exception 'The older overdue 501st lead was not returned.';
  end if;
  if (v_payload -> 'summary' ->> 'total')::bigint <> v_branch_total then
    raise exception 'Branch aggregate total does not match the full branch.';
  end if;

  raise notice '0170 behavior PASS: older overdue lead reached after 500 rows; totals are exact.';
end;
$$;

rollback;
