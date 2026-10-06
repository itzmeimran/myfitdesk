-- Requires existing owner automation / IST / Vault migrations and 0085.
-- Deploy the compatible application routes before applying this migration.
-- Existing queue claims, message dedupe keys and credit/refund logic stay intact.
begin;

create table app.whatsapp_dispatch (
  lane text primary key check (lane in ('queue', 'campaigns', 'owners')),
  request_id bigint,
  requested_at timestamptz,
  wake_at timestamptz,
  retry_not_before timestamptz,
  failures integer not null default 0,
  last_status integer,
  last_error text,
  check ((request_id is null) = (requested_at is null))
);
alter table app.whatsapp_dispatch enable row level security;
revoke all on app.whatsapp_dispatch from public, anon, authenticated, service_role;
insert into app.whatsapp_dispatch(lane) values ('queue'), ('campaigns'), ('owners');

-- One due record per org, not one cron job per org. Generation protects an
-- event arriving while the worker is discovering that org's notifications.
create table app.whatsapp_owner_due (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  daily_at timestamptz not null,
  credit_at timestamptz,
  generation bigint not null default 0,
  claimed_at timestamptz,
  claim_token uuid,
  claimed_generation bigint,
  claimed_daily boolean
);
alter table app.whatsapp_owner_due enable row level security;
revoke all on app.whatsapp_owner_due from public, anon, authenticated, service_role;
create index whatsapp_owner_due_at_idx on app.whatsapp_owner_due ((least(daily_at, credit_at))) where claimed_at is null;
create index whatsapp_owner_due_claim_idx on app.whatsapp_owner_due (claimed_at) where claimed_at is not null;

-- These expressions match dispatch eligibility and only index unsent work.
create index whatsapp_dispatch_queued_due_idx on public.whatsapp_messages
  ((greatest(coalesce(scheduled_for, '-infinity'::timestamptz),
              coalesce(next_attempt_at, '-infinity'::timestamptz))))
  where direction = 'outbound' and status = 'queued';
create index whatsapp_dispatch_processing_idx on public.whatsapp_messages (locked_at)
  where direction = 'outbound' and status = 'processing';
create index whatsapp_dispatch_campaign_lease_idx on public.bulk_communication_runs (claimed_at)
  where status = 'queuing';
alter table public.bulk_communication_runs add column expansion_failures integer not null default 0;

create function app.whatsapp_owner_daily_at(p_org uuid, p_after_today boolean default false)
returns timestamptz language sql stable security definer set search_path = '' as $$
  select case
    when p_after_today or now() >= t.at + interval '1 hour' then t.at + interval '1 day'
    else greatest(t.at, now()) end
  from public.owner_whatsapp_automation_settings s
  join public.organizations o on o.id = s.organization_id
  cross join lateral (select (((now() at time zone coalesce(o.default_timezone, 'Asia/Kolkata'))::date
    + s.daily_brief_time) at time zone coalesce(o.default_timezone, 'Asia/Kolkata')) as at) t
  where s.organization_id = p_org
$$;

create function app.schedule_whatsapp_wake(p_lane text, p_at timestamptz)
returns void language plpgsql security definer set search_path = '' as $$
declare dispatch_job_id bigint; at_minute timestamptz; local_minute timestamp; expression text;
begin
  select jobid into strict dispatch_job_id from cron.job where username = current_user
    and jobname = case p_lane when 'queue' then 'drain-whatsapp-queue'
      when 'campaigns' then 'process-whatsapp-scheduled-campaigns'
      when 'owners' then 'discover-owner-whatsapp-notifications' end;
  if p_at is null then
    update app.whatsapp_dispatch set wake_at = null where lane = p_lane;
    perform cron.alter_job(dispatch_job_id, active := false);
    return;
  end if;
  -- Round UP, retaining exact minute boundaries (18:00 stays 18:00).
  -- Store the absolute instant: cron has no year field. Recovery and every
  -- event replace the calendar expression; completed/idle timers deactivate.
  at_minute := greatest(date_trunc('minute', p_at)
    + case when p_at > date_trunc('minute', p_at) then interval '1 minute' else interval '0' end,
    date_trunc('minute', clock_timestamp()) + interval '1 minute');
  if exists (select 1 from app.whatsapp_dispatch where lane = p_lane and wake_at = at_minute)
    and exists (select 1 from cron.job where jobid = dispatch_job_id and active) then return; end if;
  local_minute := at_minute at time zone coalesce(nullif(current_setting('cron.timezone', true), ''), 'GMT');
  expression := format('%s %s %s %s *', extract(minute from local_minute)::integer,
    extract(hour from local_minute)::integer, extract(day from local_minute)::integer,
    extract(month from local_minute)::integer);
  update app.whatsapp_dispatch set wake_at = at_minute where lane = p_lane;
  perform cron.alter_job(dispatch_job_id, schedule := expression,
    command := format('select app.dispatch_whatsapp_work(%L);', p_lane), active := true);
