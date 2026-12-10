select exists (
  select 1 from information_schema.columns
  where table_schema = 'public' and table_name = 'whatsapp_integrations'
    and column_name = 'welcome_enabled' and is_nullable = 'NO'
    and column_default = 'true'
) as welcome_defaults_on,
exists (
  select 1 from pg_trigger
  where tgrelid = 'public.whatsapp_credit_transactions'::regclass
    and tgfoid = 'app.require_enabled_automation_for_whatsapp_debit()'::regprocedure
    and tgenabled in ('O', 'A')
    and pg_get_functiondef(tgfoid) like '%i.welcome_enabled%'
) as debit_guard_enabled;
