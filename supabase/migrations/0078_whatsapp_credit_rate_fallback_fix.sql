-- consume_whatsapp_credits (migration 0062) silently charged 1 credit for any
-- category whose row was missing from whatsapp_credit_rates -- `v_cost := 1`
-- with no warning, no error, nothing in the audit trail to say pricing was
-- ever in doubt. That is exactly how migration 0077 (utility 1->5,
-- marketing 3->12) landing on this deployment without also applying meant a
-- gym could be charged 1 credit for a message that should have cost 5 or 12,
-- with the UI's own pricing copy (driven by the same table) disagreeing with
-- what was actually deducted -- a hidden failure, not a visible one.
--
-- whatsapp_credit_rates.category has a check constraint to exactly
-- ('utility','marketing','authentication'), and every caller in this
-- codebase is typed to WhatsAppMessageCategory (src/features/whatsapp/
-- credits.ts), so a legitimate call can never name a category outside those
-- three. The only way v_cost ends up null is a missing row for one of the
-- three -- i.e. this table's seed data itself is broken. That should fail
-- loudly, not quietly bill 1 credit and move on.
create or replace function public.consume_whatsapp_credits(
  p_organization_id uuid,
  p_message_id uuid,
  p_category text default 'utility'
)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cost integer;
  v_balance integer;
begin
  if not (
    session_user = 'service_role'
    or (
      p_organization_id = any (app.current_user_org_ids())
      and app.is_owner_or_staff(p_organization_id)
    )
  ) then
    raise exception 'Not authorized to use WhatsApp credits for this organization.' using errcode = '42501';
  end if;

  select credits_cost into v_cost from public.whatsapp_credit_rates where category = p_category;
  if v_cost is null then
    raise exception 'WhatsApp pricing for category "%" is not configured.', p_category
      using errcode = 'P0002',
            hint = 'whatsapp_credit_rates is missing a row for this category -- check migration 0062/0077 ran, and that the category is one of utility/marketing/authentication.';
  end if;

  insert into public.whatsapp_credit_balances (organization_id)
    values (p_organization_id)
  on conflict (organization_id) do nothing;

  select balance into v_balance
    from public.whatsapp_credit_balances
    where organization_id = p_organization_id
    for update;

  if v_balance < v_cost then
    raise exception 'Insufficient WhatsApp credits.' using errcode = 'P0001';
  end if;

  begin
    insert into public.whatsapp_credit_transactions (organization_id, delta, reason, message_id, balance_after)
      values (p_organization_id, -v_cost, 'consumption', p_message_id, v_balance - v_cost);
  exception
    when unique_violation then
      -- A retry of the same message (attempts already incremented once
      -- before) -- credits were already spent on the first attempt.
      -- Idempotent no-op: return the balance unchanged.
      return v_balance;
  end;

  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;

  return v_balance - v_cost;
end;
$$;

revoke execute on function public.consume_whatsapp_credits(uuid, uuid, text) from public, anon;
grant execute on function public.consume_whatsapp_credits(uuid, uuid, text) to authenticated, service_role;
