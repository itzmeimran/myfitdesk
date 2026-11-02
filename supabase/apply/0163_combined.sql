-- Production/dev delivery copy of migration 0163.
-- Safe to apply again: the publication membership check is idempotent.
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
