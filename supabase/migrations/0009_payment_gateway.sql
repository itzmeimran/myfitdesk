-- Real payment-gateway integration (Razorpay first; PhonePe reserved but not
-- yet implemented in code — see src/features/payment-gateway/providers/).
-- Each gym connects its OWN gateway account, same multi-tenant shape as
-- whatsapp_integrations (migration 0006) — MyFitDesk never touches the
-- member's money, it only asks the gym's own gateway account to collect it
-- and tells the gym when the gateway says it landed. Matches plan.md §12.4's
-- reserved shape (payments.provider/provider_payment_id/provider_metadata,
-- a webhook inbox table) plus §7.6.1's document_sequences design for real,
-- gapless invoice numbers — both designed in plan.md well before this pass,
-- just not yet built.

-- ─────────────────────────────────────────────────────────────────────────
-- Per-org gateway credentials. One row per org (unique organization_id) —
-- a gym picks exactly one provider at a time, same "connecting again
-- replaces the row" shape as whatsapp_integrations. Secrets are encrypted
-- application-side (src/core/crypto/secret-box.ts) before they ever reach
-- these columns; RLS restricts who can even SELECT the row, and the app
-- additionally never selects the encrypted columns into anything returned
-- to a page/component (see src/features/payment-gateway/queries.ts) —
-- defense in depth, not RLS alone.
-- ─────────────────────────────────────────────────────────────────────────
create table payment_gateway_integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references organizations(id) on delete restrict,
  provider text not null check (provider in ('razorpay', 'phonepe')),
  status text not null default 'connected' check (status in ('connected', 'disconnected', 'error')),
  key_id text,                          -- Razorpay Key ID — not secret, but kept alongside its
                                         -- secret counterpart rather than split across tables
  key_secret_encrypted text,
  webhook_secret_encrypted text,        -- separate from key_secret: Razorpay issues this
                                         -- independently when the owner sets up the webhook
  last_error text,
  connected_by uuid references auth.users(id),
  connected_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create trigger set_updated_at before update on payment_gateway_integrations
  for each row execute function app.set_updated_at();

alter table payment_gateway_integrations enable row level security;
alter table payment_gateway_integrations force row level security;

-- Read is broader than owner-only: sendPaymentLink() can run inside a
-- staff-triggered action (staff already records UPI payments) and needs to
-- know whether a gateway is connected. Connecting/disconnecting stays
-- owner-only, same split as the WhatsApp integration.
create policy payment_gateway_integrations_select on payment_gateway_integrations for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy payment_gateway_integrations_write_owner on payment_gateway_integrations for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

-- ─────────────────────────────────────────────────────────────────────────
-- Sequential document numbering (plan.md §7.6.1) — real, gapless invoice
-- numbers, not fabricated ones. Allocated with
-- `next_value = next_value + 1 ... returning next_value - 1`-style locking
-- inside the same transaction as the payment write (see
-- next_invoice_number() below) — the row lock serializes issuance per
-- branch/doc_type/period, so two staff confirming payments at the same
-- instant still get two different numbers, never a collision or a gap.
-- ─────────────────────────────────────────────────────────────────────────
create table document_sequences (
  organization_id uuid not null,
  branch_id uuid not null,
  doc_type text not null,               -- 'invoice' for now; 'receipt'/'member_code' reserved
  period_key text not null default 'ALL', -- 'ALL' until fiscal-year-scoped numbering is needed
  prefix text not null,
  next_value bigint not null default 1,
  padding smallint not null default 4,
  primary key (organization_id, branch_id, doc_type, period_key),
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict
);

alter table document_sequences enable row level security;
alter table document_sequences force row level security;

create policy document_sequences_select on document_sequences for select to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner_or_staff(organization_id));
create policy document_sequences_write on document_sequences for all to authenticated
  using (organization_id = any (app.current_user_org_ids()) and app.is_owner_or_staff(organization_id))
  with check (organization_id = any (app.current_user_org_ids()) and app.is_owner_or_staff(organization_id));

