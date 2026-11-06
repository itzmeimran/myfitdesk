-- Delivery copy of migration 0164 (visitor tracking).
-- Needs app.is_service_role() (0063) and app.is_platform_admin() (admin app).
-- Safe to apply again: tables/indexes are IF NOT EXISTS, functions are CREATE OR REPLACE.
-- Visitor tracking: unique visitors, page views, new vs returning, per gym.
--
-- Written ONLY by the server (service role) through track_pageview(); read
-- only through visitor_stats(). No browser role has any table access.
--
-- gym_id carries NO foreign key on purpose. Public pages today belong to the
-- MyFitDesk site itself, not to a gym, so they are recorded against the
-- platform id below. Add an FK (or an existence check in the API route) when
-- public pages with a real gym context exist.
--   platform id: 00000000-0000-0000-0000-000000000000

create table if not exists public.visitors (
  visitor_id    uuid        not null,
  gym_id        uuid        not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at  timestamptz not null default now(),
  primary key (visitor_id, gym_id)
);

create table if not exists public.pageviews (
  -- Client-generated per navigation. The primary key IS the duplicate
  -- defence: a retried or replayed request carries the same event_id.
  event_id   uuid        primary key,
  visitor_id uuid        not null,
  gym_id     uuid        not null,
  path       text        not null check (char_length(path) <= 300),
  is_new     boolean     not null,
  created_at timestamptz not null default now(),
  foreign key (visitor_id, gym_id)
    references public.visitors (visitor_id, gym_id) on delete cascade
);

create index if not exists pageviews_gym_created_idx
  on public.pageviews (gym_id, created_at);
create index if not exists pageviews_gym_visitor_idx
  on public.pageviews (gym_id, visitor_id);

-- RLS on with NO policies: anon/authenticated can neither read nor write.
-- The service role bypasses RLS. Table grants are revoked as well, so the
-- lock does not rest on RLS alone (Supabase grants new tables to every role).
alter table public.visitors  enable row level security;
alter table public.pageviews enable row level security;
alter table public.visitors  force row level security;
alter table public.pageviews force row level security;

revoke all on public.visitors  from public, anon, authenticated;
revoke all on public.pageviews from public, anon, authenticated;
grant select, insert, update on public.visitors  to service_role;
grant select, insert         on public.pageviews to service_role;

-- Records one page view. Idempotent per p_event.
--   recorded = true  -> a new pageviews row was written
--   recorded = false -> this event id was already recorded (replay/retry)
--   is_new   = true  -> this call created the visitor for this gym
create or replace function public.track_pageview(
  p_event   uuid,
  p_visitor uuid,
  p_gym     uuid,
  p_path    text
)
returns table (recorded boolean, is_new boolean)
language plpgsql
set search_path = pg_catalog, public
as $$
declare
  v_new  boolean;
  v_rows integer;
begin
  -- A replay must not touch last_seen_at either, so check before upserting.
  -- The ON CONFLICT below still covers two replays racing past this check.
  if exists (select 1 from public.pageviews where event_id = p_event) then
    return query select false, false;
    return;
  end if;

  -- xmax = 0 only on a freshly inserted row; an ON CONFLICT update leaves
  -- the updating transaction's id in xmax. Two tabs opening at once for a
  -- new visitor therefore produce exactly one is_new = true.
  insert into public.visitors (visitor_id, gym_id)
  values (p_visitor, p_gym)
  on conflict (visitor_id, gym_id)
    do update set last_seen_at = now()
  returning (xmax = 0) into v_new;

  insert into public.pageviews (event_id, visitor_id, gym_id, path, is_new)
  values (p_event, p_visitor, p_gym, left(p_path, 300), v_new)
  on conflict (event_id) do nothing;

  get diagnostics v_rows = row_count;

  -- If we lost a race on the event id, we did not record anything, so we
  -- must not claim to have created the visitor either.
  return query select v_rows > 0, (v_rows > 0 and v_new);
end;
$$;

-- Counts for [p_from, p_to). Callers pass UTC instants computed from the
-- gym's own calendar days; see src/features/visitor-tracking/stats.ts.
--   visitors     distinct visitors with a page view in the window
--   new_visitors those whose first-ever visit to this gym was in the window
--   page_views   all page views in the window
-- SECURITY DEFINER because the tables have no browser access. Gated on the
-- caller instead: the service role, or a platform admin (the existing
-- app.is_platform_admin() used by the admin app's RPCs).
create or replace function public.visitor_stats(
  p_gym  uuid,
  p_from timestamptz,
  p_to   timestamptz
)
returns table (visitors bigint, new_visitors bigint, page_views bigint)
language plpgsql
stable
security definer
set search_path = pg_catalog, public
as $$
begin
  if not (app.is_service_role() or app.is_platform_admin()) then
    raise exception 'not allowed' using errcode = '42501';
  end if;

  return query
  select count(distinct pv.visitor_id),
         count(distinct pv.visitor_id) filter (where pv.is_new),
         count(*)
  from public.pageviews pv
  where pv.gym_id = p_gym
    and pv.created_at >= p_from
    and pv.created_at <  p_to;
end;
$$;

-- Both revokes: PUBLIC alone is not enough on Supabase (default privileges
-- add explicit anon/authenticated grants), and anon alone does not cover PUBLIC.
revoke all on function public.track_pageview(uuid, uuid, uuid, text)
  from public, anon, authenticated;
grant execute on function public.track_pageview(uuid, uuid, uuid, text)
  to service_role;

revoke all on function public.visitor_stats(uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function public.visitor_stats(uuid, timestamptz, timestamptz)
  to authenticated, service_role;

notify pgrst, 'reload schema';
