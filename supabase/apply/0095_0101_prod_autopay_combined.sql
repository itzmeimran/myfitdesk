-- PROD (clbphruocsqsmklmrloq) ONLY. Platform AutoPay: migrations 0095, 0096, 0097, 0098, 0101 in order.
-- Built by concatenating the migration files verbatim; each file's own begin/commit is removed
-- and the whole thing runs as ONE transaction, so any error rolls everything back.
-- Notes: 0097 also sets half-yearly AutoPay on active 180-day packages (owners still authorize
-- individually; AutoPay stays default-disabled in the app). 0096 schedules a per-minute cron job
-- that 0101 immediately replaces with the idle-by-default dispatcher. Run once; not re-runnable.
-- Afterwards run supabase/apply/0100_0102_verify.sql: every row should read PASS.

begin;

-- ===== 0095_platform_autopay =====
-- Owner -> MyFitDesk SaaS billing only. Additive; apply to DEV first.
alter table public.owner_whatsapp_automation_settings
  add column saas_receipts_enabled boolean not null default false;

alter table public.platform_packages
  add column razorpay_plan_test_id text,
  add column razorpay_plan_live_id text,
  add column recurring_period text check (recurring_period in ('monthly','yearly')),
  add column recurring_interval integer check (recurring_interval > 0),
  add column recurring_total_count integer check (recurring_total_count > 0),
  add constraint recurring_cycle_supported check (
    (recurring_period is null and recurring_interval is null and recurring_total_count is null)
    or (recurring_period is not null and recurring_interval is not null and recurring_total_count is not null
        and ((recurring_period = 'monthly' and recurring_interval in (1,3))
          or (recurring_period = 'yearly' and recurring_interval = 1)))
  );

alter table public.organization_subscriptions
  add column recurring_environment text check (recurring_environment in ('test','live')),
  add column provider_plan_id text,
  add column recurring_status text,
  add column mandate_status text,
  add column recurring_payment_method text,
  add column next_billing_at timestamptz,
  add column cancel_at_period_end boolean not null default false,
  add column recurring_cancel_requested_at timestamptz,
  add column recurring_synced_at timestamptz,
  add column last_successful_payment_at timestamptz,
  add column last_failed_payment_at timestamptz,
  add column recurring_failure_code text;
create unique index organization_subscriptions_provider_subscription_uq
  on public.organization_subscriptions(provider_subscription_id) where provider_subscription_id is not null;

alter table public.platform_payments
  add column provider_subscription_id text,
  add column provider_invoice_id text,
  add column receipt_claimed_at timestamptz;
create index platform_payments_subscription_idx on public.platform_payments(provider_subscription_id);
create unique index platform_payments_recurring_period_uq
  on public.platform_payments(provider_subscription_id,period_start)
  where provider_subscription_id is not null and status = 'succeeded';

-- Durable external-API operation journal, not a second entitlement/payment system.
-- A submitted create with an unknown result is NEVER automatically re-submitted.
-- Keep old bindings so delayed charges can still be identified after a plan change.
create table public.platform_billing_operations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id),
  package_id uuid not null references public.platform_packages(id),
  environment text not null check (environment in ('test','live')),
  provider_plan_id text not null,
  amount_minor bigint not null check (amount_minor > 0),
  currency text not null,
  start_at timestamptz not null,
  initiated_by uuid references auth.users(id),
  provider_subscription_id text unique,
  state text not null default 'reserved' check (state in ('reserved','submitted','linked','terminal','failed')),
  created_at timestamptz not null default now()
);
create unique index platform_billing_operations_open_uq on public.platform_billing_operations(organization_id)
  where state in ('reserved','submitted','linked');
create index platform_billing_operations_org_idx on public.platform_billing_operations(organization_id,created_at desc);
alter table public.platform_billing_operations enable row level security;
alter table public.platform_billing_operations force row level security;
revoke all on public.platform_billing_operations from anon, authenticated;
grant select on public.platform_billing_operations to authenticated;
create policy platform_billing_operations_owner_select on public.platform_billing_operations for select to authenticated
  using (organization_id = any(app.current_user_org_ids()) and app.is_owner(organization_id));
grant all on public.platform_billing_operations to service_role;

alter table public.payment_provider_events add column processing_started_at timestamptz;

-- Serialise manual order creation and recurring setup on the SAME entitlement row.
-- Also covers admin-recorded offline renewals; stops double collection at its source.
create function app.guard_platform_manual_collection() returns trigger
language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if new.provider_subscription_id is not null then return new; end if;
  perform 1 from organization_subscriptions where organization_id = new.organization_id for update;
  if exists (select 1 from platform_billing_operations where organization_id = new.organization_id
             and state in ('reserved','submitted','linked'))
     or exists (select 1 from organization_subscriptions where organization_id = new.organization_id
                and provider_subscription_id is not null
                and coalesce(recurring_status,'unknown') not in ('cancelled','completed','expired')) then
    raise exception 'Stop AutoPay and reconcile its pending charges before making a manual payment.';
  end if;
  return new;
end $$;
create trigger guard_platform_manual_collection before insert on public.platform_payments
  for each row execute function app.guard_platform_manual_collection();

-- Admin extensions/plan reassignments must not silently diverge from an existing
-- mandate schedule. Real recurring settlement is identified by its paid ledger row.
create function app.guard_recurring_entitlement_changes() returns trigger
language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  if (new.package_id is distinct from old.package_id or new.current_period_start is distinct from old.current_period_start
      or new.current_period_end is distinct from old.current_period_end or new.pending_package_id is distinct from old.pending_package_id)
     and exists(select 1 from platform_billing_operations where organization_id=new.organization_id and state in ('reserved','submitted','linked'))
     and not exists(select 1 from platform_payments where organization_id=new.organization_id and provider_subscription_id is not null
                    and status='succeeded' and package_id=new.package_id and period_start=new.current_period_start and period_end=new.current_period_end) then
    raise exception 'Cancel and reconcile AutoPay before changing the subscription plan or access dates.';
  end if;
  return new;
end $$;
create trigger guard_recurring_entitlement_changes before update on public.organization_subscriptions
  for each row execute function app.guard_recurring_entitlement_changes();

