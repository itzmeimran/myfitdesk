-- The whole active team sees the gym's credit availability on Overview.
-- Purchases, transactions, WhatsApp management and mutations keep their
-- existing owner/staff permissions. Disabled users and other gyms stay out.
alter policy whatsapp_credit_balances_select
  on public.whatsapp_credit_balances
  using (organization_id = any (app.current_user_org_ids()));

-- Let Overview refresh as messages consume credits or an owner recharges.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'whatsapp_credit_balances'
  ) then
    alter publication supabase_realtime add table public.whatsapp_credit_balances;
  end if;
end;
$$;

notify pgrst, 'reload schema';

-- Low-credit communication is milestone-based, never a daily reminder.
alter table public.owner_whatsapp_automation_settings
  alter column low_credit_thresholds set default array[50, 20, 0];
update public.owner_whatsapp_automation_settings
  set low_credit_thresholds = array[50, 20, 0]
  where low_credit_thresholds is distinct from array[50, 20, 0];

-- Only trigger machinery can call these private functions. SECURITY DEFINER
-- lets staff-originated credit consumption switch off the owner-only setting;
-- it does not expose a callable bypass of the integration's RLS.
create or replace function app.pause_whatsapp_automation_without_credits()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.balance = 0 then
    update public.whatsapp_integrations
      set auto_notifications_enabled = false
      where organization_id = new.organization_id and auto_notifications_enabled;
  end if;
  return new;
end;
$$;
revoke all on function app.pause_whatsapp_automation_without_credits() from public, anon, authenticated;

create trigger whatsapp_credit_balance_pause_automation
after insert or update of balance on public.whatsapp_credit_balances
for each row execute function app.pause_whatsapp_automation_without_credits();

create or replace function app.require_whatsapp_credits_for_automation()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  available integer;
begin
  if new.auto_notifications_enabled then
    -- Serialize enabling with consumption: a stale pre-save balance check
    -- cannot turn automation on while the wallet is being exhausted.
    select balance into available from public.whatsapp_credit_balances
      where organization_id = new.organization_id for update;
    if coalesce(available, 0) <= 0 then
      raise exception 'Add WhatsApp credits before turning on automation.' using errcode = '23514';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function app.require_whatsapp_credits_for_automation() from public, anon, authenticated;

create trigger whatsapp_integration_require_credits
before insert or update of auto_notifications_enabled on public.whatsapp_integrations
for each row execute function app.require_whatsapp_credits_for_automation();

-- Unsent jobs left in the queue must not resume after recharge until the
-- owner turns automation back on. Already paid retries reuse their debit
-- in consume_whatsapp_credits and never insert another ledger row.
create or replace function app.require_enabled_automation_for_whatsapp_debit()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.reason = 'consumption' and exists (
    select 1 from public.whatsapp_messages m
    where m.id = new.message_id and m.organization_id = new.organization_id
      and m.origin in ('auto_receipt', 'cron_reminder')
  ) and not exists (
    select 1 from public.whatsapp_integrations i
    where i.organization_id = new.organization_id and i.auto_notifications_enabled
  ) then
    raise exception 'WhatsApp automation is off. Add credits, then turn automation back on.' using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke all on function app.require_enabled_automation_for_whatsapp_debit() from public, anon, authenticated;

create trigger whatsapp_credit_debit_require_automation
before insert on public.whatsapp_credit_transactions
for each row when (new.reason = 'consumption')
execute function app.require_enabled_automation_for_whatsapp_debit();

-- Reconcile existing empty or missing wallets; keep each sub-setting intact.
update public.whatsapp_integrations i
  set auto_notifications_enabled = false
  where i.auto_notifications_enabled and not exists (
    select 1 from public.whatsapp_credit_balances b
    where b.organization_id = i.organization_id and b.balance > 0
  );

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'whatsapp_integrations'
  ) then
    alter publication supabase_realtime add table public.whatsapp_integrations;
  end if;
end;
$$;
