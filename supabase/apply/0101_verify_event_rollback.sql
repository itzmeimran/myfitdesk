-- DEV pgedlnxuuelmtpmbkdwm ONLY, after 0101. All fixture writes/HTTP enqueues
-- roll back together. pg_net sends only after COMMIT, so no request is sent,
-- no provider subscription/payment is created, and no gym changes persist.
begin;
do $$
declare gym uuid; package uuid; price bigint; cur text; operation uuid;
  first_request bigint; last_request bigint; paid_end timestamptz;
begin
  if not exists (select 1 from vault.decrypted_secrets where name='myfitdesk_base_url'
      and rtrim(decrypted_secret,'/')='https://dev.myfitdesk.app') then
    raise exception 'Run this rollback check only in DEV';
  end if;
  if exists (select 1 from public.platform_billing_operations) then
    raise exception 'Run the rollback fixture only when DEV has no real AutoPay operations';
  end if;
  select organization_id,current_period_end into strict gym,paid_end
    from public.organization_subscriptions order by organization_id limit 1;
  select p.id,r.amount_minor,r.currency into strict package,price,cur
    from public.platform_packages p cross join lateral app.platform_renewal_price(p.id) r
    where r.amount_minor>=100 order by p.id limit 1;
  insert into public.platform_billing_operations(organization_id,package_id,environment,
    provider_plan_id,amount_minor,currency,start_at,state)
  values(gym,package,'test','plan_RollbackVerification',price+100,cur,now()+interval '1 day','linked')
  returning id into operation;
  select request_id into first_request from app.platform_autopay_dispatch where singleton;
  if first_request is null or not exists (select 1 from net.http_request_queue
      where id=first_request and url='https://dev.myfitdesk.app/api/cron/billing-autopay'
        and headers ? 'Authorization' and headers ? 'x-vercel-protection-bypass') then
    raise exception 'Event did not enqueue the authenticated DEV worker';
  end if;
  update public.platform_packages set price_minor=price_minor where id=package;
  perform app.dispatch_platform_autopay_prices(true);
  select request_id into last_request from app.platform_autopay_dispatch where singleton;
  if last_request is distinct from first_request then raise exception 'Duplicate event was not coalesced'; end if;
  if (select current_period_end from public.organization_subscriptions where organization_id=gym)
      is distinct from paid_end then raise exception 'Price marking changed already-paid access'; end if;
  if not exists (select 1 from public.platform_billing_operations where id=operation and price_change_status='pending_cancel') then
    raise exception 'Catalogue trigger did not mark the price change';
  end if;
end $$;
select true as dev_event_enqueue_coalescing_and_paid_access_checks_passed;
rollback;
