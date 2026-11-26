-- A branch transfer moves the subscription; recorded receipts keep their
-- original branch. Preserve the legacy paid total across the receipt branches
-- the caller can read, including when viewing the original branch's history.
create or replace function public.subscription_paid_totals(
  p_organization_id uuid,
  p_branch_id uuid,
  p_subscription_ids uuid[]
) returns table (subscription_id uuid, paid_minor bigint)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if coalesce(cardinality(p_subscription_ids), 0) > 150 then
    raise exception 'At most 150 subscription IDs per request.' using errcode = '22023';
  end if;

  return query
  select s.id, coalesce(sum(p.amount_minor), 0)::bigint
  from public.member_subscriptions s
  left join public.payments p
    on p.subscription_id = s.id
    and p.organization_id = s.organization_id
    and p.status = 'succeeded'
  where s.id = any(p_subscription_ids)
    and s.organization_id = p_organization_id
    and p_branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(s.organization_id)
    and (s.branch_id = p_branch_id or exists (
      select 1 from public.payments receipt
      where receipt.subscription_id = s.id
        and receipt.organization_id = s.organization_id
        and receipt.branch_id = p_branch_id
    ))
  group by s.id;
end;
$$;

revoke all on function public.subscription_paid_totals(uuid, uuid, uuid[]) from public, anon, service_role;
grant execute on function public.subscription_paid_totals(uuid, uuid, uuid[]) to authenticated;