create function public.reserve_platform_autopay(p_org uuid,p_package uuid,p_environment text,p_actor uuid)
returns public.platform_billing_operations language plpgsql security invoker
set search_path = public, pg_temp as $$
declare s organization_subscriptions; p platform_packages; o platform_billing_operations; price bigint; plan_id text;
begin
  select * into strict s from organization_subscriptions where organization_id=p_org for update;
  select * into o from platform_billing_operations where organization_id=p_org and state in ('reserved','submitted','linked');
  if found then
    if o.package_id<>p_package or o.environment<>p_environment then
      raise exception 'Cancel the existing AutoPay before choosing another plan.';
    end if;
    return o;
  end if;
  if s.provider_subscription_id is not null and coalesce(s.recurring_status,'unknown') not in ('cancelled','completed','expired') then
    raise exception 'An existing recurring subscription requires reconciliation.';
  end if;
  if s.pending_package_id is not null then raise exception 'An upcoming prepaid plan already exists. Contact support before enabling AutoPay.'; end if;
  if exists(select 1 from platform_payments where organization_id=p_org and provider_subscription_id is null
            and (status='created' or (provider='razorpay' and provider_order_id is not null and status in ('failed','cancelled')))) then
    -- The existing cron's local "cancelled" flag does not cancel a Razorpay
    -- order. Never assume a still-payable old Checkout cannot capture later.
    raise exception 'Resolve the pending manual checkout with Razorpay before enabling AutoPay.';
  end if;
  select * into strict p from platform_packages where id=p_package and status='active' and is_purchasable;
  if p.plan_id is not null then
    if not exists(select 1 from plans where id=p.plan_id and status='active' and is_purchasable) then raise exception 'Plan is not offered.'; end if;
    select effective_price_minor into price from plan_effective_price(p.id);
  else price:=p.price_minor; end if;
  plan_id:=case p_environment when 'test' then p.razorpay_plan_test_id when 'live' then p.razorpay_plan_live_id end;
  if plan_id is null or p.recurring_period is null or price<100 then raise exception 'AutoPay is not configured for this billing cycle.'; end if;
  insert into platform_billing_operations(organization_id,package_id,environment,provider_plan_id,amount_minor,currency,start_at,initiated_by)
    values(p_org,p.id,p_environment,plan_id,price,p.currency,to_timestamp(ceil(extract(epoch from greatest(s.current_period_end,now()+interval '10 minutes')))),p_actor)
    returning * into o;
  insert into audit_log(organization_id,actor_id,action,table_name,record_id,after)
    values(p_org,p_actor,'INSERT','platform_billing_operations',o.id,jsonb_build_object('event','autopay.authorization_initiated','package_id',p.id,'environment',p_environment));
  return o;
end $$;

