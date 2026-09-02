-- WhatsApp Business Platform integration (Meta Embedded Signup + Cloud API).
--
-- One whatsapp_integrations row per organization (unique organization_id) —
-- deliberately no "multiple WhatsApp numbers per gym" support, matching the
-- requirement that a tenant not accidentally end up with multiple active
-- integrations. Connecting again just replaces the existing row (upsert).
--
-- Tokens are encrypted application-side (src/core/crypto/secret-box.ts)
-- before they ever reach access_token_encrypted. RLS still restricts who can
-- SELECT the row at all, but the app additionally never selects that column
-- into anything returned to a page/component (see
-- src/features/whatsapp/queries.ts) — defense in depth, not RLS alone.

create table whatsapp_integrations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references organizations(id) on delete restrict,
  status text not null default 'disconnected'
    check (status in ('connected', 'disconnected', 'error')),
  waba_id text,
  phone_number_id text,
  business_name text,
  phone_number_e164 text,
  access_token_encrypted text,
  token_expires_at timestamptz,
  last_error text,
  connected_by uuid references auth.users(id),
  connected_at timestamptz,
  disconnected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
-- A WABA/phone number must belong to exactly one gym on MyFitDesk — never
-- shared across tenants. Both are cleared to null on disconnect, so
-- reconnecting (here or elsewhere) is never blocked by a stale row.
create unique index whatsapp_integrations_waba_id_uq on whatsapp_integrations (waba_id)
  where waba_id is not null;
create unique index whatsapp_integrations_phone_number_id_uq on whatsapp_integrations (phone_number_id)
  where phone_number_id is not null;
create trigger set_updated_at before update on whatsapp_integrations
  for each row execute function app.set_updated_at();

alter table whatsapp_integrations enable row level security;
alter table whatsapp_integrations force row level security;

-- Read is broader than owner-only: sendWhatsAppMessage() can run inside a
-- staff-triggered action (e.g. recording a payment) and needs to find the
-- org's phone_number_id. Connecting/disconnecting stays owner-only, same as
-- the rest of the Settings screen this renders under.
create policy whatsapp_integrations_select on whatsapp_integrations for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy whatsapp_integrations_write_owner on whatsapp_integrations for all to authenticated
  using (app.is_owner(organization_id)) with check (app.is_owner(organization_id));

-- ─────────────────────────────────────────────────────────────────────────
-- Message history — deliberately stores no message body/content, just
-- enough to answer "what was sent, to whom, did it land" (member/phone,
-- template name, delivery status). Meta's own message id is the join key
-- for status webhooks; not unique-not-null because a queued/failed-before-
-- send row may never get one.
-- ─────────────────────────────────────────────────────────────────────────
create table whatsapp_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  member_id uuid,
  phone_number_e164 text not null,
  template_name text,
  message_type text not null default 'template' check (message_type in ('template', 'text')),
  direction text not null default 'outbound' check (direction in ('outbound', 'inbound')),
  status text not null default 'queued'
    check (status in ('queued', 'sent', 'delivered', 'read', 'failed')),
  meta_message_id text,
  error_code text,
  error_message text,
  sent_at timestamptz,
  delivered_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now(),
  foreign key (member_id, organization_id) references members (id, organization_id) on delete restrict
);
create unique index whatsapp_messages_meta_message_id_uq on whatsapp_messages (meta_message_id)
  where meta_message_id is not null;
create index whatsapp_messages_org_created_idx on whatsapp_messages (organization_id, created_at desc);

alter table whatsapp_messages enable row level security;
alter table whatsapp_messages force row level security;

create policy whatsapp_messages_select on whatsapp_messages for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy whatsapp_messages_insert on whatsapp_messages for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );

-- No update/delete policy for authenticated users: delivery-status updates
-- (sent/delivered/read/failed) arrive from Meta's webhook, which has no
-- user session and goes through the service-role client instead — that
-- client bypasses RLS by design (see src/core/db/service-client.ts).
