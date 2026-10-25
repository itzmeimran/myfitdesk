# MyFitDesk biometric integration: audit report

Audit date: 2026-10-25. Branch `dev`, working tree as found (11 modified and 20+ untracked files, see §B.9).
Scope: audit only. No application code, migrations, configuration or dependencies were changed, and nothing was sent to any
database or device. The only file written is this report.

**How findings were established.** Static reading of the code and SQL; the repository's own suites were run (read-only);
and two suspected defects were *reproduced* on a throwaway in-memory Postgres (PGlite) built from the repository's real migrations
(scratch scripts live outside the repo, in the session scratchpad). Anything that needs a real device, the live databases, or a
signed-in browser is marked **Unverified** or "needs hardware". I did not connect to Supabase, Cloudflare or any device, so
statements about what is applied on dev or prod come from `SMART-ACCESS.md` and `AGENTS.md` and are not independently confirmed.
The Android app (`../FitDeskAndroid`) and the admin app's screens (`../AdminMyfitdesk`, only its SQL was read) were not audited.

---

## Section A: Executive summary

MyFitDesk has a real, working biometric integration for **one device family (eSSL/ZKTeco ADMS push) in one firmware dialect
(T&A Push)**, tested end to end against one physical unit. What exists and works:

- A device registry that only a platform admin can write, with composite foreign keys that make a cross-gym link impossible.
- A push receiver (`/iclock`) behind a Cloudflare relay (`push.myfitdesk.app`) that ingests punches as attendance, queues commands
  from fixed SQL templates (no client can supply command text) and records the device's replies.
- Remote face and fingerprint enrollment from Member Details, a per-gym enrollment-ID ledger, and archive-triggered removal of a
  member from the device.
- Strong row-level security, idempotent attendance ingestion, and about 310 passing automated checks (199 database/UI-logic checks,
  72 receiver checks, 39 relay checks).

What does not yet satisfy the business workflow:

1. **Branch isolation is not real at the device level.** Device user IDs (PINs) are local to each device, but the schema treats an
   ID as a gym-wide key. I reproduced two destructive consequences: archiving a member queues `DATA DELETE USERINFO PIN=n` on
   *every* device that has any user with that PIN, which deletes a **different person** on another branch's device; and enrolling an
   existing member on a second, never-read device sends `DATA UPDATE USERINFO` plus `ENROLL_BIO … OVERWRITE=1` for a PIN another person
   may already hold.
2. **The device-facing endpoint trusts a serial number alone.** Anyone who knows a linked serial can forge punches, claim queued
   commands, fake command results, or inject a face template that the relay then hands to the real device.
3. **Membership expiry is not enforced at the door at all.** The plan logic exists (`resolveDeviceAccess`) but `liveAccessSync` is
   `false`, the sync endpoints answer 501, and no job, trigger or renewal hook touches a device. Freeze, cancel, renewal and branch
   transfer have no device effect.
4. **Enrollment success is "the device returned code 0".** That is not proof the biometric was stored: the project's own device
   notes show code 0 on a delete that wiped every face, and in AC Push mode a remote face capture returns 0 but is *not kept* unless
   the server hands it back.
5. **Capabilities, cards, explicit delete, and a defined replacement process are missing.** Nothing stores device model or
   modalities; the UI always offers face and fingerprint; card enrollment does not exist; there is no owner-initiated delete; and
   replacement safety on the device is unknown.
6. **The newest work is uncommitted and half-integrated.** The AC-Push dialect handlers (receiver, relay, hand-back) are in the
   working tree only, and the app still queues T&A-dialect commands for a device that is now in AC mode.

