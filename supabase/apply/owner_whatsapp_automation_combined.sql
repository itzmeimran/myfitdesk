-- ===========================================================================
-- PASTE-READY: Gym Owner WhatsApp automation
-- (supabase/migrations/20260927074316_owner_whatsapp_automation.sql)
--
-- Generated verbatim from that migration file with a transaction wrapper
-- added. If that migration changes, regenerate this file rather than
-- editing it here.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run owner_whatsapp_automation_verify.sql and read its
--   PASS/FAIL table.
--
-- WHY THIS IS BEING APPLIED NOW
--   Diagnosed while chasing "payment receipt not showing in WhatsApp
--   history": listWhatsAppMessagePage selects recipient_role and
--   notification_type, two columns this migration adds. Neither has ever
--   existed on this project's live database, so PostgREST rejects the
--   whole select with 42703 (undefined column) -- and the app's own error
--   handling silently converts that into "0 messages", indistinguishable
--   in the UI from there genuinely being none. Confirmed directly: every
--   single object this migration creates (2 tables, 7 columns across 3
--   tables, 2 functions, 1 cron job) was missing from the live project.
--
-- WHAT IT TOUCHES
--   - whatsapp_messages gains 7 columns (recipient_user_id, recipient_role,
--     notification_type, scheduled_for, idempotency_key, deep_link,
--     web_fallback_url) plus matching constraints/indexes -- this is what
--     unblocks Message History.
--   - enqueue_owner_whatsapp_notifications(jsonb) -- service-role only.
--   - owner_whatsapp_automation_settings, owner_activity_state -- two new
--     tables, both RLS enabled+forced, owner-only.
--   - touch_owner_activity(uuid) -- authenticated-callable, self-row only.
--   - claim_whatsapp_queue_batch is re-created to also respect
--     scheduled_for -- existing rows have NULL there and remain
--     immediately claimable, so this does not change behavior for any
--     row already in the queue.
--   - whatsapp_platform_status gains 3 columns for the new cron's own
--     observability.
--   - A new pg_cron job, discover-owner-whatsapp-notifications, every 15
--     minutes, hitting /api/cron/owner-whatsapp-automations (already
--     deployed) via the same Vault-secret bearer-auth pattern every other
--     WhatsApp cron job in this project already uses.
--
-- SAFE TO RE-RUN. Every statement is `if not exists` / `create or replace`
-- / `drop ... if exists` then recreate / `on conflict do nothing`.
--
-- DEPLOY ORDER IS NOT LOAD-BEARING for the History tab fix specifically:
-- the app code that reads recipient_role/notification_type already exists
-- and is unconditional -- it starts working the moment these columns exist,
-- with nothing to redeploy.
-- ===========================================================================

begin;

alter table public.whatsapp_messages
  add column if not exists recipient_user_id uuid,
  add column if not exists recipient_role text,
  add column if not exists notification_type text,
  add column if not exists scheduled_for timestamptz,
  add column if not exists idempotency_key text,
  add column if not exists deep_link text,
  add column if not exists web_fallback_url text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'whatsapp_messages_owner_recipient_fk'
  ) then
    alter table public.whatsapp_messages
      add constraint whatsapp_messages_owner_recipient_fk
      foreign key (recipient_user_id, organization_id)
      references public.staff_memberships (user_id, organization_id)
      on delete restrict;
  end if;
end $$;

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_recipient_role_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_recipient_role_check
  check (recipient_role is null or recipient_role in ('owner', 'staff', 'trainer'));

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
  check (origin in (
    'single', 'bulk', 'cron_reminder', 'auto_receipt',
    'owner_notification', 'webhook_inbound'
  ));

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_owner_notification_shape_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_owner_notification_shape_check
  check (
    origin <> 'owner_notification'
    or (
      direction = 'outbound'
      and recipient_user_id is not null
      and recipient_role = 'owner'
      and notification_type is not null
      and idempotency_key is not null
      and scheduled_for is not null
      and deep_link is not null
      and web_fallback_url is not null
      and member_id is null
    )
  );

create unique index if not exists whatsapp_messages_owner_idempotency_uq
  on public.whatsapp_messages (organization_id, idempotency_key)
  where origin = 'owner_notification' and idempotency_key is not null;

create index if not exists whatsapp_messages_owner_history_idx
  on public.whatsapp_messages (organization_id, notification_type, created_at desc)
  where origin = 'owner_notification';