-- Inbox insert is NOT completion. Atomic leased claim permits redelivery after a
-- crash; concurrent duplicates return busy/503, rather than acknowledging lost work.
create function public.claim_platform_billing_event(p_event_id text,p_type text,p_payload jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare e payment_provider_events; token timestamptz:=clock_timestamp();
begin
  insert into payment_provider_events(provider,provider_event_id,event_type,payload,signature_verified,organization_id)
    values('razorpay',p_event_id,p_type,p_payload,true,null) on conflict do nothing;
  select * into strict e from payment_provider_events where provider='razorpay' and provider_event_id=p_event_id for update;
  if e.processed_at is not null then return jsonb_build_object('state','done'); end if;
  if e.processing_started_at>now()-interval '5 minutes' then return jsonb_build_object('state','busy'); end if;
  update payment_provider_events set processing_started_at=token,processing_error=null where id=e.id;
  return jsonb_build_object('state','claimed','id',e.id,'token',token);
end $$;

-- Link only a reservation issued by our server; never derive tenancy from arbitrary notes.
create function public.sync_platform_autopay(p_operation uuid,p_subscription text,p_status text,p_observed_at timestamptz,
  p_next_at timestamptz,p_method text default null,p_failed_at timestamptz default null,
  p_failure_code text default null,p_cancel_at_end boolean default false,p_reconciled boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare o platform_billing_operations; s organization_subscriptions; terminal boolean;
begin
  select * into strict o from platform_billing_operations where id=p_operation;
  select * into strict s from organization_subscriptions where organization_id=o.organization_id for update;
  select * into strict o from platform_billing_operations where id=p_operation for update;
  if o.provider_subscription_id is not null and o.provider_subscription_id<>p_subscription then raise exception 'Subscription binding mismatch'; end if;
  if p_status not in ('created','authenticated','active','pending','halted','paused','cancelled','completed','expired') then raise exception 'Unsupported subscription status'; end if;
  terminal:=p_status in ('cancelled','completed','expired');
  update platform_billing_operations set provider_subscription_id=p_subscription,
    state=case when terminal and p_reconciled then 'terminal' when state='terminal' then 'terminal' else 'linked' end where id=o.id;
  -- Old bindings retain payment history; they cannot replace a newer subscription.
  if exists(select 1 from platform_billing_operations where organization_id=o.organization_id and created_at>o.created_at and state<>'failed') then return; end if;
  if s.provider_subscription_id=p_subscription then
    if s.recurring_synced_at>p_observed_at then return; end if;
    if s.recurring_status in ('cancelled','completed','expired') and not terminal then return; end if;
  end if;
  update organization_subscriptions set provider_subscription_id=p_subscription,provider_plan_id=o.provider_plan_id,
    recurring_environment=o.environment,recurring_status=p_status,
    mandate_status=case when p_status='created' then 'pending_authorization' when terminal then p_status else 'authorized' end,
    auto_renew=p_status in ('authenticated','active','pending') and not (p_cancel_at_end or (s.provider_subscription_id=p_subscription and s.cancel_at_period_end)),
    recurring_payment_method=coalesce(p_method,case when s.provider_subscription_id=p_subscription then s.recurring_payment_method end),
    next_billing_at=case when terminal or p_cancel_at_end or (s.provider_subscription_id=p_subscription and s.cancel_at_period_end) then null else p_next_at end,
    recurring_synced_at=p_observed_at,
    cancelled_at=case when p_status='cancelled' then coalesce(s.cancelled_at,now())
      when s.provider_subscription_id is distinct from p_subscription then null else s.cancelled_at end,
    status=case when p_status='cancelled' and s.status<>'trialing' then 'cancelled' else s.status end,
    last_failed_payment_at=case when p_failed_at is not null then greatest(s.last_failed_payment_at,p_failed_at) else s.last_failed_payment_at end,
    recurring_failure_code=case when p_failed_at is not null then p_failure_code when p_status='active' then null else s.recurring_failure_code end,
    cancel_at_period_end=not terminal and (p_cancel_at_end or (s.provider_subscription_id=p_subscription and s.cancel_at_period_end)),
    recurring_cancel_requested_at=case when p_cancel_at_end or terminal then coalesce(s.recurring_cancel_requested_at,now()) else null end
    -- Access dates/status stay untouched: auth/activation do not prove a paid period.
  where organization_id=o.organization_id;
  if s.recurring_status is distinct from p_status or p_failed_at is not null or p_cancel_at_end then
    insert into audit_log(organization_id,action,table_name,record_id,after) values(o.organization_id,'UPDATE','organization_subscriptions',o.organization_id,
      jsonb_build_object('event','autopay.'||p_status,'subscription_id',p_subscription,'cancel_at_period_end',p_cancel_at_end,'failure_code',p_failure_code));
  end if;
end $$;

-- ONE transaction covers financial record, entitlement, invoice and audit.
-- Periods are from the paid Razorpay invoice, never from delivery time or +30 days.
create function public.settle_platform_recurring_charge(p_operation uuid,p_payment text,p_invoice text,p_order text,
  p_amount bigint,p_currency text,p_start timestamptz,p_end timestamptz,p_paid_at timestamptz,p_method text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare o platform_billing_operations; s organization_subscriptions; payment_id uuid;
begin
  select * into strict o from platform_billing_operations where id=p_operation;
  select * into strict s from organization_subscriptions where organization_id=o.organization_id for update;
  if o.provider_subscription_id is null or p_amount<>o.amount_minor or p_currency<>o.currency
    or p_payment is null or p_invoice is null or p_start is null or p_end is null or p_paid_at is null
    or p_amount is null or p_currency is null
    or p_start<o.start_at or p_end<=p_start or p_paid_at<o.start_at then raise exception 'Charge does not match the authorised billing period'; end if;
  if exists(select 1 from platform_payments where provider_payment_id=p_payment) then return null; end if;
  insert into platform_payments(organization_id,package_id,amount_minor,currency,status,provider,provider_payment_id,
    provider_subscription_id,provider_invoice_id,provider_order_id,period_start,period_end,paid_at,initiated_by,invoice_number,provider_metadata)
    values(o.organization_id,o.package_id,p_amount,p_currency,'succeeded','razorpay',p_payment,o.provider_subscription_id,
      p_invoice,p_order,p_start,p_end,p_paid_at,o.initiated_by,next_platform_invoice_number(),jsonb_build_object('method',p_method,'recurring',true))
    returning id into payment_id;
  -- Absolute max prevents delayed renewals shortening access, or extending twice.
  if p_end>s.current_period_end and not exists(select 1 from platform_billing_operations
      where organization_id=o.organization_id and created_at>o.created_at and state<>'failed') then
    update organization_subscriptions set package_id=case when provider_subscription_id=o.provider_subscription_id then o.package_id else package_id end,
      status=case when recurring_status='cancelled' then 'cancelled' else 'active' end,current_period_start=p_start,current_period_end=p_end,
      cancelled_at=case when recurring_status='cancelled' then coalesce(cancelled_at,now()) else null end
      where organization_id=o.organization_id;
  end if;
  update organization_subscriptions set last_successful_payment_at=greatest(last_successful_payment_at,p_paid_at),
    recurring_payment_method=case when provider_subscription_id=o.provider_subscription_id then coalesce(p_method,recurring_payment_method) else recurring_payment_method end
    where organization_id=o.organization_id;
  insert into audit_log(organization_id,action,table_name,record_id,after)
    values(o.organization_id,'INSERT','platform_payments',payment_id,jsonb_build_object('event',
      case when exists(select 1 from platform_billing_operations where organization_id=o.organization_id and created_at>o.created_at and state<>'failed')
        then 'autopay.late_charge_requires_review' else 'autopay.payment_succeeded' end,
      'payment_id',p_payment,'subscription_id',o.provider_subscription_id));
  return payment_id;
end $$;

-- Manual settlement also becomes atomic, preserving existing scheduling semantics.
create function public.settle_platform_manual_payment(p_payment uuid,p_provider_payment text,p_metadata jsonb)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare pay platform_payments; s organization_subscriptions; duration integer; start_at timestamptz; end_at timestamptz; scheduled boolean; inv text;
begin
  select * into pay from platform_payments where id=p_payment;
  if not found then return jsonb_build_object('outcome','not_found'); end if;
  select * into strict s from organization_subscriptions where organization_id=pay.organization_id for update;
  select * into strict pay from platform_payments where id=p_payment for update;
  if pay.status='succeeded' then return jsonb_build_object('outcome','already_settled'); end if;
  if pay.status not in ('created','failed','cancelled') or pay.provider_subscription_id is not null then raise exception 'Payment is not a manual checkout'; end if;
  select duration_days into strict duration from platform_packages where id=pay.package_id;
  start_at:=greatest(s.current_period_end,now()); end_at:=start_at+make_interval(days=>duration);
  scheduled:=s.current_period_end>now() and s.package_id is distinct from pay.package_id;
  inv:=next_platform_invoice_number();
  update platform_payments set status='succeeded',provider_payment_id=p_provider_payment,provider_metadata=p_metadata,
    paid_at=now(),period_start=start_at,period_end=end_at,invoice_number=inv where id=p_payment;
  if scheduled then
    update organization_subscriptions set pending_package_id=pay.package_id,pending_period_start=start_at,pending_period_end=end_at where organization_id=pay.organization_id;
  else
    update organization_subscriptions set package_id=pay.package_id,status='active',current_period_start=start_at,current_period_end=end_at,cancelled_at=null where organization_id=pay.organization_id;
  end if;
  return jsonb_build_object('outcome','settled','invoiceNumber',inv,'periodEnd',end_at,'scheduled',scheduled);
end $$;

revoke all on function public.reserve_platform_autopay(uuid,uuid,text,uuid) from public,anon,authenticated;
revoke all on function public.claim_platform_billing_event(text,text,jsonb) from public,anon,authenticated;
revoke all on function public.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) from public,anon,authenticated;
revoke all on function public.settle_platform_recurring_charge(uuid,text,text,text,bigint,text,timestamptz,timestamptz,timestamptz,text) from public,anon,authenticated;
revoke all on function public.settle_platform_manual_payment(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.reserve_platform_autopay(uuid,uuid,text,uuid) to service_role;
grant execute on function public.claim_platform_billing_event(text,text,jsonb) to service_role;
grant execute on function public.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) to service_role;
grant execute on function public.settle_platform_recurring_charge(uuid,text,text,text,bigint,text,timestamptz,timestamptz,timestamptz,text) to service_role;
grant execute on function public.settle_platform_manual_payment(uuid,text,jsonb) to service_role;
grant execute on function public.next_platform_invoice_number() to service_role;

-- ===== 0096_platform_autopay_price_changes =====
-- Current catalogue prices apply at the NEXT renewal, never retroactively.
-- Requires 0095 and the existing admin dynamic-plan schema. DEV first.
alter table public.organization_subscriptions
  add column renewal_price_minor bigint,
  add column renewal_currency text,
  add column renewal_price_effective_at timestamptz,
  add column renewal_price_status text check(renewal_price_status in ('pending_cancel','authorization_required','review_required')),
  add column renewal_price_error text;
alter table public.platform_billing_operations
  add column price_change_amount_minor bigint,
  add column price_change_currency text,
  add column price_change_effective_at timestamptz,
  add column price_change_requested_at timestamptz,
  add column price_change_status text check(price_change_status in ('pending_cancel','authorization_required','review_required','superseded')),
  add column price_change_started_at timestamptz,
  add column price_change_checked_at timestamptz,
  add column price_change_error text,
  add column price_change_notice_claimed_at timestamptz;
alter table public.platform_payments add column pricing_review_required boolean not null default false;
-- Per-price reusable provider plan creation journal; never one plan per owner.
-- Unknown external POST outcomes remain submitted until provider lookup finds it.
alter table public.platform_packages add column recurring_plan_versions jsonb not null default '{}'::jsonb;
create index platform_payments_pricing_review_idx on public.platform_payments(organization_id)
  where pricing_review_required and status='succeeded';

create function app.platform_renewal_price(p_package uuid)
returns table(amount_minor bigint,currency text) language sql stable security invoker
set search_path=public,pg_temp as $$
  select case when p.plan_id is null then p.price_minor else e.effective_price_minor end,p.currency
  from platform_packages p left join lateral plan_effective_price(p.id) e on p.plan_id is not null
  where p.id=p_package
$$;

-- Only a trusted trigger/service caller can mark price changes. Taking the
-- entitlement lock first matches settlement/reservation and avoids lock inversion.
create function app.prepare_platform_autopay_repricing(p_operation uuid)
returns public.platform_billing_operations language plpgsql security definer
set search_path='' as $$
declare o public.platform_billing_operations; s public.organization_subscriptions; price bigint; cur text; review boolean;
begin
  select * into strict o from public.platform_billing_operations where id=p_operation;
  select * into strict s from public.organization_subscriptions where organization_id=o.organization_id for update;
  select * into strict o from public.platform_billing_operations where id=p_operation for update;
  if exists(select 1 from public.platform_billing_operations where organization_id=o.organization_id
      and created_at>o.created_at and state<>'failed') then return o; end if;
  select amount_minor,currency into strict price,cur from app.platform_renewal_price(o.package_id);
  if price is null or price<100 then raise exception 'A valid current renewal price is required'; end if;
  review:=exists(select 1 from public.platform_payments where organization_id=o.organization_id and status='succeeded' and pricing_review_required);
  if (price<>o.amount_minor or cur<>o.currency or review or o.price_change_status is not null) and (o.state in ('reserved','submitted','linked') or o.price_change_status is not null) then
    if o.price_change_amount_minor is distinct from price or o.price_change_currency is distinct from cur or (review and o.price_change_status<>'review_required') then
      update public.platform_billing_operations set price_change_amount_minor=price,price_change_currency=cur,
        price_change_effective_at=coalesce(o.price_change_effective_at,greatest(s.current_period_end,o.start_at)),
        price_change_requested_at=coalesce(o.price_change_requested_at,clock_timestamp()),
        price_change_status=case when review then 'review_required' when o.state='reserved' then 'authorization_required'
          when o.state='terminal' then coalesce(o.price_change_status,'authorization_required') else 'pending_cancel' end,
        price_change_notice_claimed_at=null,price_change_error=null,
        state=case when o.state='reserved' then 'failed' else o.state end
      where id=o.id returning * into o;
      insert into public.audit_log(organization_id,action,table_name,record_id,"after") values(o.organization_id,'UPDATE','organization_subscriptions',o.organization_id,
        jsonb_build_object('event','autopay.price_change_required','previous_amount_minor',o.amount_minor,
          'renewal_amount_minor',price,'currency',cur,'effective_at',o.price_change_effective_at));
    end if;
    update public.organization_subscriptions set auto_renew=false,renewal_price_minor=price,renewal_currency=cur,
      renewal_price_effective_at=o.price_change_effective_at,renewal_price_status=o.price_change_status,renewal_price_error=o.price_change_error
      where organization_id=o.organization_id;
  end if;
  return o;
end $$;
create function public.prepare_platform_autopay_repricing(p_operation uuid)
returns public.platform_billing_operations language sql security invoker set search_path='' as $$
  select app.prepare_platform_autopay_repricing(p_operation)
$$;

create function public.reserve_platform_renewal_plan(p_package uuid,p_environment text)
returns jsonb language plpgsql security invoker set search_path=public,pg_temp as $$
declare p platform_packages; price bigint; cur text; version text; entry jsonb;
begin
  if p_environment not in ('test','live') then raise exception 'Invalid billing environment'; end if;
  select * into strict p from platform_packages where id=p_package for update;
  if p.status<>'active' or not p.is_purchasable or p.recurring_period is null or p.recurring_interval is null or p.recurring_total_count is null then
    raise exception 'AutoPay is not available for this billing cycle'; end if;
  if p.plan_id is not null and not exists(select 1 from plans where id=p.plan_id and status='active' and is_purchasable) then raise exception 'Plan is not purchasable'; end if;
  select amount_minor,currency into strict price,cur from app.platform_renewal_price(p.id);
  if price<100 or price is null then raise exception 'A valid renewal price is required'; end if;
  version:=p_environment||'_'||md5(p.id::text||':'||price::text||':'||cur||':'||p.recurring_period||':'||p.recurring_interval::text);
  entry:=p.recurring_plan_versions->version;
  if entry is null or entry->>'state'='failed' then
    entry:=jsonb_build_object('version',version,'state','reserved','package_id',p.id,'environment',p_environment,
      'amount_minor',price,'currency',cur,'period',p.recurring_period,'interval',p.recurring_interval,'name',p.name);
    update platform_packages set recurring_plan_versions=jsonb_set(recurring_plan_versions,array[version],entry) where id=p.id;
  end if;
  return entry;
end $$;
create function public.claim_platform_renewal_plan(p_package uuid,p_version text)
returns boolean language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  update platform_packages set recurring_plan_versions=jsonb_set(recurring_plan_versions,array[p_version,'state'],'"submitted"'::jsonb)
    where id=p_package and recurring_plan_versions->p_version->>'state'='reserved';
  return found;
end $$;
create function public.finish_platform_renewal_plan(p_package uuid,p_version text,p_provider_plan text,p_failed boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare p platform_packages; entry jsonb; price bigint; cur text;
begin
  select * into strict p from platform_packages where id=p_package for update;
  entry:=p.recurring_plan_versions->p_version;
  if entry is null then raise exception 'Plan reservation was not found'; end if;
  if not p_failed and (p_provider_plan is null or p_provider_plan !~ '^plan_[A-Za-z0-9]+$') then raise exception 'A verified provider plan ID is required'; end if;
  entry:=entry||jsonb_build_object('state',case when p_failed then 'failed' else 'ready' end,'provider_plan_id',p_provider_plan);
  select amount_minor,currency into strict price,cur from app.platform_renewal_price(p.id);
  update platform_packages set recurring_plan_versions=jsonb_set(recurring_plan_versions,array[p_version],entry),
    razorpay_plan_test_id=case when not p_failed and entry->>'environment'='test' and (entry->>'amount_minor')::bigint=price
        and entry->>'currency'=cur and entry->>'period'=p.recurring_period and (entry->>'interval')::integer=p.recurring_interval
      then p_provider_plan else razorpay_plan_test_id end,
    razorpay_plan_live_id=case when not p_failed and entry->>'environment'='live' and (entry->>'amount_minor')::bigint=price
        and entry->>'currency'=cur and entry->>'period'=p.recurring_period and (entry->>'interval')::integer=p.recurring_interval
      then p_provider_plan else razorpay_plan_live_id end where id=p_package;
end $$;

-- A catalogue edit immediately marks affected mandates; remote cancellation is
-- completed by the authenticated worker/owner action, never by a DB HTTP trigger.
create function app.mark_package_autopay_price_changes() returns trigger
language plpgsql security definer set search_path='' as $$
declare op_id uuid; pkg uuid;
begin
  if tg_table_name='platform_packages' then pkg:=new.id;
  elsif tg_op='DELETE' then pkg:=old.package_id;
  else pkg:=new.package_id; end if;
  for op_id in select id from public.platform_billing_operations where package_id=pkg
      and (state in ('reserved','submitted','linked') or price_change_status in ('authorization_required','review_required'))
      order by organization_id,created_at loop
    perform app.prepare_platform_autopay_repricing(op_id);
  end loop;
  return coalesce(new,old);
end $$;
create trigger platform_package_autopay_price_changes after update of price_minor,currency on public.platform_packages
  for each row execute function app.mark_package_autopay_price_changes();
create trigger platform_offer_autopay_price_changes after insert or update or delete on public.plan_offers
  for each row execute function app.mark_package_autopay_price_changes();

-- Time-based offer expiry has no UPDATE trigger. Discovery uses the same actual
-- effective-price function as checkout and claims bounded, retryable work.
create function public.claim_platform_autopay_price_changes(p_environment text,p_limit integer default 4)
returns setof public.platform_billing_operations language plpgsql security invoker set search_path=public,pg_temp as $$
declare op_id uuid; o platform_billing_operations;
begin
  for op_id in select b.id from platform_billing_operations b
    join organization_subscriptions s on s.organization_id=b.organization_id
    cross join lateral app.platform_renewal_price(b.package_id) p
    where b.environment=p_environment and (
      (b.state in ('reserved','submitted','linked') and (p.amount_minor<>b.amount_minor or p.currency<>b.currency))
      or b.price_change_status in ('pending_cancel','review_required')
      or (b.price_change_status='authorization_required' and b.price_change_notice_claimed_at is null))
      and (b.price_change_started_at is null or b.price_change_started_at<now()-interval '5 minutes')
      and not exists(select 1 from platform_billing_operations newer where newer.organization_id=b.organization_id
        and newer.created_at>b.created_at and newer.state<>'failed')
    order by b.price_change_checked_at nulls first,s.current_period_end,b.created_at
    limit greatest(1,least(p_limit,10)) loop
    o:=app.prepare_platform_autopay_repricing(op_id);
    update platform_billing_operations set price_change_started_at=clock_timestamp(),price_change_checked_at=clock_timestamp()
      where id=op_id and (price_change_started_at is null or price_change_started_at<now()-interval '5 minutes')
      returning * into o;
    if found then return next o; end if;
  end loop;
end $$;

-- An unresolved actual debit must be refunded/reconciled before ANY replacement
-- checkout. Never collect the new total while still retaining the old debit.
create function app.guard_platform_pricing_review() returns trigger language plpgsql security invoker set search_path=public,pg_temp as $$
begin
  perform 1 from organization_subscriptions where organization_id=new.organization_id for update;
  if exists(select 1 from platform_payments where organization_id=new.organization_id and status='succeeded' and pricing_review_required) then
    raise exception 'A payment at the previous price needs provider refund/reconciliation before another collection.';
  end if;
  return new;
end $$;
create trigger platform_payment_pricing_review before insert on public.platform_payments for each row
  when(new.provider_subscription_id is null) execute function app.guard_platform_pricing_review();
create trigger platform_operation_pricing_review before insert on public.platform_billing_operations for each row
  execute function app.guard_platform_pricing_review();

create function public.confirm_platform_pricing_refund(p_payment uuid,p_provider_payment text,p_amount bigint,p_currency text)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare pay platform_payments;
begin
  select * into pay from platform_payments where id=p_payment;
  if not found then return; end if;
  perform 1 from organization_subscriptions where organization_id=pay.organization_id for update;
  select * into strict pay from platform_payments where id=p_payment for update;
  if pay.provider_payment_id is distinct from p_provider_payment or pay.amount_minor is distinct from p_amount or pay.currency is distinct from p_currency then
    raise exception 'Refund payment binding mismatch'; end if;
  if pay.status='refunded' then return; end if;
  if pay.status<>'succeeded' then raise exception 'Only a settled payment can be reconciled as refunded'; end if;
  update platform_payments set status='refunded',pricing_review_required=false where id=pay.id;
  insert into audit_log(organization_id,action,table_name,record_id,"after") values(pay.organization_id,'UPDATE','platform_payments',pay.id,
    jsonb_build_object('event','autopay.refund_confirmed','payment_id',p_provider_payment));
end $$;

-- Keep the existing status implementation private and wrap it with price-change
-- intent. Authentication at the obsolete price must never re-enable renewal.
alter function public.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) set schema app;
alter function app.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) rename to sync_platform_autopay_base;
create function public.sync_platform_autopay(p_operation uuid,p_subscription text,p_status text,p_observed_at timestamptz,
  p_next_at timestamptz,p_method text default null,p_failed_at timestamptz default null,p_failure_code text default null,
  p_cancel_at_end boolean default false,p_reconciled boolean default false)
returns void language plpgsql security invoker set search_path=public,pg_temp as $$
declare o platform_billing_operations;
begin
  perform app.sync_platform_autopay_base(p_operation,p_subscription,p_status,p_observed_at,p_next_at,p_method,p_failed_at,p_failure_code,p_cancel_at_end,p_reconciled);
  select * into strict o from platform_billing_operations where id=p_operation;
  if o.price_change_status is not null then
    if p_reconciled and p_status in ('cancelled','completed','expired') then
      update platform_billing_operations set price_change_status=case when exists(select 1 from platform_payments
        where organization_id=o.organization_id and status='succeeded' and pricing_review_required)
        then 'review_required' else 'authorization_required' end where id=o.id returning * into o;
    end if;
    update organization_subscriptions set auto_renew=false,renewal_price_status=o.price_change_status
      where organization_id=o.organization_id and provider_subscription_id=p_subscription;
  elsif not exists(select 1 from platform_billing_operations where organization_id=o.organization_id and created_at>o.created_at and state<>'failed') then
    update organization_subscriptions set renewal_price_minor=null,renewal_currency=null,renewal_price_effective_at=null,
      renewal_price_status=null,renewal_price_error=null where organization_id=o.organization_id;
  end if;
end $$;

create or replace function public.settle_platform_recurring_charge(p_operation uuid,p_payment text,p_invoice text,p_order text,
  p_amount bigint,p_currency text,p_start timestamptz,p_end timestamptz,p_paid_at timestamptz,p_method text)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare o platform_billing_operations; s organization_subscriptions; payment_id uuid; review boolean; superseded boolean;
begin
  o:=app.prepare_platform_autopay_repricing(p_operation);
  select * into strict s from organization_subscriptions where organization_id=o.organization_id for update;
  if o.provider_subscription_id is null or p_amount<>o.amount_minor or p_currency<>o.currency
    or p_payment is null or p_invoice is null or p_start is null or p_end is null or p_paid_at is null
    or p_amount is null or p_currency is null or p_start<o.start_at or p_end<=p_start or p_paid_at<o.start_at then
    raise exception 'Charge does not match the authorised billing period'; end if;
  if exists(select 1 from platform_payments where provider_payment_id=p_payment) then return null; end if;
  superseded:=exists(select 1 from platform_billing_operations where organization_id=o.organization_id and created_at>o.created_at and state<>'failed');
  review:=(o.price_change_amount_minor is not null and p_start>=o.price_change_effective_at
    and p_paid_at>=date_trunc('second',o.price_change_requested_at)) or superseded;
  insert into platform_payments(organization_id,package_id,amount_minor,currency,status,provider,provider_payment_id,
    provider_subscription_id,provider_invoice_id,provider_order_id,period_start,period_end,paid_at,initiated_by,invoice_number,provider_metadata,pricing_review_required)
    values(o.organization_id,o.package_id,p_amount,p_currency,'succeeded','razorpay',p_payment,o.provider_subscription_id,p_invoice,p_order,
      p_start,p_end,p_paid_at,o.initiated_by,next_platform_invoice_number(),jsonb_build_object('method',p_method,'recurring',true),review)
    returning id into payment_id;
  if not review and p_end>s.current_period_end then
    update organization_subscriptions set package_id=case when provider_subscription_id=o.provider_subscription_id then o.package_id else package_id end,
      status=case when recurring_status='cancelled' then 'cancelled' else 'active' end,current_period_start=p_start,current_period_end=p_end,
      cancelled_at=case when recurring_status='cancelled' then coalesce(cancelled_at,now()) else null end where organization_id=o.organization_id;
    -- A debit captured BEFORE the admin edit may have a delayed webhook. Honor
    -- that paid period and move the new price to its end, never charge retroactively.
    if o.price_change_amount_minor is not null and p_paid_at<date_trunc('second',o.price_change_requested_at) then
      update platform_billing_operations set price_change_effective_at=greatest(price_change_effective_at,p_end) where id=o.id;
      update organization_subscriptions set renewal_price_effective_at=greatest(renewal_price_effective_at,p_end) where organization_id=o.organization_id;
    end if;
  end if;
  update organization_subscriptions set last_successful_payment_at=greatest(last_successful_payment_at,p_paid_at),
    recurring_payment_method=case when provider_subscription_id=o.provider_subscription_id then coalesce(p_method,recurring_payment_method) else recurring_payment_method end,
    renewal_price_status=case when review then 'review_required' else renewal_price_status end where organization_id=o.organization_id;
  if review then
    update platform_billing_operations set price_change_status='review_required' where id=o.id;
    if superseded then perform app.prepare_platform_autopay_repricing((select id from platform_billing_operations
      where organization_id=o.organization_id and state<>'failed' order by created_at desc limit 1)); end if;
  end if;
  insert into audit_log(organization_id,action,table_name,record_id,"after") values(o.organization_id,'INSERT','platform_payments',payment_id,
    jsonb_build_object('event',case when superseded then 'autopay.late_charge_requires_review' when review then 'autopay.obsolete_price_charge_requires_review'
      else 'autopay.payment_succeeded' end,'payment_id',p_payment,'subscription_id',o.provider_subscription_id));
  return payment_id;
end $$;

revoke all on function app.platform_renewal_price(uuid),app.prepare_platform_autopay_repricing(uuid),app.mark_package_autopay_price_changes() from public,anon,authenticated;
grant execute on function app.platform_renewal_price(uuid),app.prepare_platform_autopay_repricing(uuid) to service_role;
revoke all on function public.prepare_platform_autopay_repricing(uuid),public.claim_platform_autopay_price_changes(text,integer),
  public.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) from public,anon,authenticated;
