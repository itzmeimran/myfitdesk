-- ===========================================================================
-- VERIFY: migration 0092 (allow a WhatsApp reminder on the expiry day itself)
--
-- Run this in the Supabase SQL Editor AFTER 0092_combined.sql.
--
-- Every section here is READ-ONLY except section 3, which inserts and then
-- immediately deletes one disposable test row inside a transaction it always
-- rolls back -- nothing is left behind either way.
--
-- Read the first result set: every row must say PASS.
-- ===========================================================================

-- ── 1. The constraint itself now allows 0 ──────────────────────────────────
with con as (
  select conname, pg_get_constraintdef(oid) as def
    from pg_constraint
   where conrelid = 'public.whatsapp_messages'::regclass
     and conname = 'whatsapp_messages_reminder_offset_check'
),
checks as (
  select 1 as ord,
         'whatsapp_messages_reminder_offset_check exists' as check_name,
         exists (select 1 from con) as ok,
         'the constraint this migration rewrites' as detail

  union all select 2,
         'the definition no longer excludes 0',
         exists (select 1 from con where def not ilike '%<> 0%' and def not ilike '%!= 0%'),
         'was "between -60 and 60 and reminder_offset_days <> 0" before 0092'

  union all select 3,
         'the definition still bounds the range to +/-60',
         exists (select 1 from con where def ilike '%-60%' and def ilike '%60%'),
         '0092 only removes the <> 0 exclusion, the +/-60 bound is unchanged'
)
select case when ok then 'PASS' else '*** FAIL ***' end as result,
       check_name,
       detail
  from checks
 order by ord;

-- ── 2. Informational: the constraint's live definition ─────────────────────
select conname, pg_get_constraintdef(oid) as definition
  from pg_constraint
 where conrelid = 'public.whatsapp_messages'::regclass
   and conname = 'whatsapp_messages_reminder_offset_check';

-- ── 3. The real behavioural check: a real insert with offset 0 ─────────────
-- The SQL Editor runs as a superuser, so this alone would not prove RLS
-- lets an owner/staff session do the same insert -- it only proves the
-- CHECK constraint itself no longer refuses 0. That is the specific thing
-- 0092 changes; RLS on whatsapp_messages is untouched by this migration.
begin;

do $$
declare
  v_org uuid;
begin
  select id into v_org from public.organizations limit 1;
  if v_org is null then
    raise notice 'INCONCLUSIVE -- no organization row to test an insert against';
    return;
  end if;

  insert into public.whatsapp_messages (
    organization_id, phone_number_e164, direction, message_type, status,
    category, origin, template_name, reminder_due_date, reminder_offset_days
  ) values (
    v_org, '+910000000000', 'outbound', 'template', 'queued',
    'utility', 'cron_reminder', 'migration-0092-verify-probe',
    current_date, 0
  );

  raise notice 'PASS -- a row with reminder_offset_days = 0 was accepted';
exception
  when check_violation then
    raise notice '*** FAIL *** -- reminder_offset_days = 0 is still refused: %', sqlerrm;
end $$;

rollback;
