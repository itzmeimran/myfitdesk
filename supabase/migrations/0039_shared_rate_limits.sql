-- Audit finding H-2 (high): checkRateLimit was a module-level in-memory Map.
-- Its own comment said "fine for this app's current single-instance
-- deployment" — but the app runs on Vercel, where requests fan out across
-- serverless instances that are recycled constantly, so counters were
-- per-process and effectively never accumulated. The real limit was
-- 3 x (number of live instances), resetting on every cold start.
--
-- That matters most on /forgot-password, which is unauthenticated, sends
-- email, and had this as its only abuse control.
--
-- Backed by Postgres rather than Redis/KV deliberately: this app already
-- depends on Postgres, the write is a single atomic upsert, and a second
-- piece of infrastructure for one counter is not worth the operational
-- surface.

create table if not exists public.rate_limits (
  key text primary key,
  count integer not null default 0,
  reset_at timestamptz not null,
  updated_at timestamptz not null default now()
);

-- RLS on with NO policies, same shape as payment_provider_events.
-- Deliberately NOT `force`d: forcing applies RLS to the table owner too,
-- which would break the SECURITY DEFINER function below.
alter table public.rate_limits enable row level security;

create index if not exists rate_limits_reset_at_idx on public.rate_limits (reset_at);

-- One atomic statement: insert-or-increment and the window roll happen in the
-- same upsert, so two concurrent requests cannot both read a stale count and
-- both decide they are under the limit.
create or replace function public.consume_rate_limit(
  p_key text,
  p_limit integer,
  p_window_ms integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count integer;
begin
  insert into rate_limits (key, count, reset_at, updated_at)
  values (p_key, 1, now() + make_interval(secs => p_window_ms / 1000.0), now())
  on conflict (key) do update
    set count = case when rate_limits.reset_at <= now() then 1 else rate_limits.count + 1 end,
        reset_at = case
                     when rate_limits.reset_at <= now()
                       then now() + make_interval(secs => p_window_ms / 1000.0)
                     else rate_limits.reset_at
                   end,
        updated_at = now()
  returning count into v_count;

  return v_count <= p_limit;
end;
$$;

revoke execute on function public.consume_rate_limit(text, integer, integer) from public;
grant execute on function public.consume_rate_limit(text, integer, integer) to service_role;

create or replace function public.prune_rate_limits()
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_deleted integer;
begin
  delete from rate_limits where reset_at < now() - interval '1 day';
  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;

revoke execute on function public.prune_rate_limits() from public;
grant execute on function public.prune_rate_limits() to service_role;