end $$;

create function app.whatsapp_next_due(p_lane text)
returns timestamptz language plpgsql stable security definer set search_path = '' as $$
declare due_at timestamptz;
begin
  if p_lane = 'queue' then
    select min(at) into due_at from (
      (select greatest(coalesce(scheduled_for, '-infinity'::timestamptz),
        coalesce(next_attempt_at, '-infinity'::timestamptz)) as at
       from public.whatsapp_messages where direction = 'outbound' and status = 'queued'
       order by greatest(coalesce(scheduled_for, '-infinity'::timestamptz),
        coalesce(next_attempt_at, '-infinity'::timestamptz)) limit 1)
      union all
      (select locked_at + interval '15 minutes 1 second' from public.whatsapp_messages
       where direction = 'outbound' and status = 'processing' and locked_at is not null
       order by locked_at limit 1)
    ) d;
  elsif p_lane = 'campaigns' then
    select min(at) into due_at from (
      (select scheduled_at as at from public.bulk_communication_runs
       where status = 'scheduled' and scheduled_at is not null order by scheduled_at limit 1)
      union all
      (select claimed_at + interval '15 minutes 1 second' from public.bulk_communication_runs
       where status = 'queuing' and claimed_at is not null order by claimed_at limit 1)
    ) d;
  elsif p_lane = 'owners' then
    select min(at) into due_at from (
      (select least(daily_at, credit_at) as at from app.whatsapp_owner_due
       where claimed_at is null order by least(daily_at, credit_at) limit 1)
      union all
      (select min(greatest(least(daily_at, credit_at), claimed_at + interval '5 minutes 1 second'))
       from app.whatsapp_owner_due where claimed_at is not null)
    ) d;
  else raise exception 'Unknown WhatsApp lane' using errcode = '22023'; end if;
  return due_at;
end $$;

