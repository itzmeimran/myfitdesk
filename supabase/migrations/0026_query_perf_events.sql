-- Performance telemetry for every Supabase API call the app makes.
--
-- Written by src/core/perf/db-sink.ts, which captures spans at the `fetch`
-- layer of all three Supabase clients (see src/core/db/). One row per HTTP
-- call: how long it took, what it asked for, and which page request it
-- belonged to.
--
-- This is operational telemetry, not tenant data, and it is deliberately
-- NOT reachable through PostgREST by an ordinary signed-in user:
--
--   * RLS is enabled and forced, and there is not a single policy granting
--     `authenticated` anything. With RLS on and no policy, every select and
--     insert from a user token returns/affects zero rows. Only the
--     service-role key — which bypasses RLS — can read or write here, the
--     same shape as payment_provider_events (migration 0009).
--   * That matters because a span records which tables a request touched
--     and how many rows came back. Row counts are a side channel: a staff
--     member who cannot read payments under 0025 must not be able to learn
--     how many payment rows the owner's dashboard returned. Keeping the
--     table service-role-only closes that before it opens.
--
-- No filter *values* are ever stored — the capture layer replaces each one
-- with a shape token (:uuid, :num, :date, :str) before the span is built,
-- so this table holds query structure and timing and no personal data.
-- See src/core/perf/parse-request.ts.

create table if not exists public.query_perf_events (
  id bigserial primary key,
  -- Client-generated, so a retried batch insert cannot duplicate a span.
  span_id uuid not null unique,
  -- Groups every call issued while serving one page request. Null for
  -- calls made outside a matched request: scripts, webhooks, cron ticks.
  request_id uuid,
  route text,
  seq integer not null default 0,
  client text not null check (client in ('server', 'browser', 'service')),
  api text not null check (api in ('rest', 'rpc', 'auth', 'storage', 'functions', 'realtime', 'other')),
  operation text not null,
  -- Table name, RPC function name, or auth/storage sub-path.
  resource text not null,
  -- Stable grouping key: same query shape, different arguments.
  signature text not null,
  started_at timestamptz not null,
  duration_ms numeric(10, 2) not null,
  ok boolean not null,
  status integer,
  error_code text,
  error_message text,
  row_count integer,
  total_count integer,
  bytes integer,
  columns text,
  embeds text[] not null default '{}',
  filters text[] not null default '{}',
  captured_at timestamptz not null default now()
);

-- The dashboard's three access patterns: a time window, one page request's
-- waterfall, and the worst query shapes over a window.
create index if not exists query_perf_events_started_at_idx
  on public.query_perf_events (started_at desc);
create index if not exists query_perf_events_request_idx
  on public.query_perf_events (request_id, seq)
  where request_id is not null;
create index if not exists query_perf_events_signature_idx
  on public.query_perf_events (signature, started_at desc);
-- Partial, so finding failures never scans the (overwhelmingly successful)
-- bulk of the table.
create index if not exists query_perf_events_errors_idx
  on public.query_perf_events (started_at desc)
  where ok = false;

alter table public.query_perf_events enable row level security;
alter table public.query_perf_events force row level security;

-- Intentionally no policies. See the header comment: service-role only.

-- Retention. This table grows by one row per Supabase call, so it needs a
-- deliberate ceiling rather than an unbounded log. Call from the existing
-- cron route, or schedule with pg_cron if that extension is enabled.
create or replace function public.prune_query_perf_events(p_keep_days integer default 7)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from public.query_perf_events
  where started_at < now() - make_interval(days => greatest(p_keep_days, 1));
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke all on function public.prune_query_perf_events(integer) from public;
revoke all on function public.prune_query_perf_events(integer) from anon, authenticated;
