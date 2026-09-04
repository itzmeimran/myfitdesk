-- P0.3 — notification read state becomes per-recipient.
--
-- Migration 0016 put a single `read_at` column on the notification row
-- itself and documented it as a deliberate "shared team inbox". In practice
-- that means the badge is not a per-user unread count at all: the moment
-- the owner opens Notifications, every staff member's badge clears too, and
-- a staff member reading one marks it read for the owner. Nobody can tell
-- what *they* have seen.
--
-- Read state moves to its own table, one row per (notification, user).
-- Absence of a row is unread — so existing notifications correctly start as
-- unread for everyone, and a newly-invited staff member sees the history
-- as unread rather than pre-read on someone else's behalf.
--
-- `notifications.read_at` is intentionally left in place but no longer
-- read or written by the app: dropping a column that a still-deployed
-- older build might write to would break that build mid-rollout. It can be
-- dropped in a later migration once nothing writes it.

create table public.notification_reads (
  notification_id uuid not null references public.notifications(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notification_id, user_id)
);

-- The unread count is "notifications with no read row for me", so the
-- lookup is always by user first.
create index notification_reads_user_idx on public.notification_reads (user_id, notification_id);

alter table public.notification_reads enable row level security;
alter table public.notification_reads force row level security;

-- A user may only ever see, create or remove their *own* read marks. This
-- is what makes the isolation real rather than a UI convention: even with a
-- valid token and a hand-written PostgREST call, one user cannot mark a
-- notification read on another user's behalf.
create policy "notification_reads_select_own" on public.notification_reads for select
  using (user_id = (select auth.uid()));

create policy "notification_reads_insert_own" on public.notification_reads for insert
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.notifications n
      where n.id = notification_id
        and n.organization_id = any (app.current_user_org_ids())
    )
  );

create policy "notification_reads_delete_own" on public.notification_reads for delete
  using (user_id = (select auth.uid()));

-- Unread count for the header badge, as one round trip instead of pulling
-- every notification id back to the app to diff. SECURITY INVOKER (the
-- default) so the caller's own RLS still applies to `notifications`.
create or replace function public.unread_notification_count(p_org uuid)
returns integer language sql stable
set search_path = public, pg_temp as $$
  select count(*)::integer
  from public.notifications n
  where n.organization_id = p_org
    and not exists (
      select 1 from public.notification_reads r
      where r.notification_id = n.id
        and r.user_id = (select auth.uid())
    )
$$;
grant execute on function public.unread_notification_count(uuid) to authenticated;
