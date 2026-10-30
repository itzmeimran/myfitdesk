-- Read-only. Run on PRODUCTION after prod_0121_0154_APPLY.sql. Every row should say ok = true.
with n as (
 select p.proname nm from pg_proc p join pg_namespace s on s.oid=p.pronamespace where s.nspname in ('public','app')
 union select table_name from information_schema.tables where table_schema in ('public','app')
 union select table_name||'.'||column_name from information_schema.columns where table_schema in ('public','app')
 union select indexname from pg_indexes where schemaname in ('public','app'))
select m, ok from (values
('0121', 'biometric_devices' in (select nm from n)),
('0122', 'biometric_enrollment_ids' in (select nm from n)),
('0123', 'biometric_device_history' in (select nm from n)),
('0125', 'list_device_id_candidates' in (select nm from n)),
('0126', 'biometric_devices.users_synced_at' in (select nm from n)),
('0127', 'prepare_device_for_enrollment' in (select nm from n)),
('0128', 'signal_device_desk' in (select nm from n)),
('0130', 'biometric_member_archive_sync' in (select nm from n)),
('0131', 'biometric_devices.push_dialect' in (select nm from n)),
('0132', 'member_door_window' in (select nm from n)),
('0133', 'biometric_relay_requests' in (select nm from n)),
('0134', 'biometric_device_enrollments' in (select nm from n)),
('0135', 'biometric_inventory_reads' in (select nm from n)),
('0136', 'biometric_device_commands.handback_authorized_at' in (select nm from n)),
('0137', 'biometric_validity_supported' in (select nm from n)),
('0138', 'biometric_removal_checks' in (select nm from n)),
('0139', 'biometric_command_text_for' in (select nm from n)),
('0140', 'retry_stale_biometric_enrollment' in (select nm from n)),
('0141', 'biometric_credential_of' in (select nm from n)),
('0144', 'biometric_existing_credential_target_ready' in (select nm from n)),
('0146', 'biometric_validity_trials' in (select nm from n)),
('0147', 'reject_paused_fingerprint_enrollment' in (select nm from n)),
('0148', 'biometric_fingerprint_trials' in (select nm from n)),
('0149', 'biometric_name_trials' in (select nm from n)),
('0150 card function accepts letter IDs', coalesce((select pg_get_functiondef(p.oid) like '%Device removal is still finishing%' from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname='queue_card_enrollment' limit 1), false)),
('0151', 'complete_biometric_command_before_install' in (select nm from n)),
('0152', 'biometric_batch_trials' in (select nm from n)),
('0153', 'biometric_device_report_offline' in (select nm from n)),
('0154', 'refresh_biometric_inventories' in (select nm from n)),
('0154 job', exists(select 1 from cron.job where jobname='refresh-biometric-inventories' and active)),
('anon cannot run the refresh', not has_function_privilege('anon','app.refresh_biometric_inventories()','execute')),
('authenticated cannot run the refresh', not has_function_privilege('authenticated','app.refresh_biometric_inventories()','execute'))
) v(m, ok) order by m;
