-- Current catalogue prices apply at the NEXT renewal, never retroactively.
-- Requires 0095 and the existing admin dynamic-plan schema. DEV first.
begin;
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
commit;