grant execute on function public.prepare_platform_autopay_repricing(uuid),public.claim_platform_autopay_price_changes(text,integer),
  public.sync_platform_autopay(uuid,text,text,timestamptz,timestamptz,text,timestamptz,text,boolean,boolean) to service_role;
revoke all on function public.reserve_platform_renewal_plan(uuid,text),public.claim_platform_renewal_plan(uuid,text),
  public.finish_platform_renewal_plan(uuid,text,text,boolean) from public,anon,authenticated;
grant execute on function public.reserve_platform_renewal_plan(uuid,text),public.claim_platform_renewal_plan(uuid,text),
  public.finish_platform_renewal_plan(uuid,text,text,boolean) to service_role;
revoke all on function public.confirm_platform_pricing_refund(uuid,text,bigint,text) from public,anon,authenticated;
grant execute on function public.confirm_platform_pricing_refund(uuid,text,bigint,text) to service_role;

select cron.schedule('reconcile-platform-autopay-prices','* * * * *',$cron$
select net.http_get(
  url:=(select decrypted_secret from vault.decrypted_secrets where name='myfitdesk_base_url') || '/api/cron/billing-autopay',
  headers:=jsonb_build_object('Authorization','Bearer '||coalesce((select decrypted_secret from vault.decrypted_secrets where name='cron_secret'),''))
    || coalesce((select jsonb_build_object('x-vercel-protection-bypass',decrypted_secret) from vault.decrypted_secrets
      where name='vercel_protection_bypass' and length(trim(decrypted_secret))>0),'{}'::jsonb),
  timeout_milliseconds:=25000
);
$cron$);

