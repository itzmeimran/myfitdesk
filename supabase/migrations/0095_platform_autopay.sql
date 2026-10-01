-- Owner -> MyFitDesk SaaS billing only. Additive; apply to DEV first.
begin;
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
commit;
