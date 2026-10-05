select
  exists (select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'user_preferences'
      and column_name = 'whatsapp_history_page_size'
      and data_type = 'integer' and is_nullable = 'NO' and column_default = '25')
    as preference_column_default_25_ok,
  (select pg_get_constraintdef(oid) from pg_constraint
    where conrelid = 'public.user_preferences'::regclass
      and conname = 'user_preferences_whatsapp_history_page_size_check') as allowed_values,
  (select relrowsecurity and relforcerowsecurity from pg_class
    where oid = 'public.user_preferences'::regclass) as row_security_enforced,
  (select count(*) = 3 from pg_policies
    where schemaname = 'public' and tablename = 'user_preferences'
      and policyname in ('user_preferences_select_own', 'user_preferences_insert_own', 'user_preferences_update_own'))
    as personal_preference_policies_present;
