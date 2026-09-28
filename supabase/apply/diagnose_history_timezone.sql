-- ===========================================================================
-- DIAGNOSTIC: does the History tab's "today" window actually cover the row?
--
-- Strictly READ-ONLY. Safe to re-run any time.
-- ===========================================================================

-- ── 1. Your gym's configured timezone (this is what the History tab uses
--      to decide what "today" means) ────────────────────────────────────────
select id, name, default_timezone
  from public.organizations
 order by created_at desc
 limit 10;

-- ── 2. Every auto_receipt row from roughly the last 2 days, with its raw
--      UTC timestamp AND its local time in the gym's own configured
--      timezone side by side, plus whether it falls inside "today" as the
--      app itself computes that window (startOfZonedDayUtcIso logic,
--      reproduced here in SQL) ─────────────────────────────────────────────
select
  w.id,
  o.name as gym_name,
  o.default_timezone,
  w.status,
  w.created_at as created_at_utc,
  w.created_at at time zone o.default_timezone as created_at_local,
  -- "today" the same way the app computes it: midnight-to-midnight in the
  -- org's own timezone, expressed back in UTC for comparison.
  date_trunc('day', now() at time zone o.default_timezone) at time zone o.default_timezone
    as todays_window_start_utc,
  (date_trunc('day', now() at time zone o.default_timezone) + interval '1 day') at time zone o.default_timezone
    as todays_window_end_utc,
  case
    when w.created_at >= (date_trunc('day', now() at time zone o.default_timezone) at time zone o.default_timezone)
     and w.created_at <  ((date_trunc('day', now() at time zone o.default_timezone) + interval '1 day') at time zone o.default_timezone)
    then 'YES -- should appear on the History tab''s default (today) view'
    else 'NO -- falls outside "today" for this org''s timezone -- try changing the date filter on the History tab'
  end as inside_todays_history_window
from public.whatsapp_messages w
join public.organizations o on o.id = w.organization_id
where w.origin = 'auto_receipt'
  and w.created_at > now() - interval '2 days'
order by w.created_at desc
limit 20;
