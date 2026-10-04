-- Run on BOTH projects (dev pgedlnxuuelmtpmbkdwm and prod clbphruocsqsmklmrloq).
-- Puts every gym's owner daily brief back on 06:00 IST. Idempotent.
--
-- Why this exists: daily_brief_time is a stored per-gym value, so the column
-- default (06:00, migration 20261001065427) never corrects rows that already
-- exist. Prod was left on 14:00 by schedule_prod_owner_brief_test.sql (the
-- Oct 1 test) and dev was still on the original 08:00 default.
update public.owner_whatsapp_automation_settings
set daily_brief_time = time '06:00'
where daily_brief_time <> time '06:00';

-- Expect zero rows with a different time, and the default at 06:00.
select count(*) filter (where daily_brief_time <> time '06:00') as not_at_0600,
       count(*) as gyms
from public.owner_whatsapp_automation_settings;