create or replace function public.enqueue_owner_whatsapp_notifications(p_jobs jsonb)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_inserted integer;
begin
  if not app.is_service_role() then
    raise exception 'Only the owner-notification scheduler can enqueue jobs.' using errcode = '42501';
  end if;

  insert into public.whatsapp_messages (
    organization_id,
    recipient_user_id,
    recipient_role,
    phone_number_e164,
    template_name,
    message_type,
    direction,
    status,
    category,
    origin,
    notification_type,
    scheduled_for,
    idempotency_key,
    payload,
    deep_link,
    web_fallback_url,
    max_attempts
  )
  select
    job.organization_id,
    job.recipient_user_id,
    'owner',
    job.phone_number_e164,
    job.template_name,
    'template',
    'outbound',
    'queued',
    'utility', -- placeholder; worker replaces it from Meta's live template definition
    'owner_notification',
    job.notification_type,
    job.scheduled_for,
    job.idempotency_key,
    coalesce(job.payload, '{}'::jsonb),
    job.deep_link,
    job.web_fallback_url,
    5
  from jsonb_to_recordset(coalesce(p_jobs, '[]'::jsonb)) as job(
    organization_id uuid,
    recipient_user_id uuid,
    phone_number_e164 text,
    template_name text,
    notification_type text,
    scheduled_for timestamptz,
    idempotency_key text,
    payload jsonb,
    deep_link text,
    web_fallback_url text
  )
  on conflict (organization_id, idempotency_key)
    where origin = 'owner_notification' and idempotency_key is not null
  do nothing;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

revoke all on function public.enqueue_owner_whatsapp_notifications(jsonb) from public, anon, authenticated;
grant execute on function public.enqueue_owner_whatsapp_notifications(jsonb) to service_role;

-- Per-gym owner automation preferences. Subscription reminders stay
-- system-critical and therefore deliberately have no disable switch here.
create table if not exists public.owner_whatsapp_automation_settings (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  daily_brief_enabled boolean not null default true,
  daily_brief_time time not null default '08:00:00',
  inactivity_alerts_enabled boolean not null default true,
  low_credit_alerts_enabled boolean not null default true,
  low_credit_thresholds integer[] not null default array[100, 50, 20, 0],
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint owner_whatsapp_daily_brief_time_check
    check (daily_brief_time >= time '04:00' and daily_brief_time <= time '12:00'),
  constraint owner_whatsapp_credit_thresholds_check
    check (cardinality(low_credit_thresholds) between 1 and 10)
);

drop trigger if exists set_updated_at on public.owner_whatsapp_automation_settings;
create trigger set_updated_at before update on public.owner_whatsapp_automation_settings
  for each row execute function app.set_updated_at();

insert into public.owner_whatsapp_automation_settings (organization_id)
select id from public.organizations
on conflict (organization_id) do nothing;

create or replace function app.create_owner_whatsapp_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.owner_whatsapp_automation_settings (organization_id)
  values (new.id)
  on conflict (organization_id) do nothing;
  return new;
end;
$$;

drop trigger if exists create_owner_whatsapp_settings on public.organizations;
create trigger create_owner_whatsapp_settings
  after insert on public.organizations
  for each row execute function app.create_owner_whatsapp_settings();

alter table public.owner_whatsapp_automation_settings enable row level security;
alter table public.owner_whatsapp_automation_settings force row level security;

drop policy if exists owner_whatsapp_settings_select on public.owner_whatsapp_automation_settings;
create policy owner_whatsapp_settings_select
  on public.owner_whatsapp_automation_settings for select to authenticated
  using (app.is_owner(organization_id));

drop policy if exists owner_whatsapp_settings_insert on public.owner_whatsapp_automation_settings;
create policy owner_whatsapp_settings_insert
  on public.owner_whatsapp_automation_settings for insert to authenticated
  with check (app.is_owner(organization_id));

drop policy if exists owner_whatsapp_settings_update on public.owner_whatsapp_automation_settings;
create policy owner_whatsapp_settings_update
  on public.owner_whatsapp_automation_settings for update to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));

revoke all on public.owner_whatsapp_automation_settings from public, anon;
grant select, insert, update on public.owner_whatsapp_automation_settings to authenticated;
grant all on public.owner_whatsapp_automation_settings to service_role;

-- A dashboard-activity signal that excludes token refresh/background auth.
-- The client calls the narrow RPC below after a real owner dashboard view;
-- writes are throttled in the database to at most once per 15 minutes.
create table if not exists public.owner_activity_state (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  owner_user_id uuid not null,
  last_active_at timestamptz not null default now(),
  inactivity_cycle_started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (organization_id, owner_user_id),
  foreign key (owner_user_id, organization_id)
    references public.staff_memberships (user_id, organization_id)
    on delete cascade
);

insert into public.owner_activity_state (organization_id, owner_user_id, last_active_at, inactivity_cycle_started_at)
select organization_id, user_id, now(), now()
from public.staff_memberships
where role = 'owner'
  and deletion_requested_at is null
  and coalesce(access_status, 'active') = 'active'
on conflict (organization_id, owner_user_id) do nothing;

