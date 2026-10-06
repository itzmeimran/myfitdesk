-- Resume event dispatch after operational rollback; do not rerun the migration.
begin;
alter table public.whatsapp_messages enable trigger whatsapp_queue_insert_wake;
alter table public.whatsapp_messages enable trigger whatsapp_queue_update_wake;
alter table public.whatsapp_messages enable trigger whatsapp_queue_delete_wake;
alter table public.bulk_communication_runs enable trigger whatsapp_campaign_wake;
alter table public.owner_whatsapp_automation_settings enable trigger whatsapp_owner_settings_wake;
alter table public.whatsapp_credit_balances enable trigger whatsapp_owner_credit_wake;
select cron.schedule('drain-whatsapp-queue','0 0 1 1 *','select app.dispatch_whatsapp_work(''queue'');');
select cron.schedule('process-whatsapp-scheduled-campaigns','0 0 1 1 *','select app.dispatch_whatsapp_work(''campaigns'');');
select cron.schedule('discover-owner-whatsapp-notifications','0 0 1 1 *','select app.dispatch_whatsapp_work(''owners'');');
select cron.alter_job(jobid, active := true) from cron.job where jobname='recover-whatsapp-dispatch';
-- Reconcile settings created/edited while their triggers were disabled.
insert into app.whatsapp_owner_due(organization_id,daily_at,credit_at)
  select organization_id,app.whatsapp_owner_daily_at(organization_id),clock_timestamp()
  from public.owner_whatsapp_automation_settings
on conflict (organization_id) do update set daily_at=excluded.daily_at,credit_at=excluded.credit_at,
  generation=whatsapp_owner_due.generation+1;
delete from app.whatsapp_owner_due d where not exists (
  select 1 from public.owner_whatsapp_automation_settings s where s.organization_id=d.organization_id);
update app.whatsapp_dispatch set wake_at=null;
select app.recover_whatsapp_dispatch();
commit;