**Production state (per the project's docs, not verified):** migrations `0121`–`0130` are applied to dev only; prod has `0113` only (and, per the docs, the later non-biometric migrations). The relay still forwards to the dev app. So the gym-facing biometric workflow is effectively **not live on production**.

---

## Section B: Existing architecture

### B.1 Stack
Next.js 16 App Router (TypeScript, Server Actions), Supabase Postgres with RLS, Vercel hosting (dev: `dev.myfitdesk.app`, prod:
`myfitdesk.app`), Cloudflare Worker + Durable Objects for the device relay. Tenancy is `organization → gyms → branches →
members`; every biometric table carries `organization_id` and composite FKs.

### B.2 Device path (end to end)
```
Device (gym LAN, plain HTTP or TLS, serial in ?SN=)
  → push.myfitdesk.app  (Cloudflare Worker `workers/essl-relay/src/index.ts`)
       • rejects bad paths/serials, drops biometric uploads, fail-open "front desk" (Durable Object per serial: desk.ts)
       • AC mode: answers registry/session itself; holds a captured face in memory and hands it back (index.ts:131-158)
  → dev.myfitdesk.app/iclock/[...path]  (src/app/iclock/[...path]/route.ts → features/smart-access/adms-receiver.ts:104)
       • service-role Supabase RPCs: biometric_device_checkin, ingest_biometric_attendance, claim_next_biometric_command,
         complete_biometric_command, biometric_note_device_ids
  → Postgres (migrations 0113, 0115, 0121–0130)
```
Browser path: Member Details panel (`components/DeviceEnrollmentSection.tsx`) → Server Action `requestMemberEnrollment`
(`actions.ts:273`) → RPC `queue_biometric_command` (SECURITY DEFINER) → row in `biometric_device_commands` → trigger `0128`
signals the relay desk → device polls and receives `C:<id>:<command>`.

### B.3 Database objects (biometric)
| Object | Migration | Role |
|---|---|---|
| `biometric_integrations` (+ credentials, tracking periods) | 0113 | one per gym per provider; gate `app.smart_access_active()` |
| `member_biometric_enrollments` | 0113:228 | member ↔ enrollment ID, unique per **integration (gym)**, not per device |
| `member_attendance_events` | 0113:273 | punches; **no `branch_id` column**; `device_id` is the serial text |
| `staff_biometric_enrollments`, `staff_attendance_events` | 0115 | staff equivalents |
| `biometric_devices`, `biometric_unclaimed_devices` | 0121 | serial → gym + branch; admin-written only |
| `biometric_enrollment_ids` (ledger) | 0122:52 | every ID in a gym, holder, source, face/fingerprint/card **status per ID** |
| `biometric_device_users` | 0122:118 | which device is known to hold which ID (no credential detail) |
| `biometric_device_commands` | 0122:134 | command queue, kinds: info, sync_users, query_user, upsert_user, enroll_face, enroll_fingerprint, delete_user |
| `biometric_device_history` | 0123 | device link/unlink/serial/branch/status audit |

### B.4 Background jobs / events
No scheduler is involved in biometrics. Everything is event-driven: device polls (held open by the Durable Object, 2 s pause), the
`0128` after-insert trigger (`app.signal_device_desk`, via `pg_net` and Vault), and the `0130` trigger on `members.deleted_at`.
Command expiry is lazy: stale commands are expired inside `claim_next_biometric_command` when the device next polls. There is
**no expiry/renewal job** (see R27–R32).

### B.5 Authorization model
Platform admin (AdminMyFitdesk RPCs `1034`/`1035`, gated by `app.has_platform_permission('gyms.manage')`) links devices. Gym owner reads
the device list read-only; staff reach only devices of their own branches via `list_member_devices` (never seeing serials); trainers
get no controls. Every gym-user RPC re-checks `smart_access_active`, role and branch (`queue_biometric_command`, 0126:116-135).

### B.6 Storage of biometric information
- Templates: **never stored** in the database. A captured face template is held in the relay desk's private memory field for at
  most 120 s and handed back (`desk.ts:105`, `HANDBACK_TTL_MS`), never written to Durable Object storage, never forwarded upstream
  (`withoutTemplate`, `adms-protocol.ts:517`).
- Face **photo**: the JPEG the device posts is, with the owner's 2026-10-23 decision, saved as the member's profile picture when they
  have none (`route.ts:62-126`, `adms-protocol.ts:138`).
- Enrollment IDs, per-ID credential status and timestamps are stored. Card numbers and passwords from device replies are discarded
  (`queryRowPins` reads PINs only).
- Opt-in encrypted cloud template backup ("Phase 4") is planned and **not built**.

### B.7 Logging and monitoring
One `console.log` line per device request (`adms-receiver.ts:100`). Device health: `last_seen_at`, firmware, `covered_until`
(`biometric_device_checkin`, 0121:145). No alerting for an offline device; the gym-facing device list is not built (P1-f in
SMART-ACCESS.md).

### B.8 Deployment
Relay `workers/essl-relay` deployed to Cloudflare with `UPSTREAM_ORIGIN = https://dev.myfitdesk.app` and a Vercel bypass secret
(`wrangler.toml:28`). The `/iclock` route is not in the proxy matcher and not wrapped in API monitoring (`route.ts` header comment).

### B.9 Repository state at audit time
Modified, uncommitted: `adms-protocol.ts`, `adms-receiver.ts`, `workers/essl-relay/src/{index,desk}.ts`, three test scripts,
`SMART-ACCESS.md`, `AGENTS.md`, `package.json`, `database.types.ts`. Untracked: **`supabase/migrations/0130_remove_archived_members_from_the_device.sql`**
(documented as applied to dev), its apply/verify scripts, and about 15 device probe scripts. The AC-Push handlers and the migration that
deletes people from devices therefore exist only in a working directory.

---

## Section C: Existing functional requirements (implemented, with evidence)

| What works | Evidence |
|---|---|
| Serial → gym + branch registry; only a platform admin writes; a gym can never claim a serial; serial and gym immutable | `0121:25-49`, `0121:58-75`; `1034:76-130`; `scripts/test-biometric-devices-db.mjs` (24 checks) |
| Cross-gym and cross-branch device links impossible | composite FKs `0121:45-48`; test "a device in another gym's branch is impossible (composite FK)" |
| Device history with reasons; serial change cancels commands for the old unit | `0123`, `1035:202`; `test-biometric-device-history-db.mjs` (19) |
| Attendance ingest: replay-safe, deduplicated, branch-timezone punch times, device must be linked and active | `0113:611-745`, `adms-ingest.ts:32`, `adms-receiver.ts:240-270`; receiver tests (72) |
| Unlinked/inactive device punches get HTTP 503 so the device keeps them | `adms-receiver.ts:241-246` |
| Command text built only in SQL from fixed templates, validated ID, sanitised name (injection tested) | `0130:56-99`; test "a member's name cannot smuggle extra fields or commands" |
| Role/branch/gym checks on every queue and cancel; trainers excluded; clients cannot write ledger or queue | `0126:116-135`, `0122:173-222`; tests listed in `test-biometric-enrollment-db.mjs` |
| Double-click safe: one outstanding command per (gym, device, kind, ID) | unique index `0122:166-168`; test "the same command cannot be queued twice at once" |
| Enrollment survives browser refresh; panel polls server state; stuck commands expire (10 min enroll, 2 min other, 24 h queued) | `0122:670-689`, `enrollment-panel.ts`; tests "expires after 10 minutes", "after 24 hours" |
| A failed re-enroll no longer erases an already-enrolled status | `0129:22-53`; three `0129` tests |
| Archiving removes the member from devices (queues `DATA DELETE USERINFO PIN=`), restore before pickup cancels it, offline device keeps delete queued up to 30 days, retries 5×; status cleared only on confirmed reply | `0130:104-186`, `0130:198-270`, `0130:329-340`; 13 `0130` tests |
| Attendance history retained after archive/delete (soft delete, `ON DELETE RESTRICT`) | `0113:285`, `0122:85` |
| Archive/unlink never deletes a *staff* ID | `0130:122-128` (holder = 'member' and same member) |
| No biometric template reaches the app or logs; biometric lines dropped by content | `adms-protocol.ts:109-180`; relay `index.ts:134-157`; ADMS/relay tests |
| Hand-back of a remotely captured face is proven on the real device (probe) | `SMART-ACCESS.md` "Remote face enrolment in AC mode" |

---

## Section D: Partial and defective functionality

**D.1 Defective: device user IDs are treated as gym-wide (cross-branch deletion and misattribution).** *Reproduced.*
`biometric_enrollment_ids` is keyed `(integration_id, enrollment_id)` (0122:80) and `member_biometric_enrollments` likewise
(0113:237). `biometric_note_device_ids` records "device X holds ID n" for *any* PIN it reads (0126:324-328). The archive trigger then
deletes on every device recorded as holding that ID (`0130:145-160`).
Reproduction (throwaway Postgres): Alice (Branch 1) linked to PIN 5, held by DEV-A1; DEV-A2 (Branch 2) has a different person, Bob, on
its own PIN 5, learned by a normal user-list read. Result: archiving Alice queued
`DATA DELETE USERINFO PIN=5` for **both** DEV-A1 and DEV-A2 — i.e. it deletes Bob. Bob's punch on DEV-A2 (PIN 5) was also ingested as
**Alice's** attendance (`member_attendance_events` has no branch or device→member resolution).
The same fallback sends deletes to *all* active devices of the member's branch when no device is known to hold the ID
(`0130:153-158`), which is unsafe for the same reason (the test at `test-biometric-enrollment-db.mjs:1108` asserts that behaviour).

**D.2 Defective: enrolling an existing member on a second device does not read that device first.** *Reproduced.*
The "device must be read first" gate applies only when the member has no ID yet (`0126:163-172`). For a member who already has
an ID, enrolling on another device queues `upsert_user` (`DATA UPDATE USERINFO PIN=n Name=… Grp=1 …`) and then
`ENROLL_BIO … OVERWRITE=1` (0126:189-202). Reproduction: Alice allocated ID 1 on DEV-A1 (read); owner enrols Alice on DEV-A2
(`users_synced_at` null). Queued for DEV-A2, in order: `DATA UPDATE USERINFO PIN=1 Name=Alice One …`, then `ENROLL_BIO TYPE=9 … PIN=1 … OVERWRITE=1`.
Whoever holds PIN 1 on DEV-A2 is overwritten. This is exactly the multi-branch case the business workflow requires.

**D.3 Defective: the "device was read" signal can be false.** `sync_users` marks `users_synced_at` when the *command result* is 0
(0126:278-280), but the user list arrives in separate uploads; if recording them fails, the receiver swallows the error and still
answers OK (`adms-receiver.ts:280-292`, `noteIdsError`), so the device discards the list and the read still "succeeds". The allocator
then believes it has seen every PIN. The device's own count (`INFO` → `UserCount`) is never compared (SMART-ACCESS.md "Not built").

**D.4 Defective: device-facing endpoint is unauthenticated beyond a serial** (see Section I).

**D.5 Defective / unverified: "enrolled" means the command returned 0.** `complete_biometric_command` sets `enrolled` for any
`Return=0` (0126:265-268 and later). The project's own notes show `Return=0` is not proof of effect (a delete that wiped every face).
In AC Push mode a remote capture returns 0 but the device keeps nothing unless the relay hands the template back
(`SMART-ACCESS.md`, "Remote face enrolment in AC mode"). If the hand-back is lost (Durable Object eviction, 120 s TTL, relay down),
MyFitDesk shows **Enrolled** while the member has no face on the device. No post-enrollment query verifies presence.

**D.6 Partial: AC dialect.** The device in the project's test rig is now in AC Push mode. Handlers for registry, session options,
`querydata`, `rtlog` and the BioData hand-back exist in the working tree (tested: 72 + 39 checks) but are **uncommitted**, and the
queue still builds T&A-only commands (`DATA UPDATE USERINFO`, `DATA DELETE USERINFO`, `ENROLL_FP`), which the notes record as not working in AC mode
(`ENROLL_FP` → `-725`, user upsert needs `DATA UPDATE user` + `userauthorize`, delete is `DATA DELETE user`). There is no stored per-device dialect.

**D.7 Partial: modality status is per ID, not per device.** `face_status`/`fingerprint_status` live on the gym-wide ledger row
(0122:69-77). A member enrolled on Device A and being enrolled on Device B has one status; a failure on B can mark or annotate the A
record. The panel cannot show "Device A enrolled, Device B not".

**D.8 Partial: unlink leaves the biometric behind and the ID reusable by another member.** `unlinkMemberEnrollment` (`actions.ts:94`)
deletes only the mapping; the ledger row keeps `face_status = enrolled` as an *unassigned* ID, and `linkUnassignedEnrollmentId`
(`actions.ts:161`) will attach it to a different member, who inherits the first person's face. This is by design (documented) but conflicts with
"deleting one member must not affect others" and with the policy of verifying device state before reuse.

**D.9 Partial: privacy statements vs code.** SMART-ACCESS.md says logs carry "counts only, no names". `describeUploadLines` logs `PIN=` and
`Name=` values for non-punch uploads (`adms-protocol.ts:194, 209-238`; used at `adms-receiver.ts:144-147`), and `entry.userIds` logs discovered IDs (`:283`).

**D.10 Partial: unlink with queued work.** `admin_unlink_biometric_device` (1034:191) deletes the device row and logs; queued commands are
not cancelled and `biometric_device_users` rows for that serial remain (only a *serial change* cancels commands, 1035:202).

---

## Section E: Missing functionality

1. Device manufacturer, model, dialect, capability (face/fingerprint/card) and capacity storage; capability-driven enrollment options (grep: no capability field in any migration or UI; `INFO` is never parsed).
2. Card enrollment and card status (column exists, never written).
3. Owner-initiated delete of a single modality or whole device identity (only the archive trigger deletes).
4. Door control: end-date/access pushed to the device on sell, renew, cancel, freeze, unfreeze, expiry; daily reconcile; `applyAccess` implementation (`provider.ts:37-40`).
5. A defined replacement protocol with distinct states and rollback; reconciliation when MyFitDesk times out after the device succeeded.
6. Per-device credential state and a per-device user table.
7. Reflecting device-side deletions (OPLOG 103), user-count cross-check, check-before-create guard (all listed "not built" in SMART-ACCESS.md).
8. Branch-transfer and device-move handling (`transferMemberToBranch`, `members/actions.ts:328`, has no biometric hook).
9. Device authentication beyond serial; per-device secret; rate limiting on `/iclock` and the relay.
10. Gym-facing device list and offline alerting (P1-f).
11. Production rollout of 0121–0130 and the relay upstream switch.
12. Automated test that proves cross-device PIN isolation, second-device enrollment safety, and expiry enforcement.

---

## Section F: Branch isolation audit

| Layer | Finding | Verdict |
|---|---|---|
| Schema: device ↔ gym ↔ branch | composite FKs; serial/gym immutable; branch editable by admin | **Sound** |
| RLS on devices, commands, ledger, enrollments, attendance | gym-scoped; staff branch-scoped through `members` RLS; owner-only device list; tested | **Sound** |
| Queue RPC | staff limited to devices of their branches; member must be in caller's branches; owner may use any device in the gym (intended) | **Sound** |
| Enrollment identity | one ID per member per gym; same ID used on every device | **Defective** (D.1, D.2) |
| Credential state | per ID, not per device/branch | **Defective** (D.7) |
| Delete | fan-out to all devices *known to hold the ID*, or all branch devices if none known | **Defective** (D.1) |
| Attendance | member resolved by PIN across the whole gym; `device_id` = serial text, no `branch_id`, no FK; device move or unlink loses attribution | **Partial** |
| Member branch change | no device action; old branch's device still holds the identity and its punches still match | **Missing** |
| Device moved between branches | allowed by admin RPC; history logged; user lists and commands not reconciled | **Partial** |
| Cross-tenant | tenant is derived from serial → device row, never from the request; commands/results filter by that organization | **Sound** (subject to the serial-trust weakness) |
| Forged event with wrong branch | no branch is accepted from a request; branch comes from the linked device's row | **Sound** |
| Same ID on two devices | not representable: one `(gym, ID)` row; each device's copy is invisible | **Defective** |

Conclusion: the frontend filter is *not* the only control (RLS and RPC checks are strong), but the device-level identity model
does not match the business rule "enrollment is per device/branch". Enrollment at Branch 1 never *automatically* enrolls at Branch 2
(no code does that), yet the model cannot keep the two apart or protect Branch 2's own users.

---

## Section G: Enrollment lifecycle (current behaviour)

1. **Create member** (`createMember`, optionally with an ID via `create_member_with_biometric_enrollment`). Optional face/fingerprint switches on Add Member call `startEnrollment` after the member exists (`start-enrollment.ts`).
2. **ID** comes from the member's mapping, a discovered device ID linked by staff, or `allocate_biometric_enrollment` (lowest free number in the *gym ledger*) after a `sync_users` read of the chosen device (0126).
3. **Enroll** queues `upsert_user` (first time on that device, only for MyFitDesk-allocated IDs) then `ENROLL_BIO`/`ENROLL_FP`; ledger status `pending → awaiting_device → enrolled|failed`. `Return=0` = enrolled.
4. **Replace (re-enroll)**: same command with `OVERWRITE=1`. MyFitDesk keeps `enrolled` + `retry_failed_at` on failure (0129). Whether the old template survives a failed capture on the device is **unknown** (needs hardware).
5. **Expiry**: nothing happens on a device. `resolveDeviceAccess` (`sync-plan.ts:14`) would allow through `end_date` inclusive and block from `end_date + 1`, which matches the stated rule, but nothing applies it.
6. **Freeze/cancel**: nothing on a device.
7. **Delete**: only by archiving the member (soft delete): queue delete, confirm, clear statuses, keep the ID with the member.
8. **Re-enroll after archive/restore**: treated as a new enrollment; the device user is re-created (verified by test) and nothing is silently reactivated.

Replacement state model requested vs present:
| Requested state | Present? |
|---|---|
| Existing enrollment active | yes (`enrolled`) |
| Replacement requested / in progress | partly (`pending` / `awaiting_device`, indistinguishable from first enrollment except by timestamp) |
| Replacement succeeded, not reconciled | **no** |
| Replacement failed (old kept) | yes at the MyFitDesk level (`retry_failed_at`), **unverified** at the device |
| Replacement completed, previous record retired | **no** (overwrite in place; no old/new) |

---

## Section H: Edge-case coverage

Legend: **T** implemented and tested · **U** implemented, untested · **P** partial · **M** missing · **N/A** not applicable.
Suites run on 2026-10-25, all passing: `test:smart-access` 199 checks (22+30+24+68+19+6+13+8+9), `test:adms` 72, `test:essl-relay` 39.

| Scenario | Status | Notes |
|---|---|---|
| **Device configuration** | | |
| Registration | T | `test-biometric-devices-db`, admin link tests |
| Device→tenant, device→branch mapping | T | composite FK test |
| Invalid configuration (bad serial, foreign branch) | T | |
| Authentication failure | M | no device credential exists |
| Device disconnection | P | heartbeat/online flag; commands wait; no alert |
| Unsupported model | M | no model field |
| Wrong capabilities configured | M | no capabilities |
| Device removal with pending operations | P | serial change cancels; unlink does not (D.10) |
| **Enrollment** | | |
| Face success | T (DB) / hardware-proven T&A | AC path needs retest through app |
| Fingerprint success | T (DB) / T&A hardware-proven; AC `-725` | |
| Card | M | |
| Unsupported modality | M | UI always shows face+fingerprint |
| Failed enrollment | T | `failed` path tests |
| Device timeout | T | 10-minute expiry test |
| Disconnect during enrollment | P | expires to `failed`; device may have succeeded |
| Browser refresh | T | state is server-side |
| Duplicate enrollment | T | unique outstanding command; device "duplicated face" (code 5) not mapped to a message |
| Concurrent requests (same device) | T | |
| Concurrent requests (two devices, same member) | M | shared status row |
| Device success, backend timeout | P | marked failed after 10 min; no reconciliation read |
| Partial completion | P | `upsert_user` can succeed and enroll fail; no cleanup |
| Device capacity reached | M | `~MaxUserCount`/`INFO` not read |
| **Safe replacement** | | |
| New succeeds, old retired | P | in-place overwrite, no retire step |
| New fails, old kept | P | MyFitDesk status kept (T); device behaviour needs hardware |
| Device ok, DB update fails | P | command is `sent`, device report retried by device on 503 |
| DB timeout after device ok | P | same |
| Replacement attempted twice / two admins | P | single queued command guard only |
| Device can't hold old and new | N/A to design | overwrite semantics |
| **Deletion** | | |
| Delete one member, others untouched | T (single device) / **Defective** across devices | D.1 |
| Delete one modality | M | |
| Delete card | M | |
| Multiple device enrollments | P | fan-out by "devices known to hold" |
| Offline device | T | stays queued; nothing cleared until confirmed |
| Pending operation exists | T | pending enroll is cancelled on archive |
| Retry after timeout | T | up to 5 |
| Re-enroll after deletion | T | |
| ID reused after deletion | **Defective** | D.1, D.8 |
| Attendance history retained | T | |
| Delete count-check (before/after `INFO`) | M | promised in SMART-ACCESS.md, not built |
| **Membership expiry** | | |
| Valid / approaching / on expiry date | N/A for device | no device behaviour |
| Blocking date arrives | M | |
| Renewal re-activates | M | |
| Expiry while device offline | M (design: device-side end date works offline in AC, unproven) | needs hardware |
| Job runs twice / fails and retries | M | no job |
| Device/app clock differ | M | no sync of device time; punch time read in branch tz |
| Device continues to recognise expired member | **Present today by default** | no enforcement |
| **Branch isolation** | | |
| Branch 1 member at Branch 2 | P | physically only works if enrolled there; model can't represent |
| Same member enrolled at both | P | one status row |
| Two devices same PIN | **Defective** | D.1 |
| Admin of Branch 1 → Branch 2 | T | staff branch checks |
| Branch 1 delete while Branch 2 exists | **Defective** | D.1 |
| Home-branch change / device moved | M / P | |
| Wrong branch in event | T | branch is never read from the request |
| Cross-tenant device access | T | |
| Forged or replayed event | M (forge) / T (replay dedupe) | |
| **Reliability and security** | | |
| Duplicate event delivery | T | |
| Out-of-order delivery | T | dedupe by natural key |
| Worker restart mid-enrollment / mid-delete | P | DB queue survives; relay hand-back (memory) is lost |
| Database failure | T | 503 so device resends |
| Device API rate limiting | M | |
| Invalid vendor response | P | parsers skip malformed lines |
| Malformed payload | T | size caps, serial regex |
| Credential rotation | M | none to rotate |
| Unauthorized admin action | T | RLS/RPC tests |
| Sensitive data in logs | **Defective** | D.9 |
| Cross-tenant data access | T | |

Tests that would prove the important requirements and do not exist yet: two devices with the same PIN (delete, attendance, enrollment);
second-device enrollment must refuse without a fresh read; `users_synced_at` must not advance when uploads failed; forged BioData/devicecmd/getrequest rejected;
expiry job idempotence and the day-after-expiry boundary; replacement leaves the old record on hardware; unlink cancels queued commands.

---

## Section I: Security and data integrity

| # | Finding | Severity | Evidence |
|---|---|---|---|
| S1 | **Serial is the only device identity.** Anyone who knows a linked serial (printed on the unit, passed around installers) can POST punches (fake attendance for any ID), poll `getrequest` (claims queued commands and reads PINs and 24-char names inside them, then starves the real device), POST `devicecmd` (mark commands succeeded/failed; a fake `sync_users` success lets the allocator proceed unread), and register as `rtlog`. The registry code is derived from the serial (`registryCodeFor`, `adms-protocol.ts:355`), not a secret. | Critical | `adms-receiver.ts:109-110`; SMART-ACCESS.md "Known limits" |
| S2 | **Face-template injection via the relay.** Any request `POST /iclock/cdata?type=BioData&SN=<serial>` with a plausible template is stored by the desk and handed to the real device as `DATA UPDATE biodata Pin=<attacker-chosen PIN> … Tmp=…` (`index.ts:131-141`, `bioHandbackCommand`). The relay does not check that the serial is linked, that a face enrollment is outstanding, or that the PIN matches it. A valid template for a PIN that exists on the device grants door access. | Critical (needs the serial and a template of the right algorithm) | `index.ts:134-139`, `desk.ts:214-219` |
| S3 | Device transport: T&A mode is plain HTTP; AC mode is TLS but the device accepts any certificate, and the first leg is on the gym LAN. | High (inherent to device) | SMART-ACCESS.md |
| S4 | **Relay is fail-open and unbounded:** any syntactically valid serial creates a Durable Object and may hold a request up to 30 s; no rate limit anywhere in the relay or `/iclock`; when Cloudflare limits are hit the relay forwards everything to Vercel. Cost and CPU amplification. | High | `index.ts:166-198`, `desk.ts:156-208` |
| S5 | Wrong-person deletion and overwrite (D.1, D.2). | Critical | reproduced |
| S6 | `Return=0` is trusted as proof for enroll and delete; the delete scope guard (count before/after) is documented but not built; unproven delete shape was tested once on one unit. | High | `0130:329-340` |
| S7 | Names and PINs in logs. | Medium | D.9 |
| S8 | Face JPEG saved as a profile picture; attributed by PIN and a "recent enroll command" within 30 minutes, but not tied to the device that sent it. | Medium | `route.ts:73-86` |
| S9 | RLS / tenancy | Good | all biometric tables `force row level security`, both revokes applied, immutability triggers, composite FKs |
| S10 | Command construction | Good | fixed templates, validated ID, sanitised name; client can't supply text; a `delete_user` can only be written by the archive trigger |
| S11 | `claim_next_biometric_command` / `complete_biometric_command` are scoped by serial + organization and `app.is_service_role()` | Good (but see S1) | `0130:198-350` |

---

## Section J: Database changes required (not implemented)

1. `biometric_devices`: `manufacturer`, `model`, `dialect` (`att`/`acc`), `capabilities` (face, fingerprint, card), `max_users`, last `INFO` snapshot, optional per-device secret hash.
2. New `biometric_device_enrollments`: `(device_id, device_pin, member_id, modality, status, confirmed_at, verified_at, attempt_id, replaces_id)` with `unique(device_id, device_pin, modality)`; keep the gym ledger only for ID *reservation*.
3. Rework `biometric_device_users` to `unique(device_id, device_pin)` with holder identity (member, staff, unknown) and last-read time, so delete/overwrite decisions are device-scoped.
4. `member_attendance_events`: add `branch_id` and `device_id` (FK, nullable snapshot) captured at ingest; resolve a punch by `(device, pin)`, not gym-wide PIN.
5. `biometric_device_commands`: `device_id` FK, idempotency/attempt key, `expected_effect`, `verified_at`, result-verification state; cancel queued commands when a device is unlinked.
6. New `member_device_access` (desired vs applied end date/state per device) and a reconcile job log for expiry enforcement.
7. A trigger or action for member branch change that queues removal or flags re-enrollment.
8. Audit of command status changes (currently only inserts are audited).

---

## Section K: Prioritized implementation roadmap

### P0 — Critical (could delete the wrong member, overwrite users, or allow unauthorized operations)
| ID | Task | Depends on |
|---|---|---|
| P0-1 | Device-scoped identity: delete, overwrite and attendance resolution keyed by `(device, PIN)` and verified to belong to the intended member; delete only to devices with a confirmed row for that exact member, never the "all branch devices" fallback | J.2, J.3 |
| P0-2 | Fail-closed pre-write guard: a device must have a recent, complete read (and `INFO` user count matching) before any `upsert_user`/enroll for any member on that device; check-before-create for the PIN | P0-1 |
| P0-3 | Authenticate devices: per-device secret/allow-list at the relay (drop unknown serials), restrict BioData hand-back to a linked serial with an outstanding enroll command for that PIN, rate limit relay and `/iclock` | none |
| P0-4 | Commit the working tree and the untracked migration `0130` (loss risk) and decide the AC/T&A dialect before more device code | none |

### P1 — High (core workflow unreliable or absent)
| ID | Task | Depends on |
|---|---|---|
| P1-1 | Per-device dialect + AC command builders (user, authorize, delete, biodata) and a presence verification query before marking `enrolled` | P0-4, J.1 |
| P1-2 | Door control (Phase 3): end-date push on sell/renew/cancel/freeze/unfreeze + daily idempotent reconcile + renewal restore, in the branch timezone | P1-1, J.6, hardware boundary test |
| P1-3 | Replacement protocol with distinct states and device-verified completion; reconcile after timeout | P1-1 |
| P1-4 | Capability storage and capability-driven enrollment options (face/fingerprint/card) | J.1 |
| P1-5 | Delete safeguards: `INFO` before/after count check; explicit owner delete per modality | P0-1 |
| P1-6 | Branch change / device move handling; unlink cancels queued commands | J.5, J.7 |
| P1-7 | Production rollout of 0121–0130, relay upstream switch, Workers Paid before the second device | P0-3 |

### P2 — Medium
Per-device credential display; reflect device-side deletions (OPLOG 103); gym-facing device list and offline alerts; remove names/PINs from logs; audit command completion; reconcile tool for owners; add the missing tests in §H.

### P3 — Low
Card enrollment (needs a test card); gym closure days in attendance; monthly USB backup reminder; wording and UI polish; pruning of `biometric_sync_jobs`.

---

## Section L: Recommended implementation sequence

1. **Freeze risk first (P0-4, P0-3):** commit what exists and close the unauthenticated surface, because every later step assumes the endpoint can be trusted.
2. **Fix the identity model (P0-1, P0-2) before building more device features.** Door control, replacement and delete all depend on knowing *which device holds which person*; building them on a gym-wide PIN would multiply the P0 defects.
3. **Decide and implement the dialect (P1-1)** because the one test unit is now in AC mode and the app's commands do not run there.
4. **Then door control (P1-2)** with a hardware test of the end-date boundary, then **replacement (P1-3)** and **delete safeguards (P1-5)**.
5. **Capabilities (P1-4)** can run in parallel once `biometric_devices` columns exist.
6. Roll to production only after P0 and P1-1 to P1-3 are verified on hardware.

---

## Section M: Questions requiring clarification

1. **Which Push mode is the production standard for supported devices: T&A or AC?** The app is built for T&A; the lab unit is in AC; behaviours differ materially (no `DATA UPDATE USERINFO`, no remote fingerprint, template hand-back needed).
2. **Is the enrollment ID meant to be identical across a member's devices, or device-local?** The current gym-wide ID is the root of D.1/D.2; the fix is device-scoped identity, which changes how IDs appear to owners.
3. **Should a frozen or cancelled membership block the door the same way as an expired one?** (SMART-ACCESS.md leaves freeze open.)
4. **Should "one day after expiry" use the subscription `end_date` only (inclusive), ignoring the organization's grace-period days?** `resolveDeviceAccess` ignores grace; reminders honour it.
5. **Replacement without stored templates:** if the device overwrites in place, safe replacement cannot be guaranteed without a backup. Is the opt-in encrypted template backup (Phase 4) approved, or must replacement accept a small risk window?
6. **Which other device manufacturers/models are in scope** (the audit found only eSSL/ZKTeco code), and is card-only access required for launch?
7. **Should the Android app expose enrollment actions?** (It currently exposes only link/unlink and attendance.)

---

## Section N: Acceptance criteria

The integration is complete when all of the following are demonstrated, with automated tests where possible and a recorded hardware run where not:

1. Two devices in one gym each holding a *different* person on PIN 5: archiving the member linked to Device 1's PIN 5 queues a delete **only** for Device 1, and a punch on Device 2 never credits that member (0 wrong deletions, 0 misattributions).
2. Enrolling an existing member on a second device queues nothing until that device's user list has been read and its count matches `INFO`; a PIN already held by someone else on that device is never overwritten.
3. A request with a valid serial but no device secret cannot ingest a punch, claim a command, post a result or cause a hand-back (negative tests for each).
4. `Enrolled` appears only after the device reports success **and** a presence check confirms the credential; a lost hand-back leaves the status not enrolled.
5. A replacement that fails or times out leaves the previous credential working on the device (hardware test with face and fingerprint), and the UI shows the distinct states in §G.
6. A member is refused at the door the day after `end_date` (branch timezone) and admitted again within one reconcile cycle of renewal, including when the device was offline at expiry; running the job twice changes nothing.
7. Deleting one modality, one member or one identity removes exactly that and is confirmed by before/after counts; a delete that removes more than one record halts and alerts.
8. Enrollment options shown match the device's stored capabilities; unsupported modalities are not offered.
9. A member's enrollment on Branch 1 never appears as enrolled for Branch 2 devices; a branch transfer or device move produces a defined, tested outcome.
10. Logs contain no names, PINs or templates; unlinking a device cancels queued commands.
11. Migrations `0113`–`0130` (plus successors) are on production, the relay points at production, and `supabase/apply` verify scripts report all PASS on both projects.

---

## Section 4 (referenced above): Functional requirement audit matrix

Status words: Complete · Partial · Missing · Defective · Unverified (definitions as in the audit brief).
Risk = impact if wrong. "Action": Keep, Fix, Extend, Implement, Verify.

| ID | Area | Requirement | Current implementation | Evidence | Status | Existing tests | Edge cases | Risk | Action |
|---|---|---|---|---|---|---|---|---|---|
| R01 | Device | Platform admin links a device serial to a gym and branch | Admin-only RPCs; gym can't claim; serial/gym immutable | `1034_…:76`, `0121:58-75` | **Complete** | `test-biometric-devices-db` (24) | unknown serial → unclaimed list capped at 500 | Low | Keep |
| R02 | Device | Admin UI shows device status and operational info | History, last seen, firmware exist in SQL; admin UI code not audited here; never clicked signed-in | `0123`, `1035`; SMART-ACCESS.md | **Unverified** | history DB tests (19) | | Medium | Verify |
| R03 | Security | Device-facing endpoint authenticates the device and rejects forgery/replay | Serial only; registry code derived from serial; relay doesn't check linked | `adms-receiver.ts:109`, `adms-protocol.ts:355`, `index.ts:131` | **Defective** | none negative | forged punch/result/hand-back possible | Critical | Fix |
| R04 | Device | Model, manufacturer and capabilities (face, fingerprint, card) stored | Not stored; `INFO` never parsed | no column in 0121; grep | **Missing** | none | wrong capability offered | High | Implement |
| R05 | Device | Device removal with pending operations is safe | Serial change cancels; unlink doesn't cancel commands or clean holdings | `1035:202`, `1034:191` | **Partial** | serial-change test only | stale `biometric_device_users` | Medium | Fix |
| R06 | Device | Device health/online monitoring | `last_seen_at`, firmware, coverage; 3-min online flag; no alerts or gym list | `0121:145`, `0122:603-612` | **Partial** | coverage tests | offline alerting | Medium | Extend |
| R07 | Branch | Device, branch and gym relationships can't cross tenants | Composite FKs, immutability trigger | `0121:45-48,58-75` | **Complete** | FK + immutability tests | | Low | Keep |
| R08 | Branch | Enrollment state is tracked per device and modality | Status per gym-wide ID, not per device | `0122:52-77` | **Defective** | none | A/B status collision | High | Fix |
| R09 | Branch | Device user IDs are scoped to the device that owns them | Gym-wide key; `device_users` only a "holds" flag | `0122:80`, `0126:324`; reproduced | **Defective** | none | same PIN two people | Critical | Fix |
| R10 | Branch | Attendance attributed to the originating branch/device and kept on device move | Serial text only, no branch/device FK; member resolved by gym-wide PIN | `0113:273-294,687-690` | **Partial** | dedupe tests | misattribution (reproduced) | High | Fix |
| R11 | Branch | Staff of one branch can't operate another branch's devices | Checked in RPC and RLS | `0126:132-135`, `0122:510-513` | **Complete** | "queueing respects the gym, the branch, the role" | owner is gym-wide by design | Low | Keep |
| R12 | Branch | No automatic cross-branch enrollment | None exists | code search | **Complete** | | | Low | Keep |
| R13 | Branch | Member branch change and device move are handled | No biometric hook in `transferMemberToBranch` | `members/actions.ts:328` | **Missing** | none | old door still opens | High | Implement |
| R14 | Enrollment | Options offered match device capabilities | Face + fingerprint always offered; card absent | `DeviceEnrollmentSection.tsx`, `EnrollmentButtons.tsx:29` | **Missing** | | | High | Implement |
| R15 | Enrollment | Face enrollment initiated from MyFitDesk reaches the device | Queue → relay → device; proven on T&A hardware; AC needs dialect commands | `actions.ts:273`, `0126:95`, SMART-ACCESS.md | **Partial** | DB + receiver + relay suites | AC mode untested through app | High | Extend |
| R16 | Enrollment | Fingerprint enrollment from MyFitDesk | T&A command proven in probe; AC `-725` unsolved | SMART-ACCESS.md | **Unverified** | DB template test | AC mode | Medium | Verify |
| R17 | Enrollment | Card enrollment | Not built; status column never written | `EnrollmentButtons.tsx:29` | **Missing** | | | Medium | Implement |
| R18 | Enrollment | Success only after device-side confirmation | Requires device reply, but `Return=0` is the only test | `0126:265-268`, notes on trap | **Defective** | status tests | lost hand-back shows enrolled | High | Fix |
| R19 | Enrollment | Device identity associated with member; status stored | member↔ID mapping, ledger, commands | `0113:228`, `0122` | **Partial** | many | per-device missing | Medium | Extend |
| R20 | Enrollment | Modality tracked per enrollment | face/fingerprint/card columns per ID | `0122:69-77` | **Partial** | | | Medium | Extend |
| R21 | Enrollment | No raw templates stored; documented storage architecture | Templates memory-only in relay; face JPEG stored as avatar; names in logs | `desk.ts:105`, `route.ts:62`, `adms-protocol.ts:194` | **Partial** | 72 receiver, 39 relay | privacy statements differ from code | Medium | Fix |
| R22 | Enrollment | Concurrent requests don't interfere | One outstanding per device/kind/ID; shared status across devices | `0122:166` | **Partial** | duplicate test | two devices | Medium | Extend |
| R23 | Enrollment | Browser refresh/timeout resilience | Server-side queue, polling, expiries | `0122:670`, `enrollment-panel.ts` | **Complete** | expiry tests | | Low | Keep |
| R24 | Enrollment | New IDs never collide with users already on a device | Read-before-allocate for new IDs only; swallowed save errors; no check-before-create | `0126:160-172`, `adms-receiver.ts:280-292` | **Defective** | 0126 tests | second device, failed save | Critical | Fix |
| R25 | Enrollment | Attendance punches captured end to end | Ingest proven on real T&A device; AC `rtlog` handler uncommitted | `adms-receiver.ts:184-271` | **Partial** | 72 receiver | P1-g real-device pending | Medium | Verify |
| R26 | Expiry | Expiry stored with timezone semantics | `end_date date`, branch timezone, inclusive | `0001:139`, `status.ts` | **Complete** | existing membership suites | no time component | Low | Keep |
| R27 | Expiry | Block biometric access from the day after expiry | Plan function only; adapter disabled; sync 501 | `sync-plan.ts:14`, `provider.ts:37`, `sync/route.ts` | **Missing** | plan unit tests | AC `endtime` proven only with a past date | Critical | Implement |
| R28 | Expiry | Renewal re-activates access | No hook | grep | **Missing** | | | High | Implement |
| R29 | Expiry | Device enforces correctly while MyFitDesk is offline | Not implemented; AC end date observed enforced | notes | **Unverified** | | hardware | High | Verify |
| R30 | Expiry | Expiry jobs reliable and idempotent | No job exists | | **Missing** | | | High | Implement |
| R31 | Expiry | Enrollment and authorization kept separate | Plan blocks without deleting; unlink doesn't delete | `sync-plan.ts:38-40` | **Complete** | | | Low | Keep |
| R32 | Expiry | Freeze/cancel propagate | None | | **Missing** | | | High | Implement |
| R33 | Replace | Failed replacement never destroys the existing record | MyFitDesk status kept; device behaviour unknown | `0129` | **Unverified** | `0129` tests | needs hardware | Critical | Verify |
| R34 | Replace | Distinct replacement states | Only first-time states | `0122:69` | **Missing** | | | Medium | Implement |
| R35 | Replace | Recover when device succeeded but MyFitDesk timed out | Marks failed after 10 min; no reconcile | `0122:676` | **Partial** | expiry tests | false failed | High | Extend |
| R36 | Replace | Concurrent replacements safe | Single-command guard only | `0122:166` | **Partial** | | | Medium | Extend |
| R37 | Delete | Owner can delete a modality or identity | No action; only archive | `actions.ts` | **Missing** | | | High | Implement |
| R38 | Delete | Member leaving removes device identity | Archive trigger; T&A delete scope proven on one unit; no AC command; no count guard | `0130:104-186` | **Partial** | 13 tests + 6 device-test logic | | High | Extend |
| R39 | Delete | Delete scoped to right gym, branch, device, member, modality | Gym/member ok; device fan-out unsafe; whole user only | `0130:145-160`; reproduced | **Defective** | test asserts the unsafe fallback | cross-branch delete | Critical | Fix |
| R40 | Delete | Not reported successful while device offline | Cleared only on confirmed result | `0130:329-340` | **Complete** | offline test | | Low | Keep |
| R41 | Delete | Attendance history retained | Soft delete, RESTRICT FKs | `0113:285` | **Complete** | | | Low | Keep |
| R42 | Delete | Rejoin = new enrollment, no silent reactivation | Statuses cleared; user re-created on enroll | `0130:334-338` | **Complete** | restore test | | Low | Keep |
| R43 | Delete | Device-side deletions reflected | Not parsed (OPLOG 103) | notes | **Missing** | | stale holdings | Medium | Implement |
| R44 | Isolation | RLS across all biometric tables | Enabled and forced; roles tested | migrations | **Complete** | RLS tests | | Low | Keep |
| R45 | Reliability | Duplicate/out-of-order events handled | Unique natural and external keys | `0113:289-292` | **Complete** | ingest tests | | Low | Keep |
| R46 | Security | Rate limiting on device-facing surfaces | None | `index.ts`, `route.ts` | **Missing** | | amplification | High | Implement |
| R47 | Audit | Device operations audited | Inserts and device history audited; completions not | `0122:225`, `0123` | **Partial** | audit tests | | Medium | Extend |
| R48 | Ops | Live on production | 0121–0130 not on prod; relay → dev | docs | **Missing** | | | High | Implement |

---

## Appendix: commands and scratch work performed (all read-only to the repository)

- `npm run test:smart-access`, `test:adms`, `test:essl-relay`: all passing.
- Scratch scripts (in the session scratchpad, not the repo) applied the repository's real migrations to in-memory PGlite and reproduced D.1 and D.2.
- Nothing was written to Supabase, Cloudflare, Vercel or any device.