-- ===== 0097_platform_autopay_half_yearly =====
-- Extends the already-applied 0095/0096 schema. DEV first.
-- Razorpay monthly / interval 6 means a full cycle charge every six months.

alter table public.platform_packages drop constraint recurring_cycle_supported;
alter table public.platform_packages add constraint recurring_cycle_supported check (
  (recurring_period is null and recurring_interval is null and recurring_total_count is null)
  or (recurring_period is not null and recurring_interval is not null and recurring_total_count is not null
      and ((recurring_period = 'monthly' and recurring_interval in (1,3,6))
        or (recurring_period = 'yearly' and recurring_interval = 1)))
);

-- Matches the existing catalogue's 180-day half-yearly term. Keep the same
-- ten-year mandate policy used by DEV setup: 20 six-month charges maximum.
-- This configures available cycles; owners must still authorize individually.
-- Do not change existing configured counts, prices, mappings or access dates.
update public.platform_packages
set recurring_period = 'monthly', recurring_interval = 6, recurring_total_count = 20
where duration_days = 180 and status = 'active' and is_purchasable
  and recurring_period is null and recurring_interval is null and recurring_total_count is null;


-- ===== 0098_platform_autopay_service_schema_permissions =====
-- DEV first. Existing AutoPay SECURITY INVOKER RPCs call private app helpers.
-- BYPASSRLS does not grant schema USAGE. Missing USAGE blocks plan setup and
-- recurring status/price reconciliation with "permission denied for schema app".
-- Grant only the trusted service role; no new anon/authenticated permissions,
-- exposed schemas, SECURITY DEFINER wrappers or entitlement/payment changes.
grant usage on schema app to service_role;

