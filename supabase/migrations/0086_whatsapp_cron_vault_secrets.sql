-- 0086 — Point the three WhatsApp pg_cron jobs at Supabase Vault instead of
-- `current_setting('app.settings.*', true)`.
--
-- `ALTER DATABASE postgres SET app.settings.cron_secret = '...'` (0085's own
-- documented manual step) fails with `42501: permission denied to set
-- parameter` on Supabase's managed Postgres — the `postgres` role you get in
-- the SQL Editor does not own the `postgres` database (Supabase's own
-- `supabase_admin` role does), and only the owner/a superuser can set a
-- database-level default. This is a platform limitation, not something a
-- migration or app code can route around by trying harder.
--
-- Supabase's own documented fix for exactly this — a pg_cron job that needs a
-- secret — is Vault (`supabase_vault`, already installed on this project:
-- confirmed via list_extensions, schema `vault`, version 0.3.1). A secret
-- stored with `vault.create_secret()` is readable back only via
-- `vault.decrypted_secrets`, which only postgres/service-role-equivalent
-- sessions can query (RLS restricts it) — pg_cron's own job execution runs
-- with exactly that authority, which is what makes reading it inline in the
-- job's own SQL body safe.
--
-- This migration only changes HOW the three jobs read the secret/base-url —
-- everything else about them (schedule, target route, request shape,
-- timeout) is byte-identical to 0085. cron.schedule() upserts by job name, so
-- re-running it here updates the existing jobs in place rather than creating
-- duplicates.

select cron.schedule(
  'process-whatsapp-scheduled-campaigns',
  '* * * * *',
  $cron$
  select net.http_post(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-campaigns',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      ),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

select cron.schedule(
  'drain-whatsapp-queue',
  '* * * * *',
  $cron$
  select net.http_post(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-queue',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      ),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

select cron.schedule(
  'discover-whatsapp-reminders',
  '0 4 * * *',
  $cron$
  select net.http_post(
    url := coalesce(
      (select decrypted_secret from vault.decrypted_secrets where name = 'myfitdesk_base_url'),
      'https://myfitdesk.vercel.app'
    ) || '/api/cron/whatsapp-reminders',
    headers := jsonb_build_object(
      'Authorization', 'Bearer ' || coalesce(
        (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret'),
        ''
      ),
      'Content-Type', 'application/json'
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 25000
  );
  $cron$
);

-- *** MANUAL STEP, NOT DONE BY THIS MIGRATION — run once in the Supabase SQL
-- Editor, never committed to git (these are real secret values): ***
--
--   select vault.create_secret('<the exact value of Vercel''s CRON_SECRET env var>', 'cron_secret');
--   select vault.create_secret('https://myfitdesk.vercel.app', 'myfitdesk_base_url');
--
-- Until 'cron_secret' exists in Vault, all three jobs still run on schedule
-- but their HTTP calls carry a blank bearer token, so the target routes
-- correctly answer 401 and do nothing — inert, not a security gap, exactly
-- as documented for the (now-abandoned) ALTER DATABASE approach in 0085.
--
-- To change a value later (e.g. rotating CRON_SECRET), don't re-run
-- create_secret with the same name — it errors on a duplicate name. Instead:
--   select vault.update_secret(id, '<new value>') from vault.secrets where name = 'cron_secret';
