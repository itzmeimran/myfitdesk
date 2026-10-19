-- Expiry Watch (simple view): one row per "I messaged this member today".
-- Independent of the 0117 stage tracker (which Android still reads). A member's
-- status resets every day because the unique key includes the contact date.
begin;

create table if not exists public.expiry_watch_contacts (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid not null,
  member_id uuid not null,
  subscription_id uuid not null,
  -- Calendar date in the branch's timezone, set by the server.
  contact_date date not null,
  sent_by uuid references auth.users(id) on delete set null,
  sent_by_name text,
  created_at timestamptz not null default now(),
  foreign key (branch_id, organization_id) references public.branches(id, organization_id),
  foreign key (member_id, organization_id) references public.members(id, organization_id),
  foreign key (subscription_id, organization_id) references public.member_subscriptions(id, organization_id),
  unique (subscription_id, contact_date)
);
create index if not exists expiry_watch_contacts_branch_date
  on public.expiry_watch_contacts (organization_id, branch_id, contact_date desc);

alter table public.expiry_watch_contacts enable row level security;

drop policy if exists expiry_watch_contacts_select on public.expiry_watch_contacts;
create policy expiry_watch_contacts_select on public.expiry_watch_contacts for select to authenticated
  using (app.can_track_expiry(organization_id, branch_id));

drop policy if exists expiry_watch_contacts_insert on public.expiry_watch_contacts;
create policy expiry_watch_contacts_insert on public.expiry_watch_contacts for insert to authenticated
  with check (app.can_track_expiry(organization_id, branch_id) and sent_by = (select auth.uid()));

revoke all on public.expiry_watch_contacts from anon, authenticated;
grant select, insert on public.expiry_watch_contacts to authenticated;
grant all on public.expiry_watch_contacts to service_role;

commit;
