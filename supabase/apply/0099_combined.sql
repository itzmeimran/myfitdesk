-- Apply 0099 atomically. CLI migration deployment records history automatically.
BEGIN;
SET LOCAL lock_timeout = '10s';
-- Refund terminal failures in the same transaction that records the failure.
-- Link each refund to its original debit: retries can create a new debit after
-- a refund, while duplicate callbacks can never refund that debit twice.
alter table public.whatsapp_messages
  add column if not exists failed_meta_message_ids text[] not null default '{}';

alter table public.whatsapp_credit_transactions
  add column if not exists refunded_transaction_id uuid
    references public.whatsapp_credit_transactions(id);

alter table public.whatsapp_credit_transactions
  drop constraint whatsapp_credit_transactions_reason_check;
alter table public.whatsapp_credit_transactions
  add constraint whatsapp_credit_transactions_reason_check
    check (reason in ('purchase', 'consumption', 'adjustment', 'refund')),
  add constraint whatsapp_credit_transactions_refund_check
    check ((reason = 'refund' and delta > 0 and refunded_transaction_id is not null)
      or (reason <> 'refund' and refunded_transaction_id is null));

create unique index whatsapp_credit_transactions_refund_uq
  on public.whatsapp_credit_transactions(refunded_transaction_id)
  where refunded_transaction_id is not null;
drop index public.whatsapp_credit_transactions_consumption_uq;
create index whatsapp_credit_transactions_consumption_idx
  on public.whatsapp_credit_transactions(message_id)
  where reason = 'consumption' and message_id is not null;

create or replace function public.consume_whatsapp_credits(
  p_organization_id uuid, p_message_id uuid, p_category text default 'utility'
)
returns integer
language plpgsql security definer set search_path = ''
as $$
declare
  v_message public.whatsapp_messages%rowtype;
  v_cost integer;
  v_balance integer;
begin
  if not coalesce(app.is_service_role() or (
    p_organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(p_organization_id)
  ), false) then
    raise exception 'Not authorized to use WhatsApp credits for this organization.' using errcode = '42501';
  end if;

  -- All charge/refund paths lock message first, then balance. Validate tenant
  -- ownership even for privileged callers; a cross-tenant ID is never a debit.
  select * into v_message from public.whatsapp_messages
    where id = p_message_id and organization_id = p_organization_id for update;
  if not found or v_message.direction <> 'outbound' then
    raise exception 'WhatsApp message not found in this organization.' using errcode = '42501';
  end if;
  if v_message.status in ('failed', 'skipped') then
    raise exception 'Claim the failed WhatsApp message before retrying it.' using errcode = '22023';
  end if;

  insert into public.whatsapp_credit_balances(organization_id)
    values(p_organization_id) on conflict(organization_id) do nothing;
  select balance into v_balance from public.whatsapp_credit_balances
    where organization_id = p_organization_id for update;

  -- Check idempotency BEFORE sufficiency: an already paid retry must work
  -- even if the first attempt consumed the gym's last credits.
  if exists (
    select 1 from public.whatsapp_credit_transactions t
    where t.message_id = p_message_id and t.organization_id = p_organization_id
      and t.reason = 'consumption'
      and not exists (select 1 from public.whatsapp_credit_transactions r
        where r.refunded_transaction_id = t.id)
  ) then return v_balance; end if;

  if v_message.status not in ('queued', 'processing') then
    raise exception 'This WhatsApp message has already been sent.' using errcode = '22023';
  end if;
  select credits_cost into v_cost from public.whatsapp_credit_rates where category = p_category;
  if v_cost is null then
    raise exception 'WhatsApp pricing for category "%" is not configured.', p_category using errcode = 'P0002';
  end if;
  if v_balance < v_cost then
    raise exception 'Insufficient WhatsApp credits.' using errcode = 'P0001';
  end if;
  insert into public.whatsapp_credit_transactions(organization_id, delta, reason, message_id, balance_after)
    values(p_organization_id, -v_cost, 'consumption', p_message_id, v_balance - v_cost);
  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;
  return v_balance - v_cost;
