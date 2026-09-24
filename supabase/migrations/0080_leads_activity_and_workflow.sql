-- ─────────────────────────────────────────────────────────────────────────
-- Leads UX/workflow pass: activity timeline, lost reason, follow-up
-- completion, referral attribution, and the indexes duplicate-detection and
-- activity retrieval need.
--
-- The lead pipeline's "trial" status is NOT renamed here — the stored value
-- stays exactly `'trial'` (leads.status's own check constraint, migration
-- 0058, is untouched) so no existing row needs rewriting and nothing that
-- already filters/compares on it breaks. Only the *display* label changes,
-- in application code, to "Trial Visit" — disambiguating it from the
-- unrelated MyFitDesk subscription trial shown in the header.
-- ─────────────────────────────────────────────────────────────────────────

-- 1. Lost reason, follow-up completion, referral attribution.
alter table public.leads
  add column lost_reason text
    check (lost_reason is null or lost_reason in (
      'too_expensive', 'joined_another_gym', 'not_interested', 'no_response',
      'location_issue', 'timing_issue', 'other'
    )),
  add column lost_reason_note text,
  add column follow_up_completed_at timestamptz,
  add column referred_by_member_id uuid,
  add column referred_by_name text;

-- A composite FK target for lead_activities below (this app's standing
-- tenancy convention: every child table's FK carries organization_id
-- alongside the parent id, never the id alone — see plan.md §7 / this
-- file's own CLAUDE.md). `id` is already globally unique as the primary
-- key; this just gives Postgres a (id, organization_id) pair to point at.
alter table public.leads add constraint leads_id_org_uq unique (id, organization_id);

alter table public.leads
  add constraint leads_referred_by_member_id_fkey
  foreign key (referred_by_member_id, organization_id) references public.members (id, organization_id)
  on delete set null;

-- 2. Activity timeline — one row per meaningful event on a lead (created,
-- edited, status changed, follow-up scheduled/completed/rescheduled,
-- marked lost + reason, converted). Deliberately its own table rather than
-- reusing `audit_log` (0042): audit_log is a generic before/after diff,
-- owner-only by RLS, and this timeline needs to be staff-visible (same
-- audience as leads themselves) with human-readable, semantically-typed
-- entries a receptionist can read at a glance.
create table public.lead_activities (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null,
  branch_id uuid not null,
  lead_id uuid not null,
  activity_type text not null check (activity_type in (
    'created', 'edited', 'status_changed', 'follow_up_scheduled',
    'follow_up_completed', 'follow_up_rescheduled', 'message_sent',
    'marked_lost', 'converted'
  )),
  description text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (lead_id, organization_id) references public.leads (id, organization_id) on delete cascade,
  foreign key (branch_id, organization_id) references public.branches (id, organization_id) on delete restrict
);
create index lead_activities_lead_idx on public.lead_activities (lead_id, created_at desc);

alter table public.lead_activities enable row level security;
alter table public.lead_activities force row level security;

-- Same three-part predicate as leads_select/leads_insert (0058) — this
-- table is only ever read or written by whoever can already see the lead
-- it belongs to. Append-only: no update/delete policy for any client role.
create policy lead_activities_select on public.lead_activities for select to authenticated
  using (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
  );
create policy lead_activities_insert on public.lead_activities for insert to authenticated
  with check (
    organization_id = any (app.current_user_org_ids())
    and branch_id = any (app.current_user_branch_ids())
    and app.is_owner_or_staff(organization_id)
    and created_by = auth.uid()
  );

-- 3. Indexes for duplicate checking (phase 8) and the referral-by-member
-- lookup (phase 9) — leads_branch_status_idx/leads_followup_idx (0058)
-- already cover the list filters (phase 12).
create index leads_org_phone_idx on public.leads (organization_id, phone_e164) where phone_e164 is not null;
create index leads_org_email_idx on public.leads (organization_id, email) where email is not null;
create index leads_referred_by_member_idx on public.leads (referred_by_member_id) where referred_by_member_id is not null;
-- Members already has a unique phone index (members_org_phone_uq, 0001);
-- email had none at all, so a duplicate check against an existing member's
-- email was previously an unindexed full scan.
create index members_org_email_idx on public.members (organization_id, email) where deleted_at is null and email is not null;
