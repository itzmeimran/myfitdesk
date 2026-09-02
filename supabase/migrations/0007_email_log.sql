-- Transactional email log for the Nodemailer-over-Resend-SMTP integration
-- (src/features/email/). Every row is tenant-scoped the same way as every
-- other table in this app — RLS enabled+forced, scoped by organization_id.
--
-- Deliberately does NOT log Supabase Auth emails (confirmation, magic
-- link, password reset, invite) — those are sent by Supabase itself
-- through its own SMTP configuration, never through this app's code path,
-- so there is nothing here for this app to log for them.

create table email_log (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  member_id uuid,
  recipient citext not null,
  email_type text not null check (email_type in (
    'welcome_member',
    'membership_created',
    'membership_renewal_reminder',
    'membership_expired',
    'payment_successful',
    'payment_failed',
    'payment_receipt',
    'gym_owner_notification',
    'test'
  )),
  subject text not null,
  status text not null check (status in ('sent', 'failed')),
  provider_message_id text,
  error_message text,
  sent_at timestamptz not null default now(),
  foreign key (member_id, organization_id) references members (id, organization_id) on delete restrict
);
create index email_log_org_sent_idx on email_log (organization_id, sent_at desc);

alter table email_log enable row level security;
alter table email_log force row level security;

-- Same scope as whatsapp_messages: owner/staff can see their org's email
-- history, trainers can't (no messaging access), and every insert this app
-- makes runs under the RLS-scoped client from within an already-
-- authenticated server action — no service-role carve-out needed here,
-- unlike the WhatsApp webhook, since nothing sends application email
-- without a signed-in user's request triggering it.
create policy email_log_select on email_log for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy email_log_insert on email_log for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and app.is_owner_or_staff(organization_id)
  );