end;
$$;
revoke all on function public.consume_whatsapp_credits(uuid, uuid, text) from public, anon;
grant execute on function public.consume_whatsapp_credits(uuid, uuid, text) to authenticated, service_role;

create or replace function app.refund_failed_whatsapp_message()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_debit record;
  v_balance integer;
begin
  -- A manual retry reuses the row UUID. Ignore delayed callbacks from a
  -- provider attempt already refunded, rather than failing/refunding its
  -- new attempt (including during the window before its Graph response).
  if old.status not in ('failed', 'skipped') and new.meta_message_id is not null
    and new.meta_message_id = any(old.failed_meta_message_ids) then
    return old;
  end if;
  new.failed_meta_message_ids := old.failed_meta_message_ids;
  -- Successful delivery evidence is immutable; client edits cannot erase it
  -- and later obtain a refund through an otherwise trusted failure write.
  new.delivered_at := coalesce(old.delivered_at, new.delivered_at);
  new.read_at := coalesce(old.read_at, new.read_at);
  if new.direction <> 'outbound' or new.status not in ('failed', 'skipped')
    or new.delivered_at is not null or new.read_at is not null
    or old.delivered_at is not null or old.read_at is not null then
    return new;
  end if;
  for v_debit in
    select t.id, t.delta from public.whatsapp_credit_transactions t
    where t.message_id = new.id and t.organization_id = new.organization_id
      and t.reason = 'consumption'
      and not exists (select 1 from public.whatsapp_credit_transactions r
        where r.refunded_transaction_id = t.id)
    order by t.created_at, t.id
  loop
    -- Owners/staff can update message rows under RLS; that must never let
    -- them mint a refund by claiming that a sent message failed. Only trusted
    -- server writes or maintenance connections may finalize a charged failure.
    if not coalesce(app.is_service_role() or (session_user in ('postgres', 'supabase_admin')
      and current_setting('role', true) in ('none', 'postgres', 'supabase_admin')), false) then
      raise exception 'Only the server can finalize a charged WhatsApp failure.' using errcode = '42501';
    end if;
    select balance into strict v_balance from public.whatsapp_credit_balances
      where organization_id = new.organization_id for update;
    insert into public.whatsapp_credit_transactions(
      organization_id, delta, reason, message_id, balance_after, refunded_transaction_id
    ) values(new.organization_id, -v_debit.delta, 'refund', new.id,
      v_balance - v_debit.delta, v_debit.id);
    update public.whatsapp_credit_balances
      set balance = balance - v_debit.delta, used_total = used_total + v_debit.delta, updated_at = now()
      where organization_id = new.organization_id;
  end loop;
  if new.meta_message_id is not null and not (new.meta_message_id = any(new.failed_meta_message_ids)) then
    new.failed_meta_message_ids := array_append(new.failed_meta_message_ids, new.meta_message_id);
  end if;
  -- A fast failure callback can beat the send response. Any later metadata
  -- write must continue to show zero charged credits for the refunded message.
  new.credits_used := 0;
  return new;
end;
$$;
revoke all on function app.refund_failed_whatsapp_message() from public, anon, authenticated, service_role;
create trigger whatsapp_failed_message_credit_refund
  before update on public.whatsapp_messages
  for each row execute function app.refund_failed_whatsapp_message();

-- Repair existing failures, preserving the original debit and provider
-- diagnostics. Successful delivery/read evidence always excludes a refund.
update public.whatsapp_messages m set credits_used = 0
where m.direction = 'outbound' and m.status in ('failed', 'skipped')
  and m.delivered_at is null and m.read_at is null
  and exists (select 1 from public.whatsapp_credit_transactions t
    where t.message_id = m.id and t.organization_id = m.organization_id
      and t.reason = 'consumption'
      and not exists (select 1 from public.whatsapp_credit_transactions r
        where r.refunded_transaction_id = t.id));

COMMIT;
