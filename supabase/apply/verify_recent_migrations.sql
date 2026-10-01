-- verify_recent_migrations.sql
--
-- READ-ONLY. Paste into the Supabase SQL Editor of EACH project (dev
-- pgedlnxuuelmtpmbkdwm and Prod clbphruocsqsmklmrloq) and Run. Compare the two
-- outputs: they should be identical. It changes nothing.
--
-- Covers 0088 -> 0093 plus the four timestamp-named migrations:
--   20260927074316_owner_whatsapp_automation
--   20260930061928_payment_workflow_hardening
--   20260930125138_staff_branch_payment_receipt_visibility
--   20260930160000_payment_correction_notifications
--
-- Why not `list_migrations`: many migrations here were applied by pasting SQL
-- into the editor, which leaves no tracking row, so that list under-reports.
-- This checks the objects themselves (columns, functions, policies, grants).
--
-- Every row is PASS or FAIL; FAIL rows sort to the top. The last row is the
-- tally. For the exhaustive all-migrations check, run `npm run check:migrations`
-- and paste supabase/apply/check_migrations_landed.sql instead (large).
--
-- Privilege checks (anon = false) matter: locking a function down needs BOTH
-- `revoke ... from public` and `from anon`, and a missed one reads "applied"
-- while staying callable.

