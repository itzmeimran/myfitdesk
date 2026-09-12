-- WhatsApp production hardening: a shared credit ledger (race-safe, replay-
-- safe deduction), a retry/backoff queue built on the existing
-- whatsapp_messages table rather than a parallel one, per-org configurable
-- expiry reminders, and a database-enforced dedupe key for the new
-- automated cron so a duplicate run cannot double-send.
--
-- Deliberately reuses what already exists instead of adding parallel
-- tables: whatsapp_messages already models "one row per send attempt with a
-- status" (migration 0006), so it becomes the queue AND the history in one
-- place -- a queued message and a sent message are the same entity moving
-- through a lifecycle, not two separate records that must be kept in sync.
-- reminder_dispatches (0048) is NOT reused here: it is keyed by
-- (subscription_id, kind, due_date) with no channel, and its `kind` check
-- constraint is scoped to the email templates that already use it -- adding
-- WhatsApp's own dedupe directly onto whatsapp_messages, where the row it
-- protects actually lives, keeps one less table's write path to reason
-- about and needs no cross-table join to check "was this already queued".

-- ─────────────────────────────────────────────────────────────────────────
-- Per-org expiry reminder configuration -- lives on whatsapp_integrations,
-- the existing 1-row-per-org WhatsApp config table, rather than a new table
-- for two settings.
-- ─────────────────────────────────────────────────────────────────────────
alter table public.whatsapp_integrations
  add column if not exists expiry_reminder_enabled boolean not null default false,
  add column if not exists expiry_reminder_days smallint not null default 3
    check (expiry_reminder_days between 1 and 60);

-- ─────────────────────────────────────────────────────────────────────────
-- whatsapp_messages becomes queue + history. New columns are additive and
-- everything defaults so every existing row (and every existing INSERT in
-- messaging-service.ts / the webhook route) keeps working unchanged.
-- ─────────────────────────────────────────────────────────────────────────
alter table public.whatsapp_messages
  add column if not exists attempts integer not null default 0,
  add column if not exists max_attempts integer not null default 5,
  add column if not exists next_attempt_at timestamptz,
  add column if not exists locked_at timestamptz,
  add column if not exists category text not null default 'utility'
    check (category in ('utility', 'marketing', 'authentication')),
  add column if not exists credits_used integer not null default 0,
  add column if not exists payload jsonb,
  -- Who created this row -- lets the admin dashboard and the tests tell a
  -- single send from a bulk-campaign send from an automated reminder,
  -- without a second table.
  add column if not exists origin text not null default 'single'
    check (origin in ('single', 'bulk', 'cron_reminder', 'webhook_inbound')),
  -- The membership end_date this reminder is *about* -- only set for
  -- origin='cron_reminder'. This is the same "the date it's about, not the
  -- date it was sent" shape reminder_dispatches.due_date already uses, so a
  -- catch-up run looking back several days still resolves to the same key
  -- as the original attempt.
  add column if not exists reminder_due_date date,
  add column if not exists failed_at timestamptz;

-- 'processing' is new -- a row claimed by the batch worker but not yet
-- resolved to sent/failed. Existing rows are all 'sent'/'failed'/'queued'
-- and unaffected.
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_status_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_status_check
  check (status in ('queued', 'processing', 'sent', 'delivered', 'read', 'failed'));

-- The dedupe guarantee the cron relies on (spec requirement 7): a claim is
-- an INSERT, and this index is what makes the claim exclusive. Two runs (or
-- a genuine retry of the same due date) on the same member/template/expiry
-- date collide here and the second one is treated as "already queued or
-- sent", not sent twice. Scoped to cron-originated rows only -- a manual
-- single send or a bulk campaign message for the same member/template on
-- the same day is not a duplicate of an automated reminder and must not be
-- blocked by it.
create unique index if not exists whatsapp_messages_reminder_dedupe_uq
  on public.whatsapp_messages (organization_id, member_id, template_name, reminder_due_date)
  where origin = 'cron_reminder' and reminder_due_date is not null;

-- What the batch worker scans to find claimable work -- rows still queued
-- and either never attempted (next_attempt_at is null) or whose backoff
-- window has elapsed. Partial on status='queued' so a table with years of
-- sent/failed history stays a small index.
create index if not exists whatsapp_messages_claimable_idx
  on public.whatsapp_messages (next_attempt_at)
  where status = 'queued';

-- ─────────────────────────────────────────────────────────────────────────
-- Credits -- a WhatsApp-specific balance, separate from the MyFitDesk
-- subscription (platform billing, migration 0028) on purpose: a gym can be
-- fully paid up on its MyFitDesk plan and still be out of WhatsApp credits,
-- and vice versa on a grandfathered/trialing org. Nothing here reuses or
-- touches organization_subscriptions.
-- ─────────────────────────────────────────────────────────────────────────

