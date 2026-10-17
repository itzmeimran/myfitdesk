-- Read-only verification. Run in the explicitly selected project after 0117.
select 'tracking tables have RLS' as check_name,bool_and(relrowsecurity) as passed
from pg_class where oid in ('public.expiry_reminders'::regclass,'public.expiry_reminder_events'::regclass,'public.expiry_reminder_settings'::regclass);
select 'authenticated cannot write tracking tables directly' as check_name,
not has_table_privilege('authenticated','public.expiry_reminders','INSERT,UPDATE,DELETE')
and not has_table_privilege('authenticated','public.expiry_reminder_events','INSERT,UPDATE,DELETE') as passed;
select 'anonymous cannot read tracking tables' as check_name,
not has_table_privilege('anon','public.expiry_reminders','SELECT') as passed;
select 'dashboard view respects RLS' as check_name,coalesce('security_invoker=true'=any(reloptions),false) as passed
from pg_class where oid='public.expiry_reminder_dashboard'::regclass;
select 'public RPCs use invoker security' as check_name,count(*)=4 and bool_and(not prosecdef) as passed
from pg_proc where pronamespace='public'::regnamespace and proname in ('act_on_expiry_reminder','set_expiry_reminder_schedule','list_expiry_reminders','expiry_reminder_timeline');
select 'anonymous cannot mutate reminders' as check_name,
not has_function_privilege('anon','public.act_on_expiry_reminder(uuid,text,integer,text,timestamptz)','EXECUTE') as passed;
select 'dispatch authorization is service only' as check_name,
has_function_privilege('service_role','public.expiry_reminder_dispatch_allowed(uuid,uuid,date,integer)','EXECUTE')
and not has_function_privilege('authenticated','public.expiry_reminder_dispatch_allowed(uuid,uuid,date,integer)','EXECUTE') as passed;
select 'all five integration triggers installed' as check_name,count(*)=5 as passed from pg_trigger where not tgisinternal
and tgname in ('sync_expiry_subscription','sync_expiry_member','track_expiry_whatsapp','claim_expiry_whatsapp','guard_whatsapp_delivery_evidence');
select 'stage identity is unique' as check_name,exists(select 1 from pg_constraint
where conrelid='public.expiry_reminders'::regclass and contype='u' and pg_get_constraintdef(oid) like '%subscription_id, reminder_type, expiry_date, scheduled_date%') as passed;
select 'no duplicate stage identities' as check_name,not exists(select 1 from public.expiry_reminders
group by subscription_id,reminder_type,expiry_date,scheduled_date having count(*)>1) as passed;
select 'delivery confirmation column installed' as check_name,exists(select 1 from information_schema.columns
where table_schema='public' and table_name='whatsapp_messages' and column_name='sent_confirmed_at') as passed;
select 'realtime installed' as check_name,count(*)=2 as passed from pg_publication_tables
where pubname='supabase_realtime' and schemaname='public' and tablename in ('expiry_reminders','expiry_reminder_settings');
