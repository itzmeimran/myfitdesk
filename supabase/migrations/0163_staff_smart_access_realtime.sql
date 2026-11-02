-- Staff punches already reach the database immediately. Publish them so the open attendance
-- calendar can refresh as soon as the row is committed instead of waiting for its fallback poll.
-- Device ingestion uses service_role; browser sessions only need the existing RLS-scoped SELECT.
revoke insert, update, delete, truncate, references, trigger
  on public.staff_attendance_events from anon, authenticated;
grant select on public.staff_attendance_events to authenticated;

do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
     and not exists (
       select 1
       from pg_publication_tables
       where pubname = 'supabase_realtime'
         and schemaname = 'public'
         and tablename = 'staff_attendance_events'
     ) then
    alter publication supabase_realtime add table public.staff_attendance_events;
  end if;
end $$;

notify pgrst, 'reload schema';
