-- Paid Add-Member sales must not commit a membership without its payment.
-- Uses the existing membership writer; payment insert remains subject to RLS.
create or replace function public.sell_membership_with_payment_write(
  p_organization_id uuid,
  p_member_id uuid,
  p_branch_id uuid,
  p_plan_id uuid,
  p_plan_name_snapshot text,
  p_start_date date,
  p_end_date date,
  p_agreed_price_minor bigint,
  p_list_price_minor bigint,
  p_currency text,
  p_price_override_reason text,
  p_trainer_id uuid,
  p_group_id uuid,
  p_superseded_ids uuid[],
  p_payment_amount_minor bigint,
  p_payment_method text,
  p_payment_reference text,
  p_payment_idempotency_key uuid
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_subscription_id uuid;
  v_payment_id uuid;
  v_previous public.payments%rowtype;
begin
  if auth.uid() is null or not coalesce(
    p_organization_id = any(app.current_user_org_ids())
    and p_branch_id = any(app.current_user_branch_ids())
    and app.is_owner_or_staff(p_organization_id)
    and app.can_record_payments(p_organization_id), false
  ) then
    raise exception 'Not authorized to record this paid membership.' using errcode = '42501';
  end if;
  if p_payment_amount_minor is null or p_payment_amount_minor <= 0
    or p_payment_amount_minor > 100000000
    or p_payment_method is null
    or p_payment_method not in ('cash', 'upi', 'card', 'bank_transfer', 'cheque', 'other')
    or p_payment_idempotency_key is null then
    raise exception 'A positive amount, payment method and retry key are required.' using errcode = '22023';
  end if;
  -- This initial-sale workflow must never cancel an existing membership.
  if coalesce(pg_catalog.cardinality(p_superseded_ids), 0) <> 0 then
    raise exception 'Change existing memberships from the member profile.' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.members m
    where m.id = p_member_id and m.organization_id = p_organization_id
      and m.branch_id = p_branch_id and m.deleted_at is null
  ) then
    raise exception 'Member not found in this branch.' using errcode = '42501';
  end if;

  -- Serialise simultaneous submissions of the same request until commit.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(
    p_organization_id::text || ':membership-payment:' || p_payment_idempotency_key::text, 0
  ));
  select * into v_previous from public.payments
    where organization_id = p_organization_id and idempotency_key = p_payment_idempotency_key;
  if found then
    if v_previous.member_id is distinct from p_member_id
      or v_previous.branch_id is distinct from p_branch_id
      or v_previous.amount_minor is distinct from p_payment_amount_minor
      or v_previous.method is distinct from p_payment_method
      or v_previous.currency is distinct from p_currency
      or v_previous.reference is distinct from nullif(pg_catalog.btrim(p_payment_reference), '')
      or v_previous.status is distinct from 'succeeded'
      or not exists (
        select 1 from public.member_subscriptions s
        where s.id = v_previous.subscription_id and s.organization_id = p_organization_id
          and s.member_id = p_member_id and s.branch_id = p_branch_id
          and s.plan_id is not distinct from p_plan_id
          and s.plan_name_snapshot is not distinct from p_plan_name_snapshot
          and s.start_date is not distinct from p_start_date and s.end_date is not distinct from p_end_date
          and s.agreed_price_minor is not distinct from p_agreed_price_minor
          and s.list_price_minor is not distinct from p_list_price_minor
          and s.currency is not distinct from p_currency
          and s.price_override_reason is not distinct from p_price_override_reason
          and s.trainer_id is not distinct from p_trainer_id and s.group_id is not distinct from p_group_id
          and s.deleted_at is null and s.status in ('active', 'frozen')
      ) then
      raise exception 'This retry key belongs to a different or voided payment.' using errcode = '22023';
    end if;
    return pg_catalog.jsonb_build_object('subscription_id', v_previous.subscription_id,
      'payment_id', v_previous.id, 'replayed', true);
  end if;

  v_subscription_id := public.sell_membership_write(
    p_organization_id, p_member_id, p_branch_id, p_plan_id, p_plan_name_snapshot,
    p_start_date, p_end_date, p_agreed_price_minor, p_list_price_minor, p_currency,
    p_price_override_reason, p_trainer_id, p_group_id, '{}'::uuid[]
  );
  -- The initial collected total may include a joining fee, as in the wizard.
  -- Do not apply the existing-term balance cap to that total.
  insert into public.payments (
    organization_id, branch_id, member_id, subscription_id, amount_minor,
    currency, method, status, reference, recorded_by, paid_at,
    idempotency_key, duplicate_override
  ) values (
    p_organization_id, p_branch_id, p_member_id, v_subscription_id, p_payment_amount_minor,
    p_currency, p_payment_method, 'succeeded', nullif(pg_catalog.btrim(p_payment_reference), ''),
    auth.uid(), pg_catalog.now(), p_payment_idempotency_key, true
  ) returning id into v_payment_id;

  -- No exception handler/fallback: any rejected payment rolls the sale back.
  return pg_catalog.jsonb_build_object('subscription_id', v_subscription_id,
    'payment_id', v_payment_id, 'replayed', false);
end;
$$;

revoke execute on function public.sell_membership_with_payment_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid, uuid[], bigint, text, text, uuid
) from public, anon;
grant execute on function public.sell_membership_with_payment_write(
  uuid, uuid, uuid, uuid, text, date, date, bigint, bigint, text, text, uuid, uuid, uuid[], bigint, text, text, uuid
) to authenticated;

notify pgrst, 'reload schema';
