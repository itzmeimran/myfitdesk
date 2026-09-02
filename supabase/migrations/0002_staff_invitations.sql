-- Staff invitations: invite-by-link, never a generated password (plan.md §6.3).
-- The heavy lifting — creating the auth.users row and emailing the link — is
-- done by supabase.auth.admin.inviteUserByEmail from a Route Handler/Server
-- Action outside features/** (the only place allowed to use the service
-- client). Everything else, including the invitee turning their own
-- invitation into a staff_memberships row, stays inside RLS: no other part
-- of this flow needs the service client.

alter table staff_memberships add column email citext;
update staff_memberships sm set email = u.email from auth.users u where u.id = sm.user_id;
alter table staff_memberships alter column email set not null;

create table staff_invitations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete restrict,
  organization_name_snapshot text not null,  -- shown on the accept page before the invitee has org access to look it up
  branch_id uuid,                            -- null = organization-wide (owner)
  email citext not null,
  role text not null check (role in ('owner', 'staff')),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'revoked')),
  invited_by uuid not null references auth.users(id) on delete restrict,
  expires_at timestamptz not null default (now() + interval '7 days'),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  revoked_at timestamptz,
  foreign key (branch_id, organization_id) references branches (id, organization_id) on delete restrict
);
-- One live invitation per email per org at a time; re-inviting after it's
-- accepted/revoked is fine, that just starts a new pending row.
create unique index staff_invitations_pending_uq on staff_invitations (organization_id, email)
  where status = 'pending';
create index staff_invitations_org_status_idx on staff_invitations (organization_id, status);

alter table staff_invitations enable row level security;
alter table staff_invitations force row level security;

create policy staff_invitations_select_org on staff_invitations for select to authenticated
  using (app.is_owner(organization_id));

-- Lets an invitee see their own pending invitation before they have any
-- staff_memberships row (and so no organization_id in current_user_org_ids()).
create policy staff_invitations_select_self on staff_invitations for select to authenticated
  using (email = (select auth.jwt() ->> 'email'));

create policy staff_invitations_insert_owner on staff_invitations for insert to authenticated
  with check (app.is_owner(organization_id) and invited_by = (select auth.uid()));

create policy staff_invitations_revoke_owner on staff_invitations for update to authenticated
  using (app.is_owner(organization_id))
  with check (app.is_owner(organization_id));

-- Lets an invitee flip their own invitation from pending to accepted once
-- they've set a password, without needing owner privileges.
create policy staff_invitations_accept_self on staff_invitations for update to authenticated
  using (email = (select auth.jwt() ->> 'email') and status = 'pending')
  with check (email = (select auth.jwt() ->> 'email') and status = 'accepted');

-- Lets a freshly-invited user create their own staff_memberships row —
-- strictly matching a pending, unexpired invitation addressed to them. This
-- is what makes the accept flow not need the service client at all.
create policy staff_memberships_insert_via_invite on staff_memberships for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and email = (select auth.jwt() ->> 'email')
    and exists (
      select 1 from staff_invitations si
      where si.organization_id = staff_memberships.organization_id
        and si.email = staff_memberships.email
        and si.role = staff_memberships.role
        and si.branch_id is not distinct from staff_memberships.branch_id
        and si.status = 'pending'
        and si.expires_at > now()
    )
  );