create function app.dispatch_whatsapp_work(p_lane text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare
  journal app.whatsapp_dispatch; response net._http_response;
  due_at timestamptz; base_url text; secret text; bypass text; request bigint;
  failed_response boolean;
begin
  -- No message/tenant locks here. Only serialize this lane's dispatch journal.
  select * into strict journal from app.whatsapp_dispatch where lane = p_lane for update;
  if journal.request_id is not null then
    select * into response from net._http_response where id = journal.request_id;
    -- Queue function has a 300s maximum; do not treat a slow request as lost.
    if not found and journal.requested_at > clock_timestamp() - interval '6 minutes' then
      perform app.schedule_whatsapp_wake(p_lane, date_trunc('minute', clock_timestamp()) + interval '1 minute');
      return null;
    end if;
    failed_response := response.status_code is null or response.status_code <> 200
      or coalesce(response.timed_out, false) or response.error_msg is not null;
    journal.failures := case when failed_response then least(journal.failures + 1, 16) else 0 end;
    journal.retry_not_before := case when failed_response then clock_timestamp()
      + make_interval(mins := least(30, power(2, least(journal.failures - 1, 5))::integer)) else null end;
    update app.whatsapp_dispatch set request_id = null, requested_at = null,
      failures = journal.failures, retry_not_before = journal.retry_not_before,
      last_status = response.status_code,
      last_error = case when failed_response then 'Worker response failed or was not received.' else null end
      where lane = p_lane;
  end if;
  due_at := app.whatsapp_next_due(p_lane);
  if due_at is null then
    update app.whatsapp_dispatch set retry_not_before = null, failures = 0 where lane = p_lane;
    perform app.schedule_whatsapp_wake(p_lane, null);
    return null;
  end if;
  if due_at > clock_timestamp() or journal.retry_not_before > clock_timestamp() then
    perform app.schedule_whatsapp_wake(p_lane, greatest(due_at, journal.retry_not_before));
    return null;
  end if;
  select rtrim(decrypted_secret, '/') into base_url from vault.decrypted_secrets where name = 'myfitdesk_base_url';
  if base_url = 'https://myfitdesk.app' then base_url := 'https://www.myfitdesk.app'; end if;
  select decrypted_secret into secret from vault.decrypted_secrets where name = 'cron_secret';
  select decrypted_secret into bypass from vault.decrypted_secrets where name = 'vercel_protection_bypass';
  if base_url is null or base_url not in ('https://dev.myfitdesk.app', 'https://www.myfitdesk.app')
    or nullif(trim(secret), '') is null
    or (base_url = 'https://dev.myfitdesk.app' and nullif(trim(bypass), '') is null) then
    update app.whatsapp_dispatch set last_error = 'WhatsApp worker Vault configuration is incomplete.',
      retry_not_before = clock_timestamp() + interval '15 minutes' where lane = p_lane;
    perform app.schedule_whatsapp_wake(p_lane, clock_timestamp() + interval '15 minutes');
    return null;
  end if;
  begin
    request := net.http_get(url := base_url || case p_lane
        when 'queue' then '/api/cron/whatsapp-queue'
        when 'campaigns' then '/api/cron/whatsapp-campaigns'
        when 'owners' then '/api/cron/owner-whatsapp-automations' end,
      headers := jsonb_build_object('Authorization', 'Bearer ' || secret)
        || case when nullif(trim(bypass), '') is null then '{}'::jsonb
           else jsonb_build_object('x-vercel-protection-bypass', bypass) end,
      timeout_milliseconds := 310000);
  exception when others then
    -- Preserve committed business writes if transport is unavailable. Never log
    -- exception text here: it might contain URL/header credentials.
    update app.whatsapp_dispatch set last_error = 'HTTP enqueue failed: ' || sqlstate,
      retry_not_before = clock_timestamp() + interval '5 minutes' where lane = p_lane;
    perform app.schedule_whatsapp_wake(p_lane, clock_timestamp() + interval '5 minutes');
    return null;
  end;
  update app.whatsapp_dispatch set request_id = request, requested_at = clock_timestamp(),
    retry_not_before = null, last_error = null where lane = p_lane;
  perform app.schedule_whatsapp_wake(p_lane, date_trunc('minute', clock_timestamp()) + interval '1 minute');
  return request;
end $$;

-- A scheduler configuration fault must never abort a payment/credit/queue
-- write. The durable rows and fixed recovery job remain the source of truth.
create function app.try_dispatch_whatsapp_work(p_lane text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.dispatch_whatsapp_work(p_lane);
exception when others then
  update app.whatsapp_dispatch set last_error = 'Dispatch failed: ' || sqlstate where lane = p_lane;
end $$;

-- Statement transition tables avoid one dispatch per recipient on bulk inserts.
create function app.whatsapp_queue_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from new_messages where direction = 'outbound' and status in ('queued','processing')) then return null; end if;
  elsif tg_op = 'UPDATE' then
    if not exists (select 1 from new_messages n join old_messages o using (id)
      where n.direction = 'outbound' and (n.status in ('queued','processing') or o.status in ('queued','processing'))
      and (n.status, n.scheduled_for, n.next_attempt_at, n.locked_at)
        is distinct from (o.status, o.scheduled_for, o.next_attempt_at, o.locked_at)) then return null; end if;
  else
    if not exists (select 1 from old_messages where direction = 'outbound' and status in ('queued','processing')) then return null; end if;
  end if;
  perform app.try_dispatch_whatsapp_work('queue');
  return null;
end $$;
create trigger whatsapp_queue_insert_wake after insert on public.whatsapp_messages
  referencing new table as new_messages for each statement execute function app.whatsapp_queue_changed();
create trigger whatsapp_queue_update_wake after update on public.whatsapp_messages
  referencing old table as old_messages new table as new_messages
  for each statement execute function app.whatsapp_queue_changed();
create trigger whatsapp_queue_delete_wake after delete on public.whatsapp_messages
  referencing old table as old_messages for each statement execute function app.whatsapp_queue_changed();

create function app.whatsapp_campaign_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Row changes are sparse (one per campaign), unlike queue bulk inserts.
  if tg_op <> 'UPDATE' or (new.status, new.scheduled_at, new.claimed_at)
    is distinct from (old.status, old.scheduled_at, old.claimed_at) then
    perform app.try_dispatch_whatsapp_work('campaigns');
  end if;
  return null;
end $$;
create trigger whatsapp_campaign_wake after insert or update or delete on public.bulk_communication_runs
  for each row execute function app.whatsapp_campaign_changed();

create function app.whatsapp_owner_settings_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'DELETE' then
    delete from app.whatsapp_owner_due where organization_id = old.organization_id;
  else
    insert into app.whatsapp_owner_due(organization_id, daily_at, credit_at)
      values(new.organization_id, app.whatsapp_owner_daily_at(new.organization_id), clock_timestamp())
    on conflict (organization_id) do update set daily_at = excluded.daily_at,
      credit_at = excluded.credit_at, generation = whatsapp_owner_due.generation + 1;
  end if;
  perform app.try_dispatch_whatsapp_work('owners');
  return null;
end $$;
create trigger whatsapp_owner_settings_wake after insert or update or delete on public.owner_whatsapp_automation_settings
  for each row execute function app.whatsapp_owner_settings_changed();

create function app.whatsapp_owner_credit_changed() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Only crossings/refills matter. Dedupe remains enforced by owner job keys.
  if tg_op = 'UPDATE' then
    if not ((new.balance <= 50 and old.balance > 50) or (new.balance <= 20 and old.balance > 20)
      or (new.balance <= 0 and old.balance > 0)
      or (new.balance <= 50 and greatest(new.purchased_total, new.balance + new.used_total)
        is distinct from greatest(old.purchased_total, old.balance + old.used_total))) then return null; end if;
  elsif new.balance > 50 then return null;
  end if;
  insert into app.whatsapp_owner_due(organization_id, daily_at, credit_at)
    select new.organization_id, app.whatsapp_owner_daily_at(new.organization_id), clock_timestamp()
    where exists (select 1 from public.owner_whatsapp_automation_settings s where s.organization_id = new.organization_id)
  on conflict (organization_id) do update set credit_at = excluded.credit_at,
    generation = whatsapp_owner_due.generation + 1;
  perform app.try_dispatch_whatsapp_work('owners');
  return null;
end $$;
create trigger whatsapp_owner_credit_wake after insert or update on public.whatsapp_credit_balances
  for each row execute function app.whatsapp_owner_credit_changed();

-- Publish a whole expansion in one transaction. Workers cannot see messages
-- before the run/recipients are ready, and retries cannot duplicate an expansion.
create function public.queue_claimed_whatsapp_campaign(
  p_run_id uuid, p_recipients jsonb, p_messages jsonb, p_skipped integer, p_required_credits integer
) returns text language plpgsql security definer set search_path = '' as $$
declare campaign public.bulk_communication_runs;
begin
  if not app.is_service_role() then raise exception 'Service role required' using errcode = '42501'; end if;
  select * into strict campaign from public.bulk_communication_runs where id = p_run_id for update;
  if campaign.status <> 'queuing' then return 'unavailable'; end if;
  if exists (select 1 from public.bulk_communication_runs r where r.organization_id = campaign.organization_id
    and r.branch_id = campaign.branch_id and r.group_id = campaign.group_id and r.channel = campaign.channel
    and r.status = 'running' and r.id <> p_run_id) then return 'retry'; end if;
  if exists (select 1 from jsonb_to_recordset(p_recipients) as r(organization_id uuid, run_id uuid)
    where r.organization_id is distinct from campaign.organization_id or r.run_id is distinct from p_run_id)
    or exists (select 1 from jsonb_to_recordset(p_messages) as m(organization_id uuid, bulk_run_id uuid)
    where m.organization_id is distinct from campaign.organization_id or m.bulk_run_id is distinct from p_run_id)
  then raise exception 'Campaign tenant mismatch' using errcode = '42501'; end if;
  update public.bulk_communication_runs set status = 'running', total_recipients = jsonb_array_length(p_recipients),
    skipped_no_phone_count = p_skipped, credits_required = p_required_credits, claimed_at = null where id = p_run_id;
  insert into public.bulk_communication_recipients(id, run_id, organization_id, member_id, member_name, phone_e164)
    select id, run_id, organization_id, member_id, member_name, phone_e164
    from jsonb_to_recordset(p_recipients) as r(id uuid, run_id uuid, organization_id uuid,
      member_id uuid, member_name text, phone_e164 text);
  insert into public.whatsapp_messages(organization_id, member_id, phone_number_e164, template_name,
    template_key, message_type, status, category, origin, bulk_run_id, bulk_recipient_id, max_attempts, payload)
    select organization_id, member_id, phone_number_e164, template_name, null, 'template', 'queued',
      category, 'bulk', p_run_id, bulk_recipient_id, 5, payload
    from jsonb_to_recordset(p_messages) as m(organization_id uuid, member_id uuid, phone_number_e164 text,
      template_name text, category text, bulk_recipient_id uuid, payload jsonb);
  return 'queued';
end $$;

-- Recover old non-atomic expansions conservatively. Existing message rows
-- mean expansion happened: refresh progress, never create that audience again.
-- Only an expansion with NO message rows may be released/rebuilt.
create or replace function public.claim_due_broadcast_campaigns(p_limit integer default 20)
returns setof public.bulk_communication_runs language plpgsql security definer set search_path = '' as $$
declare stale public.bulk_communication_runs;
begin
  if not app.is_service_role() then raise exception 'Service role required' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 200 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  for stale in select * from public.bulk_communication_runs
    where status = 'queuing' and claimed_at < now() - interval '15 minutes'
    order by claimed_at limit p_limit for update skip locked
  loop
    if exists (select 1 from public.whatsapp_messages where bulk_run_id = stale.id) then
      update public.bulk_communication_runs set total_recipients = (
        select count(*) from public.bulk_communication_recipients where run_id = stale.id
      ) where id = stale.id;
      begin
        perform public.refresh_bulk_communication_run(stale.id);
      exception when unique_violation then
        -- Preserve existing sends; surface the legacy overlapping-run conflict.
        update public.bulk_communication_runs set status = 'failed', completed_at = now(),
          error_message = 'An interrupted campaign overlaps another active campaign. Review its delivery history.'
          where id = stale.id;
      end;
    else
      delete from public.bulk_communication_recipients where run_id = stale.id;
      update public.bulk_communication_runs set status = 'scheduled', scheduled_at = now(), claimed_at = null
        where id = stale.id;
    end if;
  end loop;
  return query with due as (
    select id from public.bulk_communication_runs where status = 'scheduled' and scheduled_at <= now()
    order by scheduled_at limit p_limit for update skip locked
  ) update public.bulk_communication_runs r set status = 'queuing', claimed_at = now()
    from due where r.id = due.id returning r.*;
end $$;

-- Serialize cancellation with atomic publication. Without the run lock,
-- cancellation could scan empty recipients before publication commits, then
-- cancel only the parent while newly-published queued messages keep sending.
create or replace function public.cancel_broadcast_campaign(p_run_id uuid)
returns public.bulk_communication_runs language plpgsql security definer set search_path = '' as $$
declare v_org_id uuid; v_status text; v_result public.bulk_communication_runs;
begin
  select organization_id, status into v_org_id, v_status from public.bulk_communication_runs
    where id = p_run_id for update;
  if v_org_id is null then raise exception 'This campaign could not be found.' using errcode = 'P0002'; end if;
  if not (app.is_service_role() or app.is_owner(v_org_id)) then
    raise exception 'Only the gym owner can cancel a campaign.' using errcode = '42501'; end if;
  if v_status not in ('scheduled','queuing','running') then
    raise exception 'Only a scheduled or in-progress campaign can be cancelled.' using errcode = '22023'; end if;
  update public.bulk_communication_recipients set status='skipped',
    error_message='Cancelled before this message was sent.', attempted_at=now()
    where run_id=p_run_id and status in ('pending','sending');
  update public.whatsapp_messages set status='skipped', failed_at=now(),
    error_message='This campaign was cancelled before this message was sent.', next_attempt_at=null
    where bulk_run_id=p_run_id and status in ('queued','processing');
  update public.bulk_communication_runs set status='cancelled',cancelled_at=now(),
    cancelled_by=case when app.is_service_role() then cancelled_by else (select auth.uid()) end,
    completed_at=coalesce(completed_at,now()) where id=p_run_id returning * into v_result;
  return v_result;
end $$;
revoke all on function public.cancel_broadcast_campaign(uuid) from public, anon;
grant execute on function public.cancel_broadcast_campaign(uuid) to authenticated, service_role;

-- Transient preparation failures have a finite exponential retry budget.
-- An explicit retry_at means waiting for another active audience campaign;
-- waiting does not consume the preparation-failure budget.
create or replace function public.release_broadcast_campaign_claim(p_run_id uuid, p_retry_at timestamptz default null)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service_role() then raise exception 'Service role required' using errcode = '42501'; end if;
  update public.bulk_communication_runs r set
    expansion_failures = r.expansion_failures + case when p_retry_at is null then 1 else 0 end,
    status = case when p_retry_at is null and r.expansion_failures >= 7 then 'failed' else 'scheduled' end,
    scheduled_at = coalesce(p_retry_at, now() + make_interval(mins := least(30, power(2, least(r.expansion_failures, 5))::integer))),
    claimed_at = null,
    completed_at = case when p_retry_at is null and r.expansion_failures >= 7 then now() else r.completed_at end,
    error_message = case when p_retry_at is null and r.expansion_failures >= 7
      then 'This campaign could not be prepared after several attempts. Check WhatsApp connection and try again.' else r.error_message end
    where r.id = p_run_id and r.status = 'queuing';
end $$;

create function public.claim_due_owner_whatsapp_organizations(p_limit integer default 100)
returns table(organization_id uuid, claim_token uuid, daily_due boolean)
language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service_role() then raise exception 'Service role required' using errcode = '42501'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 250 then raise exception 'Invalid limit' using errcode = '22023'; end if;
  return query with due as (
    select d.organization_id from app.whatsapp_owner_due d
    where least(d.daily_at, d.credit_at) <= now()
      and (d.claimed_at is null or d.claimed_at < now() - interval '5 minutes')
    order by least(d.daily_at, d.credit_at) limit p_limit for update skip locked
  ) update app.whatsapp_owner_due d set claimed_at = clock_timestamp(), claim_token = gen_random_uuid(),
      claimed_generation = d.generation, claimed_daily = d.daily_at <= now()
    from due where d.organization_id = due.organization_id
    returning d.organization_id, d.claim_token, d.claimed_daily;
end $$;

create function public.finish_owner_whatsapp_organizations(p_claims jsonb, p_success boolean)
returns void language plpgsql security definer set search_path = '' as $$
begin
  if not app.is_service_role() then raise exception 'Service role required' using errcode = '42501'; end if;
  update app.whatsapp_owner_due d set
    daily_at = case when p_success and d.generation = d.claimed_generation and d.claimed_daily
      then app.whatsapp_owner_daily_at(d.organization_id, true) else d.daily_at end,
    credit_at = case when p_success and d.generation = d.claimed_generation then null else d.credit_at end,
    -- Failed claims retain their due work behind a five-minute retry lease.
    claimed_at = case when p_success then null else clock_timestamp() end,
    claim_token = null, claimed_generation = null, claimed_daily = null
    from jsonb_to_recordset(p_claims) as c(organization_id uuid, claim_token uuid)
    where d.organization_id = c.organization_id and d.claim_token = c.claim_token;
end $$;

-- Recovery is DB-only and always bounded to three dispatch lanes. No empty
-- HTTP calls. Existing durable tables survive loss of pg_net's unlogged queue.
create function app.recover_whatsapp_dispatch() returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform app.dispatch_whatsapp_work('queue');
  perform app.dispatch_whatsapp_work('campaigns');
  perform app.dispatch_whatsapp_work('owners');
end $$;

-- Dashboard totals execute under the caller's RLS, with an explicit tenant
-- filter and the existing (organization_id, created_at) index. Return one
-- small aggregate, rather than transferring 30,000 history rows to Node.
create function public.whatsapp_monthly_statistics(
  p_organization_id uuid, p_month_start timestamptz, p_failure_start timestamptz
) returns jsonb language sql stable security invoker set search_path = '' as $$
  with relevant as materialized (
    select status, credits_used, origin, created_at from public.whatsapp_messages
    where organization_id = p_organization_id and direction = 'outbound'
      and created_at >= least(p_month_start, p_failure_start)
  ), origins as (
    select coalesce(origin, 'other') as origin, sum(credits_used) as credits
    from relevant where created_at >= p_month_start and credits_used > 0 group by coalesce(origin, 'other')
  ) select jsonb_build_object(
    'sent', count(*) filter (where created_at >= p_month_start and status = 'sent'),
    'delivered', count(*) filter (where created_at >= p_month_start and status = 'delivered'),
    'read', count(*) filter (where created_at >= p_month_start and status = 'read'),
    'failed', count(*) filter (where created_at >= p_month_start and status = 'failed'),
    'pending', count(*) filter (where created_at >= p_month_start and status in ('queued','processing')),
    'notSent', count(*) filter (where created_at >= p_month_start
      and (status is null or status not in ('sent','delivered','read','failed','queued','processing'))),
    'creditsUsed', coalesce(sum(credits_used) filter (where created_at >= p_month_start and credits_used > 0), 0),
    'creditsByOrigin', coalesce((select jsonb_object_agg(origin, credits) from origins), '{}'::jsonb),
    'recentFailures', count(*) filter (where status = 'failed' and created_at >= p_failure_start),
    'lastFailedAt', max(created_at) filter (where status = 'failed' and created_at >= p_failure_start),
    'truncated', false
  ) from relevant
$$;
revoke all on function public.whatsapp_monthly_statistics(uuid, timestamptz, timestamptz) from public, anon;
grant execute on function public.whatsapp_monthly_statistics(uuid, timestamptz, timestamptz) to authenticated, service_role;

create function public.whatsapp_queue_health(p_organization_id uuid)
returns jsonb language sql stable security invoker set search_path = '' as $$
  select jsonb_build_object('backlog', count(*), 'oldestDueAt', min(case
    when status = 'processing' then coalesce(locked_at, created_at) + interval '15 minutes'
    else greatest(created_at, coalesce(scheduled_for, created_at), coalesce(next_attempt_at, created_at)) end))
  from public.whatsapp_messages where organization_id = p_organization_id
    and direction = 'outbound' and status in ('queued','processing')
$$;
revoke all on function public.whatsapp_queue_health(uuid) from public, anon;
grant execute on function public.whatsapp_queue_health(uuid) to authenticated, service_role;

revoke all on function app.whatsapp_owner_daily_at(uuid, boolean), app.schedule_whatsapp_wake(text, timestamptz),
  app.whatsapp_next_due(text), app.dispatch_whatsapp_work(text), app.try_dispatch_whatsapp_work(text), app.whatsapp_queue_changed(),
  app.whatsapp_campaign_changed(), app.whatsapp_owner_settings_changed(), app.whatsapp_owner_credit_changed(),
  app.recover_whatsapp_dispatch() from public, anon, authenticated, service_role;
revoke all on function public.claim_due_owner_whatsapp_organizations(integer),
  public.finish_owner_whatsapp_organizations(jsonb, boolean),
  public.queue_claimed_whatsapp_campaign(uuid, jsonb, jsonb, integer, integer),
  public.claim_due_broadcast_campaigns(integer), public.release_broadcast_campaign_claim(uuid, timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_due_owner_whatsapp_organizations(integer),
  public.finish_owner_whatsapp_organizations(jsonb, boolean),
  public.queue_claimed_whatsapp_campaign(uuid, jsonb, jsonb, integer, integer),
  public.claim_due_broadcast_campaigns(integer), public.release_broadcast_campaign_claim(uuid, timestamptz) to service_role;

-- Retain existing cron job IDs and history, replacing unconditional HTTP.
select cron.schedule('drain-whatsapp-queue', '0 0 1 1 *', 'select app.dispatch_whatsapp_work(''queue'');');
select cron.schedule('process-whatsapp-scheduled-campaigns', '0 0 1 1 *', 'select app.dispatch_whatsapp_work(''campaigns'');');
select cron.schedule('discover-owner-whatsapp-notifications', '0 0 1 1 *', 'select app.dispatch_whatsapp_work(''owners'');');
select cron.schedule('recover-whatsapp-dispatch', '*/15 * * * *', 'select app.recover_whatsapp_dispatch();');
insert into app.whatsapp_owner_due(organization_id, daily_at, credit_at)
  select organization_id, app.whatsapp_owner_daily_at(organization_id), clock_timestamp()
  from public.owner_whatsapp_automation_settings;
select app.recover_whatsapp_dispatch();
commit;
