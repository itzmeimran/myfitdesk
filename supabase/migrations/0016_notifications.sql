-- A real, persisted notification feed — replaces the fully-ephemeral bell
-- (getNotificationsSummary recomputed live on every open, no read/unread
-- state at all). Selective inserts at real mutation sites (see
-- src/features/notifications/create-notification.ts and its call sites),
-- not a row for every database write.
create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  branch_id uuid references public.branches(id) on delete cascade,
  type text not null,
  title text not null,
  description text,
  entity_type text,
  entity_id uuid,
  created_by uuid,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_org_created_idx on public.notifications (organization_id, created_at desc);
create index notifications_org_unread_idx on public.notifications (organization_id, read_at) where read_at is null;

alter table public.notifications enable row level security;
alter table public.notifications force row level security;

-- Shared team inbox: any org member can see and mark-read any
-- notification, same "one shared list" shape as the old ephemeral bell had
-- for everyone who could see it — no per-user read state.
create policy "notifications_select" on public.notifications for select
  using (organization_id = any (app.current_user_org_ids()));

create policy "notifications_insert" on public.notifications for insert
  with check (organization_id = any (app.current_user_org_ids()));

create policy "notifications_update" on public.notifications for update
  using (organization_id = any (app.current_user_org_ids()))
  with check (organization_id = any (app.current_user_org_ids()));
