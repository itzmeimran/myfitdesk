-- IST is the application timezone; timestamps continue to be stored as UTC.
update public.organizations set default_timezone = 'Asia/Kolkata' where default_timezone <> 'Asia/Kolkata';
update public.branches set timezone = 'Asia/Kolkata' where timezone <> 'Asia/Kolkata';
alter table public.organizations alter column default_timezone set default 'Asia/Kolkata';
alter table public.branches alter column timezone set default 'Asia/Kolkata';
alter table public.organizations add constraint organizations_ist_timezone_check check (default_timezone = 'Asia/Kolkata');
alter table public.branches add constraint branches_ist_timezone_check check (timezone = 'Asia/Kolkata');

-- Allow afternoon tests as well as the permanent morning delivery time.
alter table public.owner_whatsapp_automation_settings drop constraint if exists owner_whatsapp_daily_brief_time_check;
alter table public.owner_whatsapp_automation_settings add constraint owner_whatsapp_daily_brief_time_check
  check (daily_brief_time >= time '00:00' and daily_brief_time < time '24:00');
alter table public.owner_whatsapp_automation_settings alter column daily_brief_time set default '06:00:00';

-- Reassert GET: the live per-minute jobs had regressed to POST (HTTP 405).
select cron.schedule('drain-whatsapp-queue', '* * * * *', $cron$
select net.http_get(
  url := coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'), 'https://myfitdesk.vercel.app') || '/api/cron/whatsapp-queue',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), '')),
  timeout_milliseconds := 25000
);
$cron$);
select cron.schedule('process-whatsapp-scheduled-campaigns', '* * * * *', $cron$
select net.http_get(
  url := coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'), 'https://myfitdesk.vercel.app') || '/api/cron/whatsapp-campaigns',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), '')),
  timeout_milliseconds := 25000
);
$cron$);

-- Check each minute so arbitrary IST delivery times do not wait 15 minutes.
select cron.schedule('discover-owner-whatsapp-notifications', '* * * * *', $cron$
select net.http_get(
  url := coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'), 'https://myfitdesk.vercel.app') || '/api/cron/owner-whatsapp-automations',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), '')),
  timeout_milliseconds := 25000
);
$cron$);