-- One row per org, lazily created by the first credit operation -- same
-- "no row means the default" shape as notification_preferences/
-- user_preferences, so a gym that has never touched WhatsApp needs no
-- backfill.
create table public.whatsapp_credit_balances (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  balance integer not null default 0 check (balance >= 0),
  purchased_total integer not null default 0 check (purchased_total >= 0),
  used_total integer not null default 0 check (used_total >= 0),
  updated_at timestamptz not null default now()
);

alter table public.whatsapp_credit_balances enable row level security;
alter table public.whatsapp_credit_balances force row level security;

-- Readable by owner-or-staff -- a staff member sending a bulk/expiry
-- reminder benefits from seeing "12 credits left" the same way they can
-- already see the WhatsApp connection status (whatsapp_integrations_select
-- is owner-or-staff too). No insert/update/delete policy for any client
-- role at all: the balance only ever changes through the two SECURITY
-- DEFINER functions below, which is what makes the race-safety and
-- replay-safety guarantees actually hold -- a direct client UPDATE would
-- bypass both.
create policy whatsapp_credit_balances_select on public.whatsapp_credit_balances
  for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );

-- The ledger -- every balance change, purchase or consumption, with enough
-- detail to reconstruct the balance by summing deltas. This IS the audit
-- trail spec section 9 implies ("credit balance / purchased / used") and
-- what the consumption function's idempotency is built on: a 'consumption'
-- row keyed to a specific message can exist at most once.
create table public.whatsapp_credit_transactions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  delta integer not null check (delta <> 0),
  reason text not null check (reason in ('purchase', 'consumption', 'adjustment')),
  message_id uuid references public.whatsapp_messages(id) on delete set null,
  balance_after integer not null check (balance_after >= 0),
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);

-- The whole "do not deduct credits multiple times if a request is retried"
-- guarantee: a second consumption attempt for the same message hits this
-- and is caught (see consume_whatsapp_credits below) rather than deducting
-- again.
create unique index whatsapp_credit_transactions_consumption_uq
  on public.whatsapp_credit_transactions (message_id)
  where reason = 'consumption' and message_id is not null;

create index whatsapp_credit_transactions_org_created_idx
  on public.whatsapp_credit_transactions (organization_id, created_at desc);

alter table public.whatsapp_credit_transactions enable row level security;
alter table public.whatsapp_credit_transactions force row level security;

-- Owner-only, like every other financial ledger in this schema
-- (payment_provider_events-adjacent detail, platform_payments) -- staff see
-- the current balance, not the transaction-level history. No client write
-- policy: only the SECURITY DEFINER functions insert here.
create policy whatsapp_credit_transactions_select_owner on public.whatsapp_credit_transactions
  for select to authenticated
  using (app.is_owner(organization_id));

-- The cost per message category, in credits -- a small global reference
-- table (not org-scoped: pricing is a MyFitDesk-wide decision, the same
-- shape as platform_packages) so it is configurable without a code change,
-- per spec requirement 9 ("do not hardcode pricing assumptions"). Seeded
-- with the two concrete figures the spec gives as an example; MARKETING is
-- deliberately higher than UTILITY, matching how Meta itself prices
-- conversations by category.
create table public.whatsapp_credit_rates (
  category text primary key check (category in ('utility', 'marketing', 'authentication')),
  credits_cost integer not null default 1 check (credits_cost > 0),
  updated_at timestamptz not null default now()
);

insert into public.whatsapp_credit_rates (category, credits_cost) values
  ('utility', 1),
  ('marketing', 3),
  ('authentication', 1)
on conflict (category) do nothing;

alter table public.whatsapp_credit_rates enable row level security;
alter table public.whatsapp_credit_rates force row level security;

-- Global reference data, not tenant-scoped -- readable by any signed-in
-- user (the send path needs it regardless of role) with no write policy
-- for any client role.
create policy whatsapp_credit_rates_select on public.whatsapp_credit_rates
  for select to authenticated using (true);

-- ─────────────────────────────────────────────────────────────────────────
-- Credit functions -- both SECURITY DEFINER, since a client role has no
-- write policy on either table above. Callable by `authenticated` (the
-- normal RLS-scoped send/purchase path) and by `service_role` (the cron
-- queue worker, which has no signed-in user) -- `session_user` is checked
-- rather than the JWT-derived app.current_user_org_ids() helper alone,
-- because SECURITY DEFINER changes what `current_user` evaluates to but
-- never touches `session_user`, which still names whoever actually
-- connected. The same "check session_user for a privileged bypass" idiom
-- migrations 0042/0055 already use for `current_user = 'postgres'`.
-- ─────────────────────────────────────────────────────────────────────────

