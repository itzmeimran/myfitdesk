<!-- BEGIN:nextjs-agent-rules -->

# This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Environment mapping

The user confirmed these mappings on 2026-10-01:

| Environment | Supabase project reference | Canonical application URL |
| --- | --- | --- |
| Dev | `pgedlnxuuelmtpmbkdwm` | `https://dev.myfitdesk.app` |
| Production | `clbphruocsqsmklmrloq` | `https://myfitdesk.app` |

- Pass the intended Supabase project reference explicitly for database work. The repository's CLI link targets dev; production uses a different database.
- Use these custom domains for environment configuration and verification instead of generated Vercel deployment or branch URLs.
- Production's apex domain redirects to `https://www.myfitdesk.app`. Supabase's `myfitdesk_base_url` must use that direct URL for cron requests, because following the cross-host redirect drops the Authorization header.
- Dev cron requests need the existing Vercel automation bypass token from Vault (`vercel_protection_bypass`) in the `x-vercel-protection-bypass` header. Keep token values out of source control and logs.
- The application's dates, displays and wall-clock schedules use IST (`Asia/Kolkata`). Store timestamp instants in UTC.

## Supabase migration naming

The user confirmed on 2026-10-01 that this repository uses serial migration numbers, not timestamp filenames.

- Before creating a migration, inspect both `supabase/migrations` and `supabase/apply` for the latest assigned serial number. Use the next unused four-digit number followed by a descriptive snake_case name, such as `0095_platform_autopay.sql`.
- `0094` is already assigned to staff branch payment receipt visibility in the apply scripts. Do not reuse it for another change.
- `0095` and `0096` are assigned to owner platform AutoPay and its current-price renewal policy. Inspect migrations and apply scripts again before allocating further numbers.
- `0097` is assigned to half-yearly platform AutoPay (monthly interval 6). Do not reuse it; leave already-applied 0095/0096 unchanged.
- `0098` is assigned to platform AutoPay service-role schema permissions. Inspect migrations and apply scripts before allocating further numbers.
- `0101` is assigned to event-driven platform AutoPay dispatch and idle timer shutdown. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0105` is assigned to the personal WhatsApp History page-size preference. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0104` is assigned to atomic initial membership/payment recording. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0107` is assigned to granting `USAGE` on schema `app` to `authenticated` (fixes 42501 on paid Add Member where 0001's revoke is still in force). Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0108` is assigned to WhatsApp event dispatch, due-time scheduling, atomic campaign expansion and RLS-scoped monthly statistics. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0109` is assigned to inventory integrity, linked returns, batch allocations and dashboard statistics. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0110` is assigned to product-sale invoices and multi-line sales (`inventory_invoices`, `record_inventory_invoice`, invoice backfill). Do not reuse it; `0111` depends on it.
- `0111` is assigned to automatic WhatsApp delivery of a product-sale invoice (`whatsapp_messages.invoice_id`, origin `auto_invoice`, `whatsapp_integrations.invoice_enabled`). Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0112` is assigned to the optional gym tagline (`organizations.tagline`, max 120 characters). Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0113` is assigned to Smart Access (eSSL biometric: entitlement flag, enrollment mappings, attendance, requests, sync jobs). Applied to dev and prod 2026-10-11; treat it as frozen and put further changes in a new number. AdminMyFitdesk `1032_smart_access_admin.sql` depends on it. See SMART-ACCESS.md.
- `0114` is assigned to atomic payment void with membership-period cancellation and locked owner cancellation of unpaid periods. Applied to dev and prod on 2026-10-12; treat it as frozen. Inspect migrations and apply scripts before allocating further numbers.
- `0119` is assigned to replacing the slow `gym_deletion_child_isolation` policy on `notification_reads` (the unread-notification count was timing out on Prod, 17 Oct). Applied to dev 2026-10-19; Prod pending owner approval. AdminMyFitdesk `1027` re-creates the slow policy if it is re-run, so re-apply `0119` afterwards. Verify with `supabase/apply/0119_verify.sql`.
- `0120` is assigned to the simple Expiry Watch daily contact log (`expiry_watch_contacts`; needs `0117`'s `app.can_track_expiry`). Not yet applied anywhere; verify with `supabase/apply/0120_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0121` is assigned to Smart Access Phase 1: the biometric device registry (`biometric_devices`, `biometric_unclaimed_devices`, `biometric_device_checkin`). Applied to dev 2026-10-21 and verified (16/16); prod pending. AdminMyFitdesk `1034_biometric_devices_admin.sql` depends on it and is applied to dev. Treat both as frozen; further changes need a new number. Verify with `supabase/apply/0121_verify.sql`.
- `0122` is assigned to Smart Access Phase 2A: the enrollment-ID ledger, device command queue and credential status (`biometric_enrollment_ids`, `biometric_device_users`, `biometric_device_commands`, allocate/queue/cancel/claim/complete functions). Needs 0113, 0115 and 0121. Not yet applied anywhere; verify with `supabase/apply/0122_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0123` is assigned to Smart Access device history (`biometric_device_history`, a trigger on `biometric_devices`, and the setting-gated serial change). Needs 0121. AdminMyFitdesk `1035_biometric_device_admin_history.sql` depends on it (and on 0122 and 1034). Applied to dev 2026-10-22 together with 1035 and verified (12/12 PASS); prod pending. Treat both as frozen; further changes need a new number. Verify with `supabase/apply/0123_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0124` is assigned to Smart Access enrollment IDs starting at 1 instead of 1001 (changes the `enrollment_id_floor` default and moves gyms still on 1001). Needs 0122. Applied to dev 2026-10-22 and verified (4/4 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0124_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0125` is assigned to Smart Access device-assigned enrollment IDs (`queue_biometric_command` no longer allocates; `list_device_id_candidates`). Needs 0122. Applied to dev 2026-10-22 and verified (5/5 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0125_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0126` is assigned to Smart Access enrolling from MyFitDesk after reading the device's users (`sync_users` command, `biometric_devices.users_synced_at`, allocation gated on a read, ledger source `synced`, `biometric_note_device_ids` takes a source and records the device). Needs 0122 and 0125; supersedes 0125's "never allocate". Applied to dev 2026-10-22 and verified (9/9 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0126_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0127` is assigned to Smart Access reading a device's users in the background (`prepare_device_for_enrollment`). Needs 0126. Applied to dev 2026-10-22 and verified (4/4 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0127_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0128` is assigned to Smart Access signalling the relay's front desk when a command is queued (`app.signal_device_desk()`, an after-insert trigger on `biometric_device_commands`; needs `pg_net` and the Vault secrets `essl_desk_url` and `essl_desk_secret`). Needs 0122. Applied to dev 2026-10-22 and verified (7/7 PASS); prod pending. Treat it as frozen; further changes need a new number. Roll back with `supabase/apply/0128_rollback.sql`. Verify with `supabase/apply/0128_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0129` is assigned to Smart Access keeping an already-enrolled face/fingerprint when a re-enroll fails (`*_retry_failed_at`, `app.biometric_set_credential` keeps `enrolled`, repairs rows left `failed`). Needs 0122. The owner reported applying it on 2026-10-23 (which project was not stated, so confirm dev and prod separately); treat it as frozen and put further changes in a new number. Verify with `supabase/apply/0129_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0130` is assigned to Smart Access removing an archived member from the door device (`delete_user` command kind, `app.biometric_member_archive_sync` trigger on `members`, delete retry in `claim_next_biometric_command`). Needs 0122 and 0126. Delete scope proven on the real device 2026-10-23 (one `DATA DELETE USERINFO PIN=7860` queued through dev). Applied to dev 2026-10-23 and verified (10/10 PASS); prod pending (needs 0121-0129 first). Treat it as frozen; further changes need a new number. Re-apply `supabase/apply/0130_combined.sql` after re-running any older combined script (0122, 0125, 0126). Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0131` is assigned to Smart Access door-control ("AC Push") mode in the command queue (`biometric_devices.push_dialect`, `biometric_device_note_dialect`, command kinds `authorize_user` and `delete_authorization`, `app.biometric_command_text_for`, retry of a face enrolment the device refused as busy, archive removing the door permission). Needs 0122, 0126, 0127 and 0130. Not yet applied anywhere; verify with `supabase/apply/0131_verify.sql`. The receiver and relay code that uses it is already written, and the app degrades safely without it (the dialect call fails quietly and the old queue keeps working). Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0132` is assigned to Smart Access sending each member's membership dates to the door device (`app.member_door_window`, command kind `set_validity`, a trigger on `member_subscriptions`, creation with the window in the row, `queue_validity_backfill`). Strict start and end, no grace days; proven on the real device 2026-10-25. Needs 0131. The owner reported applying it on 2026-10-25 with the verify script at 13/13 PASS (project not stated, presumably dev; confirm dev and prod separately). Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0132_verify.sql`. Do not reuse it; inspect migrations and apply scripts before allocating further numbers.
- `0135` is assigned to verified, counted Smart Access inventory reads and read-before-write guards. Requires 0134. Applied to dev 2026-10-26 and verified (12/12 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0135_verify.sql`. Do not reuse it.
- `0136` is assigned to tracked AC face installation acknowledgements and enrollment recovery. Requires 0135. Applied to dev 2026-10-26 and verified (11/11 PASS); prod pending. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0136_verify.sql`. Do not reuse it.
- `0137` is assigned to Smart Access contiguous membership windows, credential-preserving date updates, firmware capability gating and access reconciliation. Requires 0136. Applied to dev 2026-10-26 and verified (14/14 PASS); prod pending. Sparse date writes stay gated until firmware preservation acceptance. Treat it as frozen; further changes need a new number. Verify with `supabase/apply/0137_verify.sql`. Do not reuse it.
- `0138` is assigned to Smart Access scoped removal acceptance gates, before/after inventory proof, quarantine and branch/device lifecycle isolation. Requires 0137. Applied to dev 2026-10-26 and verified (14/14 PASS); prod pending. Scoped removals remain gated until exact-firmware preservation acceptance. Treat it as frozen; further schema changes need a new number. Verify with `supabase/apply/0138_verify.sql`. Do not reuse it.
- `0143` fixes the fingerprint `installing` status constraint, `0144` allows a confirmed device member's biometric retry without a fresh inventory read, and `0145` publishes device enrollment status for the live member panel. Applied to dev on 2026-10-27; production pending. Treat them as frozen and inspect migrations and apply scripts before allocating another serial.
- Update test/documentation references and delivered SQL copies when renaming an unapplied migration. Do not rename already-applied historical migrations or edit remote migration history as part of a naming cleanup.
- `0133` is assigned to securing the eSSL relay: signed relay envelopes, private replay records, origin request admission and one-use face hand-back authorization. Needs 0121, 0122 and 0131. Applied to dev 2026-10-26 and verified 7/7 PASS; treat it as frozen. Verify with `supabase/apply/0133_verify.sql`. Check SMART-ACCESS.md for deployment status; do not reuse this serial.
- `0134` is assigned to device-specific biometric identities, per-device credential status, scoped command/attendance/archive handling and device-specific member/staff linking. Needs 0133. Applied to dev 2026-10-26; treat it as frozen. Verify with `supabase/apply/0134_verify.sql`; check SMART-ACCESS.md for application status. Do not reuse this serial.
- Supabase CLI generates timestamp names by default; rename a newly generated, unapplied file to the repository's serial convention before handing it off. Check prerequisites when a folder contains historical timestamp exceptions.

## Git delivery

Migration `0117_daily_expiry_reminder_tracking.sql` is assigned to daily Expiry Watch stage tracking, reminder events/settings, manual confirmation RPCs and WhatsApp delivery evidence. The owner reported applying it to dev on 2026-10-17; this task has not independently verified the remote database. Treat the delivered SQL as frozen and use a new serial for later changes. Production application remains pending approval. Inspect migrations AND apply scripts before allocating another number. Tracking must not enable or expand automatic WhatsApp sending; existing automation settings and credit rules remain authoritative.

Migration `0116_mobile_background_push.sql` is assigned to the Android device registry, private delivery queue and push worker scheduling (`mobile-push-dispatch` pg_cron job). Applied to dev and prod on 2026-10-17 and verified (20/20 checks on each); treat it as frozen and put further changes in a new number. Inspect migrations AND apply scripts before allocating another number.

Shared admin migration `1027_gym_deletion_lifecycle.sql` owns gym isolation, the 3–7 day recovery deadline and automatic cleanup. Do not allocate a competing web migration. Owner requests default to 7 days. Existing requests are not automatically enrolled. Web recovery uses `restore_gym_deletion()` and respects the server-side deadline.

The user confirmed on 2026-10-01 that MyFitDesk / FitDeskApp changes must be pushed to `dev`; never push anything to `main` unless the user explicitly changes this rule. The separate AdminMyFitdesk repository may receive changes directly on `main`. Verify the repository and destination branch before every push.

## UI dropdowns

User preference confirmed 2026-10-01: Use the existing reusable `src/components/Select.tsx` for dropdowns so they follow the app's design and keyboard/portal behaviour. Do not introduce native `<select>` dropdowns or one-off replacements unless the user explicitly requests them.

User preference confirmed 2026-10-03: Use shared custom controls throughout the application: `Select` (or `SearchableSelect` for searchable choices), `DatePicker` for dates and `TimePicker` for times. Extend these components when needed; keep form submission, validation, keyboard behavior and phone/tablet layouts consistent.

## Finance downloads

User preference confirmed 2026-10-16: For now, hide Export buttons across financial reports and Transactions on web and Android. Revenue Report alone has an icon-only PDF download in its dark header, aligned right. Reuse the existing PDF generator for both apps. Keep web report content inside the standard horizontal gutters. Settings member CSV exports must preserve phone numbers as text, including country codes and leading zeros.

## WhatsApp owner screens

User preference confirmed 2026-10-03: Hide technical details on both web and Android WhatsApp screens. Do not show operator diagnostics, raw template identifiers, Meta message IDs, webhook/worker/cron details or retry internals. Keep plain-language connection/delivery status, member-facing messages, credit costs and actionable owner controls.
