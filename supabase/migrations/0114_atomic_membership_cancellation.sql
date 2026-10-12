-- Preserve payment/term audit rows, and make void + cancellation indivisible.
-- SECURITY INVOKER preserves existing RLS. Cancellation is owner-only;
-- payment-only voids continue using the existing permission-checked RPC.
create or replace function public.cancel_unpaid_membership_term(
  p_organization_id uuid,
  p_subscription_id uuid
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_term public.member_subscriptions;
begin
  if auth.uid() is null or not coalesce(app.is_owner(p_organization_id), false) then
    raise exception 'Only an owner can cancel a membership period.' using errcode = '42501';
  end if;
  select * into v_term from public.member_subscriptions
  where id = p_subscription_id and organization_id = p_organization_id
    and deleted_at is null
  for update;
  if not found or not coalesce(v_term.branch_id = any(app.current_user_branch_ids()), false) then
    raise exception 'Membership period not found.' using errcode = 'P0002';
  end if;
  if v_term.status not in ('active', 'frozen') then
    raise exception 'This membership period is already cancelled or ended.' using errcode = '22023';
  end if;

  -- The parent FOR UPDATE lock blocks new FK-linked payment inserts. Lock
  -- existing payments as well, so a pending confirmation cannot race this check.
  perform 1 from public.payments
  where organization_id = p_organization_id and subscription_id = p_subscription_id
  order by id for update;
  if exists (select 1 from public.payments
    where organization_id = p_organization_id and subscription_id = p_subscription_id
      and status = 'pending_confirmation') then
    raise exception 'A payment for this period is still waiting to be confirmed. Confirm or reject it first.'
      using errcode = '22023';
  end if;
  if exists (select 1 from public.payments
    where organization_id = p_organization_id and subscription_id = p_subscription_id
      and status = 'succeeded') then
    raise exception 'Money has been paid towards this period. Void or refund those payments first.'
      using errcode = '22023';
  end if;

  update public.member_subscriptions set status = 'cancelled'
  where id = p_subscription_id and organization_id = p_organization_id;
  if not found then
    raise exception 'This membership period could not be cancelled.' using errcode = '42501';
  end if;
  return p_subscription_id;
end;
$$;

create or replace function public.void_recorded_payment_and_cancel_term(
  p_payment_id uuid,
  p_reason text
)
returns public.payments
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_term public.member_subscriptions;
begin
  if auth.uid() is null then
    raise exception 'Authentication required.' using errcode = '42501';
  end if;
  select * into v_payment from public.payments where id = p_payment_id;
  if not found or not coalesce(app.is_owner(v_payment.organization_id), false) then
    raise exception 'Only an owner can cancel a membership period.' using errcode = '42501';
  end if;
  if v_payment.subscription_id is null then
    raise exception 'This payment is not linked to a membership period.' using errcode = '22023';
  end if;

  -- Take the parent lock before locking payments, matching standalone cancel.
  select * into v_term from public.member_subscriptions
  where id = v_payment.subscription_id and organization_id = v_payment.organization_id
    and member_id = v_payment.member_id and branch_id = v_payment.branch_id
    and deleted_at is null
  for update;
  if not found then
    raise exception 'Membership period not found.' using errcode = 'P0002';
  end if;
  perform 1 from public.payments
  where organization_id = v_payment.organization_id and subscription_id = v_term.id
  order by id for update;

  -- Reuse the original manual-payment, status, branch and void-permission
  -- checks. Any later cancellation error rolls back this void too.
  v_payment := public.void_recorded_payment(p_payment_id, p_reason);
  perform public.cancel_unpaid_membership_term(v_payment.organization_id, v_term.id);
  return v_payment;
end;
$$;

revoke execute on function public.cancel_unpaid_membership_term(uuid, uuid) from public, anon;
revoke execute on function public.void_recorded_payment_and_cancel_term(uuid, text) from public, anon;
grant execute on function public.cancel_unpaid_membership_term(uuid, uuid) to authenticated, service_role;
grant execute on function public.void_recorded_payment_and_cancel_term(uuid, text) to authenticated, service_role;
notify pgrst, 'reload schema';
