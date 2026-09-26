-- 0088 — the two daily WhatsApp/housekeeping cron jobs were scheduled in UTC
-- clock time while being read by everyone (this app's own docs, the
-- Automations tab's "Next scan" line, the gym owner) as IST.
--
-- `cron.timezone` on this managed Postgres is `GMT` and is a
-- `PGC_POSTMASTER` GUC — confirmed live: `alter database postgres set
-- cron.timezone = 'Asia/Kolkata'` fails with `55P02: parameter
-- "cron.timezone" cannot be changed without restarting the server`, which
-- isn't available on this project. So every `cron.schedule(...)` time in
-- this app must be written as its UTC-equivalent instant, not as the IST
-- hour it's meant to represent.
--
-- `discover-whatsapp-reminders` was `'0 4 * * *'` — 4:00 UTC, i.e. **9:30am
-- IST**, not 4:00am IST. Confirmed live: at 07:03 IST on 2026-09-26 the job
-- had never run (`cron.job_run_details` empty for it) because it genuinely
-- wasn't due until 09:30 IST — 2.5 hours later than the "4:00 am" a gym
-- owner reads on the Automations tab. Fixed to `'30 22 * * *'` (22:30 UTC =
-- 04:00 IST the next calendar day in UTC terms, but every day at 4am in the
-- timezone every gym in this app actually operates in).
--
-- `prune-cron-job-run-details` gets the same treatment for consistency —
-- `'0 3 * * *'` (3:00 UTC = 8:30am IST) -> `'30 21 * * *'` (21:30 UTC =
-- 3:00am IST). Purely a housekeeping job with no user-facing timing, but
-- "make sure all the timings are in IST" applies to every cron in this
-- project, not just the one that happened to be visible on a screen.
--
-- The per-minute jobs (`process-whatsapp-scheduled-campaigns`,
-- `drain-whatsapp-queue`) and the 15-minute `expire-stale-platform-payments`
-- need no change — a schedule with no hour/day component means the same
-- instant in every timezone.
--
-- src/features/whatsapp/cron-schedule.ts's `WHATSAPP_REMINDERS_CRON_UTC`
-- constant was updated alongside this migration to `{ hour: 22, minute: 30 }`
-- so the Automations tab's "Next scan" line agrees with what actually fires;
-- its `formatDateTime`/`TemplatesTab.tsx`'s equivalent were also fixed to
-- pass an explicit `timeZone: "Asia/Kolkata"` to `toLocaleString` — without
-- it, a Server Component running on Vercel (UTC) formats "en-IN" style
-- (date order, comma placement) but at the *server's* clock time, not IST,
-- which is the second half of what made "4:00 am" appear on screen for an
-- instant that was actually 9:30am IST.

select cron.schedule(
  'discover-whatsapp-reminders',
  '30 22 * * *',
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

select cron.schedule(
  'prune-cron-job-run-details',
  '30 21 * * *',
  $cron$select app.prune_cron_job_run_details(7);$cron$
);