-- ===== 0101_platform_autopay_event_dispatch =====
-- Event-driven AutoPay price reconciliation. Requires 0095, 0096 and 0098.
-- Catalogue edits enqueue one authenticated HTTP wake after commit. A durable
-- journal coalesces concurrent edits and survives pg_net's unlogged queue loss.
-- The existing cron job is armed only for a response check, retry, or scheduled
-- offer boundary; it is inactive when idle. No new mandates/debits are created.

create table app.platform_autopay_dispatch (
  singleton boolean primary key default true check (singleton),
  request_id bigint,
  requested_at timestamptz,
  wake_at timestamptz,
  retry_not_before timestamptz,
  failures integer not null default 0 check (failures >= 0),
  last_status integer,
  last_error text,
  check ((request_id is null) = (requested_at is null))
);
alter table app.platform_autopay_dispatch enable row level security;
revoke all on app.platform_autopay_dispatch from public, anon, authenticated, service_role;
insert into app.platform_autopay_dispatch(singleton) values (true);

-- Internal only: these helpers need Vault/cron access and are callable solely
-- by their owner and the fixed table triggers, never through the public API.
create function app.schedule_platform_autopay_wake(p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare job bigint; at_minute timestamptz; local_minute timestamp; expression text;
begin
  select jobid into strict job from cron.job
    where jobname = 'reconcile-platform-autopay-prices' and username = current_user;
  if p_at is null then
    update app.platform_autopay_dispatch set wake_at = null where singleton;
    perform cron.alter_job(job, active := false);
    return;
  end if;
  -- pg_cron has minute precision and no year field. Store the absolute instant
  -- too; each wake replaces/deactivates its calendar schedule before returning.
  at_minute := greatest(date_trunc('minute', p_at) + interval '1 minute',
    date_trunc('minute', clock_timestamp()) + interval '1 minute');
  local_minute := at_minute at time zone coalesce(nullif(current_setting('cron.timezone', true), ''), 'GMT');
  expression := format('%s %s %s %s *', extract(minute from local_minute)::integer,
    extract(hour from local_minute)::integer, extract(day from local_minute)::integer,
    extract(month from local_minute)::integer);
  update app.platform_autopay_dispatch set wake_at = at_minute where singleton;
  perform cron.alter_job(job, schedule := expression,
    command := 'select app.dispatch_platform_autopay_prices();', active := true);
end $$;

create function app.dispatch_platform_autopay_prices(p_event boolean default false)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  journal app.platform_autopay_dispatch;
  response net._http_response;
  base_url text; secret text; bypass text; worker_environment text;
  due_at timestamptz; boundary_at timestamptz; retry_at timestamptz;
  request bigint; failed_response boolean := false; worker_disabled boolean := false;
begin
  -- Only this private row is locked. Never take entitlement/operation locks
  -- here: their triggers already hold those locks before entering this helper.
  select * into strict journal from app.platform_autopay_dispatch where singleton for update;
  if journal.request_id is not null then
    select * into response from net._http_response where id = journal.request_id;
    if not found and journal.requested_at > clock_timestamp() - interval '5 minutes' then
      perform app.schedule_platform_autopay_wake(clock_timestamp() + interval '1 minute');
      return null;
    end if;
    failed_response := response.status_code is null or response.status_code <> 200
      or coalesce(response.timed_out, false) or response.error_msg is not null;
    if not failed_response and response.content is not null then
      begin
        worker_disabled := response.content::jsonb ->> 'skipped' = 'autopay_disabled';
      exception when invalid_text_representation then
        failed_response := true;
      end;
    end if;
    journal.failures := case when failed_response then least(journal.failures + 1, 16) else 0 end;
    journal.retry_not_before := case when failed_response then clock_timestamp()
      + make_interval(mins := least(60, power(2, least(journal.failures - 1, 6))::integer)) else null end;
    update app.platform_autopay_dispatch set request_id = null, requested_at = null,
      failures = journal.failures, retry_not_before = journal.retry_not_before,
      last_status = response.status_code,
      last_error = case when failed_response then 'Worker response failed or was not received.' else null end
      where singleton;
    -- The deployment's default-off rollout flag can explicitly stop the worker.
    -- Retain marked work but do not keep retrying a deliberately disabled feature.
    if worker_disabled then
      update app.platform_autopay_dispatch set failures = 0, retry_not_before = null,
        last_error = 'AutoPay is disabled on the deployment.' where singleton;
      perform app.schedule_platform_autopay_wake(null);
      return null;
    end if;
  end if;

  select rtrim(decrypted_secret, '/') into base_url from vault.decrypted_secrets where name = 'myfitdesk_base_url';
  -- Canonical direct origin avoids the production apex redirect dropping auth.
  if base_url = 'https://myfitdesk.app' then base_url := 'https://www.myfitdesk.app'; end if;
  worker_environment := case base_url when 'https://dev.myfitdesk.app' then 'test'
    when 'https://www.myfitdesk.app' then 'live' else null end;

  -- Match the existing claim RPC, including lease recovery and supersession.
  with latest as materialized (
    select b.* from public.platform_billing_operations b
    where (worker_environment is null or b.environment = worker_environment)
      and not exists (select 1 from public.platform_billing_operations newer
        where newer.organization_id = b.organization_id and newer.created_at > b.created_at and newer.state <> 'failed')
  )
  select min(case when b.price_change_started_at is null then clock_timestamp()
    else greatest(clock_timestamp(), b.price_change_started_at + interval '5 minutes') end)
  into due_at from latest b
    join public.organization_subscriptions s on s.organization_id = b.organization_id
    cross join lateral app.platform_renewal_price(b.package_id) p
  where (b.state in ('reserved','submitted','linked') and (p.amount_minor <> b.amount_minor or p.currency <> b.currency))
    or b.price_change_status in ('pending_cancel','review_required')
    or (b.price_change_status = 'authorization_required' and b.price_change_notice_claimed_at is null);

  -- Offer start/expiry changes the effective price without any row write. Arm
  -- the next actual boundary only for packages with a current active mandate.
  select min(boundary.at) into boundary_at
  from public.platform_billing_operations b
    join public.platform_packages p on p.id = b.package_id and p.plan_id is not null
    join public.plan_offers o on o.package_id = p.id and o.is_enabled
    cross join lateral (values (o.starts_at), (o.expires_at)) boundary(at)
  where b.state in ('reserved','submitted','linked')
    and (worker_environment is null or b.environment = worker_environment) and boundary.at > clock_timestamp()
    and not exists (select 1 from public.platform_billing_operations newer
      where newer.organization_id = b.organization_id and newer.created_at > b.created_at and newer.state <> 'failed');

  if due_at is null then
    update app.platform_autopay_dispatch set failures = 0, retry_not_before = null where singleton;
    perform app.schedule_platform_autopay_wake(boundary_at);
    return null;
  end if;
  -- A fresh edit can expedite a retry; a failed response itself always backs off.
  retry_at := case when p_event and not failed_response then null else journal.retry_not_before end;
  if due_at > clock_timestamp() or retry_at > clock_timestamp() then
    perform app.schedule_platform_autopay_wake(least(greatest(due_at, retry_at), boundary_at));
    return null;
  end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
  select decrypted_secret into bypass from vault.decrypted_secrets where name = 'vercel_protection_bypass';
  if worker_environment is null or nullif(trim(secret), '') is null
    or (worker_environment = 'test' and nullif(trim(bypass), '') is null) then
    update app.platform_autopay_dispatch set last_error = 'AutoPay worker Vault configuration is incomplete.',
      retry_not_before = clock_timestamp() + interval '5 minutes' where singleton;
    perform app.schedule_platform_autopay_wake(clock_timestamp() + interval '5 minutes');
    return null;
  end if;
  begin
    request := net.http_get(url := base_url || '/api/cron/billing-autopay',
      headers := jsonb_build_object('Authorization', 'Bearer ' || secret)
        || case when nullif(trim(bypass), '') is null then '{}'::jsonb
           else jsonb_build_object('x-vercel-protection-bypass', bypass) end,
      timeout_milliseconds := 25000);
  exception when others then
    -- Do not lose a saved price change because the transport cannot enqueue.
    -- Store only SQLSTATE; SQL error text could contain credentials/headers.
    update app.platform_autopay_dispatch set last_error = 'HTTP enqueue failed: ' || sqlstate,
      retry_not_before = clock_timestamp() + interval '5 minutes' where singleton;
    perform app.schedule_platform_autopay_wake(clock_timestamp() + interval '5 minutes');
    return null;
  end;
  update app.platform_autopay_dispatch set request_id = request, requested_at = clock_timestamp(),
    retry_not_before = null, last_error = null where singleton;
  perform app.schedule_platform_autopay_wake(clock_timestamp() + interval '1 minute');
  return request;
end $$;

create function app.wake_platform_autopay_prices() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  perform app.dispatch_platform_autopay_prices(true);
  return null;
end $$;

-- Existing row triggers mark prices first; these statement triggers observe
-- the complete edit and coalesce all affected owners into one worker request.
create trigger platform_package_autopay_worker_wake
  after update of price_minor, currency, plan_id on public.platform_packages
  for each statement execute function app.wake_platform_autopay_prices();
create trigger platform_offer_autopay_worker_wake
  after insert or update or delete on public.plan_offers
  for each statement execute function app.wake_platform_autopay_prices();
-- New/replaced mandates must also arm existing future offer boundaries. Worker
-- completion changes are observed through its HTTP response, avoiding loops.
create trigger platform_operation_autopay_worker_wake
  after insert or update of state on public.platform_billing_operations
  for each statement execute function app.wake_platform_autopay_prices();

revoke all on function app.schedule_platform_autopay_wake(timestamptz),
  app.dispatch_platform_autopay_prices(boolean), app.wake_platform_autopay_prices()
  from public, anon, authenticated, service_role;

-- Retain the job id/history; replace its unconditional HTTP command and turn
-- it off unless existing work or a future offer boundary needs a wake.
select cron.schedule('reconcile-platform-autopay-prices', '0 0 1 1 *',
  'select app.dispatch_platform_autopay_prices();');
select app.dispatch_platform_autopay_prices();

commit;
