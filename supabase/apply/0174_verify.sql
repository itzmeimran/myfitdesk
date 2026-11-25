-- Read-only verification for 0174_index_whatsapp_contact_preference_updated_by.sql.
select
  case when exists (
    select 1
    from pg_index i
    join pg_class c on c.oid = i.indexrelid
    join pg_class t on t.oid = i.indrelid
    join pg_namespace n on n.oid = t.relnamespace
    where n.nspname = 'public'
      and t.relname = 'whatsapp_contact_preferences'
      and c.relname = 'whatsapp_contact_preferences_updated_by_idx'
      and i.indisvalid
      and pg_get_expr(i.indpred, i.indrelid) = '(updated_by IS NOT NULL)'
  ) then 'PASS' else 'FAIL' end as updated_by_index;
