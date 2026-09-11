-- Bulk Communication: SMS/WhatsApp reminders sent to every member whose
-- membership is due, expiring soon, or already expired, in one owner-
-- initiated action instead of one at a time via RemindSheet.
--
-- Deliberately does NOT duplicate anything that already exists: who is
-- eligible reuses core/membership/status.ts (deriveMembershipStatus/
-- pickCurrentTerm) via a small split of its existing "Expiring" bucket, and
-- the actual sending reuses sendWhatsAppMessage()/sendTemplateSms() — this
-- migration only adds the tracking layer a *bulk* operation needs on top of
-- those: one row per send (the audit trail req 8 asks for) and one row per
-- recipient (so a batch processor can claim work atomically — the same
-- claim-before-send shape reminder_dispatches already uses — and a partial
-- failure is visible per member, not just as one aggregate number).

-- One row per organization, lazily created — same "no row means defaults"
-- shape as notification_preferences/user_preferences. Owner-editable
-- overrides of the standard message text (spec req 5's "keep templates
-- configurable"); null means "use the built-in default" (templates.ts).
create table public.bulk_message_templates (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  due_message text,
  expiring_soon_message text,
  expired_message text,
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id)
);

alter table public.bulk_message_templates enable row level security;
alter table public.bulk_message_templates force row level security;

create policy bulk_message_templates_select_owner on public.bulk_message_templates for select to authenticated
  using (app.is_owner(organization_id));
create policy bulk_message_templates_write_owner on public.bulk_message_templates for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

-- One row per bulk send. This IS the audit trail spec req 8 asks for:
-- tenant/branch, who initiated it, channel, category, recipient/outcome
-- counts, the message actually used, and when.
create table public.bulk_communication_runs (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  initiated_by uuid not null references auth.users(id),
  channel text not null check (channel in ('sms', 'whatsapp')),
  category text not null check (category in ('due', 'expiring_soon', 'expired')),
  message_template text not null,
  total_recipients integer not null default 0,
  sent_count integer not null default 0,
  failed_count integer not null default 0,
  skipped_no_phone_count integer not null default 0,
  status text not null default 'running' check (status in ('running', 'completed', 'failed')),
  created_at timestamptz not null default now(),
  completed_at timestamptz
);

-- The database-level half of "a user cannot trigger multiple identical bulk
-- sends accidentally" (req 12) — the UI half is a disabled Send button while
-- one is running. Only blocks a *concurrent* duplicate: a finished run
-- (completed/failed) never blocks starting a fresh one, since sending
-- today's "Expiring Soon" batch again tomorrow is a legitimate, separate
-- send, not a repeat of today's.
create unique index bulk_communication_runs_one_active
  on public.bulk_communication_runs (organization_id, branch_id, category, channel)
  where status = 'running';

create index bulk_communication_runs_org_created_idx
  on public.bulk_communication_runs (organization_id, created_at desc);

alter table public.bulk_communication_runs enable row level security;
alter table public.bulk_communication_runs force row level security;

-- Owner-only throughout (req 9: "prefer owner-only access unless the
-- existing permission model already supports granular communication
-- permissions" — it doesn't, so this follows Financial Reports/Expenses/
-- Activity/Subscription's existing precedent for anything this sensitive).
create policy bulk_communication_runs_select_owner on public.bulk_communication_runs for select to authenticated
  using (app.is_owner(organization_id));
create policy bulk_communication_runs_insert_owner on public.bulk_communication_runs for insert to authenticated
  with check (app.is_owner(organization_id) and initiated_by = auth.uid());
create policy bulk_communication_runs_update_owner on public.bulk_communication_runs for update to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

-- One row per recipient — the claim queue a chunked, resumable batch
-- processor needs (this app has no queue/background-job infra to reuse; see
-- CLAUDE.md), and the per-member success/failure/skip detail req 6 and req 8
-- both ask for. organization_id is denormalized here (rather than requiring
-- a join through bulk_communication_runs for RLS) — same shape as
-- payment_provider_events/query_perf_events elsewhere in this schema.
create table public.bulk_communication_recipients (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references public.bulk_communication_runs(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  member_id uuid not null references public.members(id) on delete cascade,
  subscription_id uuid references public.member_subscriptions(id) on delete set null,
  member_name text not null,
  phone_e164 text not null,
  status text not null default 'pending' check (status in ('pending', 'sending', 'sent', 'failed')),
  error_message text,
  provider_message_id text,
  attempted_at timestamptz,
  created_at timestamptz not null default now()
);

-- A member can appear at most once per run — belt-and-braces against the
-- insert that seeds a run ever listing the same member twice.
create unique index bulk_communication_recipients_one_per_member
  on public.bulk_communication_recipients (run_id, member_id);

create index bulk_communication_recipients_run_status_idx
  on public.bulk_communication_recipients (run_id, status);

alter table public.bulk_communication_recipients enable row level security;
alter table public.bulk_communication_recipients force row level security;

create policy bulk_communication_recipients_select_owner on public.bulk_communication_recipients for select to authenticated
  using (app.is_owner(organization_id));
create policy bulk_communication_recipients_insert_owner on public.bulk_communication_recipients for insert to authenticated
  with check (app.is_owner(organization_id));
create policy bulk_communication_recipients_update_owner on public.bulk_communication_recipients for update to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

-- Retention, matching every other append-only audit-style table in this
-- schema (prune_reminder_dispatches, prune_payment_provider_events, ...).
-- Not scheduled here; callable from the reminders cron's own retention step
-- (run_retention()) once wired in, or by hand.
create or replace function public.prune_bulk_communication_runs(p_keep_days integer default 400)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from public.bulk_communication_runs
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1))
    and status in ('completed', 'failed');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

-- Both revokes, per the lesson recorded in 0038/0040/0052/0056 — PUBLIC
-- alone is not enough, Supabase's default privileges grant anon its own
-- direct execute too.
revoke execute on function public.prune_bulk_communication_runs(integer) from public, anon, authenticated;
grant execute on function public.prune_bulk_communication_runs(integer) to service_role;
