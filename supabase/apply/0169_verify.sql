select
  case when exists (
    select 1
    from pg_indexes
    where schemaname = 'public'
      and tablename = 'member_attendance_events'
      and indexname = 'member_attendance_events_branch_ts_idx'
      and indexdef like '%(organization_id, recorded_branch_id, event_timestamp)%'
      and indexdef like '%WHERE (event_type = ANY%'
  ) then 'PASS' else 'FAIL' end as attendance_history_query_index;
