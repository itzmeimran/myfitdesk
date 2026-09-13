-- ===========================================================================
-- PASTE-READY: WhatsApp auto notifications (migration 0069)
--
-- Generated verbatim from supabase/migrations/0069_whatsapp_auto_notifications.sql
-- with a transaction wrapper added. If that migration changes, regenerate this
-- file rather than editing it here -- two copies that can drift is exactly the
-- failure mode this project keeps recording.
--
-- HOW TO RUN
--   Supabase Dashboard -> SQL Editor -> New query -> paste the whole file ->
--   Run. Then run supabase/apply/0069_verify.sql and read its PASS/FAIL table.
--
-- This is the ONLY outstanding migration: 0001-0068 are already applied to the
-- live project.
--
-- SAFE TO RE-RUN. Every statement is guarded (add column if not exists,
-- create index if not exists, drop constraint if exists before add, and the
-- two FK/unique additions sit behind pg_constraint existence checks), so
-- running it twice changes nothing the second time.
--
-- WHAT IT TOUCHES
--   whatsapp_integrations  + auto_notifications_enabled (backfilled true for
--                            gyms that already had expiry reminders on)
--   whatsapp_messages      + subscription_id, reminder_offset_days, payment_id
--                          + 'skipped' status, 'auto_receipt' origin
--                          ~ the reminder dedupe index is REPLACED
--                          + a one-receipt-per-payment unique index
--   payments               + (id, organization_id) unique, so the composite FK
--                            this schema's tenancy convention requires can exist
--   member_subscriptions   + an index for the daily expiry scan
--
-- It adds no table, drops no column, and rewrites no existing row except the
-- auto_notifications_enabled backfill.
--
-- Wrapped in a transaction: if any statement fails, NOTHING is applied and you
-- can fix and re-run from a clean state. No CONCURRENTLY here, so this is safe
-- inside BEGIN/COMMIT.
-- ===========================================================================

begin;

-- ===========================================================================
-- 0069 — WhatsApp auto notifications: a master switch, a real reminder
--        ladder, and idempotent automatic payment receipts.
--
-- What was already here (0062/0063/0064) and is NOT rebuilt:
--   * whatsapp_messages as the queue AND the history (queued -> processing ->
--     sent/failed, attempts/next_attempt_at/locked_at backoff).
--   * consume_whatsapp_credits — atomic, keyed on message id, so a retry of
--     the same message never double-charges.
--   * claim_whatsapp_queue_batch — FOR UPDATE SKIP LOCKED, service_role only.
--   * whatsapp_integrations.expiry_reminder_enabled/_days.
--
-- What this migration changes, and why each one is necessary:
--
-- 1. auto_notifications_enabled — the master switch the app did not have.
--    expiry_reminder_enabled governs the reminder ladder specifically; this
--    governs "may this gym send automated WhatsApp at all", which is what
--    automatic payment receipts need to be gated on too. Backfilled to TRUE
--    for any gym that already had expiry reminders on, so no gym's existing
--    behaviour changes the moment this lands.
--
-- 2. The reminder dedupe key moves from
--       (organization_id, member_id, template_name, reminder_due_date)
--    to
--       (organization_id, subscription_id, template_name, reminder_due_date,
--        reminder_offset_days)
--    Two independent reasons, both real:
--      a. The old key structurally permitted exactly ONE reminder per expiry
--         date. The lifecycle is now three messages (3 days out, 2, 1), so
--         the offset has to be part of the identity or days 2 and 1 are
--         silently swallowed as duplicates.
--      b. Since 0067 a member can hold concurrent terms in different plan
--         groups (Main Gym + Zumba). Keyed on member_id, two of those
--         expiring on the same date collide and only one is ever sent.
--         subscription_id is the membership the reminder is actually about.
--    Identity is still anchored on reminder_due_date = the expiry date, which
--    is what makes a renewal reset the cycle for free: the new term is a new
--    row with a new end date, so it gets its own fresh ladder, and the old
--    date's rows neither block it nor fire again.
--
-- 3. status 'skipped' — a terminal state for "never attempted, never
--    charged". Insufficient credits previously wrote status='failed', which
--    was wrong twice: it reads as a delivery failure when nothing was ever
--    sent, and — because the dedupe index covered it — it permanently blocked
--    that reminder from ever being created again, so buying credits an hour
--    later could not rescue it. 'skipped' is excluded from the dedupe index
--    below, so the row survives as an audit record while the key frees up.
--
-- 4. origin 'auto_receipt' + payment_id + its own unique index — automatic
--    payment receipts. The index is the entire duplicate-send guarantee:
--    one receipt per payment, whatever combination of recordPayment,
--    confirmPayment, the gateway webhook, a webhook replay and a manual retry
--    tries to create one.
-- ===========================================================================

-- ---------------------------------------------------------------------------
-- 1. The master switch.
-- ---------------------------------------------------------------------------
alter table public.whatsapp_integrations
  add column if not exists auto_notifications_enabled boolean not null default false;

comment on column public.whatsapp_integrations.auto_notifications_enabled is
  'Master switch for every automated WhatsApp send (expiry reminders, payment receipts). Expiry reminders additionally require expiry_reminder_enabled.';

