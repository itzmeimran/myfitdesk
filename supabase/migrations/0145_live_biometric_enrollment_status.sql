-- Notify the member page when a credential changes state. RLS on this table
-- restricts each subscriber; payloads contain status only, never templates.
do $$
begin
  if exists (select 1 from pg_publication where pubname='supabase_realtime')
     and not exists (select 1 from pg_publication_tables
       where pubname='supabase_realtime' and schemaname='public'
         and tablename='biometric_device_enrollments') then
    alter publication supabase_realtime add table public.biometric_device_enrollments;
  end if;
end;
$$;
