-- Event-driven AutoPay price reconciliation. Requires 0095, 0096 and 0098.
-- Catalogue edits enqueue one authenticated HTTP wake after commit. A durable
-- journal coalesces concurrent edits and survives pg_net's unlogged queue loss.
-- The existing cron job is armed only for a response check, retry, or scheduled
-- offer boundary; it is inactive when idle. No new mandates/debits are created.
begin;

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
