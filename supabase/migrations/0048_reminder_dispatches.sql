-- Audit finding M-11 (medium): the reminder cron fails silently, cannot
-- dedupe, and depends on UTC.
--
-- Three distinct problems in one job (src/app/api/cron/reminders/route.ts):
--
--   1. NO DEDUPE. Nothing recorded what had been sent, so correctness
--      rested entirely on the job running exactly once per calendar day
--      against an *exact* day offset (end_date = today+3, or
--      today-1-grace). Run it twice and every member is emailed twice; miss
--      a day — a deploy, an outage, Vercel skipping a run — and that day's
--      reminders are gone forever, because tomorrow the offset no longer
--      matches. There is no way to make it up and nothing says it happened.
--
--   2. UTC. "Today" came from todayIsoDate(), which is the server's UTC
--      date. On Vercel the job runs at 03:00 UTC = 08:30 IST, so for an
--      Asia/Kolkata gym the calendar date is right *by luck of the
--      schedule*: move the cron earlier than 18:30 UTC and every offset
--      silently shifts by a day. This is the same class of bug P0.1 fixed
--      across the dashboard.
--
--   3. SILENT. A run that returned 500, or never happened at all, left no
--      trace an owner could see. Individual send failures went to email_log
--      but nothing tied them to "the reminder job".
--
-- One table fixes 1 and 3 and makes 2 safe to change. A dispatch row is
-- claimed BEFORE the email is attempted, and the unique key is what makes
-- the claim exclusive — so a duplicate run finds the row already there and
-- sends nothing, and a widened catch-up window can look back several days
-- without re-sending what already went out.

create table public.reminder_dispatches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  subscription_id uuid not null references public.member_subscriptions(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  -- Matches the email_type values the templates already use.
  kind text not null check (kind in ('membership_renewal_reminder', 'membership_expired')),
  -- The membership end_date this reminder is *about*, not the day it was
  -- sent. That is what makes the key stable across a catch-up run: the same
  -- reminder for the same term is the same row whether it goes out on the
  -- day it was due or two days later.
  due_date date not null,
  status text not null default 'sent' check (status in ('sent', 'failed', 'skipped')),
  recipient text,
  error_message text,
  created_at timestamptz not null default now()
);

-- The whole dedupe guarantee. Claiming the row is an insert; a second
-- attempt hits this and is refused, which is the signal to skip.
create unique index reminder_dispatches_unique
  on public.reminder_dispatches (subscription_id, kind, due_date);

create index reminder_dispatches_org_created_idx
  on public.reminder_dispatches (organization_id, created_at desc);

alter table public.reminder_dispatches enable row level security;
alter table public.reminder_dispatches force row level security;

-- Owners read their own gym's reminder history — that is the "surface it"
-- half of this finding: Settings shows when reminders last ran and which
-- ones failed, instead of the job being invisible. Nobody else needs it
-- (staff and trainers do not configure reminders), and there is no
-- insert/update/delete policy at all: only the cron's service client
-- writes here, exactly like payment_provider_events and
-- query_perf_events.
create policy reminder_dispatches_select_owner on public.reminder_dispatches for select to authenticated
  using (app.is_owner(organization_id));

-- When the job last got as far as this organization. Written on every run,
-- whether or not it had anything to send, so a stale value means the job
-- itself stopped — which is the failure nobody could see before.
alter table public.notification_preferences
  add column if not exists reminders_last_run_at timestamptz;

-- Retention, mirroring prune_query_perf_events()/prune_rate_limits(). Not
-- scheduled here; call it from SQL or a future maintenance job.
create or replace function public.prune_reminder_dispatches(p_keep_days integer default 400)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from public.reminder_dispatches
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040. Deliberately not
-- granted to authenticated: a gym owner has no reason to delete their own
-- reminder history, and 400 days of it is small.
revoke execute on function public.prune_reminder_dispatches(integer) from public, anon, authenticated;
grant execute on function public.prune_reminder_dispatches(integer) to service_role;