-- Preserve existing behaviour: a gym that had already opted into automated
-- expiry reminders has already opted into automated WhatsApp.
update public.whatsapp_integrations
   set auto_notifications_enabled = true
 where expiry_reminder_enabled = true
   and auto_notifications_enabled = false;

-- ---------------------------------------------------------------------------
-- 2. Reminder identity: the membership and the rung of the ladder.
-- ---------------------------------------------------------------------------
alter table public.whatsapp_messages
  add column if not exists subscription_id uuid,
  add column if not exists reminder_offset_days smallint,
  add column if not exists payment_id uuid;

-- Composite FK on (id, organization_id), the tenancy shape every other FK in
-- this schema uses — a row can never point at another gym's membership or
-- payment.
--
-- `member_subscriptions` already carries the (id, organization_id) helper key
-- a composite FK needs; `payments` never did, because nothing had referenced
-- it compositely before. Adding it cannot fail on existing data — `id` is
-- already the primary key, so (id, organization_id) is unique by
-- construction — and it is what makes "a WhatsApp receipt can never point at
-- another tenant's payment" a database guarantee rather than a convention the
-- application has to keep remembering.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'payments_id_organization_id_key'
  ) then
    alter table public.payments
      add constraint payments_id_organization_id_key unique (id, organization_id);
  end if;
end $$;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'whatsapp_messages_subscription_fk'
  ) then
    alter table public.whatsapp_messages
      add constraint whatsapp_messages_subscription_fk
      foreign key (subscription_id, organization_id)
      references public.member_subscriptions (id, organization_id) on delete restrict;
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'whatsapp_messages_payment_fk'
  ) then
    alter table public.whatsapp_messages
      add constraint whatsapp_messages_payment_fk
      foreign key (payment_id, organization_id)
      references public.payments (id, organization_id) on delete restrict;
  end if;
end $$;

alter table public.whatsapp_messages
  drop constraint if exists whatsapp_messages_reminder_offset_check;
alter table public.whatsapp_messages
  add constraint whatsapp_messages_reminder_offset_check
  check (reminder_offset_days is null or reminder_offset_days between 1 and 60);

-- ---------------------------------------------------------------------------
-- 3. 'skipped' status, and 'auto_receipt' origin.
-- ---------------------------------------------------------------------------
alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_status_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_status_check
  check (status in ('queued', 'processing', 'sent', 'delivered', 'read', 'failed', 'skipped'));

alter table public.whatsapp_messages drop constraint if exists whatsapp_messages_origin_check;
alter table public.whatsapp_messages add constraint whatsapp_messages_origin_check
  check (origin in ('single', 'bulk', 'cron_reminder', 'auto_receipt', 'webhook_inbound'));

comment on column public.whatsapp_messages.status is
  'queued/processing/sent/delivered/read = the normal lifecycle. failed = attempted and rejected. skipped = never attempted and never charged (no credits, no phone), excluded from the reminder dedupe index so it can be legitimately re-created later.';

-- ---------------------------------------------------------------------------
-- 4. The dedupe indexes.
-- ---------------------------------------------------------------------------
-- The old key is replaced, not kept alongside: keeping it would still cap a
-- membership at one reminder and defeat the whole ladder. One-time effect of
-- the swap, accepted deliberately: a member already reminded once under the
-- old scheme becomes eligible for the new ladder's remaining rungs, so they
-- may receive up to two extra messages in the days around deployment. That is
-- bounded, correct under the new rules, and strictly better than the
-- alternative of permanently suppressing days 2 and 1 for everyone currently
-- mid-cycle.
drop index if exists public.whatsapp_messages_reminder_dedupe_uq;

create unique index if not exists whatsapp_messages_reminder_dedupe_uq
  on public.whatsapp_messages
     (organization_id, subscription_id, template_name, reminder_due_date, reminder_offset_days)
  where origin = 'cron_reminder'
    and reminder_due_date is not null
    and subscription_id is not null
    and status <> 'skipped';

-- One automatic receipt per payment, full stop. recordPayment, confirmPayment
-- and the gateway webhook can all fire for the same payment (Razorpay alone
-- sends both payment.captured and order.paid), and a retry after a crash
-- between "Meta accepted" and "row updated" comes back through here too.
create unique index if not exists whatsapp_messages_auto_receipt_uq
  on public.whatsapp_messages (organization_id, payment_id)
  where origin = 'auto_receipt'
    and payment_id is not null
    and status <> 'skipped';

-- ---------------------------------------------------------------------------
-- 5. Indexes for the cron's own queries.
-- ---------------------------------------------------------------------------
-- The reminder discovery query is
--   where organization_id = ? and status = 'active' and deleted_at is null
--     and end_date in (...)
-- across every tenant once a day; without this it is a sequential scan of
-- member_subscriptions per gym.
create index if not exists member_subscriptions_expiry_scan_idx
  on public.member_subscriptions (organization_id, end_date)
  where status = 'active' and deleted_at is null;

-- "How many messages has this gym already committed to but not yet sent?" —
-- read once per gym per run to cap new enqueues against the real balance.
create index if not exists whatsapp_messages_org_pending_idx
  on public.whatsapp_messages (organization_id)
  where status in ('queued', 'processing');

commit;
