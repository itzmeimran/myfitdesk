-- The Attendance history screen scopes every read to one organization and
-- recorded branch, then scans a local-day timestamp range in chronological
-- order. The original member_id-first index cannot support that access path.
create index if not exists member_attendance_events_branch_ts_idx
  on public.member_attendance_events
  (organization_id, recorded_branch_id, event_timestamp)
  include (member_id, event_type)
  where event_type in ('check_in', 'unknown');
