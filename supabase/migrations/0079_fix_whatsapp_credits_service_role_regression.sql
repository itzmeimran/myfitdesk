-- 0078 (whatsapp_credit_rate_fallback_fix) was a legitimate fix for a real
-- bug -- consume_whatsapp_credits silently billing 1 credit for a category
-- missing from whatsapp_credit_rates -- but in re-creating the function it
-- dropped the authorization check back to
--
--   session_user = 'service_role'
--
-- which is the exact broken check migration 0063 already found and fixed:
-- PostgREST connects as the `authenticator` role and issues `SET ROLE` to
-- the JWT's role, which moves `current_user` only -- `session_user` is
-- never 'service_role' through the real API (createServiceClient(), in
-- src/core/db/service-client.ts, is a plain @supabase/supabase-js client
-- against the project's REST URL, i.e. it goes through PostgREST like any
-- other client; it does not open a direct Postgres connection as
-- service_role). So every service-role caller -- the queue-drain cron, the
-- expiry-reminder cron, the payment webhook's inline dispatch, and the new
-- owner-facing "Retry now" action -- has been raising "Not authorized to
-- use WhatsApp credits for this organization." since 0078 landed, for
-- every organization, not just one.
--
-- This is bug 0063 already fixed, regressed by 0078 via copy-paste from
-- 0062's original body rather than 0063's corrected one. Re-applying
-- app.is_service_role() (0063) restores the fix; everything else 0078 did
-- (the loud failure on a missing whatsapp_credit_rates row) is unchanged.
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
    app.is_service_role()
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
      -- A retry of the same message -- credits were already spent on the
      -- first attempt. Idempotent no-op: return the balance unchanged.
      return v_balance;
  end;

  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;

  return v_balance - v_cost;
end;
$$;

-- Both revokes, per the trap this project has now hit repeatedly (0038,
-- 0040, 0052, 0056, 0063): revoking from `anon` alone is a no-op because
-- EXECUTE is granted to PUBLIC by default, and revoking from `public` alone
-- is also not enough because Supabase's default privileges add explicit
-- per-role grants at creation time. Confirm with has_function_privilege
-- afterwards -- specifically that `service_role` can call it and that a
-- direct RPC call from a service-role client no longer raises 42501.
revoke all on function public.consume_whatsapp_credits(uuid, uuid, text) from public, anon;
grant execute on function public.consume_whatsapp_credits(uuid, uuid, text) to authenticated, service_role;
