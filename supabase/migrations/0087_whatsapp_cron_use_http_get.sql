-- 0087 — The three WhatsApp cron jobs must call GET, not POST.
--
-- Every cron route in this app (`/api/cron/reminders`, `/api/cron/whatsapp-queue`,
-- the new `/api/cron/whatsapp-campaigns`, etc.) only exports a GET handler —
-- that's the convention Vercel Cron itself uses, and 0085/0086 never changed
-- the routes, only where they're called from. But 0085's `cron.schedule`
-- calls used `net.http_post`, so every real invocation was hitting a route
-- that doesn't accept POST at all.
--
-- Confirmed against pg_net's own response log (net._http_response), not
-- assumed: drain-whatsapp-queue was getting a real 405 Method Not Allowed on
-- every tick. Switched to `net.http_get`, which needs no route code changes —
-- these routes were always GET-only and correct; only the caller was wrong.
select cron.schedule(
  'process-whatsapp-scheduled-campaigns',
  '* * * * *',
  $cron$
  select net.http_get(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-campaigns',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      )
    ),
    timeout_milliseconds := 25000
  );
  $cron$
);

select cron.schedule(
  'drain-whatsapp-queue',
  '* * * * *',
  $cron$
  select net.http_get(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-queue',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      )
    ),
    timeout_milliseconds := 25000
  );
  $cron$
);

select cron.schedule(
  'discover-whatsapp-reminders',
  '0 4 * * *',
  $cron$
  select net.http_get(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      )
    ),
    timeout_milliseconds := 25000
  );
  $cron$
);
