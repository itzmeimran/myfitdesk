-- Operational rollback to the previous HTTP polling architecture.
-- Keep tables/RPCs/indexes and migration history intact. Deployments using the
-- new campaign/statistics RPCs remain compatible. No queue/history is deleted.
begin;
alter table public.whatsapp_messages disable trigger whatsapp_queue_insert_wake;
alter table public.whatsapp_messages disable trigger whatsapp_queue_update_wake;
alter table public.whatsapp_messages disable trigger whatsapp_queue_delete_wake;
alter table public.bulk_communication_runs disable trigger whatsapp_campaign_wake;
alter table public.owner_whatsapp_automation_settings disable trigger whatsapp_owner_settings_wake;
alter table public.whatsapp_credit_balances disable trigger whatsapp_owner_credit_wake;
select cron.alter_job(jobid, active := false) from cron.job where jobname='recover-whatsapp-dispatch';

do $$
declare lane text; path text; job_name text;
begin
  foreach lane in array array['queue','campaigns','owners'] loop
    path := case lane when 'queue' then '/api/cron/whatsapp-queue'
      when 'campaigns' then '/api/cron/whatsapp-campaigns'
      else '/api/cron/owner-whatsapp-automations?full_scan=1' end;
    job_name := case lane when 'queue' then 'drain-whatsapp-queue'
      when 'campaigns' then 'process-whatsapp-scheduled-campaigns'
      else 'discover-owner-whatsapp-notifications' end;
    perform cron.schedule(job_name, '* * * * *', format($cron$
      select net.http_get(
        url := (select case rtrim(decrypted_secret,'/') when 'https://myfitdesk.app'
          then 'https://www.myfitdesk.app' else rtrim(decrypted_secret,'/') end
          from vault.decrypted_secrets where name='myfitdesk_base_url') || %L,
        headers := jsonb_build_object('Authorization','Bearer ' ||
          (select decrypted_secret from vault.decrypted_secrets where name='cron_secret'))
          || coalesce((select jsonb_build_object('x-vercel-protection-bypass',decrypted_secret)
            from vault.decrypted_secrets where name='vercel_protection_bypass'),'{}'::jsonb),
        timeout_milliseconds := 310000);
    $cron$, path));
    perform cron.alter_job((select jobid from cron.job where jobname=job_name), active := true);
  end loop;
end $$;
commit;