create index if not exists owner_activity_inactivity_scan_idx
  on public.owner_activity_state (last_active_at, organization_id);

alter table public.owner_activity_state enable row level security;
alter table public.owner_activity_state force row level security;

drop policy if exists owner_activity_state_select on public.owner_activity_state;
create policy owner_activity_state_select
  on public.owner_activity_state for select to authenticated
  using (owner_user_id = (select auth.uid()) and app.is_owner(organization_id));

revoke all on public.owner_activity_state from public, anon;
grant select on public.owner_activity_state to authenticated;
grant all on public.owner_activity_state to service_role;

create or replace function public.touch_owner_activity(p_organization_id uuid)
returns timestamptz
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
  v_touched_at timestamptz;
begin
  if v_user_id is null or not exists (
    select 1
    from public.staff_memberships s
    where s.organization_id = p_organization_id
      and s.user_id = v_user_id
      and s.role = 'owner'
      and s.deletion_requested_at is null
      and coalesce(s.access_status, 'active') = 'active'
  ) then
    raise exception 'touch_owner_activity: owner access required' using errcode = '42501';
  end if;

  insert into public.owner_activity_state (
    organization_id, owner_user_id, last_active_at, inactivity_cycle_started_at, updated_at
  ) values (
    p_organization_id, v_user_id, now(), now(), now()
  )
  on conflict (organization_id, owner_user_id) do update
    set last_active_at = now(),
        inactivity_cycle_started_at = now(),
        updated_at = now()
    where owner_activity_state.last_active_at < now() - interval '15 minutes'
  returning last_active_at into v_touched_at;

  if v_touched_at is null then
    select last_active_at into v_touched_at
    from public.owner_activity_state
    where organization_id = p_organization_id and owner_user_id = v_user_id;
  end if;

  return v_touched_at;
end;
$$;

revoke all on function public.touch_owner_activity(uuid) from public, anon;
grant execute on function public.touch_owner_activity(uuid) to authenticated;

-- scheduled_for is now part of queue eligibility. Existing messages have
-- NULL and remain immediately claimable.
create or replace function public.claim_whatsapp_queue_batch(
  p_batch_size integer default 20,
  p_stale_lock_minutes integer default 15
)
returns setof public.whatsapp_messages
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_now timestamptz := now();
begin
  if not app.is_service_role() then
    raise exception 'Only the queue worker can claim WhatsApp messages.' using errcode = '42501';
  end if;
  if p_batch_size is null or p_batch_size <= 0 or p_batch_size > 500 then
    raise exception 'Batch size must be between 1 and 500.' using errcode = '22023';
  end if;

  return query
  with claimable as (
    select m.id
    from public.whatsapp_messages m
    where m.direction = 'outbound'
      and (m.scheduled_for is null or m.scheduled_for <= v_now)
      and (
        (m.status = 'queued' and (m.next_attempt_at is null or m.next_attempt_at <= v_now))
        or (
          m.status = 'processing'
          and m.locked_at is not null
          and m.locked_at < v_now - make_interval(
            mins => case
              -- Owner sends include biz_opaque_callback_data. Give Meta's
              -- signed webhook time to reconcile an accepted send whose
              -- worker died before saving the response, reducing the only
              -- ambiguous duplicate window in an external API outbox.
              when m.origin = 'owner_notification' then greatest(p_stale_lock_minutes, 15)
              else p_stale_lock_minutes
            end
          )
        )
      )
    order by m.scheduled_for nulls first, m.next_attempt_at nulls first, m.created_at
    limit p_batch_size
    for update skip locked
  )
  update public.whatsapp_messages m
  set status = 'processing', locked_at = v_now
  from claimable c
  where m.id = c.id
  returning m.*;
end;
$$;

revoke all on function public.claim_whatsapp_queue_batch(integer, integer) from public, anon, authenticated;
grant execute on function public.claim_whatsapp_queue_batch(integer, integer) to service_role;

drop index if exists public.whatsapp_messages_queue_claim_idx;
create index whatsapp_messages_queue_claim_idx
  on public.whatsapp_messages (status, scheduled_for, next_attempt_at, created_at)
  where direction = 'outbound';

alter table public.whatsapp_platform_status
  add column if not exists last_owner_notification_scan_at timestamptz,
  add column if not exists last_owner_notification_queued integer,
  add column if not exists last_owner_notification_skipped integer;

-- One centralized discovery job for every gym. The queue worker already
-- runs each minute and will pick up the rows this route creates.
select cron.schedule(
  'discover-owner-whatsapp-notifications',
  '*/15 * * * *',
  $cron$
  select net.http_get(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/owner-whatsapp-automations',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      )
    ),
    timeout_milliseconds := 25000
  );
  $cron$
);

commit;