create or replace function public.consume_whatsapp_credits(
  p_organization_id uuid,
  p_message_id uuid,
  p_category text default 'utility'
)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_cost integer;
  v_balance integer;
begin
  if not (
    session_user = 'service_role'
    or (
      p_organization_id = any (app.current_user_org_ids())
      and app.is_owner_or_staff(p_organization_id)
    )
  ) then
    raise exception 'Not authorized to use WhatsApp credits for this organization.' using errcode = '42501';
  end if;

  select credits_cost into v_cost from public.whatsapp_credit_rates where category = p_category;
  if v_cost is null then
    v_cost := 1;
  end if;

  insert into public.whatsapp_credit_balances (organization_id)
    values (p_organization_id)
  on conflict (organization_id) do nothing;

  select balance into v_balance
    from public.whatsapp_credit_balances
    where organization_id = p_organization_id
    for update;

  if v_balance < v_cost then
    raise exception 'Insufficient WhatsApp credits.' using errcode = 'P0001';
  end if;

  begin
    insert into public.whatsapp_credit_transactions (organization_id, delta, reason, message_id, balance_after)
      values (p_organization_id, -v_cost, 'consumption', p_message_id, v_balance - v_cost);
  exception
    when unique_violation then
      -- A retry of the same message (attempts already incremented once
      -- before) -- credits were already spent on the first attempt.
      -- Idempotent no-op: return the balance unchanged.
      return v_balance;
  end;

  update public.whatsapp_credit_balances
    set balance = balance - v_cost, used_total = used_total + v_cost, updated_at = now()
    where organization_id = p_organization_id;

  return v_balance - v_cost;
end;
$$;

revoke execute on function public.consume_whatsapp_credits(uuid, uuid, text) from public, anon;
grant execute on function public.consume_whatsapp_credits(uuid, uuid, text) to authenticated, service_role;

create or replace function public.purchase_whatsapp_credits(
  p_organization_id uuid,
  p_amount integer
)
returns integer
language plpgsql
security definer
set search_path = public, app, pg_temp
as $$
declare
  v_balance integer;
begin
  if not (session_user = 'service_role' or app.is_owner(p_organization_id)) then
    raise exception 'Only the gym owner can add WhatsApp credits.' using errcode = '42501';
  end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'Amount must be a positive number of credits.' using errcode = '22023';
  end if;

  insert into public.whatsapp_credit_balances (organization_id, balance, purchased_total)
    values (p_organization_id, p_amount, p_amount)
  on conflict (organization_id) do update
    set balance = whatsapp_credit_balances.balance + excluded.balance,
        purchased_total = whatsapp_credit_balances.purchased_total + excluded.purchased_total,
        updated_at = now()
  returning balance into v_balance;

  insert into public.whatsapp_credit_transactions (organization_id, delta, reason, balance_after, created_by)
    values (p_organization_id, p_amount, 'purchase', v_balance, auth.uid());

  return v_balance;
end;
$$;

revoke execute on function public.purchase_whatsapp_credits(uuid, integer) from public, anon;
grant execute on function public.purchase_whatsapp_credits(uuid, integer) to authenticated, service_role;

-- ─────────────────────────────────────────────────────────────────────────
-- Retention, matching every other append-only table in this schema. Wired
-- into the existing run_retention() (0054) rather than left uncalled --
-- 0059's own bulk_communication_runs pruner is picked up here too, since it
-- was written inviting exactly this and a one-line addition costs nothing.
-- ─────────────────────────────────────────────────────────────────────────

create or replace function public.prune_whatsapp_messages(p_keep_days integer default 400)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from public.whatsapp_messages
  where created_at < now() - make_interval(days => greatest(p_keep_days, 1))
    and status in ('sent', 'delivered', 'read', 'failed');
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_whatsapp_messages(integer) from public, anon, authenticated;
grant execute on function public.prune_whatsapp_messages(integer) to service_role;

create or replace function public.run_retention()
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb;
begin
  v_result := jsonb_build_object(
    'payment_provider_events',   public.prune_payment_provider_events(),
    'query_perf_events',         public.prune_query_perf_events(),
    'audit_log',                 public.prune_audit_log(),
    'reminder_dispatches',       public.prune_reminder_dispatches(),
    'rate_limits',                public.prune_rate_limits(),
    'whatsapp_messages',         public.prune_whatsapp_messages(),
    'bulk_communication_runs',   public.prune_bulk_communication_runs()
  );
  return v_result;
end;
$$;

revoke execute on function public.run_retention() from public, anon, authenticated;
grant execute on function public.run_retention() to service_role;