-- Runs with the caller's own privileges (not security definer) — normal RLS
-- on document_sequences above governs who can allocate a number, same as
-- every other write in this app. The insert-then-conflict-update pattern
-- both creates the counter row on first use and atomically increments it on
-- every call after, formatting the result as "{prefix}-{year}-{padded n}"
-- (e.g. "IY-2026-0001") — real, unique, and monotonically increasing per
-- branch, though not necessarily starting at 1 for a second branch created
-- later (that's fine; gaplessness within a sequence is what matters, not a
-- shared starting point across branches).
create or replace function public.next_invoice_number(
  p_organization_id uuid,
  p_branch_id uuid,
  p_prefix text
) returns text
language plpgsql as $$
declare
  v_value bigint;
  v_padding smallint;
begin
  insert into document_sequences (organization_id, branch_id, doc_type, period_key, prefix, next_value)
  values (p_organization_id, p_branch_id, 'invoice', 'ALL', p_prefix, 1)
  on conflict (organization_id, branch_id, doc_type, period_key)
  do update set next_value = document_sequences.next_value + 1, prefix = excluded.prefix
  returning next_value, padding into v_value, v_padding;

  return p_prefix || '-' || to_char(now(), 'YYYY') || '-' || lpad(v_value::text, v_padding, '0');
end;
$$;

-- ─────────────────────────────────────────────────────────────────────────
-- Extend payments with gateway/invoicing columns. All nullable — an offline
-- (cash/manually-confirmed-UPI) payment leaves every one of these null,
-- same as plan.md §12.4 describes ("adds code, not migrations" once the
-- columns already exist). provider_metadata carries the gateway's own
-- payment-method detail (e.g. {"method":"upi","vpa":"..."} or
-- {"method":"card","card":{"network":"Visa","last4":"4532"}}) so the
-- receipt's real "Instrument"/"Paid from" rows have something real to show
-- for gateway-collected payments, without ever being shown for offline ones.
-- ─────────────────────────────────────────────────────────────────────────
alter table payments
  add column provider text check (provider in ('razorpay', 'phonepe')),
  add column provider_payment_id text,
  add column provider_metadata jsonb,
  add column payment_link_id text,
  add column payment_link_url text,
  add column invoice_number text;

create unique index payments_provider_payment_id_uq on payments (provider, provider_payment_id)
  where provider_payment_id is not null;
create unique index payments_payment_link_id_uq on payments (payment_link_id)
  where payment_link_id is not null;
-- Scoped by branch, not just org: document_sequences allocates one counter
-- per (organization_id, branch_id) and the prefix has no branch component,
-- so a second branch's first invoice is "IY-2026-0001" too — a real,
-- expected duplicate across branches (like two physical locations each
-- keeping their own invoice book), not a collision within either branch.
-- An org-wide unique index here would reject that legitimate second branch.
create unique index payments_invoice_number_uq on payments (organization_id, branch_id, invoice_number)
  where invoice_number is not null;

-- ─────────────────────────────────────────────────────────────────────────
-- Webhook inbox (plan.md §12.4) — the entire duplicate-webhook defence is
-- `unique (provider, provider_event_id)`: the webhook route always
-- `insert ... on conflict (provider, provider_event_id) do nothing` before
-- doing anything else; zero rows inserted means "already processed, ignore
-- and return 200" (a provider retries forever on anything but 200). No RLS
-- policies for `authenticated` at all — only the service-role client (used
-- from the webhook Route Handler, which has no signed-in user, same
-- carve-out as the WhatsApp webhook) ever reads or writes this table.
-- ─────────────────────────────────────────────────────────────────────────
create table payment_provider_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  provider_event_id text not null,
  event_type text not null,
  payload jsonb not null,
  signature_verified boolean not null,
  organization_id uuid,
  processed_at timestamptz,
  processing_error text,
  attempts integer not null default 0,
  received_at timestamptz not null default now(),
  unique (provider, provider_event_id)
);

alter table payment_provider_events enable row level security;
alter table payment_provider_events force row level security;
