-- ===========================================================================
-- PASTE-READY: WhatsApp credit fallback stops silently under-charging (0078)
--
-- Generated verbatim from
-- supabase/migrations/0078_whatsapp_credit_rate_fallback_fix.sql with a
-- transaction wrapper added. If that migration changes, regenerate this file
-- rather than editing it here.
--
-- HOW TO RUN
--   Run 0077_combined.sql first (this depends on the rate rows being
--   correct, though it applies fine either order). Supabase Dashboard ->
--   SQL Editor -> New query -> paste the whole file -> Run. Then run
--   0078_verify.sql and read its PASS/FAIL table.
--
-- WHAT IT FIXES
--   consume_whatsapp_credits (migration 0062) fell back to `v_cost := 1`
--   whenever whatsapp_credit_rates had no row for the category being billed
--   -- silently, with no error, no log line, nothing in the audit trail.
--   That is exactly the mechanism that let a stale/missing rates row charge
--   1 credit for a message that should have cost 5 or 12, with no signal
--   anywhere that pricing had drifted. Every caller in this codebase is
--   typed to only ever pass 'utility' | 'marketing' | 'authentication', and
--   the table's own check constraint only allows those three -- so a
--   missing row means the pricing table itself is broken, which should fail
--   loudly rather than quietly bill the wrong amount.
--
-- WHAT IT TOUCHES
--   function consume_whatsapp_credits(uuid, uuid, text) -- same signature,
--   same grants, only the missing-row branch changes: it now raises a clear
--   exception (errcode P0002) instead of defaulting to 1. Nothing else in
--   the function changes -- the authorization check, the balance lock, the
--   idempotent-retry handling and the insufficient-credits check are all
--   copied verbatim from the currently-live version.
--
-- SAFE TO RE-RUN. A single `create or replace function`.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING for the app: consumeWhatsAppCredits
-- (src/features/whatsapp/credits.ts) already treats any RPC error it
-- doesn't recognize as a clear, readable failure surfaced to the caller --
-- this migration just makes a previously-silent case into a visible one.
-- ===========================================================================

begin;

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

commit;
