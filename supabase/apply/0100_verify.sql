select column_name, data_type, column_default, is_nullable
from information_schema.columns
where table_schema = 'public' and table_name = 'user_preferences'
  and column_name = 'members_page_size';

select conname, pg_get_constraintdef(oid)
from pg_constraint
where conrelid = 'public.user_preferences'::regclass
  and conname = 'user_preferences_members_page_size_check';

select relrowsecurity, relforcerowsecurity
from pg_class where oid = 'public.user_preferences'::regclass;
