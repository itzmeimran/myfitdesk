-- ===========================================================================
-- 0075 — WhatsApp observability: make "why isn't messaging working" answerable
--        from the dashboard instead of only from Vercel/Supabase logs.
--
-- Audited before writing this (see the WhatsApp module UI/UX pass this
-- migration ships alongside): neither cron route
-- (/api/cron/whatsapp-reminders, /api/cron/whatsapp-queue) nor the Meta
-- webhook (/api/webhooks/whatsapp) persisted anything about their own last
-- run anywhere queryable — their only record was the HTTP response body and
-- whatever Vercel's own function logs happened to retain. Contrast with the
-- *email* reminders cron, which already stamps
-- notification_preferences.reminders_last_run_at and surfaces it via
-- ReminderActivityCard. This closes the same gap for WhatsApp.
--
-- Two different scopes, on purpose:
--
--   whatsapp_integrations (per-org): what THIS gym's own connection last saw
--   — a webhook event for their number, and their own slice of the last
--   reminder-discovery pass (queued/skipped counts). These already have a
--   home row per org and owner-or-staff read access is already correct for
--   them (same policy as the rest of this table).
--
--   whatsapp_platform_status (new, one-row singleton): whether the shared
--   cron/queue-worker infrastructure itself is actually running at all —
--   equally true for every org, since one Vercel Cron invocation serves
--   every tenant in a single pass. Readable by any signed-in user (no tenant
--   data whatsoever — just timestamps and aggregate counts), matching the
--   existing whatsapp_credit_rates/whatsapp_credit_packages "global
--   reference data" RLS shape. Writable only by service_role, since only the
--   cron routes (which run as service_role, no signed-in user) ever update
--   it.
--
-- All new columns are nullable with no default beyond null — a deployment
-- that hasn't run a cron/webhook cycle yet simply has nothing to show, which
-- the UI reads as "no data yet" rather than a fabricated zero.
-- ===========================================================================

alter table public.whatsapp_integrations
  add column if not exists last_webhook_at timestamptz,
  add column if not exists last_reminder_scan_at timestamptz,
  add column if not exists last_reminder_queued integer,
  add column if not exists last_reminder_skipped integer;

comment on column public.whatsapp_integrations.last_webhook_at is
  'When Meta last delivered a status or inbound webhook event for this org''s phone number. Null means never (or before this column existed). Stamped by /api/webhooks/whatsapp.';
comment on column public.whatsapp_integrations.last_reminder_scan_at is
  'When /api/cron/whatsapp-reminders last considered this org (whether or not it queued anything) — the ladder and/or the post-expiry notice ran and looked at this org''s members.';
comment on column public.whatsapp_integrations.last_reminder_queued is
  'How many reminder messages that last scan queued for this org (ladder + post-expiry combined). Not how many actually sent — see whatsapp_messages for delivery status of each.';
comment on column public.whatsapp_integrations.last_reminder_skipped is
  'How many candidates that last scan considered but did not queue for this org (no phone, already renewed, or the credit budget ran out) — combined total, not broken out by reason.';

create table if not exists public.whatsapp_platform_status (
  id text primary key default 'singleton',
  last_reminder_cron_at timestamptz,
  last_reminder_cron_organizations integer,
  last_queue_drain_at timestamptz,
  last_queue_drain_sent integer,
  last_queue_drain_failed integer,
  last_queue_drain_skipped integer,
  last_queue_drain_batches integer,
  updated_at timestamptz not null default now(),
  constraint whatsapp_platform_status_singleton check (id = 'singleton')
);

comment on table public.whatsapp_platform_status is
  'One row, platform-wide. Whether the WhatsApp cron/queue-drain machinery is actually running, independent of any one tenant — every org''s Health panel reads the same row. No tenant data lives here.';

alter table public.whatsapp_platform_status enable row level security;
alter table public.whatsapp_platform_status force row level security;

drop policy if exists whatsapp_platform_status_select_any on public.whatsapp_platform_status;
create policy whatsapp_platform_status_select_any
  on public.whatsapp_platform_status
  for select
  to authenticated
  using (true);

-- No insert/update/delete policy for any client role — only the cron routes'
-- service-role client ever writes this row (they upsert the singleton).

insert into public.whatsapp_platform_status (id)
values ('singleton')
on conflict (id) do nothing;
