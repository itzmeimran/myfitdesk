-- Protected dev deployments need an automation bypass header in addition to CRON_SECRET.
-- The optional token stays in Vault; production does not need a bypass token.
select cron.schedule('drain-whatsapp-queue', '* * * * *', $cron$
select net.http_get(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url') || '/api/cron/whatsapp-queue',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), ''))
    || coalesce((select jsonb_build_object('x-vercel-protection-bypass', decrypted_secret)
      from vault.decrypted_secrets where name = 'vercel_protection_bypass' and length(trim(decrypted_secret)) > 0), '{}'::jsonb),
  timeout_milliseconds := 25000
);
$cron$);
select cron.schedule('process-whatsapp-scheduled-campaigns', '* * * * *', $cron$
select net.http_get(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url') || '/api/cron/whatsapp-campaigns',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), ''))
    || coalesce((select jsonb_build_object('x-vercel-protection-bypass', decrypted_secret)
      from vault.decrypted_secrets where name = 'vercel_protection_bypass' and length(trim(decrypted_secret)) > 0), '{}'::jsonb),
  timeout_milliseconds := 25000
);
$cron$);

-- Check each minute so arbitrary IST delivery times do not wait 15 minutes.
select cron.schedule('discover-owner-whatsapp-notifications', '* * * * *', $cron$
select net.http_get(
  url := (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url') || '/api/cron/owner-whatsapp-automations',
  headers := jsonb_build_object('Authorization', 'Bearer ' || coalesce((select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'), ''))
    || coalesce((select jsonb_build_object('x-vercel-protection-bypass', decrypted_secret)
      from vault.decrypted_secrets where name = 'vercel_protection_bypass' and length(trim(decrypted_secret)) > 0), '{}'::jsonb),
  timeout_milliseconds := 25000
);
$cron$);