with checks(migration, what, ok) as (
  values
  -- ── 0088: cron schedules written as UTC equivalents of the IST times ──────
  ('0088', 'cron discover-whatsapp-reminders = 30 22 * * * (04:00 IST)',
     (select schedule = '30 22 * * *' from cron.job where jobname = 'discover-whatsapp-reminders')),
  ('0088', 'cron prune-cron-job-run-details = 30 21 * * *',
     (select schedule = '30 21 * * *' from cron.job where jobname = 'prune-cron-job-run-details')),
  ('0085', 'cron drain-whatsapp-queue runs every minute and is active',
     (select schedule = '* * * * *' and active from cron.job where jobname = 'drain-whatsapp-queue')),
  ('0085', 'cron process-whatsapp-scheduled-campaigns runs every minute and is active',
     (select schedule = '* * * * *' and active from cron.job where jobname = 'process-whatsapp-scheduled-campaigns')),
  ('0086', 'vault has cron_secret and myfitdesk_base_url',
     (select count(*) = 2 from vault.secrets where name in ('cron_secret', 'myfitdesk_base_url'))),

  -- ── 0089: team access / WhatsApp OTP ──────────────────────────────────────
  ('0089', 'staff_memberships has access_status, invited_at, invitation_message_id, activated_at',
     (select count(*) = 4 from information_schema.columns
       where table_schema = 'public' and table_name = 'staff_memberships'
         and column_name in ('access_status', 'invited_at', 'invitation_message_id', 'activated_at'))),
  ('0089', 'staff_memberships_access_status_check exists',
     exists (select 1 from pg_constraint where conname = 'staff_memberships_access_status_check')),
  ('0089', 'trigger enforce_staff_phone_identity exists',
     exists (select 1 from pg_trigger where tgname = 'enforce_staff_phone_identity' and not tgisinternal)),
  ('0089', 'auth_otp_codes table exists',
     to_regclass('public.auth_otp_codes') is not null),
  ('0089', 'auth_otp_codes unreadable by anon/authenticated (service_role only)',
     coalesce(not has_table_privilege('anon', 'public.auth_otp_codes', 'select')
          and not has_table_privilege('authenticated', 'public.auth_otp_codes', 'select')
          and has_table_privilege('service_role', 'public.auth_otp_codes', 'select'), false)),
  ('0089', 'issue_auth_otp: anon=false, service_role=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.issue_auth_otp(uuid,text,text,timestamptz,integer)'), 'execute')
          and has_function_privilege('service_role', to_regprocedure('public.issue_auth_otp(uuid,text,text,timestamptz,integer)'), 'execute'), false)),
  ('0089', 'record_auth_otp_failure: anon=false, service_role=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.record_auth_otp_failure(uuid)'), 'execute')
          and has_function_privilege('service_role', to_regprocedure('public.record_auth_otp_failure(uuid)'), 'execute'), false)),

  -- ── 0091 / 0092 / 0093 ────────────────────────────────────────────────────
  ('0091', 'policy whatsapp_messages_update exists',
     exists (select 1 from pg_policies where schemaname = 'public' and tablename = 'whatsapp_messages' and policyname = 'whatsapp_messages_update')),
  ('0092', 'whatsapp_messages_reminder_offset_check allows 0 (range -60..60)',
     coalesce((select pg_get_constraintdef(oid) like '%-60%' and pg_get_constraintdef(oid) like '%60%'
                 from pg_constraint where conname = 'whatsapp_messages_reminder_offset_check'), false)),
  ('0093', 'subscription_paid_minor exists, anon=false, authenticated=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.subscription_paid_minor(uuid)'), 'execute')
          and has_function_privilege('authenticated', to_regprocedure('public.subscription_paid_minor(uuid)'), 'execute'), false)),

  -- ── 20260927074316_owner_whatsapp_automation ──────────────────────────────
  ('20260927 owner automation', 'whatsapp_messages has the 7 owner-notification columns',
     (select count(*) = 7 from information_schema.columns
       where table_schema = 'public' and table_name = 'whatsapp_messages'
         and column_name in ('recipient_user_id', 'recipient_role', 'notification_type',
                             'scheduled_for', 'idempotency_key', 'deep_link', 'web_fallback_url'))),
  ('20260927 owner automation', 'owner_whatsapp_automation_settings and owner_activity_state exist',
     to_regclass('public.owner_whatsapp_automation_settings') is not null
       and to_regclass('public.owner_activity_state') is not null),
  ('20260927 owner automation', 'unique index whatsapp_messages_owner_idempotency_uq exists',
     exists (select 1 from pg_indexes where indexname = 'whatsapp_messages_owner_idempotency_uq')),
  ('20260927 owner automation', 'enqueue_owner_whatsapp_notifications: anon=false, authenticated=false, service_role=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.enqueue_owner_whatsapp_notifications(jsonb)'), 'execute')
          and not has_function_privilege('authenticated', to_regprocedure('public.enqueue_owner_whatsapp_notifications(jsonb)'), 'execute')
          and has_function_privilege('service_role', to_regprocedure('public.enqueue_owner_whatsapp_notifications(jsonb)'), 'execute'), false)),
  ('20260927 owner automation', 'claim_whatsapp_queue_batch: anon=false, authenticated=false, service_role=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)'), 'execute')
          and not has_function_privilege('authenticated', to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)'), 'execute')
          and has_function_privilege('service_role', to_regprocedure('public.claim_whatsapp_queue_batch(integer,integer)'), 'execute'), false)),
  ('20260927 owner automation', 'whatsapp_platform_status has the 3 owner-scan columns',
     (select count(*) = 3 from information_schema.columns
       where table_schema = 'public' and table_name = 'whatsapp_platform_status'
         and column_name in ('last_owner_notification_scan_at', 'last_owner_notification_queued', 'last_owner_notification_skipped'))),

  -- ── 20260930061928_payment_workflow_hardening ─────────────────────────────
  ('20260930 payment hardening', 'payments has note, idempotency_key, duplicate_override, edit/void audit columns (9)',
     (select count(*) = 9 from information_schema.columns
       where table_schema = 'public' and table_name = 'payments'
         and column_name in ('note', 'idempotency_key', 'duplicate_override', 'edit_reason', 'edited_by',
                             'edited_at', 'void_reason', 'voided_by', 'voided_at'))),
  ('20260930 payment hardening', 'staff_memberships has can_record/can_edit/can_void_payments',
     (select count(*) = 3 from information_schema.columns
       where table_schema = 'public' and table_name = 'staff_memberships'
         and column_name in ('can_record_payments', 'can_edit_payments', 'can_void_payments'))),
  ('20260930 payment hardening', 'app.can_record/edit/void_payments exist, anon=false',
     coalesce((select count(*) = 3 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
                where n.nspname = 'app' and p.proname in ('can_record_payments', 'can_edit_payments', 'can_void_payments')
                  and not has_function_privilege('anon', p.oid, 'execute')), false)),
  ('20260930 payment hardening', 'unique index payments_org_idempotency_uq exists',
     exists (select 1 from pg_indexes where indexname = 'payments_org_idempotency_uq')),
  ('20260930 payment hardening', 'trigger guard_recent_duplicate_payment exists',
     exists (select 1 from pg_trigger where tgname = 'guard_recent_duplicate_payment' and not tgisinternal)),
  ('20260930 payment hardening', 'payments_status/method/void_metadata checks exist',
     (select count(*) = 3 from pg_constraint
       where conname in ('payments_status_check', 'payments_method_check', 'payments_void_metadata_check'))),
  ('20260930 payment hardening', 'audit_log has actor_role',
     exists (select 1 from information_schema.columns
              where table_schema = 'public' and table_name = 'audit_log' and column_name = 'actor_role')),
  ('20260930 payment hardening', 'edit_recorded_payment: anon=false, authenticated=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.edit_recorded_payment(uuid,bigint,text,timestamptz,text,text,text)'), 'execute')
          and has_function_privilege('authenticated', to_regprocedure('public.edit_recorded_payment(uuid,bigint,text,timestamptz,text,text,text)'), 'execute'), false)),
  ('20260930 payment hardening', 'void_recorded_payment: anon=false, authenticated=true',
     coalesce(not has_function_privilege('anon', to_regprocedure('public.void_recorded_payment(uuid,text)'), 'execute')
          and has_function_privilege('authenticated', to_regprocedure('public.void_recorded_payment(uuid,text)'), 'execute'), false)),

  -- ── 20260930125138_staff_branch_payment_receipt_visibility ────────────────
  ('20260930 receipt visibility', 'payments_select is branch-scoped (mentions branch_id)',
     coalesce((select pg_get_expr(polqual, polrelid) like '%branch_id%' from pg_policy where polname = 'payments_select' limit 1), false)),

  -- ── 20260930160000_payment_correction_notifications ───────────────────────
  ('20260930 payment notifications', 'notifications_select hides payment_edited / payment_voided from non-owners',
     coalesce((select pg_get_expr(polqual, polrelid) like '%payment_edited%'
                   and pg_get_expr(polqual, polrelid) like '%payment_voided%'
                 from pg_policy where polname = 'notifications_select' limit 1), false))
),
results as (
  select migration, what,
         case when coalesce(ok, false) then 'PASS' else 'FAIL' end as status
  from checks
)
select migration, what, status
from (
  select 0 as grp, migration, what, status from results
  union all
  select 1, 'TOTAL', 'checks passed',
         count(*) filter (where status = 'PASS') || ' / ' || count(*)
  from results
) r
order by grp, (status = 'PASS'), migration;

-- ── 0090 (data backfill, not schema) — informational, run separately ────────
-- Owners whose own phone is still empty although the gym has a contact phone.
-- A few rows can legitimately remain: the backfill skips any number shared by
-- two different owner identities. Zero rows is the clean result.
--
-- select s.id, s.organization_id, o.contact_phone
-- from public.staff_memberships s
-- join public.organizations o on o.id = s.organization_id
-- where s.role = 'owner' and s.phone_e164 is null and o.contact_phone is not null;
